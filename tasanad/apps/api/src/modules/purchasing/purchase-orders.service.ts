import { Injectable } from '@nestjs/common';
import {
  PO_RECEIVABLE_STATUSES,
  autoApprovalMode,
  canTransitionPurchaseOrder,
  costAfterReturn,
  documentTotals,
  dueDateFrom,
  isIsoDate,
  lineAmounts,
  receiptPosting,
  remainingQuantity,
  statusAfterReceipt,
  supplierReturnPosting,
  weightedAverageCost,
  type PurchaseOrderStatus,
} from '@tasanad/domain';
import { DbService, isUniqueViolation, many, maybe, one, type Db } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';
import { audit } from '../../common/audit.js';
import { assertBranchAccess, tenantOf, userOf, type AuthContext } from '../../common/auth-context.js';
import { searchPatterns } from '../../common/search.js';
import { postJournal, riyadhDate } from '../accounting/ledger.js';
import { loadBranch } from '../orders/order-engine.js';
import { assertCanApprove, branchScope, canViewPurchasing, loadSpendSettings, roleOf, tenantVat } from './spend-policy.js';

export interface PoLineInput {
  itemId: string;
  quantity: number;
  unitPrice?: number | null;
  packLabel?: string | null;
  packSize?: number | null;
}

export interface CreatePoInput {
  id: string;
  branchId: string;
  supplierId: string;
  expectedDate?: string | null;
  notes?: string | null;
  lines: PoLineInput[];
}

export interface UpdatePoInput {
  expectedDate?: string | null;
  notes?: string | null;
  lines: PoLineInput[];
}

export type RejectReason = 'DAMAGED' | 'WRONG_ITEM' | 'EXPIRED' | 'OTHER';

export interface ReceiveInput {
  id: string;
  deliveryRef?: string | null;
  qualityRating?: number | null;
  note?: string | null;
  lines: { poLineId: string; quantity: number; rejectedQuantity?: number; rejectReason?: RejectReason | null; unitPrice?: number | null; note?: string | null }[];
}

export interface ReturnInput {
  id: string;
  reason: string;
  lines: { receiptLineId: string; quantity: number }[];
}

export type SentVia = 'PRINT' | 'WHATSAPP' | 'EMAIL' | 'PHONE' | 'OTHER';

interface PoRow {
  id: string;
  branch_id: string;
  supplier_id: string;
  po_no: number;
  status: PurchaseOrderStatus;
  expected_date: string | null;
  vat_rate_bp: number;
  subtotal: number;
  vat: number;
  total: number;
  created_by: string;
}

interface PoLineRow {
  id: string;
  item_id: string;
  pack_label: string;
  pack_size: number;
  quantity: number;
  unit_price: number;
  received_quantity: number;
}

const STATUS_AR: Record<PurchaseOrderStatus, string> = {
  DRAFT: 'مسودة',
  PENDING_APPROVAL: 'بانتظار الاعتماد',
  APPROVED: 'معتمد',
  SENT: 'مُرسل للمورد',
  PARTIALLY_RECEIVED: 'مستلم جزئيًا',
  RECEIVED: 'مستلم بالكامل',
  CLOSED: 'مقفل',
  CANCELLED: 'ملغى',
};

function assertTransition(from: PurchaseOrderStatus, to: PurchaseOrderStatus) {
  if (!canTransitionPurchaseOrder(from, to)) {
    throw Errors.conflict('INVALID_PO_STATUS', `ما يصير والأمر «${STATUS_AR[from]}»`, `Not allowed while the order is ${from}`, { status: from });
  }
}

function assertView(ctx: AuthContext) {
  if (!canViewPurchasing(ctx)) throw Errors.forbidden('purchasing.view');
}

@Injectable()
export class PurchaseOrdersService {
  constructor(private readonly db: DbService) {}

  // ─────────────── القراءة ───────────────

  async list(ctx: AuthContext, q: { status?: PurchaseOrderStatus | 'OPEN'; supplierId?: string; branchId?: string; search?: string; page: number; pageSize: number }) {
    assertView(ctx);
    const tenantId = tenantOf(ctx);
    const s = searchPatterns(q.search);
    const poNo = q.search && /^\d{1,9}$/.test(q.search.trim()) ? Number(q.search.trim()) : null;
    const open = q.status === 'OPEN';
    return this.db.tenant(tenantId, async (db) => {
      const rows = await many<Record<string, unknown>>(
        db,
        `SELECT po.id, po.po_no AS "poNo", po.status, po.subtotal, po.vat, po.total, po.expected_date AS "expectedDate", po.created_at AS "createdAt",
                po.supplier_id AS "supplierId", s.name_ar AS "supplierName", po.branch_id AS "branchId", b.name_ar AS "branchName", u.full_name AS "createdByName",
                (SELECT round(coalesce(sum(l.received_quantity * l.unit_price),0) * 10000 / nullif(sum(l.quantity * l.unit_price),0))::int
                   FROM purchase_order_lines l WHERE l.po_id=po.id) AS "receivedBp",
                count(*) OVER()::int AS "totalCount"
         FROM purchase_orders po JOIN suppliers s ON s.id=po.supplier_id JOIN branches b ON b.id=po.branch_id LEFT JOIN users u ON u.id=po.created_by
         WHERE po.tenant_id=$1
           AND ($2::text IS NULL OR po.status=$2) AND (NOT $3 OR po.status IN ('PENDING_APPROVAL','APPROVED','SENT','PARTIALLY_RECEIVED'))
           AND ($4::uuid IS NULL OR po.supplier_id=$4) AND ($5::uuid IS NULL OR po.branch_id=$5)
           AND ($6::uuid[] IS NULL OR po.branch_id = ANY($6::uuid[]))
           AND ($7::text IS NULL OR s.name_ar ILIKE $7 OR po.po_no = $8)
         ORDER BY po.created_at DESC LIMIT $9 OFFSET $10`,
        [tenantId, open ? null : (q.status ?? null), open, q.supplierId ?? null, q.branchId ?? null, branchScope(ctx), s.text, poNo, q.pageSize, (q.page - 1) * q.pageSize],
      );
      const total = (rows[0]?.totalCount as number | undefined) ?? 0;
      return { total, items: rows.map(({ totalCount: _t, ...r }) => r) };
    });
  }

