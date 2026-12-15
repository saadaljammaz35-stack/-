import { Injectable } from '@nestjs/common';
import type { PlanCode } from '@tasanad/domain';
import { DbService, many, maybe, one } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';
import { audit } from '../../common/audit.js';
import type { AuthContext } from '../../common/auth-context.js';
import { SettingsService, type SettingKey, type SettingsMap } from '../settings/settings.service.js';

/**
 * TASANAD OS — لوحة المؤسس وفريق تسنّد. كل الأرقام من القاعدة مباشرة.
 */
@Injectable()
export class OsService {
  constructor(
    private readonly db: DbService,
    private readonly settings: SettingsService,
  ) {}

  async overview() {
    return this.db.platform(async (db) => {
      const tenants = await many(db, `SELECT status, count(*)::int AS n FROM tenants WHERE NOT is_demo GROUP BY status`);
      const onboarding = await many(db, `SELECT o.stage, count(*)::int AS n FROM onboarding_requests o JOIN tenants t ON t.id=o.tenant_id WHERE NOT t.is_demo GROUP BY o.stage`);
      const late = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM onboarding_requests WHERE stage <> 'DELIVERED' AND eta_to IS NOT NULL AND eta_to < current_date`);
      // الإيراد المحصّل فعليًا: الدفعات المكتملة ناقص ما استُرد منها
      const revenue = await one<{ total: number; test: number; live: number; refunded: number }>(
        db,
        `SELECT coalesce(sum(p.amount - p.refunded_amount),0)::bigint AS total,
                coalesce(sum(p.amount - p.refunded_amount) FILTER (WHERE p.is_test),0)::bigint AS test,
                coalesce(sum(p.amount - p.refunded_amount) FILTER (WHERE NOT p.is_test),0)::bigint AS live,
                coalesce(sum(p.refunded_amount),0)::bigint AS refunded
         FROM platform_payments p WHERE p.status IN ('PAID','PARTIALLY_REFUNDED','REFUNDED')`,
      );
      const partners = await one<{ net: number; openPayouts: number; openAmount: number }>(
        db,
        `SELECT coalesce((SELECT sum(amount) FROM partner_commissions),0)::bigint AS net,
                (SELECT count(*)::int FROM partner_payouts WHERE status IN ('REQUESTED','APPROVED')) AS "openPayouts",
                coalesce((SELECT sum(amount) FROM partner_payouts WHERE status IN ('REQUESTED','APPROVED')),0)::bigint AS "openAmount"`,
      );
      const commissions = await one<{ accrued: number; orders: number }>(db, `SELECT coalesce(sum(amount),0)::bigint AS accrued, count(*)::int AS orders FROM merchant_commissions WHERE status='ACCRUED'`);
      const renewals = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM subscriptions WHERE status='ACTIVE' AND ends_at < now() + interval '30 days'`);
      const costs = await one<{ total: number }>(db, `SELECT coalesce(sum(amount),0)::bigint AS total FROM platform_costs WHERE period_month >= date_trunc('month', now()) - interval '11 months'`);
      return {
        tenants,
        onboarding,
        lateOnboarding: late.n,
        revenue,
        commissions,
        partnerCommissions: partners,
        renewalsNext30Days: renewals.n,
        costsLast12Months: costs.total,
        paymentsMode: 'TEST',
      };
    });
  }

  async merchants(q: { search?: string; status?: string }) {
    return this.db.platform((db) =>
      many(
        db,
        `SELECT t.id, t.slug, t.name_ar AS "nameAr", t.status, t.business_type_code AS "businessType", t.is_demo AS "isDemo", t.created_at AS "createdAt",
                u.full_name AS "ownerName", u.phone AS "ownerPhone", pv.plan_code AS "planCode", s.status AS "subscriptionStatus", s.ends_at AS "endsAt",
                s.branch_count AS "branchCount", s.camera_count AS "cameraCount",
                (SELECT count(*)::int FROM orders o WHERE o.tenant_id=t.id AND o.created_at > now() - interval '30 days') AS "orders30d"
         FROM tenants t JOIN users u ON u.id=t.owner_user_id
         LEFT JOIN subscriptions s ON s.tenant_id=t.id AND s.status NOT IN ('CANCELLED','RETENTION_EXPIRED')
         LEFT JOIN plan_versions pv ON pv.id=s.plan_version_id
         WHERE ($1::text IS NULL OR t.name_ar ILIKE $1 OR t.slug ILIKE $1 OR u.phone ILIKE $1) AND ($2::text IS NULL OR t.status=$2)
         ORDER BY t.created_at DESC LIMIT 500`,
        [q.search ? `%${q.search}%` : null, q.status ?? null],
      ),
    );
  }

  async merchant(id: string) {
    return this.db.platform(async (db) => {
      const t = await maybe(db, `SELECT t.*, u.full_name AS owner_name, u.phone AS owner_phone, u.email AS owner_email FROM tenants t JOIN users u ON u.id=t.owner_user_id WHERE t.id=$1`, [id]);
      if (!t) throw Errors.notFound('tenant');
      const subscriptions = await many(db, `SELECT s.*, pv.plan_code, pv.version FROM subscriptions s JOIN plan_versions pv ON pv.id=s.plan_version_id WHERE s.tenant_id=$1 ORDER BY s.created_at DESC`, [id]);
      // الفاتورة مع دفعتها المكتملة (إن وجدت) لعرض الاسترداد
      const invoices = await many(
        db,
        `SELECT i.id, i.invoice_no, i.kind, i.status, i.total, i.vat, i.issued_at, i.paid_at,
                p.id AS payment_id, p.status AS payment_status, p.amount AS payment_amount, p.refunded_amount, p.is_test, p.provider
         FROM platform_invoices i
         LEFT JOIN LATERAL (SELECT * FROM platform_payments pp WHERE pp.invoice_id=i.id AND pp.status IN ('PAID','PARTIALLY_REFUNDED','REFUNDED')
                            ORDER BY pp.paid_at DESC NULLS LAST LIMIT 1) p ON true
         WHERE i.tenant_id=$1 ORDER BY i.issued_at DESC`,
        [id],
      );
      const refunds = await many(
        db,
        `SELECT r.id, r.payment_id, r.amount, r.reason, r.is_test, r.created_at, u.full_name AS created_by_name
         FROM platform_refunds r JOIN users u ON u.id=r.created_by WHERE r.tenant_id=$1 ORDER BY r.created_at DESC`,
        [id],
      );
      const referral = await maybe(
        db,
        `SELECT r.status, r.reject_reason, r.source, r.qualified_at, r.window_ends_at, r.rate_bp, p.id AS partner_id, p.code AS partner_code,
                coalesce((SELECT sum(c.amount) FROM partner_commissions c WHERE c.referral_id=r.id),0)::bigint AS commissions
         FROM partner_referrals r JOIN partners p ON p.id=r.partner_id WHERE r.tenant_id=$1`,
        [id],
      );
      const usage = await one(
        db,
        `SELECT (SELECT count(*)::int FROM branches WHERE tenant_id=$1) AS branches, (SELECT count(*)::int FROM products WHERE tenant_id=$1) AS products,
                (SELECT count(*)::int FROM devices WHERE tenant_id=$1 AND revoked_at IS NULL) AS devices, (SELECT count(*)::int FROM orders WHERE tenant_id=$1) AS orders,
                (SELECT coalesce(sum(amount),0)::bigint FROM merchant_commissions WHERE tenant_id=$1) AS commissions`,
        [id],
      );
      const auditLog = await many(db, `SELECT action, actor_type, entity_type, entity_id, created_at FROM audit_logs WHERE tenant_id=$1 ORDER BY id DESC LIMIT 50`, [id]);
      return { tenant: t, subscriptions, invoices, refunds, referral, usage, audit: auditLog };
    });
  }

  async setMerchantStatus(ctx: AuthContext, id: string, status: 'ACTIVE' | 'SUSPENDED', reason: string) {
    return this.db.platform(async (db) => {
      const t = await maybe<{ status: string }>(db, `SELECT status FROM tenants WHERE id=$1 FOR UPDATE`, [id]);
      if (!t) throw Errors.notFound('tenant');
      if (status === 'ACTIVE' && !['SUSPENDED', 'GRACE'].includes(t.status)) throw Errors.conflict('INVALID_STATUS', 'لا يمكن التفعيل من هذه الحالة', 'Cannot activate from this state');
      if (status === 'ACTIVE') {
        const sub = await maybe(db, `SELECT 1 FROM subscriptions WHERE tenant_id=$1 AND status IN ('ACTIVE','GRACE') AND ends_at > now() - interval '15 days'`, [id]);
        if (!sub) throw Errors.conflict('NO_VALID_SUBSCRIPTION', 'ما فيه اشتراك ساري لإعادة التفعيل', 'No valid subscription to reactivate');
      }
      await db.query(`UPDATE tenants SET status=$2, suspended_at = CASE WHEN $2='SUSPENDED' THEN now() ELSE NULL END WHERE id=$1`, [id, status]);
      await audit(db, ctx, { tenantId: id, action: `os.tenant.${status.toLowerCase()}`, entityType: 'tenant', entityId: id, before: { status: t.status }, after: { status, reason } });
      return { id, status };
    });
  }

  async getSettings() {
    return this.settings.all();
  }

  async setSetting<K extends SettingKey>(ctx: AuthContext, key: K, value: SettingsMap[K]) {
    return this.db.platform(async (db) => {
      await this.settings.set(db, key, value, ctx.userId);
      await audit(db, ctx, { tenantId: null, action: 'os.setting.changed', entityType: 'system_setting', entityId: key, after: value });
      return { key, value };
    });
  }

  async planVersions() {
    return this.db.platform((db) =>
      many(
        db,
        `SELECT pv.id, pv.plan_code AS "planCode", pv.version, pv.annual_price AS "annualPrice", pv.additional_branch_discount_bp AS "additionalBranchDiscountBp",
                pv.additional_branch_price AS "additionalBranchPrice", pv.application_fee AS "applicationFee", pv.camera_annual_price AS "cameraAnnualPrice",
                pv.is_highlighted AS "isHighlighted", pv.effective_from AS "effectiveFrom", pv.change_note AS "changeNote", pv.created_at AS "createdAt"
         FROM plan_versions pv ORDER BY pv.plan_code, pv.version DESC`,
      ),
    );
  }

  /** نسخة سعرية جديدة (المؤسس فقط). النسخ السابقة لا تتغير؛ الاشتراكات القائمة تبقى على نسختها. */
  async createPlanVersion(
    ctx: AuthContext,
    input: { planCode: PlanCode; annualPrice: number; additionalBranchDiscountBp: number; applicationFee: number; cameraAnnualPrice: number; isHighlighted: boolean; effectiveFrom?: string | null; changeNote: string },
  ) {
    return this.db.platform(async (db) => {
      await db.query(`SELECT 1 FROM plans WHERE code=$1 FOR UPDATE`, [input.planCode]);
      const last = await one<{ v: number }>(db, `SELECT coalesce(max(version),0)::int AS v FROM plan_versions WHERE plan_code=$1`, [input.planCode]);
      const branchPrice = Math.round((input.annualPrice * (10000 - input.additionalBranchDiscountBp)) / 10000);
      const row = await one<{ id: string }>(
        db,
        `INSERT INTO plan_versions (plan_code, version, annual_price, additional_branch_discount_bp, additional_branch_price, application_fee, camera_annual_price, is_highlighted, effective_from, created_by, change_note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,coalesce($9::timestamptz, now()),$10,$11) RETURNING id`,
        [input.planCode, last.v + 1, input.annualPrice, input.additionalBranchDiscountBp, branchPrice, input.applicationFee, input.cameraAnnualPrice, input.isHighlighted, input.effectiveFrom ?? null, ctx.userId, input.changeNote],
      );
      await audit(db, ctx, { tenantId: null, action: 'os.pricing.version_created', entityType: 'plan_version', entityId: row.id, after: input });
      return { id: row.id, version: last.v + 1 };
    });
  }

  /** ربحية كل تاجر: الإيراد المحصّل (بعد الاسترداد) + العمولات − التكاليف المسجلة عليه − عمولة الشريك الذي أحاله. */
  async profitability() {
    return this.db.platform(async (db) => {
      const rows = await many<{ id: string; nameAr: string; revenue: number; commissions: number; costs: number; partnerCommissions: number }>(
        db,
        `SELECT t.id, t.name_ar AS "nameAr",
                coalesce((SELECT sum(p.amount - p.refunded_amount) FROM platform_payments p
                          WHERE p.tenant_id=t.id AND p.status IN ('PAID','PARTIALLY_REFUNDED','REFUNDED')),0)::bigint AS revenue,
                coalesce((SELECT sum(m.amount) FROM merchant_commissions m WHERE m.tenant_id=t.id),0)::bigint AS commissions,
                coalesce((SELECT sum(c.amount) FROM platform_costs c WHERE c.tenant_id=t.id),0)::bigint AS costs,
                coalesce((SELECT sum(pc.amount) FROM partner_commissions pc WHERE pc.tenant_id=t.id),0)::bigint AS "partnerCommissions"
         FROM tenants t WHERE NOT t.is_demo ORDER BY t.created_at DESC`,
      );
      const shared = await one<{ total: number }>(db, `SELECT coalesce(sum(amount),0)::bigint AS total FROM platform_costs WHERE tenant_id IS NULL`);
      return { merchants: rows.map((r) => ({ ...r, profit: r.revenue + r.commissions - r.costs - r.partnerCommissions })), sharedCosts: shared.total };
    });
  }

  async addCost(ctx: AuthContext, input: { tenantId?: string | null; category: string; amount: number; periodMonth: string; note?: string | null }) {
    return this.db.platform(async (db) => {
      const r = await one<{ id: string }>(
        db,
        `INSERT INTO platform_costs (tenant_id, category, amount, period_month, shared, note, created_by) VALUES ($1,$2,$3,date_trunc('month',$4::date),$5,$6,$7) RETURNING id`,
        [input.tenantId ?? null, input.category, input.amount, input.periodMonth, !input.tenantId, input.note ?? null, ctx.userId],
      );
      await audit(db, ctx, { tenantId: input.tenantId ?? null, action: 'os.cost.added', entityType: 'platform_cost', entityId: r.id, after: input });
      return r;
    });
  }

  async outbox() {
    return this.db.platform((db) =>
      many(
        db,
        `SELECT id, tenant_id AS "tenantId", channel, recipient, template, status, attempts, last_error AS "lastError", created_at AS "createdAt", sent_at AS "sentAt"
         FROM notification_outbox ORDER BY created_at DESC LIMIT 200`,
      ),
    );
  }

  async auditLog(q: { tenantId?: string; action?: string }) {
    return this.db.platform((db) =>
      many(
        db,
        `SELECT id, tenant_id AS "tenantId", actor_user_id AS "actorUserId", actor_type AS "actorType", action, entity_type AS "entityType", entity_id AS "entityId", after, created_at AS "createdAt"
         FROM audit_logs WHERE ($1::uuid IS NULL OR tenant_id=$1) AND ($2::text IS NULL OR action LIKE $2) ORDER BY id DESC LIMIT 300`,
        [q.tenantId ?? null, q.action ? `${q.action}%` : null],
      ),
    );
  }
}
