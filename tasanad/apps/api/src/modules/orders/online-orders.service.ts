import { Injectable } from '@nestjs/common';
import { canTransitionPayment, commissionForOrder, platformCommissionPosting, type CommissionPolicy, type PaymentMethod, type PaymentStatus } from '@tasanad/domain';
import { DbService, many, maybe, one, type Db } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';
import { audit, emitEvent } from '../../common/audit.js';
import { normalizeSaudiPhone, sha256Hex, stableStringify } from '../../common/crypto.js';
import { userOf, tenantOf, assertBranchAccess, type AuthContext } from '../../common/auth-context.js';
import { MockPaymentProvider, type ProviderWebhookEvent } from '../payments/mock-provider.js';
import { SettingsService } from '../settings/settings.service.js';
import { postJournal } from '../accounting/ledger.js';
import { redeemGiftCard } from '../gift-cards/gift-card-ledger.js';
import {
  bumpCustomerStats,
  consumptionAndCost,
  createKitchenTicket,
  deductStock,
  insertOrder,
  invoiceLinesFor,
  issueInvoice,
  loadBranch,
  loadTenantProfile,
  needsKitchen,
  postSale,
  priceLines,
  pricedFromOrder,
  totalsFor,
  upsertCustomer,
  type LineRequest,
} from './order-engine.js';

export interface OnlineOrderInput {
  id: string;
  branchId: string;
  fulfillment: 'TAKEAWAY' | 'CAR_PICKUP' | 'SCHEDULED_PICKUP';
  scheduledFor?: string | null;
  lines: LineRequest[];
  customer: { name: string; phone: string; marketingConsent?: boolean };
  carInfo?: { plate?: string; color?: string; model?: string } | null;
  notes?: string | null;
  /** GIFT_CARD = بطاقة الهدية تغطي الطلب كاملًا */
  paymentMethod: 'ONLINE_GATEWAY' | 'PAY_AT_PICKUP' | 'GIFT_CARD';
  /** بطاقة هدية تغطي كل الطلب أو جزءًا منه (والباقي بالطريقة المختارة) */
  giftCard?: { code: string; amount: number } | null;
}

/**
 * طلبات المتجر الإلكتروني (استلام من الفرع فقط — لا يوجد توصيل في تسنّد).
 * - الدفع الإلكتروني: الطلب "بانتظار الدفع" حتى يؤكد مزود الدفع، ثم يُعتمد ويُحتسب ١ ريال عمولة.
 * - الدفع عند الاستلام: الطلب مؤكد فورًا، ويُعتمد ماليًا عند التحصيل في الكاشير (بدون عمولة).
 */
@Injectable()
export class OnlineOrdersService {
  constructor(
    private readonly db: DbService,
    private readonly provider: MockPaymentProvider,
    private readonly settings: SettingsService,
  ) {}

  async resolveStore(slug: string): Promise<{ tenantId: string; status: string }> {
    const t = await this.db.platform((db) => maybe<{ id: string; status: string }>(db, `SELECT id, status FROM tenants WHERE slug=$1`, [slug]));
    if (!t) throw Errors.notFound('store');
    if (!['ACTIVE', 'GRACE'].includes(t.status)) throw Errors.conflict('STORE_CLOSED', 'المتجر غير متاح حاليًا', 'This store is not available right now');
    return { tenantId: t.id, status: t.status };
  }

