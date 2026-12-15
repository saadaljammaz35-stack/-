import { Injectable } from '@nestjs/common';
import { formatSar, ONBOARDING_TASK_TEMPLATES, canTransitionPayment, renewalTerm, graceEndsAt, retentionEndsAt, type PaymentStatus, type PlanCode } from '@tasanad/domain';
import { DbService, maybe, one, type Db } from '../../db/db.service.js';
import { Errors, AppError } from '../../common/errors.js';
import { audit } from '../../common/audit.js';
import type { AuthContext } from '../../common/auth-context.js';
import { randomToken } from '../../common/crypto.js';
import { PlansService } from './plans.service.js';
import { MockPaymentProvider, type ProviderWebhookEvent } from '../payments/mock-provider.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PartnersService } from '../partners/partners.service.js';

export interface CheckoutResponse {
  checkoutId: string;
  tenantId: string;
  invoiceId: string;
  invoiceNo: string;
  amount: number;
  currency: 'SAR';
  provider: 'MOCK';
  isTest: true;
  redirectUrl: string;
}

@Injectable()
export class BillingService {
  constructor(
    private readonly db: DbService,
    private readonly plans: PlansService,
    private readonly provider: MockPaymentProvider,
    private readonly notifications: NotificationsService,
    private readonly partners: PartnersService,
  ) {}

