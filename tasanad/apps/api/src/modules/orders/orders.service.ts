import { Injectable } from '@nestjs/common';
import {
  ACCOUNTS,
  allocateRefund,
  canTransitionOrder,
  effectiveDiscountBp,
  refundPosting,
  roundDiv,
  type OrderDiscountInput,
  type OrderStatus,
  type PaymentMethod,
} from '@tasanad/domain';
import { DbService, many, maybe, one, type Db } from '../../db/db.service.js';
import { AppError, Errors } from '../../common/errors.js';
import { audit, emitEvent } from '../../common/audit.js';
import { normalizeSaudiPhone, sha256Hex, stableStringify } from '../../common/crypto.js';
import { assertBranchAccess, hasPerm, tenantOf, userOf, type AuthContext } from '../../common/auth-context.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { postJournal, riyadhDate } from '../accounting/ledger.js';
import { creditGiftCard, redeemGiftCard, releaseGiftCardHolds } from '../gift-cards/gift-card-ledger.js';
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
  totalsFor,
  upsertCustomer,
  type LineRequest,
} from './order-engine.js';
import { searchPatterns } from '../../common/search.js';

export const POS_PAYMENT_METHODS = ['CASH', 'CARD_TERMINAL', 'BANK_TRANSFER', 'GIFT_CARD'] as const;

export interface SaleInput {
  id: string;
  branchId: string;
  shiftId?: string | null;
  fulfillment: 'TAKEAWAY' | 'DINE_IN' | 'CAR_PICKUP' | 'SERVICE';
  lines: LineRequest[];
  discount?: OrderDiscountInput | null;
  discountReason?: string | null;
  payments: { method: (typeof POS_PAYMENT_METHODS)[number]; amount: number; tendered?: number | null; reference?: string | null; giftCardCode?: string | null }[];
  customer?: { phone?: string | null; name?: string | null; marketingConsent?: boolean } | null;
  notes?: string | null;
  carInfo?: { plate?: string; color?: string; model?: string } | null;
  clientCreatedAt?: string | null;
}

export interface RefundInput {
  id: string;
  items: { orderItemId: string; quantity: number }[];
  reason: string;
  restock: boolean;
  method?: PaymentMethod | null;
}

const MAX_OFFLINE_AGE_MS = 30 * 24 * 3600_000;

