import { Injectable } from '@nestjs/common';
import { dueDateFrom, isIsoDate, normalizeInvoiceNo, supplierPaymentPosting, type AllocatedDocument } from '@tasanad/domain';
import { DbService, isUniqueViolation, many, maybe, one, type Db } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';
import { audit } from '../../common/audit.js';
import { assertBranchAccess, hasPerm, tenantOf, userOf, type AuthContext } from '../../common/auth-context.js';
import { postJournal, riyadhDate } from '../accounting/ledger.js';
import { loadBranch } from '../orders/order-engine.js';
import { ShiftsService } from '../pos/shifts.service.js';
import { StorageService } from '../storage/storage.service.js';
import { assertAttachment, readAttachment, storeAttachment } from '../storage/attachments.js';
import { canViewPurchasing } from './spend-policy.js';
import { supplierLedgers, supplierPosition } from './supplier-ledger.js';

export interface CreateInvoiceInput {
  id: string;
  supplierId: string;
  invoiceNo: string;
  invoiceDate: string;
  dueDate?: string | null;
  supplierTotal: number;
  receiptIds: string[];
  fileId?: string | null;
  note?: string | null;
}

export interface UpdateInvoiceInput {
  dueDate?: string;
  supplierTotal?: number;
  fileId?: string | null;
  note?: string | null;
  addReceiptIds?: string[];
}

export interface CreatePaymentInput {
  id: string;
  supplierId: string;
  amount: number;
  method: 'CASH' | 'BANK_TRANSFER';
  /** الفرع اللي يُقيد عليه الدفع (يُستنتج من الوردية إذا الدفع من الدرج) */
  branchId?: string | null;
  /** دفع نقدي من درج وردية مفتوحة */
  shiftId?: string | null;
  reference?: string | null;
  note?: string | null;
}

/** مستحقات الموردين: الفواتير، الدفعات، الأعمار، ومطابقة الأرصدة مع دفتر الأستاذ. */
@Injectable()
export class PayablesService {
  constructor(
    private readonly db: DbService,
    private readonly storage: StorageService,
    private readonly shifts: ShiftsService,
  ) {}

  private assertView(ctx: AuthContext) {
    if (!canViewPurchasing(ctx)) throw Errors.forbidden('purchasing.view');
  }

  // ─────────────── الملخص ───────────────

