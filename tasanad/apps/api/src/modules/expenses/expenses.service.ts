import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_KEYS,
  ExpenseError,
  addDaysToDate,
  advanceIssuePosting,
  advanceSettlementPosting,
  autoApprovalMode,
  breakEven,
  budgetCrossing,
  budgetLevel,
  changeBp,
  dueDateFrom,
  duePeriods,
  expensePosting,
  formatSar,
  isIsoDate,
  isPossibleDuplicate,
  maxInclusiveVat,
  parseApprovalLimits,
  type ApprovalMode,
  type ExpenseCategory,
  type MerchantRole,
  type RecurringFrequency,
} from '@tasanad/domain';
import { DbService, many, maybe, one, type Db } from '../../db/db.service.js';
import { Errors } from '../../common/errors.js';
import { audit } from '../../common/audit.js';
import { assertBranchAccess, hasPerm, tenantOf, userOf, type AuthContext } from '../../common/auth-context.js';
import { postJournal, riyadhDate } from '../accounting/ledger.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { loadBranch } from '../orders/order-engine.js';
import { StorageService } from '../storage/storage.service.js';
import { assertAttachment, readAttachment, storeAttachment } from '../storage/attachments.js';
import { assertCanApprove, branchScope, loadSpendSettings, ownerPhone, roleOf, tenantVat } from '../purchasing/spend-policy.js';

export type ExpenseMethod = 'CASH' | 'BANK' | 'PETTY_CASH' | 'PAYABLE';

export interface CreateExpenseInput {
  id: string;
  branchId: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  vat: number;
  expenseDate: string;
  supplierId?: string | null;
  payee?: string | null;
  paymentMethod: ExpenseMethod;
  advanceId?: string | null;
  dueDate?: string | null;
  emergency?: boolean;
  fileId?: string | null;
  /** المستخدم شاف تنبيه التكرار وأكد إنه مصروف جديد */
  confirmDuplicate?: boolean;
}

export interface RecurringInput {
  branchId: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  vat: number;
  supplierId?: string | null;
  payee?: string | null;
  paymentMethod: 'CASH' | 'BANK' | 'PAYABLE';
  dueDays?: number | null;
  frequency: RecurringFrequency;
  nextDate: string;
  endDate?: string | null;
}

export interface SpendSettingsInput {
  expenseLimits: Partial<Record<string, number>>;
  purchaseLimits: Partial<Record<string, number>>;
  expenseAutoApproveMax: number | null;
  purchaseAutoApproveMax: number | null;
  budgetWarnBp: number;
}

interface ExpenseRow {
  id: string;
  branch_id: string;
  expense_no: number;
  category: ExpenseCategory;
  description: string;
  amount: number;
  vat: number;
  expense_date: string;
  supplier_id: string | null;
  payee: string | null;
  payment_method: ExpenseMethod;
  advance_id: string | null;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  created_by: string;
}

const EXPENSE_ROW = `id, branch_id, expense_no, category, description, amount, vat, expense_date, supplier_id, payee, payment_method, advance_id, status, created_by`;

/** "YYYY-MM" ← أول وآخر يوم في الشهر */
export function monthRange(month: string): { from: string; to: string } {
  const [y = 0, m = 1] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
  return { from: `${month}-01`, to: addDaysToDate(next, -1) };
}

