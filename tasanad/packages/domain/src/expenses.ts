import { assertNonNegativeHalalas, type Halalas } from './money.js';
import { ACCOUNTS, validateJournal, type JournalLineDraft } from './accounting.js';
import { ROLE_LABELS, type MerchantRole } from './permissions.js';
import { addDaysToDate } from './bookings.js';
import { dateDiffDays } from './purchasing.js';

/**
 * المصروفات (القسم ٤٢): الفئات وحساباتها، الاعتماد وحدوده، الميزانيات، كشف التكرار، المتكرر، ونقطة التعادل.
 */

export class ExpenseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExpenseError';
  }
}

export type ExpenseCategory =
  | 'RENT'
  | 'SALARIES'
  | 'ELECTRICITY'
  | 'WATER'
  | 'INTERNET'
  | 'MAINTENANCE'
  | 'RAW_MATERIALS'
  | 'SUBSCRIPTIONS'
  | 'FEES'
  | 'MARKETING'
  | 'OTHER';

/**
 * FIXED: ثابت شهريًا تقريبًا (يدخل نقطة التعادل كتكلفة ثابتة).
 * VARIABLE: يتغير مع المبيعات (المواد الخام غير المتتبعة في المخزون).
 */
export const EXPENSE_CATEGORIES: Record<ExpenseCategory, { ar: string; en: string; account: string; behavior: 'FIXED' | 'VARIABLE' }> = {
  RENT: { ar: 'الإيجار', en: 'Rent', account: '6100', behavior: 'FIXED' },
  SALARIES: { ar: 'الرواتب', en: 'Salaries', account: '6200', behavior: 'FIXED' },
  ELECTRICITY: { ar: 'الكهرباء', en: 'Electricity', account: '6300', behavior: 'FIXED' },
  WATER: { ar: 'المياه', en: 'Water', account: '6300', behavior: 'FIXED' },
  INTERNET: { ar: 'الإنترنت والاتصالات', en: 'Internet & telecom', account: '6400', behavior: 'FIXED' },
  MAINTENANCE: { ar: 'الصيانة', en: 'Maintenance', account: '6500', behavior: 'FIXED' },
  RAW_MATERIALS: { ar: 'المواد الخام', en: 'Raw materials', account: ACCOUNTS.COGS, behavior: 'VARIABLE' },
  SUBSCRIPTIONS: { ar: 'الاشتراكات', en: 'Subscriptions', account: '6600', behavior: 'FIXED' },
  FEES: { ar: 'الرسوم', en: 'Fees', account: '6600', behavior: 'FIXED' },
  MARKETING: { ar: 'التسويق', en: 'Marketing', account: ACCOUNTS.MARKETING, behavior: 'FIXED' },
  OTHER: { ar: 'مصروفات أخرى', en: 'Other', account: '6800', behavior: 'FIXED' },
};

export const EXPENSE_CATEGORY_KEYS = Object.keys(EXPENSE_CATEGORIES) as ExpenseCategory[];

export type ExpensePaymentMethod = 'CASH' | 'BANK' | 'PETTY_CASH' | 'PAYABLE';

function creditAccount(method: ExpensePaymentMethod): string {
  switch (method) {
    case 'CASH':
      return ACCOUNTS.CASH;
    case 'BANK':
      return ACCOUNTS.BANK;
    case 'PETTY_CASH':
      return ACCOUNTS.PETTY_CASH;
    case 'PAYABLE':
      return ACCOUNTS.PAYABLE;
  }
}

/**
 * قيد المصروف عند اعتماده:
 *   مدين  حساب الفئة (الصافي، أو الإجمالي إذا الضريبة ما تُسترد)
 *   مدين  ضريبة المدخلات (إذا المنشأة مسجلة)
 *   دائن  الصندوق / البنك / العهد / الذمم الدائنة
 */