  async summary(ctx: AuthContext) {
    this.assertView(ctx);
    const tenantId = tenantOf(ctx);
    const today = riyadhDate();
    return this.db.tenant(tenantId, async (db) => {
      const ledgers = await supplierLedgers(db, tenantId, null);
      const names = new Map(
        (await many<{ id: string; name_ar: string; status: string }>(db, `SELECT id, name_ar, status FROM suppliers WHERE tenant_id=$1`, [tenantId])).map((s) => [s.id, s]),
      );
      const aging = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0, overdue: 0, total: 0 };
      const rows: Record<string, unknown>[] = [];
      let suppliersTotal = 0;
      let credit = 0;
      for (const [id, l] of ledgers) {
        suppliersTotal += l.balance;
        if (l.balance === 0) continue;
        const pos = supplierPosition(l, today);
        for (const k of Object.keys(aging) as (keyof typeof aging)[]) aging[k] += pos.aging[k];
        if (l.balance < 0) credit += -l.balance;
        const open = pos.allocated.filter((d) => d.outstanding > 0);
        rows.push({
          supplierId: id,
          nameAr: names.get(id)?.name_ar ?? '',
          status: names.get(id)?.status ?? 'ACTIVE',
          balance: l.balance,
          overdue: pos.aging.overdue,
          oldestDueDate: open.reduce<string | null>((m, d) => (m === null || d.dueDate < m ? d.dueDate : m), null),
          openDocuments: open.length,
        });
      }
      rows.sort((a, b) => (b.overdue as number) - (a.overdue as number) || (b.balance as number) - (a.balance as number));
      const weekEnd = dueDateFrom(today, 7);
      let dueThisWeek = 0;
      for (const l of ledgers.values()) {
        for (const d of supplierPosition(l, today).allocated) if (d.outstanding > 0 && d.dueDate >= today && d.dueDate <= weekEnd) dueThisWeek += d.outstanding;
      }
      const uninvoiced = await one<{ count: number; total: number }>(
        db,
        `SELECT count(*)::int AS count, coalesce(sum(total),0)::bigint AS total FROM purchase_receipts WHERE tenant_id=$1 AND invoice_id IS NULL AND total > 0`,
        [tenantId],
      );
      const gl = await this.payableGl(db, tenantId);
      return {
        today,
        totals: { balance: suppliersTotal, overdue: aging.overdue, dueThisWeek, supplierCredit: credit, suppliersWithBalance: rows.length },
        aging,
        suppliers: rows,
        uninvoiced,
        reconciliation: {
          ledgerBalance: gl.balance,
          suppliersBalance: suppliersTotal,
          // مشتريات مسجلة من شاشة المخزون بدون مورد تدخل حساب الذمم الدائنة لكنها ما تتبع موردًا
          manualStockPurchases: gl.manual,
          difference: gl.balance - suppliersTotal - gl.manual,
        },
      };
    });
  }

  private async payableGl(db: Db, tenantId: string) {
    return one<{ balance: number; manual: number }>(
      db,
      `SELECT coalesce(sum(l.credit - l.debit),0)::bigint AS balance,
              coalesce(sum(l.credit - l.debit) FILTER (WHERE e.source_type='STOCK_ADJUSTMENT'),0)::bigint AS manual
       FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id JOIN accounts a ON a.id=l.account_id
       WHERE l.tenant_id=$1 AND a.code='2000'`,
      [tenantId],
    );
  }

  // ─────────────── فواتير الموردين ───────────────

  async listInvoices(ctx: AuthContext, q: { supplierId?: string; status?: 'OPEN' | 'OVERDUE' | 'PAID'; page: number; pageSize: number }) {
    this.assertView(ctx);
    const tenantId = tenantOf(ctx);
    const today = riyadhDate();
    return this.db.tenant(tenantId, async (db) => {
      const rows = await many<{ id: string; supplierId: string; receiptIds: string[] } & Record<string, unknown>>(
        db,
        `SELECT i.id, i.invoice_no AS "invoiceNo", i.invoice_date AS "invoiceDate", i.due_date AS "dueDate", i.receipts_total AS "receiptsTotal",
                i.supplier_total AS "supplierTotal", i.supplier_total - i.receipts_total AS variance, i.file_id IS NOT NULL AS "hasFile", i.note,
                i.supplier_id AS "supplierId", s.name_ar AS "supplierName", i.created_at AS "createdAt",
                coalesce((SELECT array_agg(r.id) FROM purchase_receipts r WHERE r.invoice_id=i.id), '{}') AS "receiptIds"
         FROM supplier_invoices i JOIN suppliers s ON s.id=i.supplier_id
         WHERE i.tenant_id=$1 AND ($2::uuid IS NULL OR i.supplier_id=$2)
         ORDER BY i.invoice_date DESC, i.created_at DESC LIMIT 500`,
        [tenantId, q.supplierId ?? null],
      );
      const outstanding = await this.outstandingByDocument(db, tenantId, [...new Set(rows.map((r) => r.supplierId))], today);
      const items = rows
        .map(({ receiptIds, ...r }) => {
          const open = receiptIds.reduce((s, id) => s + (outstanding.get(id) ?? 0), 0);
          const status = open <= 0 ? 'PAID' : (r.dueDate as string) < today ? 'OVERDUE' : 'OPEN';
          return { ...r, receipts: receiptIds.length, outstanding: Math.max(0, open), status };
        })
        .filter((r) => !q.status || (q.status === 'OPEN' ? r.status !== 'PAID' : r.status === q.status));
      return { total: items.length, items: items.slice((q.page - 1) * q.pageSize, q.page * q.pageSize) };
    });
  }

  async getInvoice(ctx: AuthContext, id: string) {
    this.assertView(ctx);
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, (db) => this.invoiceDetail(db, tenantId, id));
  }

  async createInvoice(ctx: AuthContext, input: CreateInvoiceInput) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    const today = riyadhDate();
    if (!isIsoDate(input.invoiceDate) || input.invoiceDate > today) throw Errors.badRequest('INVALID_INVOICE_DATE', 'تاريخ الفاتورة ما يكون بعد اليوم', 'Invoice date cannot be in the future');
    if (input.dueDate && input.dueDate < input.invoiceDate) throw Errors.badRequest('INVALID_DUE_DATE', 'تاريخ الاستحقاق قبل تاريخ الفاتورة', 'Due date is before the invoice date');
    const invoiceNo = normalizeInvoiceNo(input.invoiceNo);
    if (!invoiceNo) throw Errors.badRequest('INVALID_INVOICE_NO', 'اكتب رقم فاتورة المورد', 'Invoice number is required');
    const receiptIds = [...new Set(input.receiptIds)];
    return this.db.tenant(tenantId, async (db) => {
      await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 43))`, [input.id]);
      const prior = await maybe<{ supplier_id: string; invoice_no: string }>(db, `SELECT supplier_id, invoice_no FROM supplier_invoices WHERE tenant_id=$1 AND id=$2`, [tenantId, input.id]);
      if (prior) {
        if (prior.supplier_id !== input.supplierId || prior.invoice_no !== invoiceNo) throw Errors.conflict('IDEMPOTENCY_MISMATCH', 'رقم العملية مستخدم لفاتورة أخرى', 'This operation id belongs to another invoice');
        return { ...(await this.invoiceDetail(db, tenantId, input.id)), replayed: true };
      }
      const supplier = await maybe<{ payment_terms_days: number }>(db, `SELECT payment_terms_days FROM suppliers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, input.supplierId]);
      if (!supplier) throw Errors.notFound('supplier');
      const dup = await maybe<{ id: string }>(db, `SELECT id FROM supplier_invoices WHERE tenant_id=$1 AND supplier_id=$2 AND invoice_no=$3`, [tenantId, input.supplierId, invoiceNo]);
      if (dup) throw Errors.conflict('DUPLICATE_INVOICE', 'هذي الفاتورة مسجلة من قبل لنفس المورد', 'This supplier invoice is already recorded', { invoiceId: dup.id });
      const receipts = await this.linkableReceipts(ctx, db, tenantId, input.supplierId, receiptIds);
      if (input.fileId) await assertAttachment(db, tenantId, input.fileId, 'SUPPLIER_INVOICE');
      const dueDate = input.dueDate ?? dueDateFrom(input.invoiceDate, supplier.payment_terms_days);
      const receiptsTotal = receipts.reduce((s, r) => s + r.total, 0);
      try {
        await db.query('SAVEPOINT invoice_insert');
        await db.query(
          `INSERT INTO supplier_invoices (id, tenant_id, supplier_id, invoice_no, invoice_date, due_date, receipts_total, supplier_total, file_id, note, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [input.id, tenantId, input.supplierId, invoiceNo, input.invoiceDate, dueDate, receiptsTotal, input.supplierTotal, input.fileId ?? null, input.note?.trim() || null, userId],
        );
      } catch (e) {
        if (isUniqueViolation(e)) {
          await db.query('ROLLBACK TO SAVEPOINT invoice_insert');
          throw Errors.conflict('DUPLICATE_INVOICE', 'هذي الفاتورة مسجلة من قبل لنفس المورد', 'This supplier invoice is already recorded');
        }
        throw e;
      }
      await this.linkReceipts(db, tenantId, input.id, input.supplierId, receiptIds, dueDate);
      await audit(db, ctx, {
        tenantId,
        action: 'supplier_invoice.created',
        entityType: 'supplier_invoice',
        entityId: input.id,
        after: { invoiceNo, receiptsTotal, supplierTotal: input.supplierTotal, receipts: receiptIds.length },
      });
      return { ...(await this.invoiceDetail(db, tenantId, input.id)), replayed: false };
    });
  }

  async updateInvoice(ctx: AuthContext, id: string, input: UpdateInvoiceInput) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const inv = await maybe<{ supplier_id: string; invoice_date: string; due_date: string; supplier_total: number; receipts_total: number; file_id: string | null; note: string | null }>(
        db,
        `SELECT supplier_id, invoice_date, due_date, supplier_total, receipts_total, file_id, note FROM supplier_invoices WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenantId, id],
      );
      if (!inv) throw Errors.notFound('invoice');
      const dueDate = input.dueDate ?? inv.due_date;
      if (!isIsoDate(dueDate) || dueDate < inv.invoice_date) throw Errors.badRequest('INVALID_DUE_DATE', 'تاريخ الاستحقاق قبل تاريخ الفاتورة', 'Due date is before the invoice date');
      if (input.fileId) await assertAttachment(db, tenantId, input.fileId, 'SUPPLIER_INVOICE');
      const add = [...new Set(input.addReceiptIds ?? [])];
      let receiptsTotal = inv.receipts_total;
      if (add.length) {
        const receipts = await this.linkableReceipts(ctx, db, tenantId, inv.supplier_id, add);
        receiptsTotal += receipts.reduce((s, r) => s + r.total, 0);
        await this.linkReceipts(db, tenantId, id, inv.supplier_id, add, dueDate);
      }
      if (dueDate !== inv.due_date) {
        await db.query(`UPDATE purchase_receipts SET due_date=$3 WHERE tenant_id=$1 AND invoice_id=$2`, [tenantId, id, dueDate]);
      }
      await db.query(`UPDATE supplier_invoices SET due_date=$3, supplier_total=$4, receipts_total=$5, file_id=$6, note=$7 WHERE tenant_id=$1 AND id=$2`, [
        tenantId,
        id,
        dueDate,
        input.supplierTotal ?? inv.supplier_total,
        receiptsTotal,
        input.fileId === undefined ? inv.file_id : input.fileId,
        input.note === undefined ? inv.note : input.note?.trim() || null,
      ]);
      await audit(db, ctx, {
        tenantId,
        action: 'supplier_invoice.updated',
        entityType: 'supplier_invoice',
        entityId: id,
        before: { dueDate: inv.due_date, supplierTotal: inv.supplier_total, receiptsTotal: inv.receipts_total },
        after: { dueDate, supplierTotal: input.supplierTotal ?? inv.supplier_total, receiptsTotal, addedReceipts: add.length },
      });
      return this.invoiceDetail(db, tenantId, id);
    });
  }

  async uploadInvoiceFile(ctx: AuthContext, input: { fileName: string; contentBase64: string }) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, (db) => storeAttachment(db, this.storage, { tenantId, userId: ctx.userId, purpose: 'SUPPLIER_INVOICE', ...input }));
  }

  async invoiceFile(ctx: AuthContext, id: string) {
    this.assertView(ctx);
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const inv = await maybe<{ file_id: string | null }>(db, `SELECT file_id FROM supplier_invoices WHERE tenant_id=$1 AND id=$2`, [tenantId, id]);
      if (!inv?.file_id) throw Errors.notFound('invoice file');
      return readAttachment(db, this.storage, tenantId, inv.file_id);
    });
  }

  /** الاستلامات اللي تنربط بفاتورة: لنفس المورد، غير مرتبطة، وفي فرع مسموح للمستخدم. */
  private async linkableReceipts(ctx: AuthContext, db: Db, tenantId: string, supplierId: string, ids: string[]) {
    if (ids.length === 0) throw Errors.badRequest('RECEIPTS_REQUIRED', 'اختر استلامًا واحدًا على الأقل تغطيه الفاتورة', 'Select at least one receipt for this invoice');
    const rows = await many<{ id: string; supplier_id: string; branch_id: string; invoice_id: string | null; total: number }>(
      db,
      `SELECT id, supplier_id, branch_id, invoice_id, total FROM purchase_receipts WHERE tenant_id=$1 AND id = ANY($2::uuid[]) FOR UPDATE`,
      [tenantId, ids],
    );
    if (rows.length !== ids.length) throw Errors.notFound('receipt');
    for (const r of rows) {
      assertBranchAccess(ctx, r.branch_id);
      if (r.supplier_id !== supplierId) throw Errors.badRequest('RECEIPT_OTHER_SUPPLIER', 'أحد الاستلامات لمورد ثاني', 'A receipt belongs to another supplier', { receiptId: r.id });
      if (r.invoice_id) throw Errors.conflict('RECEIPT_ALREADY_INVOICED', 'أحد الاستلامات مربوط بفاتورة ثانية', 'A receipt is already linked to another invoice', { receiptId: r.id, invoiceId: r.invoice_id });
    }
    return rows;
  }

  private async linkReceipts(db: Db, tenantId: string, invoiceId: string, supplierId: string, ids: string[], dueDate: string) {
    const r = await db.query(`UPDATE purchase_receipts SET invoice_id=$2, due_date=$5 WHERE tenant_id=$1 AND id = ANY($3::uuid[]) AND supplier_id=$4 AND invoice_id IS NULL`, [
      tenantId,
      invoiceId,
      ids,
      supplierId,
      dueDate,
    ]);
    if (r.rowCount !== ids.length) throw Errors.conflict('RECEIPT_ALREADY_INVOICED', 'أحد الاستلامات مربوط بفاتورة ثانية', 'A receipt is already linked to another invoice');
  }

  private async invoiceDetail(db: Db, tenantId: string, id: string) {
    const inv = await maybe<{ supplierId: string; dueDate: string } & Record<string, unknown>>(
      db,
      `SELECT i.id, i.invoice_no AS "invoiceNo", i.invoice_date AS "invoiceDate", i.due_date AS "dueDate", i.receipts_total AS "receiptsTotal",
              i.supplier_total AS "supplierTotal", i.supplier_total - i.receipts_total AS variance, i.file_id AS "fileId", i.note,
              i.supplier_id AS "supplierId", s.name_ar AS "supplierName", u.full_name AS "createdByName", i.created_at AS "createdAt"
       FROM supplier_invoices i JOIN suppliers s ON s.id=i.supplier_id LEFT JOIN users u ON u.id=i.created_by WHERE i.tenant_id=$1 AND i.id=$2`,
      [tenantId, id],
    );
    if (!inv) throw Errors.notFound('invoice');
    const receipts = await many<{ id: string } & Record<string, unknown>>(
      db,
      `SELECT r.id, r.receipt_no AS "receiptNo", r.received_on AS "receivedOn", r.total, r.po_id AS "poId", po.po_no AS "poNo", b.name_ar AS "branchName",
              coalesce((SELECT sum(t.total) FROM supplier_returns t WHERE t.receipt_id=r.id),0)::bigint AS returned
       FROM purchase_receipts r JOIN purchase_orders po ON po.id=r.po_id JOIN branches b ON b.id=r.branch_id
       WHERE r.tenant_id=$1 AND r.invoice_id=$2 ORDER BY r.received_on, r.receipt_no`,
      [tenantId, id],
    );
    const today = riyadhDate();
    const outstanding = await this.outstandingByDocument(db, tenantId, [inv.supplierId], today);
    const open = receipts.reduce((s, r) => s + (outstanding.get(r.id) ?? 0), 0);
    return {
      ...inv,
      receipts: receipts.map((r) => ({ ...r, outstanding: outstanding.get(r.id) ?? 0 })),
      outstanding: Math.max(0, open),
      status: open <= 0 ? 'PAID' : inv.dueDate < today ? 'OVERDUE' : 'OPEN',
    };
  }

  /** المتبقي على كل مستند بعد توزيع الدفعات والمرتجعات على الأقدم استحقاقًا. */
  private async outstandingByDocument(db: Db, tenantId: string, supplierIds: string[], today: string): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (supplierIds.length === 0) return out;
    const ledgers = await supplierLedgers(db, tenantId, supplierIds);
    for (const l of ledgers.values()) {
      for (const d of supplierPosition(l, today).allocated as AllocatedDocument[]) out.set(d.id, d.outstanding);
    }
    return out;
  }

  // ─────────────── الدفعات ───────────────

  async listPayments(ctx: AuthContext, q: { supplierId?: string; page: number; pageSize: number }) {
    this.assertView(ctx);
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const rows = await many<Record<string, unknown>>(
        db,
        `SELECT p.id, p.payment_no AS "paymentNo", p.amount, p.method, p.paid_on AS "paidOn", p.reference, p.note, p.supplier_id AS "supplierId", s.name_ar AS "supplierName",
                p.branch_id AS "branchId", b.name_ar AS "branchName", sh.shift_no AS "shiftNo", u.full_name AS "createdByName", p.created_at AS "createdAt",
                count(*) OVER()::int AS "totalCount"
         FROM supplier_payments p JOIN suppliers s ON s.id=p.supplier_id JOIN branches b ON b.id=p.branch_id
         LEFT JOIN cashier_shifts sh ON sh.id=p.shift_id LEFT JOIN users u ON u.id=p.created_by
         WHERE p.tenant_id=$1 AND ($2::uuid IS NULL OR p.supplier_id=$2) AND ($3::uuid[] IS NULL OR p.branch_id = ANY($3::uuid[]))
         ORDER BY p.created_at DESC LIMIT $4 OFFSET $5`,
        [tenantId, q.supplierId ?? null, ctx.membership?.branchIds ?? null, q.pageSize, (q.page - 1) * q.pageSize],
      );
      const total = (rows[0]?.totalCount as number | undefined) ?? 0;
      return { total, items: rows.map(({ totalCount: _t, ...r }) => r) };
    });
  }

  /**
   * دفعة لمورد: تنقص المستحق عليه وتُوزَّع على أقدم مستنداته. ما تتجاوز الرصيد المستحق.
   * الدفع النقدي من درج وردية مفتوحة يُسجَّل كخروج نقد من الدرج (بدون قيد ثانٍ: قيد الدفعة يخصم الصندوق).
   */
  async createPayment(ctx: AuthContext, input: CreatePaymentInput) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    if (input.shiftId && input.method !== 'CASH') throw Errors.badRequest('SHIFT_REQUIRES_CASH', 'الدفع من الدرج يكون نقدًا', 'Paying from a drawer must be cash');
    return this.db.tenant(tenantId, async (db) => {
      // قفل المورد يسلسل دفعاته ومرتجعاته، فما يدفع اثنان نفس المستحق مرتين
      const supplier = await maybe<{ name_ar: string }>(db, `SELECT name_ar FROM suppliers WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, input.supplierId]);
      if (!supplier) throw Errors.notFound('supplier');
      const prior = await maybe<{ supplier_id: string; amount: number }>(db, `SELECT supplier_id, amount FROM supplier_payments WHERE tenant_id=$1 AND id=$2`, [tenantId, input.id]);
      if (prior) {
        if (prior.supplier_id !== input.supplierId || prior.amount !== input.amount) throw Errors.conflict('IDEMPOTENCY_MISMATCH', 'رقم العملية مستخدم لدفعة أخرى', 'This operation id belongs to another payment');
        return { ...(await this.paymentDetail(db, tenantId, input.id)), replayed: true };
      }
      let branchId = input.branchId ?? null;
      let shiftNo: number | null = null;
      if (input.shiftId) {
        const shift = await maybe<{ id: string; branch_id: string; status: string; opening_float: number; shift_no: number }>(
          db,
          `SELECT id, branch_id, status, opening_float, shift_no FROM cashier_shifts WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
          [tenantId, input.shiftId],
        );
        if (!shift) throw Errors.notFound('shift');
        if (shift.status !== 'OPEN') throw Errors.conflict('SHIFT_CLOSED', 'الوردية مقفلة', 'Shift is closed');
        if (branchId && branchId !== shift.branch_id) throw Errors.badRequest('SHIFT_OTHER_BRANCH', 'الوردية في فرع ثاني', 'The shift belongs to another branch');
        branchId = shift.branch_id;
        shiftNo = shift.shift_no;
        const expected = await this.shifts.expectedCash(db, tenantId, shift);
        if (input.amount > expected) throw Errors.badRequest('INSUFFICIENT_CASH', 'المبلغ أكبر من النقد المتوقع في الدرج', 'Amount exceeds expected cash in drawer', { expected });
      }
      if (!branchId) throw Errors.badRequest('BRANCH_REQUIRED', 'حدد الفرع اللي يُقيد عليه الدفع', 'Choose the branch for this payment');
      assertBranchAccess(ctx, branchId);
      await loadBranch(db, tenantId, branchId);
      const ledger = (await supplierLedgers(db, tenantId, [input.supplierId])).get(input.supplierId);
      const balance = ledger?.balance ?? 0;
      if (balance <= 0) throw Errors.conflict('NOTHING_DUE', 'ما على المنشأة شيء لهذا المورد', 'Nothing is due to this supplier', { balance });
      if (input.amount > balance) throw Errors.conflict('OVERPAYMENT', 'المبلغ أكبر من المستحق للمورد', 'Amount exceeds the balance due', { balance });
      const no = await one<{ n: number }>(db, `SELECT next_tenant_counter($1,'supplier_payment') AS n`, [tenantId]);
      const today = riyadhDate();
      await db.query(
        `INSERT INTO supplier_payments (id, tenant_id, supplier_id, branch_id, payment_no, amount, method, shift_id, paid_on, reference, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [input.id, tenantId, input.supplierId, branchId, no.n, input.amount, input.method, input.shiftId ?? null, today, input.reference?.trim() || null, input.note?.trim() || null, userId],
      );
      if (input.shiftId) {
        await db.query(`INSERT INTO cash_movements (id, tenant_id, shift_id, kind, amount, reason, created_by) VALUES (gen_random_uuid(),$1,$2,'PAY_OUT',$3,$4,$5)`, [
          tenantId,
          input.shiftId,
          input.amount,
          `دفعة للمورد «${supplier.name_ar}» سند رقم ${no.n}`,
          userId,
        ]);
      }
      await postJournal(db, {
        tenantId,
        branchId,
        entryDate: today,
        sourceType: 'SUPPLIER_PAYMENT',
        sourceId: input.id,
        purpose: 'PAYMENT',
        memo: `دفعة للمورد «${supplier.name_ar}» سند رقم ${no.n}`,
        lines: supplierPaymentPosting({ amount: input.amount, method: input.method }),
        userId,
      });
      await audit(db, ctx, {
        tenantId,
        action: 'supplier.payment',
        entityType: 'supplier',
        entityId: input.supplierId,
        after: { paymentId: input.id, paymentNo: no.n, amount: input.amount, method: input.method, shiftNo, balanceAfter: balance - input.amount },
      });
      return { ...(await this.paymentDetail(db, tenantId, input.id)), replayed: false };
    });
  }

  private async paymentDetail(db: Db, tenantId: string, id: string) {
    const p = await one<{ supplierId: string } & Record<string, unknown>>(
      db,
      `SELECT p.id, p.payment_no AS "paymentNo", p.amount, p.method, p.paid_on AS "paidOn", p.reference, p.note, p.supplier_id AS "supplierId", s.name_ar AS "supplierName",
              p.branch_id AS "branchId", b.name_ar AS "branchName", p.shift_id AS "shiftId", sh.shift_no AS "shiftNo", p.created_at AS "createdAt"
       FROM supplier_payments p JOIN suppliers s ON s.id=p.supplier_id JOIN branches b ON b.id=p.branch_id LEFT JOIN cashier_shifts sh ON sh.id=p.shift_id
       WHERE p.tenant_id=$1 AND p.id=$2`,
      [tenantId, id],
    );
    const ledger = (await supplierLedgers(db, tenantId, [p.supplierId])).get(p.supplierId);
    return { ...p, balanceAfter: ledger?.balance ?? 0 };
  }

  /** الورديات المفتوحة اللي يقدر المستخدم يدفع من درجها. */
  async openShifts(ctx: AuthContext) {
    if (!hasPerm(ctx, 'purchasing.pay')) throw Errors.forbidden('purchasing.pay');
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const rows = await many<{ id: string; branch_id: string; opening_float: number } & Record<string, unknown>>(
        db,
        `SELECT s.id, s.shift_no AS "shiftNo", s.branch_id, s.opening_float, b.name_ar AS "branchName", u.full_name AS "openedBy", s.opened_at AS "openedAt"
         FROM cashier_shifts s JOIN branches b ON b.id=s.branch_id JOIN users u ON u.id=s.opened_by
         WHERE s.tenant_id=$1 AND s.status='OPEN' AND ($2::uuid[] IS NULL OR s.branch_id = ANY($2::uuid[])) ORDER BY s.opened_at`,
        [tenantId, ctx.membership?.branchIds ?? null],
      );
      const out = [];
      for (const r of rows) {
        const { branch_id, opening_float, ...rest } = r;
        out.push({ ...rest, branchId: branch_id, expectedCash: await this.shifts.expectedCash(db, tenantId, { id: r.id, opening_float }) });
      }
      return out;
    });
  }
}