export function shiftMonth(month: string, delta: number): string {
  const [y = 0, m = 1] = month.split('-').map(Number);
  const idx = y * 12 + (m - 1) + delta;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

function canSeeAll(ctx: AuthContext): boolean {
  return hasPerm(ctx, 'expenses.view') || hasPerm(ctx, 'expenses.approve') || hasPerm(ctx, 'expenses.manage');
}

/**
 * المصروفات: التسجيل مع صورة الفاتورة، اكتشاف التكرار، الاعتماد بحدود الأدوار، العهد، المصروفات المتكررة،
 * ميزانيات الفروع وتنبيهاتها، التقارير ومقارنة الأشهر ونقطة التعادل. القيد المحاسبي يُرحّل عند الاعتماد فقط.
 */
@Injectable()
export class ExpensesService {
  constructor(
    private readonly db: DbService,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
  ) {}

  // ─────────────── التسجيل ───────────────

  async create(ctx: AuthContext, input: CreateExpenseInput) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    assertBranchAccess(ctx, input.branchId);
    const today = riyadhDate();
    if (!isIsoDate(input.expenseDate) || input.expenseDate > today) throw Errors.badRequest('INVALID_EXPENSE_DATE', 'تاريخ المصروف ما يكون بعد اليوم', 'Expense date cannot be in the future');
    if (input.expenseDate < addDaysToDate(today, -366)) throw Errors.badRequest('INVALID_EXPENSE_DATE', 'تاريخ المصروف أقدم من سنة', 'Expense date is more than a year ago');
    if (input.vat >= input.amount) throw Errors.badRequest('INVALID_VAT', 'الضريبة لازم تكون أقل من المبلغ', 'VAT must be less than the amount');
    if (input.paymentMethod !== 'PETTY_CASH' && input.advanceId) throw Errors.badRequest('ADVANCE_NOT_ALLOWED', 'العهدة تُختار فقط إذا الدفع من العهدة', 'An advance applies only to petty cash');
    return this.db.tenant(tenantId, async (db) => {
      await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 44))`, [input.id]);
      const prior = await maybe<{ created_by: string }>(db, `SELECT created_by FROM expenses WHERE tenant_id=$1 AND id=$2`, [tenantId, input.id]);
      if (prior) {
        if (prior.created_by !== userId) throw Errors.conflict('IDEMPOTENCY_MISMATCH', 'رقم العملية مستخدم لمصروف آخر', 'This operation id belongs to another expense');
        return { ...(await this.detail(db, tenantId, input.id)), replayed: true };
      }
      await loadBranch(db, tenantId, input.branchId);
      if (input.paymentMethod === 'PETTY_CASH') {
        if (!input.advanceId) throw Errors.badRequest('ADVANCE_REQUIRED', 'اختر العهدة اللي صرفت منها', 'Choose the cash advance you paid from');
        // قفل مشترك: التسوية تقفل العهدة حصريًا، فما يدخل مصروف على عهدة تُسوّى في نفس اللحظة
        const adv = await maybe<{ holder_id: string; status: string; branch_id: string }>(
          db,
          `SELECT holder_id, status, branch_id FROM cash_advances WHERE tenant_id=$1 AND id=$2 FOR SHARE`,
          [tenantId, input.advanceId],
        );
        if (!adv) throw Errors.notFound('cash advance');
        if (adv.status !== 'OPEN') throw Errors.conflict('ADVANCE_SETTLED', 'العهدة مسوّاة، ما ينصرف منها', 'This cash advance is already settled');
        if (adv.branch_id !== input.branchId) throw Errors.badRequest('ADVANCE_OTHER_BRANCH', 'العهدة لفرع ثاني', 'The advance belongs to another branch');
        // صاحب العهدة يسجل مصروفاتها حتى لو ما عنده صلاحية تسجيل المصروفات
        if (adv.holder_id !== userId && !hasPerm(ctx, 'expenses.create')) throw Errors.forbidden('expenses.create');
      } else if (!hasPerm(ctx, 'expenses.create')) {
        throw Errors.forbidden('expenses.create');
      }
      let dueDate: string | null = null;
      if (input.supplierId) {
        const s = await maybe<{ payment_terms_days: number }>(db, `SELECT payment_terms_days FROM suppliers WHERE tenant_id=$1 AND id=$2`, [tenantId, input.supplierId]);
        if (!s) throw Errors.notFound('supplier');
        if (input.paymentMethod === 'PAYABLE') dueDate = input.dueDate ?? dueDateFrom(input.expenseDate, s.payment_terms_days);
      } else if (input.paymentMethod === 'PAYABLE') {
        throw Errors.badRequest('SUPPLIER_REQUIRED', 'المصروف الآجل يحتاج موردًا عشان يدخل في مستحقاته', 'A payable expense needs a supplier');
      }
      if (dueDate && (!isIsoDate(dueDate) || dueDate < input.expenseDate)) throw Errors.badRequest('INVALID_DUE_DATE', 'تاريخ الاستحقاق قبل تاريخ المصروف', 'Due date is before the expense date');
      await this.assertVat(db, tenantId, input.amount, input.vat);
      if (input.fileId) await assertAttachment(db, tenantId, input.fileId, 'EXPENSE_RECEIPT');
      const dup = await this.findDuplicate(db, tenantId, input);
      if (dup && !input.confirmDuplicate) {
        throw Errors.conflict(
          'POSSIBLE_DUPLICATE',
          dup.reason === 'SAME_FILE'
            ? `نفس صورة الفاتورة مرفقة بالمصروف رقم ${dup.expenseNo}. إذا متأكد إنه مصروف جديد أكّد التسجيل.`
            : `يشبه المصروف رقم ${dup.expenseNo} (نفس المبلغ والجهة خلال ٣ أيام). إذا متأكد إنه مصروف جديد أكّد التسجيل.`,
          'This looks like an expense that is already recorded. Confirm to record it anyway.',
          { duplicate: dup },
        );
      }
      const settings = await loadSpendSettings(db, tenantId);
      const mode = autoApprovalMode({ amount: input.amount, creatorRole: roleOf(ctx), autoApproveMax: settings.expenseAutoApproveMax });
      const row = await this.insert(db, tenantId, {
        id: input.id,
        branchId: input.branchId,
        category: input.category,
        description: input.description.trim(),
        amount: input.amount,
        vat: input.vat,
        expenseDate: input.expenseDate,
        supplierId: input.supplierId ?? null,
        payee: input.payee?.trim() || null,
        paymentMethod: input.paymentMethod,
        advanceId: input.paymentMethod === 'PETTY_CASH' ? (input.advanceId ?? null) : null,
        dueDate,
        emergency: input.emergency ?? false,
        fileId: input.fileId ?? null,
        duplicateOf: dup?.id ?? null,
        recurringId: null,
        recurringPeriod: null,
        createdBy: userId,
        mode,
      });
      if (mode) await this.postApproved(db, tenantId, row, userId);
      await audit(db, ctx, {
        tenantId,
        action: 'expense.created',
        entityType: 'expense',
        entityId: input.id,
        after: { expenseNo: row.expense_no, amount: input.amount, category: input.category, autoApproval: mode, duplicateOf: dup?.id ?? null },
      });
      return { ...(await this.detail(db, tenantId, input.id)), replayed: false };
    });
  }

  private async assertVat(db: Db, tenantId: string, amount: number, vat: number) {
    if (vat === 0) return;
    const t = await tenantVat(db, tenantId);
    if (!t.vatRegistered) {
      throw Errors.badRequest('VAT_NOT_REGISTERED', 'منشأتك غير مسجلة في ضريبة القيمة المضافة، فالضريبة جزء من المصروف ولا تُفصل', 'Your business is not VAT registered, so VAT is part of the cost');
    }
    if (vat > maxInclusiveVat(amount, t.vatRateBp)) {
      throw Errors.badRequest('INVALID_VAT', `الضريبة أكبر من نسبة ${t.vatRateBp / 100}٪ المضمّنة في المبلغ`, `VAT is more than the ${t.vatRateBp / 100}% included in the amount`, {
        max: maxInclusiveVat(amount, t.vatRateBp),
      });
    }
  }

  private async insert(
    db: Db,
    tenantId: string,
    e: {
      id: string;
      branchId: string;
      category: ExpenseCategory;
      description: string;
      amount: number;
      vat: number;
      expenseDate: string;
      supplierId: string | null;
      payee: string | null;
      paymentMethod: ExpenseMethod;
      advanceId: string | null;
      dueDate: string | null;
      emergency: boolean;
      fileId: string | null;
      duplicateOf: string | null;
      recurringId: string | null;
      recurringPeriod: string | null;
      createdBy: string;
      mode: ApprovalMode | null;
    },
  ): Promise<ExpenseRow> {
    const no = await one<{ n: number }>(db, `SELECT next_tenant_counter($1,'expense') AS n`, [tenantId]);
    return one<ExpenseRow>(
      db,
      `INSERT INTO expenses (id, tenant_id, branch_id, expense_no, category, description, amount, vat, expense_date, supplier_id, payee, payment_method, advance_id, due_date,
                             emergency, recurring_id, recurring_period, file_id, status, approval_mode, decided_by, decided_at, duplicate_of, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,
               CASE WHEN $19::text IS NULL THEN 'PENDING_APPROVAL' ELSE 'APPROVED' END, $19,
               CASE WHEN $19::text = 'OWNER_SELF' THEN $21::uuid END, CASE WHEN $19::text IS NULL THEN NULL ELSE now() END, $20, $21)
       RETURNING ${EXPENSE_ROW}`,
      [
        e.id,
        tenantId,
        e.branchId,
        no.n,
        e.category,
        e.description,
        e.amount,
        e.vat,
        e.expenseDate,
        e.supplierId,
        e.payee,
        e.paymentMethod,
        e.advanceId,
        e.dueDate,
        e.emergency,
        e.recurringId,
        e.recurringPeriod,
        e.fileId,
        e.mode,
        e.duplicateOf,
        e.createdBy,
      ],
    );
  }

  /** مصروف مشابه: نفس صورة الفاتورة، أو نفس المبلغ والجهة خلال ٣ أيام (المرفوض والملغى ما يُحسب). */
  private async findDuplicate(db: Db, tenantId: string, e: Pick<CreateExpenseInput, 'id' | 'amount' | 'expenseDate' | 'supplierId' | 'payee' | 'category' | 'fileId'>) {
    const cols = `id, expense_no AS "expenseNo", expense_date AS "expenseDate", description, amount, status`;
    if (e.fileId) {
      const f = await maybe<{ id: string; expenseNo: number }>(
        db,
        `SELECT ${cols} FROM expenses WHERE tenant_id=$1 AND file_id=$2 AND id<>$3 AND status IN ('PENDING_APPROVAL','APPROVED') ORDER BY created_at DESC LIMIT 1`,
        [tenantId, e.fileId, e.id],
      );
      if (f) return { ...f, reason: 'SAME_FILE' as const };
    }
    const rows = await many<{ id: string; expenseNo: number; expenseDate: string; supplier_id: string | null; payee: string | null; category: ExpenseCategory; amount: number }>(
      db,
      `SELECT ${cols}, supplier_id, payee, category FROM expenses
       WHERE tenant_id=$1 AND amount=$2 AND expense_date BETWEEN $3 AND $4 AND id<>$5 AND status IN ('PENDING_APPROVAL','APPROVED')
       ORDER BY created_at DESC LIMIT 50`,
      [tenantId, e.amount, addDaysToDate(e.expenseDate, -3), addDaysToDate(e.expenseDate, 3), e.id],
    );
    const me = { amount: e.amount, date: e.expenseDate, supplierId: e.supplierId ?? null, payee: e.payee ?? null, category: e.category };
    const hit = rows.find((r) => isPossibleDuplicate(me, { amount: r.amount, date: r.expenseDate, supplierId: r.supplier_id, payee: r.payee, category: r.category }));
    if (!hit) return null;
    const { supplier_id: _s, payee: _p, category: _c, ...rest } = hit;
    return { ...rest, reason: 'SIMILAR' as const };
  }

  // ─────────────── القرار ───────────────

  async approve(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const e = await this.lock(db, tenantId, id);
      assertBranchAccess(ctx, e.branch_id);
      if (e.status !== 'PENDING_APPROVAL') throw Errors.conflict('EXPENSE_DECIDED', 'المصروف تقرر من قبل', 'This expense was already decided', { status: e.status });
      const settings = await loadSpendSettings(db, tenantId);
      assertCanApprove(ctx, { amount: e.amount, creatorId: e.created_by, limits: settings.expenseLimits });
      if (e.advance_id) {
        const adv = await one<{ status: string }>(db, `SELECT status FROM cash_advances WHERE id=$1 FOR SHARE`, [e.advance_id]);
        if (adv.status !== 'OPEN') throw Errors.conflict('ADVANCE_SETTLED', 'العهدة مسوّاة، ما ينصرف منها', 'This cash advance is already settled');
      }
      await db.query(`UPDATE expenses SET status='APPROVED', approval_mode='APPROVER', decided_by=$2, decided_at=now() WHERE id=$1`, [id, userId]);
      await this.postApproved(db, tenantId, e, userId);
      await audit(db, ctx, { tenantId, action: 'expense.approved', entityType: 'expense', entityId: id, after: { amount: e.amount } });
      return this.detail(db, tenantId, id);
    });
  }

  async reject(ctx: AuthContext, id: string, reason: string) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const e = await this.lock(db, tenantId, id);
      assertBranchAccess(ctx, e.branch_id);
      if (e.status !== 'PENDING_APPROVAL') throw Errors.conflict('EXPENSE_DECIDED', 'المصروف تقرر من قبل', 'This expense was already decided', { status: e.status });
      await db.query(`UPDATE expenses SET status='REJECTED', decided_by=$2, decided_at=now(), reject_reason=$3 WHERE id=$1`, [id, userId, reason]);
      await audit(db, ctx, { tenantId, action: 'expense.rejected', entityType: 'expense', entityId: id, after: { reason } });
      return this.detail(db, tenantId, id);
    });
  }

  /** صاحب المصروف يلغيه قبل القرار. */
  async cancel(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const e = await this.lock(db, tenantId, id);
      if (e.created_by !== userId) throw Errors.forbidden('expenses.create');
      if (e.status !== 'PENDING_APPROVAL') throw Errors.conflict('EXPENSE_DECIDED', 'المصروف تقرر من قبل', 'This expense was already decided', { status: e.status });
      await db.query(`UPDATE expenses SET status='CANCELLED', decided_by=$2, decided_at=now() WHERE id=$1`, [id, userId]);
      await audit(db, ctx, { tenantId, action: 'expense.cancelled', entityType: 'expense', entityId: id });
      return this.detail(db, tenantId, id);
    });
  }

  private async lock(db: Db, tenantId: string, id: string): Promise<ExpenseRow> {
    const e = await maybe<ExpenseRow>(db, `SELECT ${EXPENSE_ROW} FROM expenses WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, [tenantId, id]);
    if (!e) throw Errors.notFound('expense');
    return e;
  }

  /** قيد المصروف المعتمد ثم فحص ميزانية الفرع وتنبيه صاحب المنشأة إذا تجاوز حدًا. */
  private async postApproved(db: Db, tenantId: string, e: ExpenseRow, userId: string | null) {
    const vat = await tenantVat(db, tenantId);
    await postJournal(db, {
      tenantId,
      branchId: e.branch_id,
      entryDate: e.expense_date,
      sourceType: 'EXPENSE',
      sourceId: e.id,
      purpose: 'EXPENSE',
      memo: `${EXPENSE_CATEGORIES[e.category].ar}: ${e.description}`,
      lines: expensePosting({ category: e.category, amount: e.amount, vat: e.vat, vatRecoverable: vat.vatRegistered, method: e.payment_method }),
      userId,
    });
    await this.checkBudgets(db, tenantId, e);
  }

  private async checkBudgets(db: Db, tenantId: string, e: Pick<ExpenseRow, 'branch_id' | 'category' | 'expense_date' | 'amount' | 'vat'>) {
    const budgets = await many<{ category: ExpenseCategory | null; monthly_amount: number }>(
      db,
      `SELECT category, monthly_amount FROM expense_budgets WHERE tenant_id=$1 AND branch_id=$2 AND (category IS NULL OR category=$3)`,
      [tenantId, e.branch_id, e.category],
    );
    if (budgets.length === 0) return;
    const settings = await loadSpendSettings(db, tenantId);
    const month = e.expense_date.slice(0, 7);
    const cost = e.amount - e.vat;
    let phone: string | null | undefined;
    for (const b of budgets) {
      const after = await this.monthSpend(db, tenantId, e.branch_id, month, b.category);
      const level = budgetCrossing(after - cost, after, b.monthly_amount, settings.budgetWarnBp);
      if (!level) continue;
      if (phone === undefined) phone = await ownerPhone(db, tenantId);
      // بدون جوال مسجل للمالك ما فيه رسالة؛ التنبيه يبقى ظاهرًا في صفحة الميزانيات
      if (!phone) continue;
      const branch = await one<{ name_ar: string }>(db, `SELECT name_ar FROM branches WHERE id=$1`, [e.branch_id]);
      const cat = b.category ? EXPENSE_CATEGORIES[b.category] : null;
      await this.notifications.enqueue(db, {
        tenantId,
        channel: 'WHATSAPP',
        recipient: phone,
        template: 'BUDGET_ALERT',
        payload: {
          level,
          scope: cat ? `مصروفات «${cat.ar}»` : 'إجمالي المصروفات',
          scopeEn: cat ? `"${cat.en}" expenses` : 'Total expenses',
          branch: branch.name_ar,
          month,
          percent: `${Math.floor((after * 100) / b.monthly_amount)}٪`,
          spent: formatSar(after, 'ar'),
          budget: formatSar(b.monthly_amount, 'ar'),
          spentEn: formatSar(after, 'en'),
          budgetEn: formatSar(b.monthly_amount, 'en'),
        },
        dedupeKey: `budget:${e.branch_id}:${b.category ?? 'ALL'}:${month}:${level}`,
      });
    }
  }

  /** صرف الفرع في شهر (بدون الضريبة القابلة للاسترداد). مصروفات الدرج النقدية تُحسب في الإجمالي وفئة «أخرى». */
  private async monthSpend(db: Db, tenantId: string, branchId: string, month: string, category: ExpenseCategory | null): Promise<number> {
    const { from, to } = monthRange(month);
    const r = await one<{ spent: number }>(
      db,
      `SELECT (coalesce((SELECT sum(amount - vat) FROM expenses
                         WHERE tenant_id=$1 AND branch_id=$2 AND status='APPROVED' AND expense_date BETWEEN $3 AND $4 AND ($5::text IS NULL OR category=$5)),0)
             + CASE WHEN $5::text IS NULL OR $5::text = 'OTHER' THEN coalesce((SELECT sum(cm.amount) FROM cash_movements cm JOIN cashier_shifts s ON s.id=cm.shift_id
                         WHERE cm.tenant_id=$1 AND s.branch_id=$2 AND cm.kind='EXPENSE' AND (cm.created_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $3 AND $4),0)
                    ELSE 0 END)::bigint AS spent`,
      [tenantId, branchId, from, to, category],
    );
    return r.spent;
  }

  // ─────────────── القراءة والمرفقات ───────────────

  async list(
    ctx: AuthContext,
    q: { status?: ExpenseRow['status']; branchId?: string; category?: ExpenseCategory; from?: string; to?: string; advanceId?: string; search?: string; page: number; pageSize: number },
  ) {
    const tenantId = tenantOf(ctx);
    const mineOnly = canSeeAll(ctx) ? null : userOf(ctx);
    if (q.branchId) assertBranchAccess(ctx, q.branchId);
    const search = q.search?.trim() ? `%${q.search.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const no = q.search && /^\d{1,9}$/.test(q.search.trim()) ? Number(q.search.trim()) : null;
    return this.db.tenant(tenantId, async (db) => {
      const rows = await many<Record<string, unknown>>(
        db,
        `SELECT e.id, e.expense_no AS "expenseNo", e.category, e.description, e.amount, e.vat, e.expense_date AS "expenseDate", e.payment_method AS "paymentMethod",
                e.status, e.emergency, e.approval_mode AS "approvalMode", e.file_id IS NOT NULL AS "hasFile", e.duplicate_of IS NOT NULL AS "flaggedDuplicate",
                e.recurring_id IS NOT NULL AS "recurring", e.branch_id AS "branchId", b.name_ar AS "branchName", s.name_ar AS "supplierName", e.payee,
                e.created_by AS "createdBy", cu.full_name AS "createdByName", du.full_name AS "decidedByName", e.created_at AS "createdAt",
                count(*) OVER()::int AS "totalCount"
         FROM expenses e JOIN branches b ON b.id=e.branch_id LEFT JOIN suppliers s ON s.id=e.supplier_id
         LEFT JOIN users cu ON cu.id=e.created_by LEFT JOIN users du ON du.id=e.decided_by
         WHERE e.tenant_id=$1 AND ($2::uuid IS NULL OR e.created_by=$2) AND ($3::uuid[] IS NULL OR e.branch_id = ANY($3::uuid[]))
           AND ($4::text IS NULL OR e.status=$4) AND ($5::uuid IS NULL OR e.branch_id=$5) AND ($6::text IS NULL OR e.category=$6)
           AND ($7::date IS NULL OR e.expense_date >= $7) AND ($8::date IS NULL OR e.expense_date <= $8) AND ($9::uuid IS NULL OR e.advance_id=$9)
           AND ($10::text IS NULL OR e.description ILIKE $10 OR e.payee ILIKE $10 OR s.name_ar ILIKE $10 OR e.expense_no = $11)
         ORDER BY e.emergency AND e.status='PENDING_APPROVAL' DESC, e.created_at DESC LIMIT $12 OFFSET $13`,
        [
          tenantId,
          mineOnly,
          branchScope(ctx),
          q.status ?? null,
          q.branchId ?? null,
          q.category ?? null,
          q.from ?? null,
          q.to ?? null,
          q.advanceId ?? null,
          search,
          no,
          q.pageSize,
          (q.page - 1) * q.pageSize,
        ],
      );
      const total = (rows[0]?.totalCount as number | undefined) ?? 0;
      return { total, items: rows.map(({ totalCount: _t, ...r }) => r) };
    });
  }

  async get(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const d = await this.detail(db, tenantId, id);
      this.assertCanRead(ctx, d);
      return d;
    });
  }

  private assertCanRead(ctx: AuthContext, d: { createdBy: string; branchId: string }) {
    if (!canSeeAll(ctx) && d.createdBy !== ctx.userId) throw Errors.notFound('expense');
    assertBranchAccess(ctx, d.branchId);
  }

  private async detail(db: Db, tenantId: string, id: string) {
    const e = await maybe<{ createdBy: string; branchId: string } & Record<string, unknown>>(
      db,
      `SELECT e.id, e.expense_no AS "expenseNo", e.category, e.description, e.amount, e.vat, e.amount - e.vat AS cost, e.expense_date AS "expenseDate",
              e.payment_method AS "paymentMethod", e.due_date AS "dueDate", e.status, e.emergency, e.approval_mode AS "approvalMode", e.reject_reason AS "rejectReason",
              e.decided_at AS "decidedAt", du.full_name AS "decidedByName", e.file_id AS "fileId", e.branch_id AS "branchId", b.name_ar AS "branchName",
              e.supplier_id AS "supplierId", s.name_ar AS "supplierName", e.payee, e.advance_id AS "advanceId", a.advance_no AS "advanceNo",
              e.recurring_id AS "recurringId", e.recurring_period AS "recurringPeriod", e.duplicate_of AS "duplicateOf", d.expense_no AS "duplicateOfNo",
              e.created_by AS "createdBy", cu.full_name AS "createdByName", e.created_at AS "createdAt"
       FROM expenses e JOIN branches b ON b.id=e.branch_id LEFT JOIN suppliers s ON s.id=e.supplier_id LEFT JOIN cash_advances a ON a.id=e.advance_id
       LEFT JOIN expenses d ON d.id=e.duplicate_of LEFT JOIN users cu ON cu.id=e.created_by LEFT JOIN users du ON du.id=e.decided_by
       WHERE e.tenant_id=$1 AND e.id=$2`,
      [tenantId, id],
    );
    if (!e) throw Errors.notFound('expense');
    return e;
  }

  /** الرفع لمن يقدر يسجل مصروفًا فقط: صلاحية التسجيل، أو صاحب عهدة مفتوحة (يرفق فاتورة ما صرفه منها). */
  async uploadReceipt(ctx: AuthContext, input: { fileName: string; contentBase64: string }) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      if (!hasPerm(ctx, 'expenses.create')) {
        const holder = await maybe(db, `SELECT 1 FROM cash_advances WHERE tenant_id=$1 AND holder_id=$2 AND status='OPEN' LIMIT 1`, [tenantId, userOf(ctx)]);
        if (!holder) throw Errors.forbidden('expenses.create');
      }
      return storeAttachment(db, this.storage, { tenantId, userId: ctx.userId, purpose: 'EXPENSE_RECEIPT', ...input });
    });
  }

  async receiptFile(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const d = await this.detail(db, tenantId, id);
      this.assertCanRead(ctx, d);
      if (!d.fileId) throw Errors.notFound('receipt file');
      return readAttachment(db, this.storage, tenantId, d.fileId as string);
    });
  }

  // ─────────────── العهد ───────────────

  async listAdvances(ctx: AuthContext, q: { status?: 'OPEN' | 'SETTLED' }) {
    const tenantId = tenantOf(ctx);
    const holderOnly = canSeeAll(ctx) ? null : userOf(ctx);
    return this.db.tenant(tenantId, (db) =>
      many(
        db,
        `SELECT a.id, a.advance_no AS "advanceNo", a.amount, a.funded_from AS "fundedFrom", a.purpose, a.status, a.branch_id AS "branchId", b.name_ar AS "branchName",
                a.holder_id AS "holderId", h.full_name AS "holderName", a.issued_at AS "issuedAt", a.settled_at AS "settledAt", a.spent_amount AS "spentAmount",
                a.settlement_amount AS "settlementAmount",
                coalesce((SELECT sum(amount) FROM expenses x WHERE x.advance_id=a.id AND x.status='APPROVED'),0)::bigint AS approved,
                coalesce((SELECT sum(amount) FROM expenses x WHERE x.advance_id=a.id AND x.status='PENDING_APPROVAL'),0)::bigint AS pending
         FROM cash_advances a JOIN branches b ON b.id=a.branch_id JOIN users h ON h.id=a.holder_id
         WHERE a.tenant_id=$1 AND ($2::text IS NULL OR a.status=$2) AND ($3::uuid IS NULL OR a.holder_id=$3) AND ($4::uuid[] IS NULL OR a.branch_id = ANY($4::uuid[]))
         ORDER BY a.status, a.issued_at DESC LIMIT 300`,
        [tenantId, q.status ?? null, holderOnly, branchScope(ctx)],
      ),
    );
  }

  /** صرف عهدة لموظف (من الصندوق أو البنك). */
  async issueAdvance(ctx: AuthContext, input: { id: string; branchId: string; holderId: string; amount: number; fundedFrom: 'CASH' | 'BANK'; purpose: string }) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    assertBranchAccess(ctx, input.branchId);
    return this.db.tenant(tenantId, async (db) => {
      await db.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 45))`, [input.id]);
      const prior = await maybe<{ holder_id: string; amount: number }>(db, `SELECT holder_id, amount FROM cash_advances WHERE tenant_id=$1 AND id=$2`, [tenantId, input.id]);
      if (prior) {
        if (prior.holder_id !== input.holderId || prior.amount !== input.amount) throw Errors.conflict('IDEMPOTENCY_MISMATCH', 'رقم العملية مستخدم لعهدة أخرى', 'This operation id belongs to another advance');
        return { ...(await this.advanceDetail(db, tenantId, input.id)), replayed: true };
      }
      await loadBranch(db, tenantId, input.branchId);
      const holder = await maybe<{ branch_ids: string[] | null }>(db, `SELECT branch_ids FROM memberships WHERE tenant_id=$1 AND user_id=$2 AND status='ACTIVE'`, [tenantId, input.holderId]);
      if (!holder) throw Errors.badRequest('HOLDER_NOT_MEMBER', 'صاحب العهدة لازم يكون موظفًا نشطًا في المنشأة', 'The holder must be an active team member');
      if (holder.branch_ids && !holder.branch_ids.includes(input.branchId)) throw Errors.badRequest('HOLDER_OTHER_BRANCH', 'الموظف ما يعمل في هذا الفرع', 'The holder does not work at this branch');
      const no = await one<{ n: number }>(db, `SELECT next_tenant_counter($1,'cash_advance') AS n`, [tenantId]);
      await db.query(
        `INSERT INTO cash_advances (id, tenant_id, branch_id, advance_no, holder_id, amount, funded_from, purpose, issued_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [input.id, tenantId, input.branchId, no.n, input.holderId, input.amount, input.fundedFrom, input.purpose, userId],
      );
      await postJournal(db, {
        tenantId,
        branchId: input.branchId,
        entryDate: riyadhDate(),
        sourceType: 'CASH_ADVANCE',
        sourceId: input.id,
        purpose: 'ISSUE',
        memo: `عهدة رقم ${no.n}: ${input.purpose}`,
        lines: advanceIssuePosting({ amount: input.amount, fundedFrom: input.fundedFrom }),
        userId,
      });
      await audit(db, ctx, { tenantId, action: 'cash_advance.issued', entityType: 'cash_advance', entityId: input.id, after: { advanceNo: no.n, amount: input.amount, holderId: input.holderId } });
      return { ...(await this.advanceDetail(db, tenantId, input.id)), replayed: false };
    });
  }

  /** الموظفون النشطون اللي يعملون في الفرع: الاسم والدور فقط (بدون جوال أو بريد). */
  async advanceHolders(ctx: AuthContext, branchId: string) {
    const tenantId = tenantOf(ctx);
    assertBranchAccess(ctx, branchId);
    return this.db.tenant(tenantId, (db) =>
      many(
        db,
        `SELECT m.user_id AS "userId", u.full_name AS "fullName", m.role
         FROM memberships m JOIN users u ON u.id=m.user_id
         WHERE m.tenant_id=$1 AND m.status='ACTIVE' AND (m.branch_ids IS NULL OR $2::uuid = ANY(m.branch_ids))
         ORDER BY u.full_name`,
        [tenantId, branchId],
      ),
    );
  }

  async getAdvance(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const a = await this.advanceDetail(db, tenantId, id);
      if (!canSeeAll(ctx) && a.holderId !== ctx.userId) throw Errors.notFound('cash advance');
      assertBranchAccess(ctx, a.branchId);
      return a;
    });
  }

  /**
   * تسوية العهدة مرة واحدة: المصروف المعتمد منها يُخصم، والباقي يرجع للصندوق أو البنك (أو تدفع المنشأة الفرق إذا صرف أكثر).
   * ما تُسوّى وعليها مصروفات بانتظار القرار.
   */
  async settleAdvance(ctx: AuthContext, id: string, input: { method?: 'CASH' | 'BANK' | null }) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const a = await maybe<{ branch_id: string; amount: number; status: string; advance_no: number }>(
        db,
        `SELECT branch_id, amount, status, advance_no FROM cash_advances WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenantId, id],
      );
      if (!a) throw Errors.notFound('cash advance');
      assertBranchAccess(ctx, a.branch_id);
      if (a.status !== 'OPEN') throw Errors.conflict('ADVANCE_SETTLED', 'العهدة مسوّاة من قبل', 'This cash advance is already settled');
      const sums = await one<{ approved: number; pending: number }>(
        db,
        `SELECT coalesce(sum(amount) FILTER (WHERE status='APPROVED'),0)::bigint AS approved, count(*) FILTER (WHERE status='PENDING_APPROVAL')::int AS pending
         FROM expenses WHERE tenant_id=$1 AND advance_id=$2`,
        [tenantId, id],
      );
      if (sums.pending > 0) throw Errors.conflict('ADVANCE_HAS_PENDING', 'فيه مصروفات على العهدة بانتظار القرار، اعتمدها أو ارفضها أول', 'Decide the pending expenses on this advance first', { pending: sums.pending });
      const settlement = a.amount - sums.approved;
      if (settlement !== 0 && !input.method) throw Errors.badRequest('SETTLE_METHOD_REQUIRED', 'حدد هل الفرق نقدًا أو تحويلًا بنكيًا', 'Choose cash or bank for the difference');
      await db.query(
        `UPDATE cash_advances SET status='SETTLED', settled_by=$2, settled_at=now(), spent_amount=$3, settlement_amount=$4, settle_method=$5 WHERE id=$1`,
        [id, userId, sums.approved, settlement, settlement === 0 ? null : input.method],
      );
      await postJournal(db, {
        tenantId,
        branchId: a.branch_id,
        entryDate: riyadhDate(),
        sourceType: 'CASH_ADVANCE',
        sourceId: id,
        purpose: 'SETTLE',
        memo: settlement >= 0 ? `تسوية العهدة رقم ${a.advance_no}: إرجاع المتبقي` : `تسوية العهدة رقم ${a.advance_no}: تعويض صاحبها عن الزيادة`,
        lines: advanceSettlementPosting({ settlementAmount: settlement, method: input.method ?? 'CASH' }),
        userId,
      });
      await audit(db, ctx, { tenantId, action: 'cash_advance.settled', entityType: 'cash_advance', entityId: id, after: { spent: sums.approved, settlement, method: input.method ?? null } });
      return this.advanceDetail(db, tenantId, id);
    });
  }

  private async advanceDetail(db: Db, tenantId: string, id: string) {
    const a = await maybe<{ holderId: string; branchId: string; amount: number; approved: number; pending: number } & Record<string, unknown>>(
      db,
      `SELECT a.id, a.advance_no AS "advanceNo", a.amount, a.funded_from AS "fundedFrom", a.purpose, a.status, a.branch_id AS "branchId", b.name_ar AS "branchName",
              a.holder_id AS "holderId", h.full_name AS "holderName", iu.full_name AS "issuedByName", a.issued_at AS "issuedAt",
              a.settled_at AS "settledAt", su.full_name AS "settledByName", a.spent_amount AS "spentAmount", a.settlement_amount AS "settlementAmount", a.settle_method AS "settleMethod",
              coalesce((SELECT sum(amount) FROM expenses x WHERE x.advance_id=a.id AND x.status='APPROVED'),0)::bigint AS approved,
              coalesce((SELECT sum(amount) FROM expenses x WHERE x.advance_id=a.id AND x.status='PENDING_APPROVAL'),0)::bigint AS pending
       FROM cash_advances a JOIN branches b ON b.id=a.branch_id JOIN users h ON h.id=a.holder_id JOIN users iu ON iu.id=a.issued_by LEFT JOIN users su ON su.id=a.settled_by
       WHERE a.tenant_id=$1 AND a.id=$2`,
      [tenantId, id],
    );
    if (!a) throw Errors.notFound('cash advance');
    const expenses = await many(
      db,
      `SELECT id, expense_no AS "expenseNo", category, description, amount, expense_date AS "expenseDate", status FROM expenses WHERE tenant_id=$1 AND advance_id=$2 ORDER BY created_at`,
      [tenantId, id],
    );
    return { ...a, remaining: a.amount - a.approved - a.pending, expenses };
  }

  // ─────────────── المصروفات المتكررة ───────────────

  async listRecurring(ctx: AuthContext) {
    if (!canSeeAll(ctx)) throw Errors.forbidden('expenses.view');
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, (db) =>
      many(
        db,
        `SELECT r.id, r.category, r.description, r.amount, r.vat, r.payment_method AS "paymentMethod", r.due_days AS "dueDays", r.frequency, r.next_date AS "nextDate",
                r.end_date AS "endDate", r.active, r.last_generated_on AS "lastGeneratedOn", r.branch_id AS "branchId", b.name_ar AS "branchName",
                r.supplier_id AS "supplierId", s.name_ar AS "supplierName", r.payee,
                (SELECT count(*)::int FROM expenses x WHERE x.recurring_id=r.id) AS generated
         FROM recurring_expenses r JOIN branches b ON b.id=r.branch_id LEFT JOIN suppliers s ON s.id=r.supplier_id
         WHERE r.tenant_id=$1 AND ($2::uuid[] IS NULL OR r.branch_id = ANY($2::uuid[]))
         ORDER BY r.active DESC, r.next_date`,
        [tenantId, branchScope(ctx)],
      ),
    );
  }

  async createRecurring(ctx: AuthContext, input: RecurringInput) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    assertBranchAccess(ctx, input.branchId);
    this.assertRecurringDates(input.frequency, input.nextDate, input.endDate ?? null);
    return this.db.tenant(tenantId, async (db) => {
      await loadBranch(db, tenantId, input.branchId);
      await this.assertRecurringParty(db, tenantId, input);
      await this.assertVat(db, tenantId, input.amount, input.vat);
      const r = await one<{ id: string }>(
        db,
        `INSERT INTO recurring_expenses (tenant_id, branch_id, category, description, amount, vat, supplier_id, payee, payment_method, due_days, frequency, next_date, end_date, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
        [
          tenantId,
          input.branchId,
          input.category,
          input.description.trim(),
          input.amount,
          input.vat,
          input.supplierId ?? null,
          input.payee?.trim() || null,
          input.paymentMethod,
          input.paymentMethod === 'PAYABLE' ? (input.dueDays ?? 0) : null,
          input.frequency,
          input.nextDate,
          input.endDate ?? null,
          userId,
        ],
      );
      await audit(db, ctx, { tenantId, action: 'recurring_expense.created', entityType: 'recurring_expense', entityId: r.id, after: { amount: input.amount, frequency: input.frequency } });
      return this.recurringDetail(db, tenantId, r.id);
    });
  }

  async updateRecurring(ctx: AuthContext, id: string, input: Partial<Pick<RecurringInput, 'description' | 'amount' | 'vat' | 'nextDate' | 'endDate' | 'payee'>> & { active?: boolean }) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const r = await maybe<{ branch_id: string; frequency: RecurringFrequency; amount: number; vat: number; next_date: string; end_date: string | null; active: boolean }>(
        db,
        `SELECT branch_id, frequency, amount, vat, next_date, end_date, active FROM recurring_expenses WHERE tenant_id=$1 AND id=$2 FOR UPDATE`,
        [tenantId, id],
      );
      if (!r) throw Errors.notFound('recurring expense');
      assertBranchAccess(ctx, r.branch_id);
      const amount = input.amount ?? r.amount;
      const vat = input.vat ?? r.vat;
      if (vat >= amount) throw Errors.badRequest('INVALID_VAT', 'الضريبة لازم تكون أقل من المبلغ', 'VAT must be less than the amount');
      await this.assertVat(db, tenantId, amount, vat);
      const nextDate = input.nextDate ?? r.next_date;
      const endDate = input.endDate === undefined ? r.end_date : input.endDate;
      if (input.nextDate !== undefined || input.endDate !== undefined) this.assertRecurringDates(r.frequency, nextDate, endDate, input.nextDate === undefined);
      await db.query(
        `UPDATE recurring_expenses SET description=coalesce($3, description), amount=$4, vat=$5, next_date=$6, end_date=$7, active=$8, payee=CASE WHEN $9::boolean THEN $10 ELSE payee END
         WHERE id=$1 AND tenant_id=$2`,
        [id, tenantId, input.description?.trim() || null, amount, vat, nextDate, endDate, input.active ?? r.active, input.payee !== undefined, input.payee?.trim() || null],
      );
      await audit(db, ctx, {
        tenantId,
        action: 'recurring_expense.updated',
        entityType: 'recurring_expense',
        entityId: id,
        before: { amount: r.amount, nextDate: r.next_date, active: r.active },
        after: { amount, nextDate, active: input.active ?? r.active },
      });
      return this.recurringDetail(db, tenantId, id);
    });
  }

  private assertRecurringDates(frequency: RecurringFrequency, nextDate: string, endDate: string | null, keepNext = false) {
    if (!isIsoDate(nextDate) || (!keepNext && nextDate < riyadhDate())) throw Errors.badRequest('INVALID_NEXT_DATE', 'تاريخ الاستحقاق القادم لازم يكون اليوم أو بعده', 'Next date must be today or later');
    if (frequency !== 'WEEKLY' && Number(nextDate.slice(8, 10)) > 28) {
      throw Errors.badRequest('INVALID_NEXT_DATE', 'اختر يومًا من ١ إلى ٢٨ عشان يتكرر كل شهر بنفس اليوم', 'Pick a day between 1 and 28 so it repeats on the same day each month');
    }
    if (endDate && (!isIsoDate(endDate) || endDate < nextDate)) throw Errors.badRequest('INVALID_END_DATE', 'تاريخ النهاية قبل التاريخ القادم', 'End date is before the next date');
  }

  private async assertRecurringParty(db: Db, tenantId: string, input: Pick<RecurringInput, 'supplierId' | 'paymentMethod'>) {
    if (input.supplierId) {
      const s = await maybe(db, `SELECT 1 FROM suppliers WHERE tenant_id=$1 AND id=$2`, [tenantId, input.supplierId]);
      if (!s) throw Errors.notFound('supplier');
    } else if (input.paymentMethod === 'PAYABLE') {
      throw Errors.badRequest('SUPPLIER_REQUIRED', 'المصروف الآجل يحتاج موردًا عشان يدخل في مستحقاته', 'A payable expense needs a supplier');
    }
  }

  private async recurringDetail(db: Db, tenantId: string, id: string) {
    return one(
      db,
      `SELECT r.id, r.category, r.description, r.amount, r.vat, r.payment_method AS "paymentMethod", r.due_days AS "dueDays", r.frequency, r.next_date AS "nextDate",
              r.end_date AS "endDate", r.active, r.last_generated_on AS "lastGeneratedOn", r.branch_id AS "branchId", r.supplier_id AS "supplierId", r.payee
       FROM recurring_expenses r WHERE r.tenant_id=$1 AND r.id=$2`,
      [tenantId, id],
    );
  }

  /**
   * يولّد المصروفات المتكررة اللي حان موعدها (يشغله العامل الخلفي). كل فترة تتولد مرة وحدة فقط
   * (قيد فريد على المصروف المتكرر + الفترة)، والاعتماد يتبع دور منشئ القالب وحدود الاعتماد التلقائي.
   */
  async generateDue(now: Date = new Date()): Promise<number> {
    const today = riyadhDate(now);
    const tenants = await this.db.platform((db) =>
      many<{ tenant_id: string }>(
        db,
        `SELECT DISTINCT r.tenant_id FROM recurring_expenses r JOIN tenants t ON t.id=r.tenant_id
         WHERE r.active AND r.next_date <= $1 AND (r.end_date IS NULL OR r.next_date <= r.end_date) AND t.status IN ('ACTIVE','GRACE')`,
        [today],
      ),
    );
    let created = 0;
    for (const t of tenants) {
      try {
        created += await this.db.tenant(t.tenant_id, (db) => this.generateForTenant(db, t.tenant_id, today));
      } catch (e) {
        console.error('recurring expenses failed for tenant', t.tenant_id, e);
      }
    }
    return created;
  }

  private async generateForTenant(db: Db, tenantId: string, today: string): Promise<number> {
    const rows = await many<{
      id: string;
      branch_id: string;
      category: ExpenseCategory;
      description: string;
      amount: number;
      vat: number;
      supplier_id: string | null;
      payee: string | null;
      payment_method: 'CASH' | 'BANK' | 'PAYABLE';
      due_days: number | null;
      frequency: RecurringFrequency;
      next_date: string;
      end_date: string | null;
      created_by: string;
    }>(
      db,
      `SELECT id, branch_id, category, description, amount, vat, supplier_id, payee, payment_method, due_days, frequency, next_date, end_date, created_by
       FROM recurring_expenses WHERE tenant_id=$1 AND active AND next_date <= $2 FOR UPDATE SKIP LOCKED`,
      [tenantId, today],
    );
    if (rows.length === 0) return 0;
    const settings = await loadSpendSettings(db, tenantId);
    let created = 0;
    for (const r of rows) {
      const { periods, nextDate } = duePeriods({ frequency: r.frequency, nextDate: r.next_date, today, endDate: r.end_date });
      const creator = await maybe<{ role: MerchantRole }>(db, `SELECT role FROM memberships WHERE tenant_id=$1 AND user_id=$2 AND status='ACTIVE'`, [tenantId, r.created_by]);
      for (const period of periods) {
        const exists = await maybe(db, `SELECT 1 FROM expenses WHERE recurring_id=$1 AND recurring_period=$2`, [r.id, period]);
        if (exists) continue;
        const mode = creator ? autoApprovalMode({ amount: r.amount, creatorRole: creator.role, autoApproveMax: settings.expenseAutoApproveMax }) : null;
        const row = await this.insert(db, tenantId, {
          id: randomUUID(),
          branchId: r.branch_id,
          category: r.category,
          description: r.description,
          amount: r.amount,
          vat: r.vat,
          expenseDate: period,
          supplierId: r.supplier_id,
          payee: r.payee,
          paymentMethod: r.payment_method,
          advanceId: null,
          dueDate: r.payment_method === 'PAYABLE' ? addDaysToDate(period, r.due_days ?? 0) : null,
          emergency: false,
          fileId: null,
          duplicateOf: null,
          recurringId: r.id,
          recurringPeriod: period,
          createdBy: r.created_by,
          mode,
        });
        if (mode) await this.postApproved(db, tenantId, row, null);
        await audit(db, null, { tenantId, action: 'expense.generated', entityType: 'expense', entityId: row.id, after: { recurringId: r.id, period, autoApproval: mode } });
        created++;
      }
      const finished = !!r.end_date && nextDate > r.end_date;
      await db.query(`UPDATE recurring_expenses SET next_date=$2, last_generated_on=$3, active=$4 WHERE id=$1`, [r.id, nextDate, today, !finished]);
    }
    return created;
  }

  // ─────────────── الميزانيات ───────────────

  async budgets(ctx: AuthContext, q: { month?: string }) {
    if (!canSeeAll(ctx)) throw Errors.forbidden('expenses.view');
    const tenantId = tenantOf(ctx);
    const month = q.month ?? riyadhDate().slice(0, 7);
    return this.db.tenant(tenantId, async (db) => {
      const settings = await loadSpendSettings(db, tenantId);
      const rows = await many<{ id: string; branch_id: string; branch_name: string; category: ExpenseCategory | null; monthly_amount: number }>(
        db,
        `SELECT eb.id, eb.branch_id, b.name_ar AS branch_name, eb.category, eb.monthly_amount FROM expense_budgets eb JOIN branches b ON b.id=eb.branch_id
         WHERE eb.tenant_id=$1 AND ($2::uuid[] IS NULL OR eb.branch_id = ANY($2::uuid[])) ORDER BY b.name_ar, eb.category NULLS FIRST`,
        [tenantId, branchScope(ctx)],
      );
      const items = [];
      for (const r of rows) {
        const spent = await this.monthSpend(db, tenantId, r.branch_id, month, r.category);
        items.push({
          id: r.id,
          branchId: r.branch_id,
          branchName: r.branch_name,
          category: r.category,
          monthlyAmount: r.monthly_amount,
          spent,
          remaining: r.monthly_amount - spent,
          usedBp: Math.round((spent * 10_000) / r.monthly_amount),
          level: budgetLevel(spent, r.monthly_amount, settings.budgetWarnBp),
        });
      }
      return { month, warnBp: settings.budgetWarnBp, items };
    });
  }

  async setBudget(ctx: AuthContext, input: { branchId: string; category: ExpenseCategory | null; monthlyAmount: number }) {
    const tenantId = tenantOf(ctx);
    const userId = userOf(ctx);
    assertBranchAccess(ctx, input.branchId);
    return this.db.tenant(tenantId, async (db) => {
      await loadBranch(db, tenantId, input.branchId);
      const before = await maybe<{ monthly_amount: number }>(
        db,
        `SELECT monthly_amount FROM expense_budgets WHERE tenant_id=$1 AND branch_id=$2 AND category IS NOT DISTINCT FROM $3`,
        [tenantId, input.branchId, input.category],
      );
      const r = await one<{ id: string }>(
        db,
        `INSERT INTO expense_budgets (tenant_id, branch_id, category, monthly_amount, updated_by) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (branch_id, category) DO UPDATE SET monthly_amount=EXCLUDED.monthly_amount, updated_by=EXCLUDED.updated_by RETURNING id`,
        [tenantId, input.branchId, input.category, input.monthlyAmount, userId],
      );
      await audit(db, ctx, {
        tenantId,
        action: 'expense_budget.set',
        entityType: 'expense_budget',
        entityId: r.id,
        before: before ? { monthlyAmount: before.monthly_amount } : undefined,
        after: { branchId: input.branchId, category: input.category, monthlyAmount: input.monthlyAmount },
      });
      return { id: r.id };
    });
  }

  async deleteBudget(ctx: AuthContext, id: string) {
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const b = await maybe<{ branch_id: string; category: string | null; monthly_amount: number }>(
        db,
        `SELECT branch_id, category, monthly_amount FROM expense_budgets WHERE tenant_id=$1 AND id=$2`,
        [tenantId, id],
      );
      if (!b) throw Errors.notFound('budget');
      assertBranchAccess(ctx, b.branch_id);
      await db.query(`DELETE FROM expense_budgets WHERE id=$1`, [id]);
      await audit(db, ctx, { tenantId, action: 'expense_budget.deleted', entityType: 'expense_budget', entityId: id, before: { branchId: b.branch_id, category: b.category, monthlyAmount: b.monthly_amount } });
      return { ok: true };
    });
  }

  // ─────────────── إعدادات الصرف ───────────────

  async getSettings(ctx: AuthContext) {
    if (!(['settings.manage', 'expenses.approve', 'expenses.manage', 'purchasing.approve'] as const).some((p) => hasPerm(ctx, p))) throw Errors.forbidden('settings.manage');
    const tenantId = tenantOf(ctx);
    return this.db.tenant(tenantId, (db) => loadSpendSettings(db, tenantId));
  }

  async updateSettings(ctx: AuthContext, input: SpendSettingsInput) {
    const tenantId = tenantOf(ctx);
    let expenseLimits: Partial<Record<MerchantRole, number>>;
    let purchaseLimits: Partial<Record<MerchantRole, number>>;
    try {
      expenseLimits = parseApprovalLimits(input.expenseLimits);
      purchaseLimits = parseApprovalLimits(input.purchaseLimits);
    } catch (e) {
      if (e instanceof ExpenseError) throw Errors.badRequest('INVALID_LIMITS', 'حدود الاعتماد غير صحيحة', e.message);
      throw e;
    }
    return this.db.tenant(tenantId, async (db) => {
      const before = await loadSpendSettings(db, tenantId);
      await db.query(
        `INSERT INTO spend_settings (tenant_id, expense_limits, purchase_limits, expense_auto_approve_max, purchase_auto_approve_max, budget_warn_bp, updated_by, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7, now())
         ON CONFLICT (tenant_id) DO UPDATE SET expense_limits=EXCLUDED.expense_limits, purchase_limits=EXCLUDED.purchase_limits,
           expense_auto_approve_max=EXCLUDED.expense_auto_approve_max, purchase_auto_approve_max=EXCLUDED.purchase_auto_approve_max,
           budget_warn_bp=EXCLUDED.budget_warn_bp, updated_by=EXCLUDED.updated_by, updated_at=now()`,
        [tenantId, JSON.stringify(expenseLimits), JSON.stringify(purchaseLimits), input.expenseAutoApproveMax, input.purchaseAutoApproveMax, input.budgetWarnBp, ctx.userId],
      );
      const after = await loadSpendSettings(db, tenantId);
      await audit(db, ctx, { tenantId, action: 'spend_settings.updated', entityType: 'tenant', entityId: tenantId, before, after });
      return after;
    });
  }

  // ─────────────── التقارير ───────────────

  /** تقرير شهر: حسب الفئة مع مقارنة بالشهر السابق، الطارئة، طرق الدفع، أعلى الجهات، وآخر ٦ أشهر. */
  async report(ctx: AuthContext, q: { month?: string; branchId?: string }) {
    if (!canSeeAll(ctx)) throw Errors.forbidden('expenses.view');
    const tenantId = tenantOf(ctx);
    if (q.branchId) assertBranchAccess(ctx, q.branchId);
    const month = q.month ?? riyadhDate().slice(0, 7);
    const prev = shiftMonth(month, -1);
    const scope = branchScope(ctx);
    return this.db.tenant(tenantId, async (db) => {
      const cur = await this.categoryTotals(db, tenantId, month, q.branchId ?? null, scope);
      const old = await this.categoryTotals(db, tenantId, prev, q.branchId ?? null, scope);
      const byCategory = EXPENSE_CATEGORY_KEYS.map((c) => {
        const a = cur.byCategory.get(c) ?? { amount: 0, count: 0 };
        const p = old.byCategory.get(c)?.amount ?? 0;
        return { category: c, amount: a.amount, count: a.count, previous: p, changeBp: changeBp(p, a.amount) };
      }).filter((r) => r.amount > 0 || r.previous > 0);
      const { from, to } = monthRange(month);
      const extra = await one<{ emergency_count: number; emergency_amount: number; pending_count: number; pending_amount: number }>(
        db,
        `SELECT count(*) FILTER (WHERE status='APPROVED' AND emergency)::int AS emergency_count,
                coalesce(sum(amount - vat) FILTER (WHERE status='APPROVED' AND emergency),0)::bigint AS emergency_amount,
                count(*) FILTER (WHERE status='PENDING_APPROVAL')::int AS pending_count,
                coalesce(sum(amount - vat) FILTER (WHERE status='PENDING_APPROVAL'),0)::bigint AS pending_amount
         FROM expenses WHERE tenant_id=$1 AND expense_date BETWEEN $2 AND $3 AND ($4::uuid IS NULL OR branch_id=$4) AND ($5::uuid[] IS NULL OR branch_id = ANY($5::uuid[]))`,
        [tenantId, from, to, q.branchId ?? null, scope],
      );
      const byMethod = await many(
        db,
        `SELECT payment_method AS method, count(*)::int AS count, sum(amount - vat)::bigint AS amount FROM expenses
         WHERE tenant_id=$1 AND status='APPROVED' AND expense_date BETWEEN $2 AND $3 AND ($4::uuid IS NULL OR branch_id=$4) AND ($5::uuid[] IS NULL OR branch_id = ANY($5::uuid[]))
         GROUP BY payment_method ORDER BY amount DESC`,
        [tenantId, from, to, q.branchId ?? null, scope],
      );
      const topPayees = await many(
        db,
        `SELECT coalesce(s.name_ar, e.payee) AS name, count(*)::int AS count, sum(e.amount - e.vat)::bigint AS amount FROM expenses e LEFT JOIN suppliers s ON s.id=e.supplier_id
         WHERE e.tenant_id=$1 AND e.status='APPROVED' AND e.expense_date BETWEEN $2 AND $3 AND coalesce(s.name_ar, e.payee) IS NOT NULL
           AND ($4::uuid IS NULL OR e.branch_id=$4) AND ($5::uuid[] IS NULL OR e.branch_id = ANY($5::uuid[]))
         GROUP BY 1 ORDER BY amount DESC LIMIT 5`,
        [tenantId, from, to, q.branchId ?? null, scope],
      );
      const months = [];
      for (let i = 5; i >= 0; i--) {
        const m = shiftMonth(month, -i);
        const t = i === 0 ? cur : i === 1 ? old : await this.categoryTotals(db, tenantId, m, q.branchId ?? null, scope);
        months.push({ month: m, expenses: t.total, drawer: t.drawer, total: t.total + t.drawer });
      }
      return {
        month,
        previousMonth: prev,
        total: cur.total + cur.drawer,
        previousTotal: old.total + old.drawer,
        changeBp: changeBp(old.total + old.drawer, cur.total + cur.drawer),
        byCategory,
        drawer: { amount: cur.drawer, previous: old.drawer, changeBp: changeBp(old.drawer, cur.drawer) },
        emergency: { count: extra.emergency_count, amount: extra.emergency_amount },
        pending: { count: extra.pending_count, amount: extra.pending_amount },
        byMethod,
        topPayees,
        months,
      };
    });
  }

  private async categoryTotals(db: Db, tenantId: string, month: string, branchId: string | null, scope: string[] | null) {
    const { from, to } = monthRange(month);
    const rows = await many<{ category: ExpenseCategory; amount: number; count: number }>(
      db,
      `SELECT category, sum(amount - vat)::bigint AS amount, count(*)::int AS count FROM expenses
       WHERE tenant_id=$1 AND status='APPROVED' AND expense_date BETWEEN $2 AND $3 AND ($4::uuid IS NULL OR branch_id=$4) AND ($5::uuid[] IS NULL OR branch_id = ANY($5::uuid[]))
       GROUP BY category`,
      [tenantId, from, to, branchId, scope],
    );
    const drawer = await one<{ amount: number }>(
      db,
      `SELECT coalesce(sum(cm.amount),0)::bigint AS amount FROM cash_movements cm JOIN cashier_shifts s ON s.id=cm.shift_id
       WHERE cm.tenant_id=$1 AND cm.kind='EXPENSE' AND (cm.created_at AT TIME ZONE 'Asia/Riyadh')::date BETWEEN $2 AND $3
         AND ($4::uuid IS NULL OR s.branch_id=$4) AND ($5::uuid[] IS NULL OR s.branch_id = ANY($5::uuid[]))`,
      [tenantId, from, to, branchId, scope],
    );
    return {
      byCategory: new Map(rows.map((r) => [r.category, { amount: r.amount, count: r.count }])),
      total: rows.reduce((s, r) => s + r.amount, 0),
      drawer: drawer.amount,
    };
  }

  /**
   * نقطة التعادل من دفتر الأستاذ لفترة: المبيعات الصافية (٤٠٠٠ − ٤٢٠٠)، والتكاليف المتغيرة (تكلفة البضاعة ٥٠٠٠ + الهدر ٥١٠٠
   * + رسوم المدفوعات والمنصة ٦٩٠٠)، والثابتة (٦١٠٠–٦٨٠٠). عجز وفائض الصندوق (٦٩٥٠) خارج الحساب.
   */
  async breakEven(ctx: AuthContext, q: { from?: string; to?: string; branchId?: string }) {
    const tenantId = tenantOf(ctx);
    if (q.branchId) assertBranchAccess(ctx, q.branchId);
    const lastMonth = monthRange(shiftMonth(riyadhDate().slice(0, 7), -1));
    const from = q.from ?? lastMonth.from;
    const to = q.to ?? lastMonth.to;
    if (!isIsoDate(from) || !isIsoDate(to) || to < from) throw Errors.badRequest('INVALID_PERIOD', 'الفترة غير صحيحة', 'Invalid period');
    return this.db.tenant(tenantId, async (db) => {
      const r = await one<{ sales: number; variable: number; fixed: number }>(
        db,
        `SELECT coalesce(sum(CASE WHEN a.code='4000' THEN l.credit - l.debit WHEN a.code='4200' THEN l.credit - l.debit ELSE 0 END),0)::bigint AS sales,
                coalesce(sum(CASE WHEN a.code IN ('5000','5100','6900') THEN l.debit - l.credit ELSE 0 END),0)::bigint AS variable,
                coalesce(sum(CASE WHEN a.code IN ('6100','6200','6300','6400','6500','6600','6700','6800') THEN l.debit - l.credit ELSE 0 END),0)::bigint AS fixed
         FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id JOIN accounts a ON a.id=l.account_id
         WHERE l.tenant_id=$1 AND e.entry_date BETWEEN $2 AND $3 AND ($4::uuid IS NULL OR l.branch_id=$4) AND ($5::uuid[] IS NULL OR l.branch_id = ANY($5::uuid[]))`,
        [tenantId, from, to, q.branchId ?? null, branchScope(ctx)],
      );
      const fixedByAccount = await many(
        db,
        `SELECT a.code, a.name_ar AS "nameAr", a.name_en AS "nameEn", sum(l.debit - l.credit)::bigint AS amount
         FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id JOIN accounts a ON a.id=l.account_id
         WHERE l.tenant_id=$1 AND e.entry_date BETWEEN $2 AND $3 AND a.code IN ('6100','6200','6300','6400','6500','6600','6700','6800')
           AND ($4::uuid IS NULL OR l.branch_id=$4) AND ($5::uuid[] IS NULL OR l.branch_id = ANY($5::uuid[]))
         GROUP BY a.code, a.name_ar, a.name_en HAVING sum(l.debit - l.credit) <> 0 ORDER BY a.code`,
        [tenantId, from, to, q.branchId ?? null, branchScope(ctx)],
      );
      const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
      const result = breakEven({ sales: Math.max(0, r.sales), variableCosts: Math.max(0, r.variable), fixedCosts: Math.max(0, r.fixed) });
      return { from, to, days, ...result, fixedByAccount };
    });
  }
}