export function expensePosting(input: { category: ExpenseCategory; amount: Halalas; vat: Halalas; vatRecoverable: boolean; method: ExpensePaymentMethod }): JournalLineDraft[] {
  assertNonNegativeHalalas(input.amount, 'amount');
  assertNonNegativeHalalas(input.vat, 'vat');
  if (input.amount === 0) throw new ExpenseError('amount must be positive');
  if (input.vat >= input.amount) throw new ExpenseError('vat must be less than the amount');
  const vat = input.vatRecoverable ? input.vat : 0;
  const lines: JournalLineDraft[] = [{ accountCode: EXPENSE_CATEGORIES[input.category].account, debit: input.amount - vat, credit: 0 }];
  if (vat > 0) lines.push({ accountCode: ACCOUNTS.VAT_INPUT, debit: vat, credit: 0 });
  lines.push({ accountCode: creditAccount(input.method), debit: 0, credit: input.amount });
  validateJournal(lines);
  return lines;
}

/** أعلى ضريبة ممكنة داخل مبلغ شامل الضريبة (تقريب للأعلى لتحمّل فرق الهللة في الفواتير). */
export function maxInclusiveVat(amount: Halalas, vatRateBp: number): Halalas {
  assertNonNegativeHalalas(amount, 'amount');
  return Number((BigInt(amount) * BigInt(vatRateBp) + BigInt(10_000 + vatRateBp) - 1n) / BigInt(10_000 + vatRateBp));
}

/** الضريبة المضمنة في مبلغ شامل (تقريب نصف للأعلى). */
export function inclusiveVat(amount: Halalas, vatRateBp: number): Halalas {
  assertNonNegativeHalalas(amount, 'amount');
  const d = BigInt(10_000 + vatRateBp);
  return Number((BigInt(amount) * BigInt(vatRateBp) * 2n + d) / (2n * d));
}

// ─────────────── العهد ───────────────

export function advanceIssuePosting(input: { amount: Halalas; fundedFrom: 'CASH' | 'BANK' }): JournalLineDraft[] {
  const lines = [
    { accountCode: ACCOUNTS.PETTY_CASH, debit: input.amount, credit: 0 },
    { accountCode: input.fundedFrom === 'CASH' ? ACCOUNTS.CASH : ACCOUNTS.BANK, debit: 0, credit: input.amount },
  ];
  validateJournal(lines);
  return lines;
}

/**
 * تسوية العهدة: الرصيد = المبلغ − المصروف المعتمد منها.
 * موجب: يرجعه الموظف (مدين الصندوق/البنك، دائن العهد). سالب: تعوّض المنشأة الموظف (العكس). صفر: بدون قيد.
 */
export function advanceSettlement(input: { amount: Halalas; spent: Halalas }): { settlementAmount: number } {
  assertNonNegativeHalalas(input.amount, 'amount');
  assertNonNegativeHalalas(input.spent, 'spent');
  return { settlementAmount: input.amount - input.spent };
}

export function advanceSettlementPosting(input: { settlementAmount: number; method: 'CASH' | 'BANK' }): JournalLineDraft[] {
  if (input.settlementAmount === 0) return [];
  const money = input.method === 'CASH' ? ACCOUNTS.CASH : ACCOUNTS.BANK;
  const v = Math.abs(input.settlementAmount);
  const lines =
    input.settlementAmount > 0
      ? [
          { accountCode: money, debit: v, credit: 0 },
          { accountCode: ACCOUNTS.PETTY_CASH, debit: 0, credit: v },
        ]
      : [
          { accountCode: ACCOUNTS.PETTY_CASH, debit: v, credit: 0 },
          { accountCode: money, debit: 0, credit: v },
        ];
  validateJournal(lines);
  return lines;
}

// ─────────────── الاعتماد ───────────────

export type ApprovalMode = 'APPROVER' | 'OWNER_SELF' | 'AUTO_LIMIT';

/** الأدوار التي يُضبط لها حد اعتماد (صاحب المنشأة بلا حد دائمًا). */
export const LIMITABLE_ROLES = (Object.keys(ROLE_LABELS) as MerchantRole[]).filter((r) => r !== 'OWNER');

/** يتحقق من خريطة حدود الاعتماد {الدور: مبلغ بالهللات} ويرجعها نظيفة. */
export function parseApprovalLimits(value: unknown): Partial<Record<MerchantRole, Halalas>> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new ExpenseError('limits must be an object');
  const out: Partial<Record<MerchantRole, Halalas>> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (!(LIMITABLE_ROLES as string[]).includes(k)) throw new ExpenseError(`unknown role ${k}`);
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw new ExpenseError(`invalid limit for ${k}`);
    out[k as MerchantRole] = v;
  }
  return out;
}