  /**
   * إنشاء عملية اشتراك: منشأة (بانتظار الدفع) + عضوية المالك + اشتراك + فاتورة + محاولة دفع.
   * المبالغ تأتي من عرض السعر المحفوظ في الخادم فقط.
   */
  async checkout(
    ctx: AuthContext,
    input: { quoteId: string; businessNameAr: string; businessTypeCode: string; idempotencyKey: string; referralCookie?: string | null },
  ): Promise<CheckoutResponse> {
    const userId = ctx.userId;
    if (!userId) throw Errors.unauthenticated();
    if (!ctx.phoneVerified) throw Errors.badRequest('PHONE_NOT_VERIFIED', 'وثّق رقم جوالك أول', 'Verify your phone first');
    return this.db.platform(async (db) => {
      const scope = `checkout:${userId}`;
      const prior = await maybe<{ response: unknown }>(db, `SELECT response FROM api_idempotency WHERE scope=$1 AND key=$2`, [scope, input.idempotencyKey]);
      if (prior) return prior.response as CheckoutResponse;

      const quote = await this.plans.getQuote(db, input.quoteId);
      if (!quote) throw Errors.notFound('quote');
      if (quote.user_id && quote.user_id !== ctx.userId) throw Errors.forbidden();
      if (new Date(quote.expires_at).getTime() < Date.now()) {
        throw Errors.badRequest('QUOTE_EXPIRED', 'انتهت صلاحية عرض السعر، احسبه من جديد', 'Quote expired, please recalculate');
      }
      const bt = await maybe(db, `SELECT code FROM business_types WHERE code=$1 AND active`, [input.businessTypeCode]);
      if (!bt) throw Errors.badRequest('INVALID_BUSINESS_TYPE', 'نوع النشاط غير معروف', 'Unknown business type');

      // اشتراك واحد قيد الدفع لكل مستخدم: نلغي المحاولات السابقة غير المدفوعة
      await db.query(
        `UPDATE platform_payments SET status='CANCELLED', failure_reason='SUPERSEDED'
         WHERE status IN ('PENDING','PROCESSING','REQUIRES_ACTION')
           AND tenant_id IN (SELECT id FROM tenants WHERE owner_user_id=$1 AND status='PENDING_PAYMENT')`,
        [ctx.userId],
      );

      const slug = `s-${randomToken(6).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`;
      const tenant = await one<{ id: string }>(
        db,
        `INSERT INTO tenants (slug, name_ar, business_type_code, owner_user_id, status) VALUES ($1,$2,$3,$4,'PENDING_PAYMENT') RETURNING id`,
        [slug, input.businessNameAr.trim(), input.businessTypeCode, ctx.userId],
      );
      await db.query(`INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1,$2,'OWNER')`, [tenant.id, ctx.userId]);
      // إحالة الشريك (كود عرض السعر أو كوكي الرابط) تُربط بالمنشأة الجديدة، وتتأهل عند الدفع
      await this.partners.attach(db, userId, PartnersService.hint(quote.referral_code, input.referralCookie), tenant.id);
      // الجلسة الحالية تنتقل للمنشأة الجديدة حتى يكمل التاجر التجهيز مباشرة بعد الدفع
      if (ctx.sessionId) {
        await db.query(`UPDATE sessions SET active_tenant_id=$2 WHERE id=$1 AND user_id=$3`, [ctx.sessionId, tenant.id, ctx.userId]);
      }
      const sub = await one<{ id: string }>(
        db,
        `INSERT INTO subscriptions (tenant_id, plan_version_id, quote_id, status, branch_count, camera_count, with_application)
         VALUES ($1,$2,$3,'AWAITING_PAYMENT',$4,$5,$6) RETURNING id`,
        [tenant.id, quote.plan_version_id, quote.id, quote.branch_count, quote.camera_count, quote.with_application],
      );
      for (const l of quote.lines) {
        await db.query(
          `INSERT INTO subscription_items (tenant_id, subscription_id, kind, quantity, unit_price, total, recurring) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [tenant.id, sub.id, l.kind, l.quantity, l.unitPrice, l.total, l.recurring],
        );
      }
      const seq = await one<{ n: number }>(db, `SELECT nextval('platform_invoice_seq') AS n`);
      const invoiceNo = `TSN-${new Date().getUTCFullYear()}-${String(seq.n).padStart(6, '0')}`;
      const invoice = await one<{ id: string }>(
        db,
        `INSERT INTO platform_invoices (tenant_id, subscription_id, plan_version_id, invoice_no, kind, lines, subtotal, recurring_subtotal,
            one_time_subtotal, vat_mode, vat_rate_bp, vat, total)
         VALUES ($1,$2,$3,$4,'INITIAL',$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
        [tenant.id, sub.id, quote.plan_version_id, invoiceNo, JSON.stringify(quote.lines), quote.subtotal, quote.recurring_subtotal, quote.one_time_subtotal, quote.vat_mode, quote.vat_rate_bp, quote.vat, quote.total],
      );
      const intent = this.provider.createIntent('platform', invoice.id);
      const payment = await one<{ id: string }>(
        db,
        `INSERT INTO platform_payments (tenant_id, invoice_id, provider, provider_ref, amount, status, is_test) VALUES ($1,$2,'MOCK',$3,$4,'PENDING',true) RETURNING id`,
        [tenant.id, invoice.id, intent.providerRef, quote.total],
      );
      await audit(db, ctx, { tenantId: tenant.id, action: 'checkout.created', entityType: 'platform_invoice', entityId: invoice.id, after: { total: quote.total, invoiceNo } });
      const response: CheckoutResponse = {
        checkoutId: payment.id,
        tenantId: tenant.id,
        invoiceId: invoice.id,
        invoiceNo,
        amount: quote.total,
        currency: 'SAR',
        provider: 'MOCK',
        isTest: true,
        redirectUrl: intent.redirectUrl,
      };
      await db.query(`INSERT INTO api_idempotency (scope, key, request_hash, status_code, response) VALUES ($1,$2,$3,200,$4)`, [
        scope,
        input.idempotencyKey,
        input.quoteId,
        JSON.stringify(response),
      ]);
      return response;
    });
  }

  /** حالة اشتراك المنشأة الحالية كما يراها التاجر (للعرض وإدارة الاشتراك). */
  async subscription(ctx: AuthContext) {
    const tenantId = ctx.tenantId;
    if (!tenantId) throw Errors.forbidden('membership');
    return this.db.platform(async (db) => {
      const sub = await maybe<Record<string, unknown>>(
        db,
        `SELECT s.id, s.status, pv.plan_code AS "planCode", pl.name_ar AS "planNameAr", pl.name_en AS "planNameEn", s.branch_count AS "branchCount",
                s.camera_count AS "cameraCount", s.with_application AS "withApplication", s.starts_at AS "startsAt", s.ends_at AS "endsAt",
                s.grace_ends_at AS "graceEndsAt", s.retention_ends_at AS "retentionEndsAt", s.paid_at AS "paidAt"
         FROM subscriptions s JOIN plan_versions pv ON pv.id = s.plan_version_id JOIN plans pl ON pl.code = pv.plan_code
         WHERE s.tenant_id=$1 AND s.status NOT IN ('CANCELLED') ORDER BY s.created_at DESC LIMIT 1`,
        [tenantId],
      );
      if (!sub) throw Errors.notFound('subscription');
      const invoices = (
        await db.query(
          `SELECT id, invoice_no AS "invoiceNo", kind, status, total, issued_at AS "issuedAt", paid_at AS "paidAt" FROM platform_invoices WHERE tenant_id=$1 ORDER BY issued_at DESC`,
          [tenantId],
        )
      ).rows;
      return { subscription: sub, invoices };
    });
  }

  /**
   * تجديد الاشتراك (قبل الانتهاء بـ٦٠ يوم، أو خلال المهلة، أو خلال فترة الاحتفاظ بعد الإيقاف).
   * المبلغ من نسخة السعر الحالية للباقة نفسها وعدد الفروع والكاميرات المشترك فيها. يتفعل فقط بعد تأكيد الدفع.
   */
  async renew(ctx: AuthContext, idempotencyKey: string, now = new Date()): Promise<CheckoutResponse> {
    const tenantId = ctx.tenantId;
    if (!tenantId || !ctx.userId) throw Errors.forbidden('membership');
    return this.db.platform(async (db) => {
      const scope = `renewal:${tenantId}`;
      const prior = await maybe<{ response: unknown }>(db, `SELECT response FROM api_idempotency WHERE scope=$1 AND key=$2`, [scope, idempotencyKey]);
      if (prior) return prior.response as CheckoutResponse;
      const sub = await maybe<{ id: string; status: string; ends_at: Date | null; plan_code: PlanCode; branch_count: number; camera_count: number }>(
        db,
        `SELECT s.id, s.status, s.ends_at, pv.plan_code, s.branch_count, s.camera_count FROM subscriptions s JOIN plan_versions pv ON pv.id=s.plan_version_id
         WHERE s.tenant_id=$1 AND s.status IN ('ACTIVE','GRACE','SUSPENDED','RETENTION_EXPIRED') FOR UPDATE OF s`,
        [tenantId],
      );
      if (!sub || !sub.ends_at) throw Errors.conflict('NOT_RENEWABLE', 'ما فيه اشتراك مفعّل للتجديد', 'No delivered subscription to renew');
      if (sub.status === 'RETENTION_EXPIRED') {
        throw Errors.conflict('RETENTION_EXPIRED', 'انتهت فترة الاحتفاظ بالبيانات، تواصل مع فريق تسنّد', 'Retention period ended; contact Tasanad');
      }
      try {
        renewalTerm({ endsAt: new Date(sub.ends_at) }, now);
      } catch {
        throw Errors.conflict('RETENTION_EXPIRED', 'انتهت فترة الاحتفاظ بالبيانات، تواصل مع فريق تسنّد', 'Retention period ended; contact Tasanad');
      }
      const daysLeft = (new Date(sub.ends_at).getTime() - now.getTime()) / 86_400_000;
      if (daysLeft > 60) throw Errors.conflict('RENEWAL_TOO_EARLY', 'التجديد يفتح قبل نهاية الاشتراك بـ٦٠ يوم', 'Renewal opens 60 days before the end date');

      await db.query(
        `UPDATE platform_payments p SET status='CANCELLED', failure_reason='SUPERSEDED' FROM platform_invoices i
         WHERE p.invoice_id=i.id AND i.tenant_id=$1 AND i.kind='RENEWAL' AND p.status IN ('PENDING','PROCESSING','REQUIRES_ACTION')`,
        [tenantId],
      );
      await db.query(
        `UPDATE platform_invoices i SET status='VOID' WHERE i.tenant_id=$1 AND i.kind='RENEWAL' AND i.status='ISSUED'
         AND NOT EXISTS (SELECT 1 FROM platform_payments p WHERE p.invoice_id=i.id AND p.status='PAID')`,
        [tenantId],
      );
      const pricing = await this.plans.renewalPricing(db, { planCode: sub.plan_code, branchCount: sub.branch_count, cameraCount: sub.camera_count });
      const q = pricing.quote;
      const seq = await one<{ n: number }>(db, `SELECT nextval('platform_invoice_seq') AS n`);
      const invoiceNo = `TSN-${now.getUTCFullYear()}-${String(seq.n).padStart(6, '0')}`;
      const invoice = await one<{ id: string }>(
        db,
        `INSERT INTO platform_invoices (tenant_id, subscription_id, plan_version_id, invoice_no, kind, lines, subtotal, recurring_subtotal,
            one_time_subtotal, vat_mode, vat_rate_bp, vat, total)
         VALUES ($1,$2,$3,$4,'RENEWAL',$5,$6,$7,0,$8,$9,$10,$11) RETURNING id`,
        [tenantId, sub.id, pricing.planVersionId, invoiceNo, JSON.stringify(pricing.lines), q.subtotal, q.recurringSubtotal, q.vatMode, q.vatRateBp, q.vat, q.total],
      );
      const intent = this.provider.createIntent('platform', invoice.id);
      const payment = await one<{ id: string }>(
        db,
        `INSERT INTO platform_payments (tenant_id, invoice_id, provider, provider_ref, amount, status, is_test) VALUES ($1,$2,'MOCK',$3,$4,'PENDING',true) RETURNING id`,
        [tenantId, invoice.id, intent.providerRef, q.total],
      );
      await audit(db, ctx, { tenantId, action: 'renewal.created', entityType: 'platform_invoice', entityId: invoice.id, after: { total: q.total, invoiceNo } });
      const response: CheckoutResponse = {
        checkoutId: payment.id,
        tenantId,
        invoiceId: invoice.id,
        invoiceNo,
        amount: q.total,
        currency: 'SAR',
        provider: 'MOCK',
        isTest: true,
        redirectUrl: intent.redirectUrl,
      };
      await db.query(`INSERT INTO api_idempotency (scope, key, request_hash, status_code, response) VALUES ($1,$2,$3,200,$4)`, [scope, idempotencyKey, sub.id, JSON.stringify(response)]);
      return response;
    });
  }

  async checkoutStatus(ctx: AuthContext, checkoutId: string) {
    return this.db.platform(async (db) => {
      const r = await maybe<Record<string, unknown> & { owner_user_id: string }>(
        db,
        `SELECT p.id AS "checkoutId", p.status AS "paymentStatus", p.amount, p.is_test AS "isTest", p.failure_reason AS "failureReason",
                p.provider_ref AS "providerRef",
                i.invoice_no AS "invoiceNo", i.status AS "invoiceStatus", t.id AS "tenantId", t.status AS "tenantStatus",
                t.owner_user_id, o.id AS "onboardingId", o.stage AS "onboardingStage"
         FROM platform_payments p
         JOIN platform_invoices i ON i.id = p.invoice_id
         JOIN tenants t ON t.id = p.tenant_id
         LEFT JOIN onboarding_requests o ON o.tenant_id = t.id
         WHERE p.id = $1`,
        [checkoutId],
      );
      if (!r || r.owner_user_id !== ctx.userId) throw Errors.notFound('checkout');
      const { owner_user_id: _o, ...rest } = r;
      return rest;
    });
  }

  /** معالجة حدث دفع لاشتراك المنصة (يُستدعى من WebhooksService داخل معاملة تسجيل الحدث). */
  async applyPlatformPaymentEvent(db: Db, event: ProviderWebhookEvent): Promise<string | null> {
    const p = await maybe<{ id: string; tenant_id: string; invoice_id: string; amount: number; currency: string; status: PaymentStatus }>(
      db,
      `SELECT id, tenant_id, invoice_id, amount, currency, status FROM platform_payments WHERE provider='MOCK' AND provider_ref=$1 FOR UPDATE`,
      [event.data.providerRef],
    );
    if (!p) return null;
    if (event.data.amount !== p.amount || event.data.currency !== p.currency) {
      await audit(db, null, { tenantId: p.tenant_id, action: 'payment.amount_mismatch', entityType: 'platform_payment', entityId: p.id, after: event.data });
      return 'AMOUNT_MISMATCH';
    }
    if (event.type === 'payment.failed') {
      if (!canTransitionPayment(p.status, 'FAILED')) return `IGNORED_${p.status}`;
      await db.query(`UPDATE platform_payments SET status='FAILED', failure_reason='DECLINED' WHERE id=$1`, [p.id]);
      return 'MARKED_FAILED';
    }
    if (p.status === 'PAID') return 'ALREADY_PAID';
    if (!canTransitionPayment(p.status, 'PAID')) {
      // دفعة ملغاة وصلها نجاح متأخر: تُسجل للمراجعة اليدوية (احتمال استرداد) بدل تفعيل اشتراك مكرر
      await audit(db, null, { tenantId: p.tenant_id, action: 'payment.paid_after_cancel', entityType: 'platform_payment', entityId: p.id });
      return `REVIEW_REQUIRED_${p.status}`;
    }
    const invoice = await one<{ kind: 'INITIAL' | 'RENEWAL' | 'ADDON'; subscription_id: string; plan_version_id: string }>(
      db,
      `SELECT kind, subscription_id, plan_version_id FROM platform_invoices WHERE id=$1`,
      [p.invoice_id],
    );
    if (invoice.kind === 'RENEWAL') return this.applyRenewal(db, p, invoice, event);
    await db.query(`UPDATE platform_payments SET status='PAID', paid_at=now(), method=$2 WHERE id=$1`, [p.id, event.data.method ?? null]);
    await db.query(`UPDATE platform_invoices SET status='PAID', paid_at=now() WHERE id=$1`, [p.invoice_id]);
    const sub = await one<{ id: string; kind: string }>(
      db,
      `UPDATE subscriptions s SET status='AWAITING_DELIVERY', paid_at=now()
       FROM platform_invoices i WHERE i.id=$1 AND s.id=i.subscription_id RETURNING s.id, i.kind`,
      [p.invoice_id],
    );
    await db.query(`UPDATE tenants SET status='ONBOARDING' WHERE id=$1 AND status='PENDING_PAYMENT'`, [p.tenant_id]);
    // طلب تجهيز واحد فقط لكل اشتراك (قيد فريد)
    const req = await maybe<{ id: string }>(
      db,
      `INSERT INTO onboarding_requests (tenant_id, subscription_id, stage) VALUES ($1,$2,'PAID_WAITING_DATA')
       ON CONFLICT (subscription_id) DO NOTHING RETURNING id`,
      [p.tenant_id, sub.id],
    );
    if (req) {
      let sort = 0;
      for (const t of ONBOARDING_TASK_TEMPLATES) {
        await db.query(
          `INSERT INTO onboarding_tasks (tenant_id, request_id, key, title_ar, title_en, owner, sort) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [p.tenant_id, req.id, t.key, t.titleAr, t.titleEn, t.owner, sort++],
        );
      }
      await db.query(`INSERT INTO onboarding_history (tenant_id, request_id, from_stage, to_stage, note) VALUES ($1,$2,NULL,'PAID_WAITING_DATA','payment received')`, [p.tenant_id, req.id]);
    }
    const owner = await one<{ phone: string; email: string }>(db, `SELECT u.phone, u.email FROM tenants t JOIN users u ON u.id=t.owner_user_id WHERE t.id=$1`, [p.tenant_id]);
    await this.notifications.enqueue(db, {
      tenantId: p.tenant_id,
      channel: 'WHATSAPP',
      recipient: owner.phone,
      template: 'PAYMENT_RECEIVED',
      payload: { amount: formatSar(p.amount, 'ar') },
      dedupeKey: `payment-received:${p.id}`,
    });
    await audit(db, null, { tenantId: p.tenant_id, action: 'payment.paid', entityType: 'platform_payment', entityId: p.id, after: { amount: p.amount } });
    await this.partners.onPaymentPaid(db, p);
    return 'PAID_APPLIED';
  }

  /** دفعة تجديد مؤكدة: تمديد المدة حسب سياسة التجديد وإعادة تفعيل المنشأة مع بقاء بياناتها كما هي. */
  private async applyRenewal(
    db: Db,
    p: { id: string; tenant_id: string; invoice_id: string; amount: number },
    invoice: { subscription_id: string; plan_version_id: string },
    event: ProviderWebhookEvent,
    now = new Date(),
  ): Promise<string> {
    const sub = await one<{ id: string; status: string; ends_at: Date }>(db, `SELECT id, status, ends_at FROM subscriptions WHERE id=$1 FOR UPDATE`, [invoice.subscription_id]);
    let term: { startsAt: Date; endsAt: Date };
    try {
      if (sub.status === 'RETENTION_EXPIRED') throw new Error('expired');
      term = renewalTerm({ endsAt: new Date(sub.ends_at) }, now);
    } catch {
      // وصل الدفع بعد انتهاء الاحتفاظ: لا نفعّل تلقائيًا، يحتاج مراجعة (استرداد أو إعادة تجهيز)
      await db.query(`UPDATE platform_payments SET status='PAID', paid_at=now(), method=$2 WHERE id=$1`, [p.id, event.data.method ?? null]);
      await db.query(`UPDATE platform_invoices SET status='PAID', paid_at=now() WHERE id=$1`, [p.invoice_id]);
      await audit(db, null, { tenantId: p.tenant_id, action: 'renewal.paid_after_retention', entityType: 'platform_payment', entityId: p.id });
      return 'REVIEW_REQUIRED_RETENTION_EXPIRED';
    }
    await db.query(`UPDATE platform_payments SET status='PAID', paid_at=now(), method=$2 WHERE id=$1`, [p.id, event.data.method ?? null]);
    await db.query(`UPDATE platform_invoices SET status='PAID', paid_at=now() WHERE id=$1`, [p.invoice_id]);
    await db.query(
      `UPDATE subscriptions SET status='ACTIVE', plan_version_id=$2, starts_at=$3, ends_at=$4, grace_ends_at=$5, retention_ends_at=$6, paid_at=now() WHERE id=$1`,
      [sub.id, invoice.plan_version_id, term.startsAt, term.endsAt, graceEndsAt(term.endsAt), retentionEndsAt(term.endsAt)],
    );
    await db.query(`UPDATE tenants SET status='ACTIVE' WHERE id=$1 AND status IN ('ACTIVE','GRACE','SUSPENDED')`, [p.tenant_id]);
    const owner = await one<{ phone: string }>(db, `SELECT u.phone FROM tenants t JOIN users u ON u.id=t.owner_user_id WHERE t.id=$1`, [p.tenant_id]);
    await this.notifications.enqueue(db, {
      tenantId: p.tenant_id,
      channel: 'WHATSAPP',
      recipient: owner.phone,
      template: 'SUBSCRIPTION_RENEWED',
      payload: { endsAt: term.endsAt.toISOString().slice(0, 10) },
      dedupeKey: `renewed:${p.id}`,
    });
    await audit(db, null, {
      tenantId: p.tenant_id,
      action: 'subscription.renewed',
      entityType: 'subscription',
      entityId: sub.id,
      before: { status: sub.status, endsAt: sub.ends_at },
      after: { startsAt: term.startsAt, endsAt: term.endsAt },
    });
    await this.partners.onPaymentPaid(db, p);
    return 'RENEWAL_APPLIED';
  }

  /**
   * استرداد دفعة اشتراك (فريق تسنّد): كامل أو جزئي حتى المتبقي. يعكس عمولة الشريك بنسبته داخل نفس المعاملة.
   * المحاكي فقط حاليًا (استرداد تجريبي)؛ أي مزود حقيقي يرجع 409 حتى يُربط استرداده ويُختبر.
   * لا يغيّر حالة الاشتراك: الإيقاف أو الإلغاء قرار منفصل.
   */
  async refund(ctx: AuthContext, paymentId: string, input: { amount: number; reason: string }) {
    return this.db.platform(async (db) => {
      const p = await maybe<{ id: string; tenant_id: string; invoice_id: string; provider: string; amount: number; refunded_amount: number; status: PaymentStatus; is_test: boolean }>(
        db,
        `SELECT id, tenant_id, invoice_id, provider, amount, refunded_amount, status, is_test FROM platform_payments WHERE id=$1 FOR UPDATE`,
        [paymentId],
      );
      if (!p) throw Errors.notFound('payment');
      if (p.provider !== 'MOCK') {
        throw Errors.conflict('REFUND_PROVIDER_NOT_CONNECTED', 'الاسترداد عبر مزود الدفع غير مربوط بعد', 'Refunds through the payment provider are not connected yet');
      }
      const remaining = p.amount - p.refunded_amount;
      const refundedAfter = p.refunded_amount + input.amount;
      const next: PaymentStatus = refundedAfter >= p.amount ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
      if ((p.status !== 'PAID' && p.status !== 'PARTIALLY_REFUNDED') || remaining <= 0 || !canTransitionPayment(p.status, next)) {
        throw Errors.conflict('PAYMENT_NOT_REFUNDABLE', 'الدفعة ما تقبل الاسترداد في حالتها الحالية', 'This payment cannot be refunded in its current state', { status: p.status });
      }
      if (input.amount > remaining) {
        throw Errors.badRequest('REFUND_EXCEEDS_PAID', `أقصى مبلغ للاسترداد ${formatSar(remaining, 'ar')}`, `Maximum refundable: ${formatSar(remaining, 'en')}`, { remaining });
      }
      const r = await one<{ id: string; created_at: Date }>(
        db,
        `INSERT INTO platform_refunds (tenant_id, payment_id, amount, reason, is_test, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, created_at`,
        [p.tenant_id, p.id, input.amount, input.reason, p.is_test, ctx.userId],
      );
      await db.query(`UPDATE platform_payments SET refunded_amount=$2, status=$3 WHERE id=$1`, [p.id, refundedAfter, next]);
      await db.query(`UPDATE platform_invoices SET status=$2 WHERE id=$1 AND status IN ('PAID','PARTIALLY_REFUNDED')`, [p.invoice_id, next]);
      const reversed = await this.partners.onRefund(db, { paymentId: p.id, paymentAmount: p.amount, refundedBefore: p.refunded_amount, refundAmount: input.amount, refundId: r.id });
      await audit(db, ctx, {
        tenantId: p.tenant_id,
        action: 'payment.refunded',
        entityType: 'platform_payment',
        entityId: p.id,
        before: { status: p.status, refundedAmount: p.refunded_amount },
        after: { status: next, refundedAmount: refundedAfter, refundId: r.id, amount: input.amount, reason: input.reason, isTest: p.is_test, partnerCommissionReversed: reversed },
      });
      return { refundId: r.id, paymentId: p.id, amount: input.amount, status: next, refundedAmount: refundedAfter, isTest: p.is_test, partnerCommissionReversed: reversed };
    });
  }

  async paymentAmountForRef(ref: string): Promise<{ amount: number; kind: 'platform' | 'order' } | null> {
    return this.db.platform(async (db) => {
      const p = await maybe<{ amount: number }>(db, `SELECT amount FROM platform_payments WHERE provider='MOCK' AND provider_ref=$1`, [ref]);
      if (p) return { amount: p.amount, kind: 'platform' as const };
      const o = await maybe<{ amount: number }>(db, `SELECT amount FROM order_payments WHERE provider='MOCK' AND provider_ref=$1`, [ref]);
      if (o) return { amount: o.amount, kind: 'order' as const };
      return null;
    });
  }

  assertNotProduction(env: string): void {
    if (env === 'production') throw new AppError(404, 'NOT_FOUND', 'غير متاح', 'Not available');
  }
}