@Injectable()
export class OrdersService {
  constructor(
    private readonly db: DbService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * تسجيل بيع من الكاشير. معاملة واحدة: الطلب، الدفعات، المخزون، الفاتورة، القيود، المطبخ.
   * معرف الطلب يولّده الجهاز؛ إعادة الإرسال بنفس المعرف ونفس المحتوى ترجع نفس النتيجة دون تكرار.
   */
  async createSale(ctx: AuthContext, input: SaleInput, opts: { offline?: boolean } = {}) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    assertBranchAccess(ctx, input.branchId);
    const payloadHash = sha256Hex(stableStringify(input));
    const clientCreatedAt = input.clientCreatedAt ? new Date(input.clientCreatedAt) : null;
    if (clientCreatedAt) {
      const age = Date.now() - clientCreatedAt.getTime();
      if (Number.isNaN(age) || age < -5 * 60_000 || age > MAX_OFFLINE_AGE_MS) {
        throw Errors.badRequest('INVALID_CLIENT_TIME', 'وقت الجهاز غير منطقي، راجع ساعة الجهاز', 'Device time is out of range');
      }
    }
    return this.db.tenant(tenantId, async (db) => {
      await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 7))`, [input.id]);
      const prior = await maybe<{ payload_hash: string; result: Record<string, unknown>; status: string }>(
        db,
        `SELECT payload_hash, result, status FROM sync_operations WHERE tenant_id=$1 AND op_id=$2`,
        [tenantId, input.id],
      );
      if (prior) {
        if (prior.payload_hash !== payloadHash) {
          throw Errors.conflict('IDEMPOTENCY_MISMATCH', 'نفس رقم العملية استُخدم لطلب مختلف', 'This operation id was used with different content');
        }
        if (prior.status === 'REJECTED') throw new AppError(409, 'OPERATION_REJECTED', 'هذي العملية مرفوضة مسبقًا', 'Operation was rejected earlier', prior.result);
        return { ...prior.result, replayed: true };
      }
      if (await maybe(db, `SELECT 1 FROM orders WHERE id=$1`, [input.id])) {
        throw Errors.conflict('ORDER_EXISTS', 'رقم الطلب مستخدم', 'Order id already exists');
      }

      const tenant = await loadTenantProfile(db, tenantId);
      const branch = await loadBranch(db, tenantId, input.branchId);
      const shiftId = await this.resolveShift(db, tenantId, branch.id, userId, input.shiftId ?? null, !!opts.offline);
      const priced = await priceLines(db, tenantId, branch.id, input.lines);
      const totals = totalsFor(priced, tenant.tax, input.discount ?? null);

      if (totals.discount > 0) {
        if (!hasPerm(ctx, 'pos.discount')) throw Errors.forbidden('pos.discount');
        const bp = effectiveDiscountBp(totals);
        const max = ctx.membership?.maxDiscountBp ?? 0;
        if (bp > max) {
          throw new AppError(403, 'DISCOUNT_LIMIT', `أقصى خصم مسموح لك ${max / 100}٪`, `Your maximum discount is ${max / 100}%`, { maxBp: max, requestedBp: bp });
        }
        if (!(input.discountReason ?? input.discount?.reason)?.trim()) {
          throw Errors.badRequest('DISCOUNT_REASON_REQUIRED', 'اكتب سبب الخصم', 'A discount reason is required');
        }
      }

      const paid = input.payments.reduce((s, p) => s + p.amount, 0);
      if (paid !== totals.total) {
        throw Errors.badRequest('PAYMENT_MISMATCH', 'مجموع الدفعات لا يساوي إجمالي الطلب', 'Payments must equal the order total', { total: totals.total, paid });
      }
      let change = 0;
      const giftPayments = input.payments.filter((p) => p.method === 'GIFT_CARD');
      if (giftPayments.length > 1) throw Errors.badRequest('ONE_GIFT_CARD', 'بطاقة هدية وحدة لكل طلب', 'Only one gift card per order');
      if (giftPayments.length && opts.offline) {
        // الرصيد لا يُتحقق منه بدون اتصال؛ الكاشير يمنع هذا أصلًا
        throw Errors.conflict('GIFT_CARD_ONLINE_ONLY', 'الدفع ببطاقة الهدية يحتاج اتصال بالإنترنت', 'Gift card payments need a connection');
      }
      for (const p of input.payments) {
        if (!(POS_PAYMENT_METHODS as readonly string[]).includes(p.method)) {
          throw Errors.badRequest('PAYMENT_METHOD_UNSUPPORTED', 'طريقة الدفع غير متاحة في الكاشير', 'Payment method not available at POS');
        }
        if (p.method === 'GIFT_CARD' && !p.giftCardCode) throw Errors.badRequest('INVALID_GIFT_CODE', 'اكتب رمز بطاقة الهدية', 'Gift card code is required');
        if (p.method === 'CASH' && p.tendered != null) {
          if (p.tendered < p.amount) throw Errors.badRequest('TENDERED_TOO_LOW', 'المبلغ المستلم أقل من المطلوب', 'Tendered amount is less than due');
          change += p.tendered - p.amount;
        }
      }

      const phone = input.customer?.phone ? normalizeSaudiPhone(input.customer.phone) : null;
      if (input.customer?.phone && !phone) throw Errors.badRequest('INVALID_PHONE', 'رقم الجوال غير صحيح', 'Invalid phone number');
      const customerId = await upsertCustomer(db, tenantId, { phone, name: input.customer?.name ?? null, marketingConsent: input.customer?.marketingConsent });
      const costs = await consumptionAndCost(db, tenantId, priced);
      const kitchen = needsKitchen(tenant.businessTypeCode, input.fulfillment);
      const status: OrderStatus = kitchen ? 'CONFIRMED' : 'COMPLETED';

      const ins = await insertOrder(db, {
        id: input.id,
        tenantId,
        branch,
        channel: 'POS',
        fulfillment: input.fulfillment,
        status,
        paymentStatus: 'PAID',
        customerId,
        shiftId,
        cashierUserId: userId,
        deviceId: ctx.device?.id ?? null,
        priced,
        totals,
        costs,
        discountReason: totals.discount > 0 ? (input.discountReason ?? input.discount?.reason ?? null) : null,
        notes: input.notes ?? null,
        carInfo: input.carInfo ?? null,
        createdOffline: !!opts.offline,
        clientCreatedAt,
        actorId: userId,
      });
      let giftCard: { last4: string; balance: number } | null = null;
      for (const p of input.payments) {
        let giftCardId: string | null = null;
        if (p.method === 'GIFT_CARD') {
          // تحديث مشروط واحد: إن لم يكف الرصيد يُرفض البيع كاملًا ولا يُخصم شيء
          const r = await redeemGiftCard(db, { tenantId, code: p.giftCardCode!, amount: p.amount, orderId: input.id, branchId: branch.id, userId });
          giftCardId = r.giftCardId;
          giftCard = { last4: r.last4, balance: r.balanceAfter };
        }
        await db.query(
          `INSERT INTO order_payments (tenant_id, order_id, method, amount, tendered, change_due, status, reference, captured_at, gift_card_id) VALUES ($1,$2,$3,$4,$5,$6,'PAID',$7,now(),$8)`,
          [tenantId, input.id, p.method, p.amount, p.method === 'CASH' ? (p.tendered ?? p.amount) : null, p.method === 'CASH' && p.tendered != null ? p.tendered - p.amount : null, p.reference ?? null, giftCardId],
        );
      }
      await deductStock(db, tenantId, branch.id, input.id, costs.total, costs.itemCosts, userId);
      const invoice = await issueInvoice(db, {
        tenant,
        branch,
        orderId: input.id,
        lines: invoiceLinesFor(priced, totals),
        subtotal: totals.gross,
        discount: totals.discount,
        vat: totals.vat,
        total: totals.total,
        buyer: customerId ? { phone } : null,
      });
      await postSale(db, {
        tenantId,
        branchId: branch.id,
        orderId: input.id,
        businessDate: ins.businessDate,
        total: totals.total,
        vat: totals.vat,
        payments: input.payments.map((p) => ({ method: p.method, amount: p.amount })),
        inventoryCost: costs.inventoryCost,
        userId,
        orderNo: ins.orderNo,
      });
      if (kitchen) await createKitchenTicket(db, tenantId, branch.id, input.id, priced);
      await bumpCustomerStats(db, customerId, totals.total);
      await emitEvent(db, { tenantId, branchId: branch.id, topic: 'order.created', payload: { orderId: input.id, dailySeq: ins.dailySeq, status, channel: 'POS' } });
      if (totals.discount > 0) {
        await audit(db, ctx, { tenantId, action: 'order.discount', entityType: 'order', entityId: input.id, after: { discount: totals.discount, bp: effectiveDiscountBp(totals), reason: input.discountReason ?? input.discount?.reason } });
      }
      const result = {
        orderId: input.id,
        orderNo: ins.orderNo,
        dailySeq: ins.dailySeq,
        businessDate: ins.businessDate,
        status,
        gross: totals.gross,
        discount: totals.discount,
        vat: totals.vat,
        total: totals.total,
        change,
        trackingToken: ins.trackingToken,
        invoice: { id: invoice.id, invoiceNo: invoice.invoiceNo, kind: invoice.kind, qrTlv: invoice.qrTlv },
        giftCard,
      };
      await db.query(
        `INSERT INTO sync_operations (tenant_id, op_id, kind, device_id, user_id, payload_hash, status, result) VALUES ($1,$2,'order.create',$3,$4,$5,'APPLIED',$6)`,
        [tenantId, input.id, ctx.device?.id ?? null, userId, payloadHash, JSON.stringify(result)],
      );
      return result;
    });
  }

  private async resolveShift(db: Db, tenantId: string, branchId: string, userId: string, shiftId: string | null, offline: boolean): Promise<string> {
    if (shiftId) {
      const s = await maybe<{ id: string; status: string; branch_id: string }>(db, `SELECT id, status, branch_id FROM cashier_shifts WHERE tenant_id=$1 AND id=$2`, [tenantId, shiftId]);
      if (!s || s.branch_id !== branchId) throw Errors.badRequest('INVALID_SHIFT', 'الوردية غير صحيحة', 'Invalid shift');
      // البيع دون اتصال قد يصل بعد إقفال الوردية؛ يُقبل لأنه حدث فعلًا وهي مفتوحة
      if (s.status !== 'OPEN' && !offline) throw Errors.conflict('SHIFT_CLOSED', 'الوردية مقفلة، افتح وردية جديدة', 'Shift is closed');
      return s.id;
    }
    const s = await maybe<{ id: string }>(db, `SELECT id FROM cashier_shifts WHERE tenant_id=$1 AND branch_id=$2 AND opened_by=$3 AND status='OPEN'`, [tenantId, branchId, userId]);
    if (!s) throw Errors.conflict('SHIFT_REQUIRED', 'افتح الوردية أول عشان تبدأ البيع', 'Open a shift before selling');
    return s.id;
  }

  // ─────────────── الاستعلام ───────────────

  async list(ctx: AuthContext, q: { branchId?: string; status?: string; from?: string; to?: string; search?: string; page: number; pageSize: number }) {
    const tenantId = tenantOf(ctx);
    if (q.branchId) assertBranchAccess(ctx, q.branchId);
    return this.db.tenant(tenantId, async (db) => {
      const { text, phone } = searchPatterns(q.search);
      const params = [tenantId, q.branchId ?? null, q.status ?? null, q.from ?? null, q.to ?? null, text, ctx.membership?.branchIds ?? null, phone];
      const where = `o.tenant_id=$1 AND ($2::uuid IS NULL OR o.branch_id=$2) AND ($3::text IS NULL OR o.status=$3)
        AND ($4::date IS NULL OR o.business_date >= $4) AND ($5::date IS NULL OR o.business_date <= $5)
        AND ($6::text IS NULL OR o.order_no ILIKE $6 OR c.phone ILIKE $6 OR c.name ILIKE $6 OR ($8::text IS NOT NULL AND c.phone LIKE $8))
        AND ($7::uuid[] IS NULL OR o.branch_id = ANY($7::uuid[]))`;
      const rows = await many(
        db,
        `SELECT o.id, o.order_no AS "orderNo", o.daily_seq AS "dailySeq", o.business_date AS "businessDate", o.channel, o.fulfillment, o.status,
                o.payment_status AS "paymentStatus", o.total, o.refunded_total AS "refundedTotal", o.created_at AS "createdAt", o.created_offline AS "createdOffline",
                b.name_ar AS "branchName", c.name AS "customerName", c.phone AS "customerPhone"
         FROM orders o JOIN branches b ON b.id=o.branch_id LEFT JOIN customers c ON c.id=o.customer_id
         WHERE ${where} ORDER BY o.created_at DESC LIMIT $9 OFFSET $10`,
        [...params, q.pageSize, (q.page - 1) * q.pageSize],
      );
      const count = await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM orders o LEFT JOIN customers c ON c.id=o.customer_id WHERE ${where}`, params);
      return { items: rows, total: count.n, page: q.page, pageSize: q.pageSize };
    });
  }

  async get(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const o = await this.detail(db, tenantId, id);
      assertBranchAccess(ctx, o.branchId);
      return o;
    });
  }

  async detail(db: Db, tenantId: string, id: string) {
    const o = await maybe<Record<string, unknown> & { branchId: string; id: string }>(
      db,
      `SELECT o.id, o.order_no AS "orderNo", o.daily_seq AS "dailySeq", o.business_date AS "businessDate", o.branch_id AS "branchId", b.name_ar AS "branchName",
              o.channel, o.fulfillment, o.status, o.payment_status AS "paymentStatus", o.gross, o.discount, o.vat, o.total, o.revenue, o.cost, o.cost_complete AS "costComplete",
              o.refunded_total AS "refundedTotal", o.discount_reason AS "discountReason", o.notes, o.car_info AS "carInfo", o.arrived_at AS "arrivedAt",
              o.created_at AS "createdAt", o.confirmed_at AS "confirmedAt", o.ready_at AS "readyAt", o.completed_at AS "completedAt", o.cancelled_at AS "cancelledAt",
              o.tracking_token AS "trackingToken", o.created_offline AS "createdOffline", u.full_name AS "cashierName",
              c.id AS "customerId", c.name AS "customerName", c.phone AS "customerPhone"
       FROM orders o JOIN branches b ON b.id=o.branch_id LEFT JOIN users u ON u.id=o.cashier_user_id LEFT JOIN customers c ON c.id=o.customer_id
       WHERE o.tenant_id=$1 AND o.id=$2`,
      [tenantId, id],
    );
    if (!o) throw Errors.notFound('order');
    const items = await many(
      db,
      `SELECT i.id, i.line_no AS "lineNo", i.product_id AS "productId", i.name_ar AS "nameAr", i.name_en AS "nameEn", i.variant_name_ar AS "variantNameAr",
              i.quantity, i.unit_price AS "unitPrice", i.modifiers_total AS "modifiersTotal", i.gross, i.discount, i.vat, i.total, i.cost, i.refunded_qty AS "refundedQty", i.notes,
              coalesce((SELECT json_agg(json_build_object('nameAr', m.name_ar, 'priceDelta', m.price_delta)) FROM order_item_modifiers m WHERE m.order_item_id=i.id), '[]') AS modifiers
       FROM order_items i WHERE i.order_id=$1 ORDER BY i.line_no`,
      [id],
    );
    const payments = await many(
      db,
      `SELECT p.id, p.method, p.amount, p.tendered, p.change_due AS "changeDue", p.status, p.reference, p.captured_at AS "capturedAt", g.code_last4 AS "giftCardLast4"
       FROM order_payments p LEFT JOIN gift_cards g ON g.id=p.gift_card_id WHERE p.order_id=$1 ORDER BY p.created_at`,
      [id],
    );
    const invoices = await many(
      db,
      `SELECT id, kind, invoice_no AS "invoiceNo", qr_tlv AS "qrTlv", subtotal, discount, vat, total, zatca_status AS "zatcaStatus", issued_at AS "issuedAt", seller FROM invoices WHERE order_id=$1 ORDER BY counter`,
      [id],
    );
    const refunds = await many(
      db,
      `SELECT id, amount, vat, method, gift_card_amount AS "giftCardAmount", reason, items, restock, created_at AS "createdAt" FROM order_refunds WHERE order_id=$1 ORDER BY created_at`,
      [id],
    );
    const events = await many(db, `SELECT type, from_status AS "fromStatus", to_status AS "toStatus", data, created_at AS "createdAt" FROM order_events WHERE order_id=$1 ORDER BY id`, [id]);
    return { ...o, items, payments, invoices, refunds, events };
  }

  // ─────────────── المرتجعات ───────────────

  async refund(ctx: AuthContext, orderId: string, input: RefundInput) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const existing = await maybe<{ order_id: string }>(db, `SELECT order_id FROM order_refunds WHERE tenant_id=$1 AND id=$2`, [tenantId, input.id]);
      if (existing) {
        if (existing.order_id !== orderId) throw Errors.conflict('IDEMPOTENCY_MISMATCH', 'رقم العملية مستخدم لطلب آخر', 'Refund id used for another order');
        return this.detail(db, tenantId, orderId);
      }
      const o = await maybe<{ id: string; branch_id: string; status: string; payment_status: string; total: number; refunded_total: number; business_date: string; order_no: string }>(
        db,
        `SELECT id, branch_id, status, payment_status, total, refunded_total, business_date, order_no FROM orders WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenantId, orderId],
      );
      if (!o) throw Errors.notFound('order');
      assertBranchAccess(ctx, o.branch_id);
      if (!['PAID', 'PARTIALLY_REFUNDED'].includes(o.payment_status)) {
        throw Errors.conflict('NOT_REFUNDABLE', 'الطلب غير مدفوع أو مسترجع بالكامل', 'Order is not refundable');
      }
      const payments = await many<{ method: PaymentMethod; amount: number; gift_card_id: string | null }>(
        db,
        `SELECT method, amount, gift_card_id FROM order_payments WHERE order_id=$1 AND status IN ('PAID','PARTIALLY_REFUNDED')`,
        [orderId],
      );
      const method = input.method ?? payments.slice().sort((a, b) => b.amount - a.amount)[0]?.method;
      if (!method || !payments.some((p) => p.method === method)) {
        throw Errors.badRequest('INVALID_REFUND_METHOD', 'طريقة الاسترجاع لازم تكون نفس طريقة الدفع', 'Refund method must match a payment method');
      }
      const giftPayment = payments.find((p) => p.method === 'GIFT_CARD') ?? null;
      const giftRefunded = (await one<{ v: number }>(db, `SELECT coalesce(sum(gift_card_amount),0)::bigint AS v FROM order_refunds WHERE order_id=$1`, [orderId])).v;
      let shiftId: string | null = null;
      if (method === 'CASH') {
        const s = await maybe<{ id: string }>(db, `SELECT id FROM cashier_shifts WHERE tenant_id=$1 AND branch_id=$2 AND opened_by=$3 AND status='OPEN'`, [tenantId, o.branch_id, userId]);
        if (!s) throw Errors.conflict('SHIFT_REQUIRED', 'الاسترجاع النقدي يحتاج وردية مفتوحة', 'Cash refunds need an open shift');
        shiftId = s.id;
      }

      let amount = 0;
      let vat = 0;
      const refundedLines: { orderItemId: string; nameAr: string; quantity: number; amount: number; vat: number; productId: string }[] = [];
      const seen = new Set<string>();
      for (const it of input.items) {
        if (seen.has(it.orderItemId)) throw Errors.badRequest('DUPLICATE_LINE', 'تكرار في الأصناف', 'Duplicate item');
        seen.add(it.orderItemId);
        const line = await maybe<{ id: string; product_id: string; name_ar: string; quantity: number; refunded_qty: number; total: number; vat: number }>(
          db,
          `SELECT id, product_id, name_ar, quantity, refunded_qty, total, vat FROM order_items WHERE order_id=$1 AND id=$2 FOR UPDATE`,
          [orderId, it.orderItemId],
        );
        if (!line) throw Errors.badRequest('INVALID_ITEM', 'صنف غير موجود في الطلب', 'Item not in order');
        const remaining = Math.round((line.quantity - line.refunded_qty) * 1000) / 1000;
        if (!(it.quantity > 0) || it.quantity > remaining + 1e-9) {
          throw Errors.badRequest('REFUND_QTY', 'الكمية أكبر من المتبقي', 'Quantity exceeds refundable quantity', { remaining });
        }
        // تقريب تراكمي: مجموع المرتجعات الجزئية يساوي إجمالي السطر بالضبط
        const milliQ = Math.round(line.quantity * 1000);
        const before = Math.round(line.refunded_qty * 1000);
        const after = before + Math.round(it.quantity * 1000);
        const lineAmount = roundDiv(line.total * after, milliQ) - roundDiv(line.total * before, milliQ);
        const lineVat = roundDiv(line.vat * after, milliQ) - roundDiv(line.vat * before, milliQ);
        amount += lineAmount;
        vat += lineVat;
        refundedLines.push({ orderItemId: line.id, nameAr: line.name_ar, quantity: it.quantity, amount: lineAmount, vat: lineVat, productId: line.product_id });
        await db.query(`UPDATE order_items SET refunded_qty = refunded_qty + $2 WHERE id=$1`, [line.id, it.quantity]);
      }
      if (amount <= 0) throw Errors.badRequest('REFUND_ZERO', 'مبلغ الاسترجاع صفر', 'Refund amount is zero');
      if (o.refunded_total + amount > o.total) throw Errors.conflict('REFUND_EXCEEDS', 'المبلغ يتجاوز إجمالي الطلب', 'Refund exceeds order total');
      // المدفوع ببطاقة الهدية يرجع لها، ولا يتحول نقدًا أبدًا
      const split = allocateRefund({ amount, method, orderTotal: o.total, refundedTotal: o.refunded_total, giftPaid: giftPayment?.amount ?? 0, giftRefunded });
      if ('error' in split) {
        throw Errors.conflict('REFUND_EXCEEDS_METHOD', 'المبلغ أكبر من المتبقي في بطاقة الهدية لهذا الطلب، اختر طريقة ثانية', 'Refund exceeds the gift card part of this order', {
          method,
          available: split.available,
        });
      }
      await db.query(
        `INSERT INTO order_refunds (id, tenant_id, order_id, amount, vat, method, reason, items, restock, created_by, shift_id, gift_card_amount) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [input.id, tenantId, orderId, amount, vat, method, input.reason, JSON.stringify(refundedLines), input.restock, userId, shiftId, split.giftCardAmount],
      );
      // ترتيب الأقفال مثل البيع (البطاقة ← المخزون ← عداد الفواتير ← القيود) لتفادي التعارض بين العمليات المتزامنة
      let giftCard: { last4: string; balance: number; amount: number } | null = null;
      if (split.giftCardAmount > 0) {
        const r = await creditGiftCard(db, { tenantId, giftCardId: giftPayment!.gift_card_id!, amount: split.giftCardAmount, kind: 'REFUND', orderId, refundId: input.id, branchId: o.branch_id, userId, key: `refund:${input.id}` });
        giftCard = { last4: r.last4, balance: r.balanceAfter, amount: split.giftCardAmount };
      }
      const restockCost = input.restock ? await this.restock(db, tenantId, o.branch_id, input.id, refundedLines, userId) : 0;

      const tenant = await loadTenantProfile(db, tenantId);
      const branch = await loadBranch(db, tenantId, o.branch_id);
      const original = await maybe<{ id: string }>(db, `SELECT id FROM invoices WHERE order_id=$1 AND kind IN ('SIMPLIFIED','STANDARD','RECEIPT')`, [orderId]);
      const creditNote = await issueInvoice(db, {
        tenant,
        branch,
        orderId,
        kind: 'CREDIT_NOTE',
        relatedInvoiceId: original?.id ?? null,
        lines: refundedLines.map((l) => ({ nameAr: l.nameAr, quantity: l.quantity, unitPrice: Math.round(l.amount / l.quantity), discount: 0, vat: l.vat, total: l.amount })),
        subtotal: amount,
        discount: 0,
        vat,
        total: amount,
      });
      await db.query(`UPDATE order_refunds SET credit_note_id=$2 WHERE id=$1`, [input.id, creditNote.id]);
      const newRefunded = o.refunded_total + amount;
      const payStatus = newRefunded >= o.total ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
      await db.query(`UPDATE orders SET refunded_total=$2, payment_status=$3 WHERE id=$1`, [orderId, newRefunded, payStatus]);
      await db.query(`INSERT INTO order_events (tenant_id, order_id, type, actor_id, data) VALUES ($1,$2,'REFUNDED',$3,$4)`, [tenantId, orderId, userId, JSON.stringify({ refundId: input.id, amount, method })]);
      await postJournal(db, {
        tenantId,
        branchId: o.branch_id,
        entryDate: riyadhDate(),
        sourceType: 'REFUND',
        sourceId: input.id,
        purpose: 'REFUND',
        memo: `مرتجع ${o.order_no}: ${input.reason}`,
        lines: refundPosting({ amount, vat, method, giftCardAmount: split.giftCardAmount }),
        userId,
      });
      if (restockCost > 0) {
        await postJournal(db, {
          tenantId,
          branchId: o.branch_id,
          entryDate: riyadhDate(),
          sourceType: 'REFUND',
          sourceId: input.id,
          purpose: 'RESTOCK',
          lines: [
            { accountCode: ACCOUNTS.INVENTORY, debit: restockCost, credit: 0 },
            { accountCode: ACCOUNTS.COGS, debit: 0, credit: restockCost },
          ],
          userId,
        });
      }
      await audit(db, ctx, { tenantId, action: 'order.refund', entityType: 'order', entityId: orderId, after: { refundId: input.id, amount, method, reason: input.reason } });
      await emitEvent(db, { tenantId, branchId: o.branch_id, topic: 'order.refunded', payload: { orderId } });
      const detail = await this.detail(db, tenantId, orderId);
      const refundedTo = [
        ...(split.otherAmount > 0 ? [{ method, amount: split.otherAmount }] : []),
        ...(split.giftCardAmount > 0 ? [{ method: 'GIFT_CARD' as const, amount: split.giftCardAmount }] : []),
      ];
      return { ...detail, gatewayRefundRequired: method === 'ONLINE_GATEWAY' && split.otherAmount > 0, giftCard, refundedTo };
    });
  }

  /** إرجاع المنتجات المخزنية فقط (المحضّرة بوصفة لا تعود للمخزون). يرجع تكلفة المُرجع لقيده. */
  private async restock(db: Db, tenantId: string, branchId: string, refundId: string, lines: { productId: string; quantity: number }[], userId: string): Promise<number> {
    const wh = await one<{ id: string }>(db, `SELECT id FROM warehouses WHERE tenant_id=$1 AND branch_id=$2 AND is_default`, [tenantId, branchId]);
    let cost = 0;
    for (const l of lines) {
      const p = await maybe<{ kind: string; inventory_item_id: string | null; sold_by_weight: boolean; unit: string | null; cost_per_unit: number | null }>(
        db,
        `SELECT p.kind, p.inventory_item_id, p.sold_by_weight, ii.unit, ii.cost_per_unit FROM products p LEFT JOIN inventory_items ii ON ii.id=p.inventory_item_id WHERE p.id=$1`,
        [l.productId],
      );
      if (!p || p.kind !== 'STOCKED' || !p.inventory_item_id) continue;
      const qty = p.sold_by_weight && (p.unit === 'g' || p.unit === 'ml') ? l.quantity * 1000 : l.quantity;
      const r = await db.query(
        `INSERT INTO stock_movements (tenant_id, warehouse_id, item_id, quantity, kind, unit_cost, source_type, source_id, idempotency_key, created_by)
         VALUES ($1,$2,$3,$4,'REFUND_RETURN',$5,'REFUND',$6,$7,$8) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`,
        [tenantId, wh.id, p.inventory_item_id, qty, p.cost_per_unit, refundId, `refund:${refundId}:${p.inventory_item_id}`, userId],
      );
      if (r.rowCount && p.cost_per_unit != null) cost += Math.round(qty * p.cost_per_unit);
    }
    return cost;
  }

  // ─────────────── الحالات ───────────────

  async setStatus(ctx: AuthContext, orderId: string, to: OrderStatus, reason?: string | null) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const r = await this.transition(db, ctx, tenantId, orderId, to, reason ?? null);
      return r;
    });
  }

  async transition(db: Db, ctx: AuthContext | null, tenantId: string, orderId: string, to: OrderStatus, reason: string | null) {
    const o = await maybe<{ id: string; branch_id: string; status: OrderStatus; payment_status: string; customer_id: string | null; daily_seq: number; tracking_token: string }>(
      db,
      `SELECT id, branch_id, status, payment_status, customer_id, daily_seq, tracking_token FROM orders WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
      [tenantId, orderId],
    );
    if (!o) throw Errors.notFound('order');
    if (ctx) assertBranchAccess(ctx, o.branch_id);
    if (o.status === to) return { orderId, status: to, unchanged: true };
    if (!canTransitionOrder(o.status, to)) {
      throw Errors.conflict('INVALID_TRANSITION', 'ما يصير تغيير حالة الطلب بهالشكل', `Cannot move order from ${o.status} to ${to}`);
    }
    if (to === 'CANCELLED') {
      // المدفوع جزئيًا ببطاقة هدية فقط (طلب إلكتروني لم يكتمل دفعه) يُلغى ويرجع المبلغ للبطاقة
      const onlyGiftHolds =
        o.payment_status === 'PARTIALLY_PAID' &&
        !(await maybe(db, `SELECT 1 FROM order_payments WHERE order_id=$1 AND status='PAID' AND method <> 'GIFT_CARD'`, [orderId]));
      if (o.payment_status !== 'UNPAID' && !onlyGiftHolds) throw Errors.conflict('PAID_ORDER', 'الطلب مدفوع: استخدم الاسترجاع بدل الإلغاء', 'Order is paid; use a refund instead');
      if (!reason?.trim()) throw Errors.badRequest('REASON_REQUIRED', 'اكتب سبب الإلغاء', 'A reason is required');
    }
    if (to === 'COMPLETED' && o.payment_status === 'UNPAID') {
      throw Errors.conflict('UNPAID_ORDER', 'الطلب ما انْدفع، سجّل الدفع أول', 'Record the payment before completing');
    }
    const stamp: Partial<Record<OrderStatus, string>> = { CONFIRMED: 'confirmed_at', READY: 'ready_at', COMPLETED: 'completed_at', CANCELLED: 'cancelled_at' };
    await db.query(
      `UPDATE orders SET status=$2 ${stamp[to] ? `, ${stamp[to]}=now()` : ''} ${to === 'CANCELLED' ? ', cancel_reason=$3' : ''} WHERE id=$1`,
      to === 'CANCELLED' ? [orderId, to, reason] : [orderId, to],
    );
    await db.query(`INSERT INTO order_events (tenant_id, order_id, type, from_status, to_status, actor_id, data) VALUES ($1,$2,'STATUS',$3,$4,$5,$6)`, [
      tenantId,
      orderId,
      o.status,
      to,
      ctx?.userId ?? null,
      JSON.stringify(reason ? { reason } : {}),
    ]);
    if (to === 'CANCELLED') {
      await db.query(`UPDATE order_payments SET status='CANCELLED' WHERE order_id=$1 AND status IN ('PENDING','PROCESSING','REQUIRES_ACTION')`, [orderId]);
      await releaseGiftCardHolds(db, tenantId, orderId, ctx?.userId ?? null);
    }
    // مزامنة تذكرة المطبخ
    const ticketStatus: Partial<Record<OrderStatus, string>> = { PREPARING: 'PREPARING', READY: 'READY', COMPLETED: 'SERVED', CANCELLED: 'CANCELLED' };
    if (ticketStatus[to]) {
      await db.query(
        `UPDATE kitchen_tickets SET status=$2,
           started_at = CASE WHEN $2='PREPARING' THEN coalesce(started_at, now()) ELSE started_at END,
           ready_at = CASE WHEN $2='READY' THEN coalesce(ready_at, now()) ELSE ready_at END,
           served_at = CASE WHEN $2='SERVED' THEN coalesce(served_at, now()) ELSE served_at END
         WHERE order_id=$1 AND status NOT IN ('SERVED','CANCELLED')`,
        [orderId, ticketStatus[to]],
      );
    }
    if (to === 'READY' && o.customer_id) {
      const c = await maybe<{ phone: string | null }>(db, `SELECT phone FROM customers WHERE id=$1`, [o.customer_id]);
      if (c?.phone) {
        await this.notifications.enqueue(db, {
          tenantId,
          channel: 'WHATSAPP',
          recipient: c.phone,
          template: 'ORDER_READY',
          payload: { orderNo: o.daily_seq, trackingToken: o.tracking_token },
          dedupeKey: `order-ready:${orderId}`,
        });
      }
    }
    await emitEvent(db, { tenantId, branchId: o.branch_id, topic: 'order.status', payload: { orderId, status: to, dailySeq: o.daily_seq } });
    return { orderId, status: to };
  }
}