/**
 * اعتماد تلقائي عند الإنشاء:
 * - صاحب المنشأة ما فوقه أحد: ما ينشئه يُعتمد ويُسجَّل اعتمادًا ذاتيًا لصاحب المنشأة.
 * - المبلغ ضمن حد الاعتماد التلقائي الذي حدده التاجر.
 * غير ذلك ينتظر معتمدًا آخر.
 */
export function autoApprovalMode(input: { amount: Halalas; creatorRole: MerchantRole; autoApproveMax: Halalas | null }): ApprovalMode | null {
  if (input.creatorRole === 'OWNER') return 'OWNER_SELF';
  if (input.autoApproveMax !== null && input.amount <= input.autoApproveMax) return 'AUTO_LIMIT';
  return null;
}

export type ApprovalCheck = { ok: true } | { ok: false; reason: 'SELF_APPROVAL' } | { ok: false; reason: 'OVER_LIMIT'; limit: Halalas };

/** لا أحد يعتمد ما أنشأه هو، والمعتمد ما يتجاوز حد دوره (صاحب المنشأة بلا حد). */
export function checkApproval(input: {
  amount: Halalas;
  creatorId: string;
  approverId: string;
  approverRole: MerchantRole;
  limits: Partial<Record<MerchantRole, Halalas>>;
}): ApprovalCheck {
  if (input.creatorId === input.approverId) return { ok: false, reason: 'SELF_APPROVAL' };
  if (input.approverRole === 'OWNER') return { ok: true };
  const limit = input.limits[input.approverRole];
  if (limit !== undefined && input.amount > limit) return { ok: false, reason: 'OVER_LIMIT', limit };
  return { ok: true };
}

// ─────────────── الميزانية ───────────────

export type BudgetLevel = 'OK' | 'WARN' | 'OVER';

/** OVER: تجاوز الميزانية. WARN: بلغ نسبة التنبيه المبكر. */
export function budgetLevel(spent: Halalas, budget: Halalas, warnBp: number): BudgetLevel {
  if (budget <= 0) throw new ExpenseError('budget must be positive');
  if (spent > budget) return 'OVER';
  if (BigInt(spent) * 10_000n >= BigInt(budget) * BigInt(warnBp)) return 'WARN';
  return 'OK';
}

/** أعلى مستوى جديد بلغه الصرف بهذي العملية (للتنبيه مرة واحدة)، أو فارغ إذا ما تغير. */
export function budgetCrossing(before: Halalas, after: Halalas, budget: Halalas, warnBp: number): 'WARN' | 'OVER' | null {
  const rank = { OK: 0, WARN: 1, OVER: 2 } as const;
  const a = budgetLevel(before, budget, warnBp);
  const b = budgetLevel(after, budget, warnBp);
  if (rank[b] <= rank[a]) return null;
  return b === 'OK' ? null : b;
}

// ─────────────── كشف التكرار ───────────────

export const DUPLICATE_WINDOW_DAYS = 3;

/** يوحّد اسم المستفيد للمقارنة: المسافات والتشكيل والتطويل وأشكال الألف والتاء المربوطة. */
export function normalizePayee(input: string | null | undefined): string {
  if (!input) return '';
  return input
    .normalize('NFKC')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export interface DuplicateCandidate {
  amount: Halalas;
  /** YYYY-MM-DD */
  date: string;
  supplierId: string | null;
  payee: string | null;
  category: ExpenseCategory;
}

/**
 * مصروف مشابه = نفس المبلغ خلال ٣ أيام، ونفس المورد (أو نفس المستفيد إذا بدون مورد،
 * أو نفس الفئة إذا ما فيه مورد ولا مستفيد في الاثنين).
 */
export function isPossibleDuplicate(a: DuplicateCandidate, b: DuplicateCandidate, windowDays = DUPLICATE_WINDOW_DAYS): boolean {
  if (a.amount !== b.amount) return false;
  if (Math.abs(dateDiffDays(a.date, b.date)) > windowDays) return false;
  if (a.supplierId || b.supplierId) return a.supplierId === b.supplierId;
  const pa = normalizePayee(a.payee);
  const pb = normalizePayee(b.payee);
  if (pa || pb) return pa === pb;
  return a.category === b.category;
}

// ─────────────── المتكرر ───────────────

export type RecurringFrequency = 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY';

function addMonths(date: string, months: number): string {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7)) - 1 + months;
  const day = Number(date.slice(8, 10));
  if (day > 28) throw new ExpenseError('monthly schedules use days 1–28');
  const d = new Date(Date.UTC(y, m, day));
  return d.toISOString().slice(0, 10);
}