  async createOrder(slug: string, input: OnlineOrderInput) {
    const { tenantId } = await this.resolveStore(slug);
    const phone = normalizeSaudiPhone(input.customer.phone);
    if (!phone) throw Errors.badRequest('INVALID_PHONE', 'رقم الجوال غير صحيح', 'Invalid phone number');
    if (input.fulfillment === 'CAR_PICKUP' && !input.carInfo?.plate && !input.carInfo?.color) {
      throw Errors.badRequest('CAR_INFO_REQUIRED', 'اكتب لون السيارة أو رقم اللوحة', 'Car details are required for car pickup');
    }
    if (input.fulfillment === 'SCHEDULED_PICKUP') {
      const at = input.scheduledFor ? new Date(input.scheduledFor) : null;
      if (!at || Number.isNaN(at.getTime()) || at.getTime() < Date.now() + 5 * 60_000 || at.getTime() > Date.now() + 7 * 86400_000) {
        throw Errors.badRequest('INVALID_SCHEDULE', 'وقت الاستلام غير صحيح', 'Invalid pickup time');
      }
    }
    const payloadHash = sha256Hex(stableStringify(input));
    const policy = await this.settings.get('commission.policy');
    return this.db.tenant(tenantId, async (db) => {
      await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 7))`, [input.id]);
      const prior = await maybe<{ payload_hash: string; result: Record<string, unknown> }>(db, `SELECT payload_hash, result FROM sync_operations WHERE tenant_id=$1 AND op_id=$2`, [tenantId, input.id]);
      if (prior) {
        if (prior.payload_hash !== payloadHash) throw Errors.conflict('IDEMPOTENCY_MISMATCH', 'رقم الطلب مستخدم', 'Order id already used');
        return { ...prior.result, replayed: true };
      }
      if (await maybe(db, `SELECT 1 FROM orders WHERE id=$1`, [input.id])) throw Errors.conflict('ORDER_EXISTS', 'رقم الطلب مستخدم', 'Order id already exists');
      const tenant = await loadTenantProfile(db, tenantId);
      const branch = await loadBranch(db, tenantId, input.branchId);
      const priced = await priceLines(db, tenantId, branch.id, input.lines.map((l) => ({ ...l, lineDiscount: 0 })));
      const totals = totalsFor(priced, tenant.tax, null);
      if (totals.total <= 0) throw Errors.badRequest('EMPTY_ORDER', 'الطلب بدون قيمة', 'Order has no value');
      const gift = input.giftCard ?? null;
      const giftAmount = gift?.amount ?? 0;
      if (input.paymentMethod === 'GIFT_CARD' ? giftAmount !== totals.total : giftAmount >= totals.total) {
        // السعر تغيّر بعد ما حسبت الصفحة المبلغ، أو المبلغ أكبر من الطلب: الصفحة تعيد الحساب
        throw Errors.badRequest('GIFT_CARD_AMOUNT', 'مبلغ بطاقة الهدية ما يطابق إجمالي الطلب، حدّث الصفحة', 'Gift card amount does not match the order total', { total: totals.total });
      }
      const remainder = totals.total - giftAmount;
      const customerId = await upsertCustomer(db, tenantId, { phone, name: input.customer.name, marketingConsent: input.customer.marketingConsent });
      const costs = await consumptionAndCost(db, tenantId, priced);
      const gateway = input.paymentMethod === 'ONLINE_GATEWAY';
      const giftOnly = input.paymentMethod === 'GIFT_CARD';
      // بالبطاقة كاملًا: يبدأ "بانتظار الدفع" ثم يُعتمد في نفس المعاملة فيصير مؤكدًا
      const status = gateway || giftOnly ? 'PENDING' : 'CONFIRMED';
      const ins = await insertOrder(db, {
        id: input.id,
        tenantId,
        branch,
        channel: 'ONLINE_STORE',
        fulfillment: input.fulfillment,
        status,
        paymentStatus: gift && !giftOnly ? 'PARTIALLY_PAID' : 'UNPAID',
        customerId,
        shiftId: null,
        cashierUserId: null,
        deviceId: null,
        priced,
        totals,
        costs,
        notes: input.notes ?? null,
        carInfo: input.carInfo ?? null,
        scheduledFor: input.scheduledFor ?? null,
        actorId: null,
      });
      let giftCard: { last4: string; balance: number; amount: number } | null = null;
      if (gift) {
        // الخصم فورًا (حجز): يمنع صرف نفس الرصيد مرتين. لو أُلغي الطلب قبل اكتمال دفعه يرجع المبلغ للبطاقة.
        const r = await redeemGiftCard(db, { tenantId, code: gift.code, amount: gift.amount, orderId: input.id, branchId: branch.id, userId: null });
        await db.query(
          `INSERT INTO order_payments (tenant_id, order_id, method, amount, status, captured_at, gift_card_id) VALUES ($1,$2,'GIFT_CARD',$3,'PAID',now(),$4)`,
          [tenantId, input.id, gift.amount, r.giftCardId],
        );
        giftCard = { last4: r.last4, balance: r.balanceAfter, amount: gift.amount };
      }
      let redirectUrl: string | null = null;
      let finalStatus: string = status;
      if (giftOnly) {
        await this.finalize(db, tenantId, input.id, null, policy);
        finalStatus = 'CONFIRMED';
      } else if (gateway) {
        const intent = this.provider.createIntent('order', input.id);
        redirectUrl = intent.redirectUrl;
        await db.query(`INSERT INTO order_payments (tenant_id, order_id, method, amount, status, provider, provider_ref) VALUES ($1,$2,'ONLINE_GATEWAY',$3,'PENDING','MOCK',$4)`, [tenantId, input.id, remainder, intent.providerRef]);
      } else {
        await db.query(`INSERT INTO order_payments (tenant_id, order_id, method, amount, status) VALUES ($1,$2,'PAY_AT_PICKUP',$3,'PENDING')`, [tenantId, input.id, remainder]);
        if (needsKitchen(tenant.businessTypeCode, input.fulfillment)) await createKitchenTicket(db, tenantId, branch.id, input.id, priced);
        await emitEvent(db, { tenantId, branchId: branch.id, topic: 'order.created', payload: { orderId: input.id, dailySeq: ins.dailySeq, status, channel: 'ONLINE_STORE' } });
      }
      const result = {
        orderId: input.id,
        orderNo: ins.orderNo,
        dailySeq: ins.dailySeq,
        status: finalStatus,
        total: totals.total,
        vat: totals.vat,
        amountDue: giftOnly ? 0 : remainder,
        giftCard,
        trackingToken: ins.trackingToken,
        paymentRedirectUrl: redirectUrl,
        testMode: gateway,
      };
      await db.query(`INSERT INTO sync_operations (tenant_id, op_id, kind, payload_hash, status, result) VALUES ($1,$2,'online.order',$3,'APPLIED',$4)`, [tenantId, input.id, payloadHash, JSON.stringify(result)]);
      return result;
    });
  }

  /** يطبق حدث دفع على طلب إلكتروني. آمن للتكرار. */
  async applyPaymentEvent(event: ProviderWebhookEvent): Promise<string> {
    const found = await this.db.platform((db) =>
      maybe<{ tenant_id: string; order_id: string }>(db, `SELECT tenant_id, order_id FROM order_payments WHERE provider='MOCK' AND provider_ref=$1`, [event.data.providerRef]),
    );
    if (!found) return 'UNKNOWN_REFERENCE';
    const policy = await this.settings.get('commission.policy');
    return this.db.tenant(found.tenant_id, async (db) => {
      const o = await one<{ id: string; status: string; payment_status: string }>(db, `SELECT id, status, payment_status FROM orders WHERE id=$1 FOR UPDATE`, [found.order_id]);
      const p = await one<{ id: string; amount: number; status: PaymentStatus }>(db, `SELECT id, amount, status FROM order_payments WHERE provider='MOCK' AND provider_ref=$1 FOR UPDATE`, [event.data.providerRef]);
      if (event.data.amount !== p.amount || event.data.currency !== 'SAR') {
        await audit(db, null, { tenantId: found.tenant_id, action: 'payment.amount_mismatch', entityType: 'order_payment', entityId: p.id, after: event.data });
        return 'AMOUNT_MISMATCH';
      }
      if (event.type === 'payment.failed') {
        if (!canTransitionPayment(p.status, 'FAILED')) return `IGNORED_${p.status}`;
        await db.query(`UPDATE order_payments SET status='FAILED' WHERE id=$1`, [p.id]);
        await db.query(`INSERT INTO order_events (tenant_id, order_id, type, data) VALUES ($1,$2,'PAYMENT_FAILED','{}')`, [found.tenant_id, o.id]);
        return 'MARKED_FAILED';
      }
      if (p.status === 'PAID') return 'ALREADY_PAID';
      if (!canTransitionPayment(p.status, 'PAID') || o.status === 'CANCELLED') {
        await audit(db, null, { tenantId: found.tenant_id, action: 'payment.paid_after_cancel', entityType: 'order_payment', entityId: p.id });
        return `REVIEW_REQUIRED_${o.status === 'CANCELLED' ? 'ORDER_CANCELLED' : p.status}`;
      }
      await db.query(`UPDATE order_payments SET status='PAID', captured_at=now() WHERE id=$1`, [p.id]);
      await this.finalize(db, found.tenant_id, o.id, null, policy);
      return 'PAID_APPLIED';
    });
  }

  /** تحصيل طلب "الدفع عند الاستلام" من الكاشير. */
  async collect(ctx: AuthContext, orderId: string, input: { method: 'CASH' | 'CARD_TERMINAL'; tendered?: number | null; reference?: string | null }) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    const policy = await this.settings.get('commission.policy');
    return this.db.tenant(tenantId, async (db) => {
      const o = await maybe<{ id: string; branch_id: string; status: string; payment_status: string; total: number }>(db, `SELECT id, branch_id, status, payment_status, total FROM orders WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, orderId]);
      if (!o) throw Errors.notFound('order');
      assertBranchAccess(ctx, o.branch_id);
      if (o.payment_status === 'PAID') return { orderId, alreadyPaid: true };
      if (o.status === 'CANCELLED') throw Errors.conflict('ORDER_CANCELLED', 'الطلب ملغي', 'Order is cancelled');
      const pending = await maybe<{ id: string; amount: number }>(db, `SELECT id, amount FROM order_payments WHERE order_id=$1 AND method='PAY_AT_PICKUP' AND status='PENDING' FOR UPDATE`, [orderId]);
      if (!pending) throw Errors.conflict('NOT_PAY_AT_PICKUP', 'هذا الطلب ليس دفع عند الاستلام', 'Order is not pay-at-pickup');
      const shift = await maybe<{ id: string }>(db, `SELECT id FROM cashier_shifts WHERE tenant_id=$1 AND branch_id=$2 AND opened_by=$3 AND status='OPEN'`, [tenantId, o.branch_id, userId]);
      if (!shift) throw Errors.conflict('SHIFT_REQUIRED', 'افتح الوردية أول', 'Open a shift first');
      // المستحق هو الباقي فقط (قد يكون جزء من الطلب مدفوعًا ببطاقة هدية)
      const due = pending.amount;
      if (input.method === 'CASH' && input.tendered != null && input.tendered < due) throw Errors.badRequest('TENDERED_TOO_LOW', 'المبلغ المستلم أقل من المطلوب', 'Tendered amount is less than due');
      await db.query(`UPDATE order_payments SET status='CANCELLED' WHERE id=$1`, [pending.id]);
      await db.query(
        `INSERT INTO order_payments (tenant_id, order_id, method, amount, tendered, change_due, status, reference, captured_at) VALUES ($1,$2,$3,$4,$5,$6,'PAID',$7,now())`,
        [tenantId, orderId, input.method, due, input.method === 'CASH' ? (input.tendered ?? due) : null, input.method === 'CASH' && input.tendered != null ? input.tendered - due : null, input.reference ?? null],
      );
      await db.query(`UPDATE orders SET shift_id=$2, cashier_user_id=$3 WHERE id=$1`, [orderId, shift.id, userId]);
      await this.finalize(db, tenantId, orderId, userId, policy);
      return { orderId, collected: true, amount: due, change: input.method === 'CASH' && input.tendered != null ? input.tendered - due : 0 };
    });
  }

  /**
   * الاعتماد المالي للطلب بعد اكتمال الدفع: المخزون، الفاتورة، القيود، العمولة، المطبخ.
   * كل خطوة لها مفتاح فريد في القاعدة، فلا تتكرر حتى لو استُدعيت مرتين.
   */
  private async finalize(db: Db, tenantId: string, orderId: string, userId: string | null, policy: CommissionPolicy) {
    const o = await one<{ id: string; branch_id: string; channel: 'ONLINE_STORE'; fulfillment: string; status: string; payment_status: string; total: number; vat: number; gross: number; discount: number; customer_id: string | null; business_date: string; order_no: string; daily_seq: number }>(
      db,
      `SELECT id, branch_id, channel, fulfillment, status, payment_status, total, vat, gross, discount, customer_id, business_date, order_no, daily_seq FROM orders WHERE id=$1`,
      [orderId],
    );
    if (o.payment_status === 'PAID') return;
    const payments = await many<{ method: PaymentMethod; amount: number; status: string }>(db, `SELECT method, amount, status FROM order_payments WHERE order_id=$1 AND status='PAID'`, [orderId]);
    const paid = payments.reduce((s, p) => s + p.amount, 0);
    if (paid !== o.total) {
      await db.query(`UPDATE orders SET payment_status='PARTIALLY_PAID' WHERE id=$1`, [orderId]);
      return;
    }
    const tenant = await loadTenantProfile(db, tenantId);
    const branch = await loadBranch(db, tenantId, o.branch_id);
    const { priced, stored } = await pricedFromOrder(db, tenantId, orderId);
    const costs = await consumptionAndCost(db, tenantId, priced);
    await deductStock(db, tenantId, branch.id, orderId, costs.total, costs.itemCosts, userId);
    const totalsLike = { lines: stored.map((s, i) => ({ lineId: priced[i]!.req.lineId, unitPrice: priced[i]!.unitPrice, modifiersTotal: s.modifiersTotal, quantity: priced[i]!.req.quantity, gross: s.gross, discount: s.discount, net: s.total, vat: s.vat, total: s.total, revenue: s.total - s.vat })), gross: o.gross, discount: o.discount, vat: o.vat, total: o.total, revenue: o.total - o.vat };
    const customer = o.customer_id ? await maybe<{ phone: string | null; name: string | null }>(db, `SELECT phone, name FROM customers WHERE id=$1`, [o.customer_id]) : null;
    await issueInvoice(db, { tenant, branch, orderId, lines: invoiceLinesFor(priced, totalsLike), subtotal: o.gross, discount: o.discount, vat: o.vat, total: o.total, buyer: customer });
    await postSale(db, { tenantId, branchId: branch.id, orderId, businessDate: o.business_date, total: o.total, vat: o.vat, payments: payments.map((p) => ({ method: p.method, amount: p.amount })), inventoryCost: costs.inventoryCost, userId, orderNo: o.order_no });

    const decision = commissionForOrder(o.channel, payments.map((p) => ({ method: p.method, amount: p.amount, captured: true })), policy);
    if (decision.amount > 0) {
      const c = await db.query(`INSERT INTO merchant_commissions (tenant_id, order_id, amount, reason) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id, order_id) DO NOTHING`, [tenantId, orderId, decision.amount, decision.reason]);
      if (c.rowCount) {
        await postJournal(db, { tenantId, branchId: branch.id, entryDate: o.business_date, sourceType: 'ORDER', sourceId: orderId, purpose: 'PLATFORM_COMMISSION', memo: 'عمولة تسنّد على الطلب الإلكتروني', lines: platformCommissionPosting(decision.amount), userId });
      }
    }
    const newStatus = o.status === 'PENDING' ? 'CONFIRMED' : o.status;
    await db.query(`UPDATE orders SET payment_status='PAID', status=$2, cost=$3, cost_complete=$4, confirmed_at = coalesce(confirmed_at, now()) WHERE id=$1`, [orderId, newStatus, costs.costComplete ? costs.cost : null, costs.costComplete]);
    await db.query(`INSERT INTO order_events (tenant_id, order_id, type, from_status, to_status, data) VALUES ($1,$2,'PAID',$3,$4,$5)`, [tenantId, orderId, o.status, newStatus, JSON.stringify({ commission: decision.amount })]);
    if (needsKitchen(tenant.businessTypeCode, o.fulfillment)) await createKitchenTicket(db, tenantId, branch.id, orderId, priced);
    await bumpCustomerStats(db, o.customer_id, o.total);
    await emitEvent(db, { tenantId, branchId: branch.id, topic: o.status === 'PENDING' ? 'order.created' : 'order.paid', payload: { orderId, dailySeq: o.daily_seq, status: newStatus, channel: o.channel } });
  }

  // ─────────────── التتبع العام ───────────────

  async track(token: string) {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw Errors.notFound('order');
    return this.db.platform(async (db) => {
      const o = await maybe<{ id: string; tenant_id: string } & Record<string, unknown>>(
        db,
        `SELECT o.id, o.tenant_id, o.daily_seq AS "dailySeq", o.order_no AS "orderNo", o.status, o.payment_status AS "paymentStatus", o.fulfillment, o.total, o.vat,
                o.created_at AS "createdAt", o.ready_at AS "readyAt", o.completed_at AS "completedAt", o.arrived_at AS "arrivedAt", o.scheduled_for AS "scheduledFor",
                b.name_ar AS "branchName", b.address AS "branchAddress", b.lat, b.lng, t.name_ar AS "storeName", t.slug, t.brand, t.show_powered_by AS "showPoweredBy"
         FROM orders o JOIN branches b ON b.id=o.branch_id JOIN tenants t ON t.id=o.tenant_id WHERE o.tracking_token=$1`,
        [token],
      );
      if (!o) throw Errors.notFound('order');
      const items = await many(db, `SELECT name_ar AS "nameAr", variant_name_ar AS "variantNameAr", quantity, total FROM order_items WHERE order_id=$1 ORDER BY line_no`, [o.id]);
      const { id: _id, tenant_id: _t, ...safe } = o;
      return { ...safe, items };
    });
  }

  /** العميل يعلن وصوله (استلام من السيارة). */
  async arrived(token: string, carInfo?: { plate?: string; color?: string; model?: string } | null) {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw Errors.notFound('order');
    const o = await this.db.platform((db) => maybe<{ id: string; tenant_id: string }>(db, `SELECT id, tenant_id FROM orders WHERE tracking_token=$1`, [token]));
    if (!o) throw Errors.notFound('order');
    return this.db.tenant(o.tenant_id, async (db) => {
      const r = await one<{ status: string; branch_id: string; arrived_at: Date | null; daily_seq: number }>(db, `SELECT status, branch_id, arrived_at, daily_seq FROM orders WHERE id=$1 FOR UPDATE`, [o.id]);
      if (['COMPLETED', 'CANCELLED'].includes(r.status)) throw Errors.conflict('ORDER_CLOSED', 'الطلب منتهي', 'Order is closed');
      if (!r.arrived_at) {
        await db.query(`UPDATE orders SET arrived_at=now(), car_info = coalesce($2::jsonb, car_info) WHERE id=$1`, [o.id, carInfo ? JSON.stringify(carInfo) : null]);
        await db.query(`INSERT INTO order_events (tenant_id, order_id, type, data) VALUES ($1,$2,'CUSTOMER_ARRIVED',$3)`, [o.tenant_id, o.id, JSON.stringify(carInfo ?? {})]);
        await emitEvent(db, { tenantId: o.tenant_id, branchId: r.branch_id, topic: 'order.arrived', payload: { orderId: o.id, dailySeq: r.daily_seq } });
      }
      return { arrived: true };
    });
  }
}