  async get(ctx: AuthContext, id: string) {
    assertView(ctx);
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const d = await this.detail(db, tenantId, id);
      assertBranchAccess(ctx, d.branchId);
      return d;
    });
  }

  /** استلامات مورد (لربطها بفاتورته). */
  async receipts(ctx: AuthContext, q: { supplierId: string; uninvoiced?: boolean }) {
    assertView(ctx);
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, (db) =>
      many(
        db,
        `SELECT r.id, r.receipt_no AS "receiptNo", r.received_on AS "receivedOn", r.subtotal, r.vat, r.total, r.due_date AS "dueDate", r.delivery_ref AS "deliveryRef",
                r.invoice_id AS "invoiceId", i.invoice_no AS "invoiceNo", po.id AS "poId", po.po_no AS "poNo", b.name_ar AS "branchName",
                coalesce((SELECT sum(t.total) FROM supplier_returns t WHERE t.receipt_id=r.id),0)::bigint AS returned
         FROM purchase_receipts r JOIN purchase_orders po ON po.id=r.po_id JOIN branches b ON b.id=r.branch_id LEFT JOIN supplier_invoices i ON i.id=r.invoice_id
         WHERE r.tenant_id=$1 AND r.supplier_id=$2 AND (NOT $3 OR (r.invoice_id IS NULL AND r.total > 0)) AND ($4::uuid[] IS NULL OR r.branch_id = ANY($4::uuid[]))
         ORDER BY r.received_on DESC, r.receipt_no DESC LIMIT 300`,
        [tenantId, q.supplierId, q.uninvoiced ?? false, branchScope(ctx)],
      ),
    );
  }

  // ─────────────── الإنشاء والتعديل ───────────────

  async create(ctx: AuthContext, input: CreatePoInput) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    assertBranchAccess(ctx, input.branchId);
    this.assertExpectedDate(input.expectedDate);
    return this.db.tenant(tenantId, async (db) => {
      await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 41))`, [input.id]);
      const prior = await maybe<{ created_by: string }>(db, `SELECT created_by FROM purchase_orders WHERE tenant_id=$1 AND id=$2`, [tenantId, input.id]);
      if (prior) {
        if (prior.created_by !== userId) throw Errors.conflict('IDEMPOTENCY_MISMATCH', 'رقم العملية مستخدم لأمر آخر', 'This operation id belongs to another order');
        return { ...(await this.detail(db, tenantId, input.id)), replayed: true };
      }
      await loadBranch(db, tenantId, input.branchId);
      const supplier = await maybe<{ status: string; vat_registered: boolean }>(db, `SELECT status, vat_registered FROM suppliers WHERE tenant_id=$1 AND id=$2`, [tenantId, input.supplierId]);
      if (!supplier) throw Errors.notFound('supplier');
      if (supplier.status !== 'ACTIVE') throw Errors.conflict('SUPPLIER_INACTIVE', 'المورد موقوف، فعّله أول', 'Supplier is inactive');
      const rate = supplier.vat_registered ? (await tenantVat(db, tenantId)).vatRateBp : 0;
      const lines = await this.resolveLines(db, tenantId, input.supplierId, rate, input.lines);
      const t = documentTotals(lines.map((l) => l.amounts));
      const no = await one<{ n: number }>(db, `SELECT next_tenant_counter($1,'purchase_order') AS n`, [tenantId]);
      try {
        await db.query('SAVEPOINT po_insert');
        await db.query(
          `INSERT INTO purchase_orders (id, tenant_id, branch_id, supplier_id, po_no, expected_date, vat_rate_bp, subtotal, vat, total, notes, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [input.id, tenantId, input.branchId, input.supplierId, no.n, input.expectedDate ?? null, rate, t.subtotal, t.vat, t.total, input.notes?.trim() || null, userId],
        );
      } catch (e) {
        if (isUniqueViolation(e)) {
          await db.query('ROLLBACK TO SAVEPOINT po_insert');
          throw Errors.conflict('IDEMPOTENCY_MISMATCH', 'رقم العملية مستخدم لأمر آخر', 'This operation id belongs to another order');
        }
        throw e;
      }
      await this.insertLines(db, tenantId, input.id, lines);
      await audit(db, ctx, { tenantId, action: 'purchase_order.created', entityType: 'purchase_order', entityId: input.id, after: { poNo: no.n, total: t.total, lines: lines.length } });
      return { ...(await this.detail(db, tenantId, input.id)), replayed: false };
    });
  }

  async update(ctx: AuthContext, id: string, input: UpdatePoInput) {
    const tenantId = tenantOf(ctx);
    this.assertExpectedDate(input.expectedDate);
    return this.db.tenant(tenantId, async (db) => {
      const po = await this.lockPo(db, tenantId, id);
      assertBranchAccess(ctx, po.branch_id);
      if (po.status !== 'DRAFT') throw Errors.conflict('PO_NOT_EDITABLE', 'الأمر يتعدل وهو مسودة فقط', 'Only draft orders can be edited', { status: po.status });
      const lines = await this.resolveLines(db, tenantId, po.supplier_id, po.vat_rate_bp, input.lines);
      const t = documentTotals(lines.map((l) => l.amounts));
      await db.query(`DELETE FROM purchase_order_lines WHERE tenant_id=$1 AND po_id=$2`, [tenantId, id]);
      await this.insertLines(db, tenantId, id, lines);
      await db.query(`UPDATE purchase_orders SET expected_date=$3, notes=$4, subtotal=$5, vat=$6, total=$7 WHERE tenant_id=$1 AND id=$2`, [
        tenantId,
        id,
        input.expectedDate ?? null,
        input.notes?.trim() || null,
        t.subtotal,
        t.vat,
        t.total,
      ]);
      await audit(db, ctx, { tenantId, action: 'purchase_order.updated', entityType: 'purchase_order', entityId: id, before: { total: po.total }, after: { total: t.total, lines: lines.length } });
      return this.detail(db, tenantId, id);
    });
  }

  private assertExpectedDate(d: string | null | undefined) {
    if (!d) return;
    if (!isIsoDate(d) || d < riyadhDate()) throw Errors.badRequest('INVALID_EXPECTED_DATE', 'موعد التوريد المتوقع لازم يكون اليوم أو بعده', 'Expected delivery date must be today or later');
  }

  private async resolveLines(db: Db, tenantId: string, supplierId: string, vatRateBp: number, input: PoLineInput[]) {
    const ids = input.map((l) => l.itemId);
    if (new Set(ids).size !== ids.length) throw Errors.badRequest('DUPLICATE_ITEM', 'نفس الصنف مكرر في الأمر، اجمع كميته في سطر واحد', 'An item appears twice in the order');
    const items = new Map(
      (await many<{ id: string; active: boolean; name_ar: string }>(db, `SELECT id, active, name_ar FROM inventory_items WHERE tenant_id=$1 AND id = ANY($2::uuid[])`, [tenantId, ids])).map((r) => [r.id, r]),
    );
    const offers = new Map(
      (
        await many<{ item_id: string; pack_label: string; pack_size: number; unit_price: number }>(
          db,
          `SELECT item_id, pack_label, pack_size, unit_price FROM supplier_items WHERE tenant_id=$1 AND supplier_id=$2 AND item_id = ANY($3::uuid[])`,
          [tenantId, supplierId, ids],
        )
      ).map((r) => [r.item_id, r]),
    );
    return input.map((l, i) => {
      const item = items.get(l.itemId);
      if (!item) throw Errors.notFound('inventory item');
      if (!item.active) throw Errors.conflict('ITEM_INACTIVE', `الصنف «${item.name_ar}» موقوف`, 'Item is inactive', { itemId: l.itemId });
      const offer = offers.get(l.itemId);
      const packLabel = l.packLabel?.trim() || offer?.pack_label;
      const packSize = l.packSize ?? offer?.pack_size;
      const unitPrice = l.unitPrice ?? offer?.unit_price;
      if (!packLabel || packSize == null || unitPrice == null) {
        throw Errors.badRequest('LINE_PRICE_REQUIRED', `حدد وحدة الشراء وسعرها للصنف «${item.name_ar}» (أو أضفه لأصناف المورد)`, 'Pack and price are required for this item', { itemId: l.itemId });
      }
      return { itemId: l.itemId, packLabel, packSize, quantity: l.quantity, unitPrice, sort: i, amounts: lineAmounts({ quantity: l.quantity, packSize, unitPrice, vatRateBp, vatRecoverable: true }) };
    });
  }

  private async insertLines(db: Db, tenantId: string, poId: string, lines: Awaited<ReturnType<PurchaseOrdersService['resolveLines']>>) {
    for (const l of lines) {
      await db.query(
        `INSERT INTO purchase_order_lines (tenant_id, po_id, item_id, pack_label, pack_size, quantity, unit_price, line_subtotal, line_vat, sort)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [tenantId, poId, l.itemId, l.packLabel, l.packSize, l.quantity, l.unitPrice, l.amounts.subtotal, l.amounts.vat, l.sort],
      );
    }
  }

  // ─────────────── الاعتماد والإرسال ───────────────

  async submit(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const po = await this.lockPo(db, tenantId, id);
      assertBranchAccess(ctx, po.branch_id);
      if (po.status !== 'DRAFT') assertTransition(po.status, 'PENDING_APPROVAL');
      const settings = await loadSpendSettings(db, tenantId);
      const mode = autoApprovalMode({ amount: po.total, creatorRole: roleOf(ctx), autoApproveMax: settings.purchaseAutoApproveMax });
      if (mode) {
        await db.query(
          `UPDATE purchase_orders SET status='APPROVED', submitted_at=now(), approved_at=now(), approval_mode=$3, approved_by=$4, rejection_note=NULL WHERE tenant_id=$1 AND id=$2`,
          [tenantId, id, mode, mode === 'OWNER_SELF' ? userId : null],
        );
      } else {
        await db.query(`UPDATE purchase_orders SET status='PENDING_APPROVAL', submitted_at=now(), rejection_note=NULL WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
      }
      await audit(db, ctx, { tenantId, action: 'purchase_order.submitted', entityType: 'purchase_order', entityId: id, after: { total: po.total, autoApproval: mode } });
      return this.detail(db, tenantId, id);
    });
  }

  async approve(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const po = await this.lockPo(db, tenantId, id);
      assertBranchAccess(ctx, po.branch_id);
      if (po.status !== 'PENDING_APPROVAL') throw Errors.conflict('INVALID_PO_STATUS', `الأمر «${STATUS_AR[po.status]}» وليس بانتظار الاعتماد`, 'Order is not pending approval', { status: po.status });
      const settings = await loadSpendSettings(db, tenantId);
      assertCanApprove(ctx, { amount: po.total, creatorId: po.created_by, limits: settings.purchaseLimits });
      await db.query(`UPDATE purchase_orders SET status='APPROVED', approved_at=now(), approved_by=$3, approval_mode='APPROVER' WHERE tenant_id=$1 AND id=$2`, [tenantId, id, userId]);
      await audit(db, ctx, { tenantId, action: 'purchase_order.approved', entityType: 'purchase_order', entityId: id, after: { total: po.total } });
      return this.detail(db, tenantId, id);
    });
  }

  async reject(ctx: AuthContext, id: string, note: string) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const po = await this.lockPo(db, tenantId, id);
      assertBranchAccess(ctx, po.branch_id);
      if (po.status !== 'PENDING_APPROVAL') throw Errors.conflict('INVALID_PO_STATUS', `الأمر «${STATUS_AR[po.status]}» وليس بانتظار الاعتماد`, 'Order is not pending approval', { status: po.status });
      await db.query(`UPDATE purchase_orders SET status='DRAFT', submitted_at=NULL, rejection_note=$3 WHERE tenant_id=$1 AND id=$2`, [tenantId, id, note]);
      await audit(db, ctx, { tenantId, action: 'purchase_order.rejected', entityType: 'purchase_order', entityId: id, after: { note } });
      return this.detail(db, tenantId, id);
    });
  }

  /** الإرسال يدوي: التاجر يطبع الأمر أو يشاركه من جواله، والنظام يسجل كيف وصل للمورد. */
  async send(ctx: AuthContext, id: string, via: SentVia) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const po = await this.lockPo(db, tenantId, id);
      assertBranchAccess(ctx, po.branch_id);
      assertTransition(po.status, 'SENT');
      await db.query(`UPDATE purchase_orders SET status='SENT', sent_at=now(), sent_by=$3, sent_via=$4 WHERE tenant_id=$1 AND id=$2`, [tenantId, id, userId, via]);
      await audit(db, ctx, { tenantId, action: 'purchase_order.sent', entityType: 'purchase_order', entityId: id, after: { via } });
      return this.detail(db, tenantId, id);
    });
  }

  async cancel(ctx: AuthContext, id: string, reason: string) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const po = await this.lockPo(db, tenantId, id);
      assertBranchAccess(ctx, po.branch_id);
      assertTransition(po.status, 'CANCELLED');
      const received = await one<{ n: number }>(db, `SELECT coalesce(sum(received_quantity),0)::float AS n FROM purchase_order_lines WHERE po_id=$1`, [id]);
      if (received.n > 0) throw Errors.conflict('PO_HAS_RECEIPTS', 'استُلم جزء من الأمر، أقفله بدل الإلغاء', 'Part of the order was received; close it instead');
      await db.query(`UPDATE purchase_orders SET status='CANCELLED', cancelled_at=now(), cancelled_by=$3, cancel_reason=$4 WHERE tenant_id=$1 AND id=$2`, [tenantId, id, userId, reason]);
      await audit(db, ctx, { tenantId, action: 'purchase_order.cancelled', entityType: 'purchase_order', entityId: id, after: { reason } });
      return this.detail(db, tenantId, id);
    });
  }

  /** إقفال أمر مستلم جزئيًا: الباقي ما راح يوصل. */
  async close(ctx: AuthContext, id: string, reason: string) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const po = await this.lockPo(db, tenantId, id);
      assertBranchAccess(ctx, po.branch_id);
      assertTransition(po.status, 'CLOSED');
      await db.query(`UPDATE purchase_orders SET status='CLOSED', closed_at=now(), closed_by=$3, close_reason=$4 WHERE tenant_id=$1 AND id=$2`, [tenantId, id, userId, reason]);
      await audit(db, ctx, { tenantId, action: 'purchase_order.closed', entityType: 'purchase_order', entityId: id, after: { reason } });
      return this.detail(db, tenantId, id);
    });
  }

  // ─────────────── الاستلام ───────────────

  /**
   * استلام بضاعة أمر شراء في معاملة واحدة: سطور الاستلام، الكمية المستلمة في الأمر، حركات المخزون بتكلفة الشراء،
   * متوسط التكلفة، القيد المحاسبي، وسعر المورد. قفل صف الأمر يسلسل الاستلامات المتزامنة، وقيد القاعدة يمنع
   * تجاوز الكمية المطلوبة. إعادة نفس الطلب (نفس المعرف) ترجع نفس الاستلام بدون تكرار.
   */
  async receive(ctx: AuthContext, poId: string, input: ReceiveInput) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const po = await this.lockPo(db, tenantId, poId);
      assertBranchAccess(ctx, po.branch_id);
      const prior = await maybe<{ po_id: string }>(db, `SELECT po_id FROM purchase_receipts WHERE tenant_id=$1 AND id=$2`, [tenantId, input.id]);
      if (prior) {
        if (prior.po_id !== poId) throw Errors.conflict('IDEMPOTENCY_MISMATCH', 'رقم العملية مستخدم لاستلام آخر', 'This operation id belongs to another receipt');
        return { ...(await this.receiptDetail(db, tenantId, input.id)), poStatus: po.status, replayed: true };
      }
      if (!PO_RECEIVABLE_STATUSES.includes(po.status)) {
        throw Errors.conflict('PO_NOT_RECEIVABLE', `ما يُستلم والأمر «${STATUS_AR[po.status]}»`, 'This order cannot be received now', { status: po.status });
      }
      const poLines = await many<PoLineRow>(
        db,
        `SELECT id, item_id, pack_label, pack_size, quantity, unit_price, received_quantity FROM purchase_order_lines WHERE tenant_id=$1 AND po_id=$2 ORDER BY sort`,
        [tenantId, poId],
      );
      const byId = new Map(poLines.map((l) => [l.id, l]));
      const seen = new Set<string>();
      const effective = input.lines.filter((l) => l.quantity > 0 || (l.rejectedQuantity ?? 0) > 0);
      if (effective.length === 0) throw Errors.badRequest('EMPTY_RECEIPT', 'اكتب الكمية المستلمة لصنف واحد على الأقل', 'Enter a received quantity for at least one item');
      const supplier = await one<{ payment_terms_days: number }>(db, `SELECT payment_terms_days FROM suppliers WHERE tenant_id=$1 AND id=$2`, [tenantId, po.supplier_id]);
      const vat = await tenantVat(db, tenantId);
      const today = riyadhDate();
      const computed = effective.map((l) => {
        const pl = byId.get(l.poLineId);
        if (!pl) throw Errors.badRequest('UNKNOWN_PO_LINE', 'سطر غير موجود في هذا الأمر', 'Line does not belong to this order', { poLineId: l.poLineId });
        if (seen.has(l.poLineId)) throw Errors.badRequest('DUPLICATE_LINE', 'نفس السطر مكرر في الاستلام', 'A line appears twice');
        seen.add(l.poLineId);
        const rejected = l.rejectedQuantity ?? 0;
        if (rejected > 0 && !l.rejectReason) throw Errors.badRequest('REJECT_REASON_REQUIRED', 'حدد سبب رفض الكمية (تالف، صنف خطأ، منتهي...)', 'A reason is required for rejected quantity', { poLineId: l.poLineId });
        const remaining = remainingQuantity(pl.quantity, pl.received_quantity);
        if (l.quantity > remaining) {
          throw Errors.conflict('OVER_RECEIPT', 'الكمية المستلمة أكثر من المتبقي في الأمر', 'Received quantity exceeds what remains on the order', { poLineId: l.poLineId, remaining });
        }
        const unitPrice = l.unitPrice ?? pl.unit_price;
        const amounts = lineAmounts({ quantity: l.quantity, packSize: pl.pack_size, unitPrice, vatRateBp: po.vat_rate_bp, vatRecoverable: vat.vatRegistered });
        return { input: l, pl, rejected, unitPrice, amounts };
      });
      const t = documentTotals(computed.map((c) => c.amounts));
      const wh = await maybe<{ id: string }>(db, `SELECT id FROM warehouses WHERE tenant_id=$1 AND branch_id=$2 AND is_default`, [tenantId, po.branch_id]);
      if (!wh) throw Errors.conflict('NO_WAREHOUSE', 'ما فيه مستودع للفرع', 'Branch has no warehouse');
      const no = await one<{ n: number }>(db, `SELECT next_tenant_counter($1,'purchase_receipt') AS n`, [tenantId]);
      try {
        await db.query('SAVEPOINT receipt_insert');
        await db.query(
          `INSERT INTO purchase_receipts (id, tenant_id, po_id, branch_id, supplier_id, receipt_no, received_on, delivery_ref, quality_rating, on_time, vat_rate_bp,
                                          subtotal, vat, total, inventory_value, recoverable_vat, due_date, note, received_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
          [
            input.id,
            tenantId,
            poId,
            po.branch_id,
            po.supplier_id,
            no.n,
            today,
            input.deliveryRef?.trim() || null,
            input.qualityRating ?? null,
            po.expected_date ? today <= po.expected_date : null,
            po.vat_rate_bp,
            t.subtotal,
            t.vat,
            t.total,
            t.inventoryValue,
            t.recoverableVat,
            dueDateFrom(today, supplier.payment_terms_days),
            input.note?.trim() || null,
            userId,
          ],
        );
      } catch (e) {
        if (isUniqueViolation(e)) {
          await db.query('ROLLBACK TO SAVEPOINT receipt_insert');
          throw Errors.conflict('IDEMPOTENCY_MISMATCH', 'رقم العملية مستخدم لاستلام آخر', 'This operation id belongs to another receipt');
        }
        throw e;
      }
      for (const c of computed) {
        await db.query(
          `INSERT INTO purchase_receipt_lines (tenant_id, receipt_id, po_line_id, item_id, pack_size, quantity, rejected_quantity, reject_reason, base_quantity,
                                               unit_price, line_subtotal, line_vat, inventory_value, unit_cost, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [
            tenantId,
            input.id,
            c.pl.id,
            c.pl.item_id,
            c.pl.pack_size,
            c.input.quantity,
            c.rejected,
            c.rejected > 0 ? c.input.rejectReason : null,
            c.amounts.baseQuantity,
            c.unitPrice,
            c.amounts.subtotal,
            c.amounts.vat,
            c.amounts.inventoryValue,
            c.amounts.unitCost,
            c.input.note?.trim() || null,
          ],
        );
        if (c.input.quantity <= 0) continue;
        await db.query(`UPDATE purchase_order_lines SET received_quantity = received_quantity + $2 WHERE id=$1`, [c.pl.id, c.input.quantity]);
        await this.stockIn(db, tenantId, { warehouseId: wh.id, itemId: c.pl.item_id, baseQuantity: c.amounts.baseQuantity, unitCost: c.amounts.unitCost, receiptId: input.id, lineId: c.pl.id, poNo: po.po_no, userId });
        await this.recordSupplierPrice(db, tenantId, { supplierId: po.supplier_id, itemId: c.pl.item_id, packLabel: c.pl.pack_label, packSize: c.pl.pack_size, unitPrice: c.unitPrice, receiptId: input.id, userId });
      }
      await postJournal(db, {
        tenantId,
        branchId: po.branch_id,
        entryDate: today,
        sourceType: 'PURCHASE_RECEIPT',
        sourceId: input.id,
        purpose: 'RECEIPT',
        memo: `استلام أمر الشراء رقم ${po.po_no}`,
        lines: receiptPosting(t),
        userId,
      });
      const after = await many<{ quantity: number; received_quantity: number }>(db, `SELECT quantity, received_quantity FROM purchase_order_lines WHERE po_id=$1`, [poId]);
      const anyReceived = after.some((l) => l.received_quantity > 0);
      const status: PurchaseOrderStatus = anyReceived ? statusAfterReceipt(after.map((l) => ({ quantity: l.quantity, receivedQuantity: l.received_quantity }))) : po.status;
      if (status !== po.status) {
        assertTransition(po.status, status);
        await db.query(`UPDATE purchase_orders SET status=$3 WHERE tenant_id=$1 AND id=$2`, [tenantId, poId, status]);
      }
      await audit(db, ctx, { tenantId, action: 'purchase_order.received', entityType: 'purchase_order', entityId: poId, after: { receiptId: input.id, receiptNo: no.n, total: t.total, status } });
      return { ...(await this.receiptDetail(db, tenantId, input.id)), poStatus: status, replayed: false };
    });
  }

  private async stockIn(db: Db, tenantId: string, m: { warehouseId: string; itemId: string; baseQuantity: number; unitCost: number | null; receiptId: string; lineId: string; poNo: number; userId: string }) {
    const item = await one<{ cost_per_unit: number | null }>(db, `SELECT cost_per_unit FROM inventory_items WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, m.itemId]);
    if (m.unitCost != null) {
      // متوسط مرجّح على رصيد المنشأة كله (التكلفة لكل صنف، لا لكل فرع)
      const onHand = await one<{ q: number }>(db, `SELECT coalesce(sum(quantity),0)::float AS q FROM stock_levels WHERE tenant_id=$1 AND item_id=$2`, [tenantId, m.itemId]);
      const cost = weightedAverageCost({ onHand: onHand.q, currentCost: item.cost_per_unit, quantity: m.baseQuantity, unitCost: m.unitCost });
      await db.query(`UPDATE inventory_items SET cost_per_unit=$2 WHERE id=$1`, [m.itemId, cost]);
    }
    await db.query(
      `INSERT INTO stock_movements (tenant_id, warehouse_id, item_id, quantity, kind, unit_cost, source_type, source_id, idempotency_key, note, created_by)
       VALUES ($1,$2,$3,$4,'PURCHASE',$5,'PURCHASE_RECEIPT',$6,$7,$8,$9)`,
      [tenantId, m.warehouseId, m.itemId, m.baseQuantity, m.unitCost, m.receiptId, `grn:${m.receiptId}:${m.lineId}`, `أمر شراء ${m.poNo}`, m.userId],
    );
  }

  /** أول شراء من المورد يضيف الصنف لأصنافه، والسعر المختلف يُسجَّل في سجل الأسعار. */
  private async recordSupplierPrice(db: Db, tenantId: string, p: { supplierId: string; itemId: string; packLabel: string; packSize: number; unitPrice: number; receiptId: string; userId: string }) {
    const si = await maybe<{ id: string; unit_price: number; pack_size: number }>(
      db,
      `SELECT id, unit_price, pack_size FROM supplier_items WHERE tenant_id=$1 AND supplier_id=$2 AND item_id=$3 FOR UPDATE`,
      [tenantId, p.supplierId, p.itemId],
    );
    let id: string;
    if (!si) {
      id = (
        await one<{ id: string }>(db, `INSERT INTO supplier_items (tenant_id, supplier_id, item_id, pack_label, pack_size, unit_price) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [
          tenantId,
          p.supplierId,
          p.itemId,
          p.packLabel,
          p.packSize,
          p.unitPrice,
        ])
      ).id;
    } else if (si.unit_price !== p.unitPrice || si.pack_size !== p.packSize) {
      id = si.id;
      await db.query(`UPDATE supplier_items SET unit_price=$2, pack_size=$3, pack_label=$4, price_updated_at=now() WHERE id=$1`, [si.id, p.unitPrice, p.packSize, p.packLabel]);
    } else {
      return;
    }
    await db.query(`INSERT INTO supplier_item_prices (tenant_id, supplier_item_id, unit_price, pack_size, source, source_id, recorded_by) VALUES ($1,$2,$3,$4,'RECEIPT',$5,$6)`, [
      tenantId,
      id,
      p.unitPrice,
      p.packSize,
      p.receiptId,
      p.userId,
    ]);
  }

  // ─────────────── المرتجع للمورد ───────────────

  /** إرجاع بضاعة مستلمة: يخرج من المخزون بتكلفة شرائها، وينقص المستحق للمورد بنفس قيمة الاستلام. */
  async returnGoods(ctx: AuthContext, receiptId: string, input: ReturnInput) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const head = await maybe<{ supplier_id: string; branch_id: string }>(db, `SELECT supplier_id, branch_id FROM purchase_receipts WHERE tenant_id=$1 AND id=$2`, [tenantId, receiptId]);
      if (!head) throw Errors.notFound('receipt');
      assertBranchAccess(ctx, head.branch_id);
      // ترتيب الأقفال ثابت (المورد ثم الاستلام) مثل الدفعات، فما يصير تعارض
      await db.query(`SELECT 1 FROM suppliers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, head.supplier_id]);
      const receipt = await one<{ id: string; po_id: string; branch_id: string; supplier_id: string; vat_rate_bp: number; vat: number; recoverable_vat: number; receipt_no: number }>(
        db,
        `SELECT id, po_id, branch_id, supplier_id, vat_rate_bp, vat, recoverable_vat, receipt_no FROM purchase_receipts WHERE id=$1 FOR UPDATE`,
        [receiptId],
      );
      const prior = await maybe<{ receipt_id: string }>(db, `SELECT receipt_id FROM supplier_returns WHERE tenant_id=$1 AND id=$2`, [tenantId, input.id]);
      if (prior) {
        if (prior.receipt_id !== receiptId) throw Errors.conflict('IDEMPOTENCY_MISMATCH', 'رقم العملية مستخدم لمرتجع آخر', 'This operation id belongs to another return');
        return { ...(await this.returnDetail(db, tenantId, input.id)), replayed: true };
      }
      const lines = await many<{ id: string; item_id: string; pack_size: number; quantity: number; unit_price: number; returned: number }>(
        db,
        `SELECT l.id, l.item_id, l.pack_size, l.quantity, l.unit_price,
                coalesce((SELECT sum(rl.quantity) FROM supplier_return_lines rl WHERE rl.receipt_line_id=l.id),0)::float AS returned
         FROM purchase_receipt_lines l WHERE l.receipt_id=$1`,
        [receiptId],
      );
      const byId = new Map(lines.map((l) => [l.id, l]));
      const seen = new Set<string>();
      const recoverable = receipt.recoverable_vat > 0 || receipt.vat === 0;
      const computed = input.lines.map((l) => {
        const rl = byId.get(l.receiptLineId);
        if (!rl) throw Errors.badRequest('UNKNOWN_RECEIPT_LINE', 'سطر غير موجود في هذا الاستلام', 'Line does not belong to this receipt');
        if (seen.has(l.receiptLineId)) throw Errors.badRequest('DUPLICATE_LINE', 'نفس السطر مكرر في المرتجع', 'A line appears twice');
        seen.add(l.receiptLineId);
        const returnable = remainingQuantity(rl.quantity, rl.returned);
        if (l.quantity > returnable) throw Errors.conflict('OVER_RETURN', 'الكمية أكثر من المستلم المتبقي للإرجاع', 'Return quantity exceeds what was received', { receiptLineId: l.receiptLineId, returnable });
        return { input: l, rl, amounts: lineAmounts({ quantity: l.quantity, packSize: rl.pack_size, unitPrice: rl.unit_price, vatRateBp: receipt.vat_rate_bp, vatRecoverable: recoverable }) };
      });
      const wh = await maybe<{ id: string }>(db, `SELECT id FROM warehouses WHERE tenant_id=$1 AND branch_id=$2 AND is_default`, [tenantId, receipt.branch_id]);
      if (!wh) throw Errors.conflict('NO_WAREHOUSE', 'ما فيه مستودع للفرع', 'Branch has no warehouse');
      for (const c of computed) {
        const level = await maybe<{ quantity: number }>(db, `SELECT quantity FROM stock_levels WHERE warehouse_id=$1 AND item_id=$2 FOR UPDATE`, [wh.id, c.rl.item_id]);
        if ((level?.quantity ?? 0) < c.amounts.baseQuantity) {
          throw Errors.conflict('INSUFFICIENT_STOCK', 'الكمية الموجودة في المستودع أقل من المرتجع', 'Not enough stock in the warehouse to return', { itemId: c.rl.item_id, onHand: level?.quantity ?? 0 });
        }
      }
      const t = documentTotals(computed.map((c) => c.amounts));
      const no = await one<{ n: number }>(db, `SELECT next_tenant_counter($1,'supplier_return') AS n`, [tenantId]);
      const today = riyadhDate();
      await db.query(
        `INSERT INTO supplier_returns (id, tenant_id, supplier_id, receipt_id, branch_id, return_no, returned_on, reason, subtotal, vat, total, inventory_value, recoverable_vat, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [input.id, tenantId, receipt.supplier_id, receiptId, receipt.branch_id, no.n, today, input.reason, t.subtotal, t.vat, t.total, t.inventoryValue, t.recoverableVat, userId],
      );
      for (const c of computed) {
        await db.query(
          `INSERT INTO supplier_return_lines (tenant_id, return_id, receipt_id, receipt_line_id, item_id, quantity, base_quantity, unit_price, line_subtotal, line_vat, inventory_value)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [tenantId, input.id, receiptId, c.rl.id, c.rl.item_id, c.input.quantity, c.amounts.baseQuantity, c.rl.unit_price, c.amounts.subtotal, c.amounts.vat, c.amounts.inventoryValue],
        );
        const item = await one<{ cost_per_unit: number | null }>(db, `SELECT cost_per_unit FROM inventory_items WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, c.rl.item_id]);
        if (c.amounts.unitCost != null) {
          const onHand = await one<{ q: number }>(db, `SELECT coalesce(sum(quantity),0)::float AS q FROM stock_levels WHERE tenant_id=$1 AND item_id=$2`, [tenantId, c.rl.item_id]);
          const cost = costAfterReturn({ onHand: onHand.q, currentCost: item.cost_per_unit, quantity: c.amounts.baseQuantity, unitCost: c.amounts.unitCost });
          await db.query(`UPDATE inventory_items SET cost_per_unit=$2 WHERE id=$1`, [c.rl.item_id, cost]);
        }
        await db.query(
          `INSERT INTO stock_movements (tenant_id, warehouse_id, item_id, quantity, kind, unit_cost, source_type, source_id, idempotency_key, note, created_by)
           VALUES ($1,$2,$3,$4,'PURCHASE_RETURN',$5,'SUPPLIER_RETURN',$6,$7,$8,$9)`,
          [tenantId, wh.id, c.rl.item_id, -c.amounts.baseQuantity, c.amounts.unitCost, input.id, `srn:${input.id}:${c.rl.id}`, input.reason, userId],
        );
      }
      await postJournal(db, {
        tenantId,
        branchId: receipt.branch_id,
        entryDate: today,
        sourceType: 'SUPPLIER_RETURN',
        sourceId: input.id,
        purpose: 'RETURN',
        memo: `مرتجع للمورد من الاستلام رقم ${receipt.receipt_no}`,
        lines: supplierReturnPosting(t),
        userId,
      });
      await audit(db, ctx, { tenantId, action: 'purchase_order.returned', entityType: 'purchase_order', entityId: receipt.po_id, after: { returnId: input.id, returnNo: no.n, total: t.total, reason: input.reason } });
      return { ...(await this.returnDetail(db, tenantId, input.id)), replayed: false };
    });
  }

  // ─────────────── داخلي ───────────────

  private async lockPo(db: Db, tenantId: string, id: string): Promise<PoRow> {
    const po = await maybe<PoRow>(
      db,
      `SELECT id, branch_id, supplier_id, po_no, status, expected_date, vat_rate_bp, subtotal, vat, total, created_by FROM purchase_orders WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
      [tenantId, id],
    );
    if (!po) throw Errors.notFound('purchase order');
    return po;
  }

  async detail(db: Db, tenantId: string, id: string) {
    const po = await maybe<{ branchId: string } & Record<string, unknown>>(
      db,
      `SELECT po.id, po.po_no AS "poNo", po.status, po.expected_date AS "expectedDate", po.vat_rate_bp AS "vatRateBp", po.subtotal, po.vat, po.total, po.notes,
              po.branch_id AS "branchId", b.name_ar AS "branchName", po.supplier_id AS "supplierId",
              json_build_object('id', s.id, 'nameAr', s.name_ar, 'nameEn', s.name_en, 'phone', s.phone, 'email', s.email, 'contactName', s.contact_name,
                                'vatNumber', s.vat_number, 'crNumber', s.cr_number, 'address', s.address, 'city', s.city, 'paymentTermsDays', s.payment_terms_days) AS supplier,
              po.created_by AS "createdBy", cu.full_name AS "createdByName", po.created_at AS "createdAt", po.submitted_at AS "submittedAt",
              po.approved_by AS "approvedBy", au.full_name AS "approvedByName", po.approved_at AS "approvedAt", po.approval_mode AS "approvalMode",
              po.rejection_note AS "rejectionNote", po.sent_at AS "sentAt", po.sent_via AS "sentVia", po.closed_at AS "closedAt", po.close_reason AS "closeReason",
              po.cancelled_at AS "cancelledAt", po.cancel_reason AS "cancelReason",
              t.name_ar AS "tenantNameAr", t.name_en AS "tenantNameEn", t.vat_number AS "tenantVatNumber", t.is_demo AS "isDemo"
       FROM purchase_orders po JOIN suppliers s ON s.id=po.supplier_id JOIN branches b ON b.id=po.branch_id JOIN tenants t ON t.id=po.tenant_id
       LEFT JOIN users cu ON cu.id=po.created_by LEFT JOIN users au ON au.id=po.approved_by
       WHERE po.tenant_id=$1 AND po.id=$2`,
      [tenantId, id],
    );
    if (!po) throw Errors.notFound('purchase order');
    const lines = await many<{ quantity: number; receivedQuantity: number } & Record<string, unknown>>(
      db,
      `SELECT l.id, l.item_id AS "itemId", ii.name_ar AS "itemNameAr", ii.name_en AS "itemNameEn", ii.unit, l.pack_label AS "packLabel", l.pack_size AS "packSize",
              l.quantity, l.unit_price AS "unitPrice", l.line_subtotal AS "lineSubtotal", l.line_vat AS "lineVat", l.received_quantity AS "receivedQuantity"
       FROM purchase_order_lines l JOIN inventory_items ii ON ii.id=l.item_id WHERE l.po_id=$1 ORDER BY l.sort`,
      [id],
    );
    const receipts = await many<{ id: string }>(db, `SELECT id FROM purchase_receipts WHERE tenant_id=$1 AND po_id=$2 ORDER BY created_at`, [tenantId, id]);
    const timeline = await many(
      db,
      `SELECT a.action, a.after, a.created_at AS "at", u.full_name AS "actorName" FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_user_id
       WHERE a.tenant_id=$1 AND a.entity_type='purchase_order' AND a.entity_id=$2 ORDER BY a.created_at, a.id`,
      [tenantId, id],
    );
    // اتصال المعاملة الواحد ما يقبل استعلامات متوازية، فالتفاصيل تُقرأ بالتتابع.
    const receiptDetails = [];
    for (const r of receipts) receiptDetails.push(await this.receiptDetail(db, tenantId, r.id));
    return {
      ...po,
      lines: lines.map((l) => ({ ...l, remainingQuantity: remainingQuantity(l.quantity, l.receivedQuantity) })),
      receipts: receiptDetails,
      timeline,
    };
  }

  async receiptDetail(db: Db, tenantId: string, receiptId: string) {
    const r = await one<Record<string, unknown>>(
      db,
      `SELECT r.id, r.receipt_no AS "receiptNo", r.po_id AS "poId", r.received_on AS "receivedOn", r.delivery_ref AS "deliveryRef", r.quality_rating AS "qualityRating",
              r.on_time AS "onTime", r.subtotal, r.vat, r.total, r.inventory_value AS "inventoryValue", r.recoverable_vat AS "recoverableVat", r.due_date AS "dueDate",
              r.invoice_id AS "invoiceId", i.invoice_no AS "invoiceNo", r.note, u.full_name AS "receivedByName", r.created_at AS "createdAt"
       FROM purchase_receipts r LEFT JOIN users u ON u.id=r.received_by LEFT JOIN supplier_invoices i ON i.id=r.invoice_id WHERE r.tenant_id=$1 AND r.id=$2`,
      [tenantId, receiptId],
    );
    const lines = await many(
      db,
      `SELECT l.id, l.po_line_id AS "poLineId", l.item_id AS "itemId", ii.name_ar AS "itemNameAr", ii.unit, l.pack_size AS "packSize", l.quantity,
              l.rejected_quantity AS "rejectedQuantity", l.reject_reason AS "rejectReason", l.base_quantity AS "baseQuantity", l.unit_price AS "unitPrice",
              pl.unit_price AS "orderedUnitPrice", l.line_subtotal AS "lineSubtotal", l.line_vat AS "lineVat", l.inventory_value AS "inventoryValue", l.unit_cost AS "unitCost", l.note,
              coalesce((SELECT sum(rl.quantity) FROM supplier_return_lines rl WHERE rl.receipt_line_id=l.id),0)::float AS "returnedQuantity"
       FROM purchase_receipt_lines l JOIN inventory_items ii ON ii.id=l.item_id JOIN purchase_order_lines pl ON pl.id=l.po_line_id
       WHERE l.receipt_id=$1 ORDER BY pl.sort`,
      [receiptId],
    );
    const returns = await many<{ id: string }>(db, `SELECT id FROM supplier_returns WHERE tenant_id=$1 AND receipt_id=$2 ORDER BY created_at`, [tenantId, receiptId]);
    const returnDetails = [];
    for (const x of returns) returnDetails.push(await this.returnDetail(db, tenantId, x.id));
    return { ...r, lines, returns: returnDetails };
  }

  async returnDetail(db: Db, tenantId: string, returnId: string) {
    const r = await one<Record<string, unknown>>(
      db,
      `SELECT t.id, t.return_no AS "returnNo", t.receipt_id AS "receiptId", t.returned_on AS "returnedOn", t.reason, t.subtotal, t.vat, t.total,
              t.inventory_value AS "inventoryValue", t.recoverable_vat AS "recoverableVat", u.full_name AS "createdByName", t.created_at AS "createdAt"
       FROM supplier_returns t LEFT JOIN users u ON u.id=t.created_by WHERE t.tenant_id=$1 AND t.id=$2`,
      [tenantId, returnId],
    );
    const lines = await many(
      db,
      `SELECT rl.receipt_line_id AS "receiptLineId", rl.item_id AS "itemId", ii.name_ar AS "itemNameAr", ii.unit, rl.quantity, rl.base_quantity AS "baseQuantity",
              rl.unit_price AS "unitPrice", rl.line_subtotal AS "lineSubtotal", rl.line_vat AS "lineVat"
       FROM supplier_return_lines rl JOIN inventory_items ii ON ii.id=rl.item_id WHERE rl.return_id=$1`,
      [returnId],
    );
    return { ...r, lines };
  }
}