export function nextRecurringDate(frequency: RecurringFrequency, date: string): string {
  switch (frequency) {
    case 'WEEKLY':
      return addDaysToDate(date, 7);
    case 'MONTHLY':
      return addMonths(date, 1);
    case 'QUARTERLY':
      return addMonths(date, 3);
    case 'YEARLY':
      return addMonths(date, 12);
  }
}

/**
 * المواعيد المستحقة حتى اليوم (بما فيها المتأخرة إذا توقف العامل الخلفي فترة)، بحد أعلى للدفعة الواحدة،
 * والموعد التالي بعدها. ما بعد تاريخ الانتهاء ما يُولَّد.
 */
export function duePeriods(input: { frequency: RecurringFrequency; nextDate: string; today: string; endDate?: string | null; max?: number }): { periods: string[]; nextDate: string } {
  const max = input.max ?? 12;
  const periods: string[] = [];
  let next = input.nextDate;
  while (next <= input.today && periods.length < max && (!input.endDate || next <= input.endDate)) {
    periods.push(next);
    next = nextRecurringDate(input.frequency, next);
  }
  return { periods, nextDate: next };
}

// ─────────────── نقطة التعادل ───────────────

export type BreakEven =
  | { status: 'OK'; sales: Halalas; variableCosts: Halalas; fixedCosts: Halalas; contributionMargin: Halalas; marginRatioBp: number; breakEvenSales: Halalas; safetyMargin: Halalas }
  | { status: 'NO_SALES'; fixedCosts: Halalas }
  | { status: 'NEGATIVE_MARGIN'; sales: Halalas; variableCosts: Halalas; fixedCosts: Halalas; contributionMargin: Halalas };

/**
 * نقطة التعادل = التكاليف الثابتة ÷ نسبة هامش المساهمة، وهامش المساهمة = (المبيعات − التكاليف المتغيرة) ÷ المبيعات.
 * بدون مبيعات أو بهامش سالب ما تُحسب (ما نعرض رقمًا مضللًا).
 */
export function breakEven(input: { sales: Halalas; variableCosts: Halalas; fixedCosts: Halalas }): BreakEven {
  assertNonNegativeHalalas(input.sales, 'sales');
  assertNonNegativeHalalas(input.variableCosts, 'variableCosts');
  assertNonNegativeHalalas(input.fixedCosts, 'fixedCosts');
  if (input.sales === 0) return { status: 'NO_SALES', fixedCosts: input.fixedCosts };
  const cm = input.sales - input.variableCosts;
  if (cm <= 0) return { status: 'NEGATIVE_MARGIN', sales: input.sales, variableCosts: input.variableCosts, fixedCosts: input.fixedCosts, contributionMargin: cm };
  // تقريب للأعلى: أقل مبيعات تغطي التكاليف الثابتة
  const be = Number((BigInt(input.fixedCosts) * BigInt(input.sales) + BigInt(cm) - 1n) / BigInt(cm));
  return {
    status: 'OK',
    sales: input.sales,
    variableCosts: input.variableCosts,
    fixedCosts: input.fixedCosts,
    contributionMargin: cm,
    marginRatioBp: Math.round((cm * 10_000) / input.sales),
    breakEvenSales: be,
    safetyMargin: input.sales - be,
  };
}

/** نسبة التغير بين شهرين بنقاط الأساس (فارغة إذا الشهر السابق صفر). */
export function changeBp(previous: Halalas, current: Halalas): number | null {
  if (previous === 0) return null;
  return Math.round(((current - previous) * 10_000) / previous);
}
