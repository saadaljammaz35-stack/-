/**
 * أنواع واجهة المصروفات (القسم ٤٢) كما يرجعها الخادم. المبالغ بالهللات وتشمل الضريبة.
 */

'use client';

import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_KEYS, type ExpenseCategory, type ExpensePaymentMethod, type RecurringFrequency } from '@tasanad/domain';
import { useMe } from './session';

export { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_KEYS };
export type { ExpenseCategory, ExpensePaymentMethod, RecurringFrequency };

export type ExpenseStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type ApprovalMode = 'APPROVER' | 'OWNER_SELF' | 'AUTO_LIMIT';

export interface ExpenseRow {
  id: string;
  expenseNo: number;
  category: ExpenseCategory;
  description: string;
  amount: number;
  vat: number;
  expenseDate: string;
  paymentMethod: ExpensePaymentMethod;
  status: ExpenseStatus;
  emergency: boolean;
  approvalMode: ApprovalMode | null;
  hasFile: boolean;
  flaggedDuplicate: boolean;
  recurring: boolean;
  branchId: string;
  branchName: string;
  supplierName: string | null;
  payee: string | null;
  createdBy: string;
  createdByName: string | null;
  decidedByName: string | null;
  createdAt: string;
}

export interface ExpenseDetail extends Omit<ExpenseRow, 'hasFile' | 'flaggedDuplicate' | 'recurring'> {
  cost: number;
  dueDate: string | null;
  rejectReason: string | null;
  decidedAt: string | null;
  fileId: string | null;
  supplierId: string | null;
  advanceId: string | null;
  advanceNo: number | null;
  recurringId: string | null;
  recurringPeriod: string | null;
  duplicateOf: string | null;
  duplicateOfNo: number | null;
}

export interface AdvanceRow {
  id: string;
  advanceNo: number;
  amount: number;
  fundedFrom: 'CASH' | 'BANK';
  purpose: string;
  status: 'OPEN' | 'SETTLED';
  branchId: string;
  branchName: string;
  holderId: string;
  holderName: string | null;
  issuedAt: string;
  settledAt: string | null;
  spentAmount: number | null;
  settlementAmount: number | null;
  approved: number;
  pending: number;
}

export interface AdvanceDetail extends AdvanceRow {
  issuedByName: string | null;
  settledByName: string | null;
  settleMethod: 'CASH' | 'BANK' | null;
  remaining: number;
  expenses: { id: string; expenseNo: number; category: ExpenseCategory; description: string; amount: number; expenseDate: string; status: ExpenseStatus }[];
}

export interface RecurringRow {
  id: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  vat: number;
  paymentMethod: 'CASH' | 'BANK' | 'PAYABLE';
  dueDays: number | null;
  frequency: RecurringFrequency;
  nextDate: string;
  endDate: string | null;
  active: boolean;
  lastGeneratedOn: string | null;
  branchId: string;
  branchName: string;
  supplierId: string | null;
  supplierName: string | null;
  payee: string | null;
  generated: number;
}

export type BudgetLevel = 'OK' | 'WARN' | 'OVER';

export interface BudgetsResult {
  month: string;
  warnBp: number;
  items: { id: string; branchId: string; branchName: string; category: ExpenseCategory | null; monthlyAmount: number; spent: number; remaining: number; usedBp: number; level: BudgetLevel }[];
}

export interface SpendSettings {
  expenseLimits: Partial<Record<string, number>>;
  purchaseLimits: Partial<Record<string, number>>;
  expenseAutoApproveMax: number | null;
  purchaseAutoApproveMax: number | null;
  budgetWarnBp: number;
}

export interface ExpenseReport {
  month: string;
  previousMonth: string;
  total: number;
  previousTotal: number;
  changeBp: number | null;
  byCategory: { category: ExpenseCategory; amount: number; count: number; previous: number; changeBp: number | null }[];
  drawer: { amount: number; previous: number; changeBp: number | null };
  emergency: { count: number; amount: number };
  pending: { count: number; amount: number };
  byMethod: { method: ExpensePaymentMethod; count: number; amount: number }[];
  topPayees: { name: string; count: number; amount: number }[];
  months: { month: string; expenses: number; drawer: number; total: number }[];
}

export type BreakEvenResult = { from: string; to: string; days: number; fixedByAccount: { code: string; nameAr: string; nameEn: string | null; amount: number }[] } & (
  | { status: 'OK'; sales: number; variableCosts: number; fixedCosts: number; contributionMargin: number; marginRatioBp: number; breakEvenSales: number; safetyMargin: number }
  | { status: 'NO_SALES'; fixedCosts: number }
  | { status: 'NEGATIVE_MARGIN'; sales: number; variableCosts: number; fixedCosts: number; contributionMargin: number }
);

export const EXPENSE_PERMS = ['expenses.view', 'expenses.create', 'expenses.approve', 'expenses.manage'] as const;

/** صلاحيات المستخدم في المصروفات (للإظهار فقط؛ الخادم يتحقق من كل طلب). */
export function useExpenseAccess() {
  const me = useMe();
  const perms = new Set(me.data?.active?.permissions ?? []);
  const view = perms.has('expenses.view');
  const approve = perms.has('expenses.approve');
  const manage = perms.has('expenses.manage');
  return {
    userId: me.data?.user.id ?? null,
    role: me.data?.active?.role ?? null,
    any: EXPENSE_PERMS.some((p) => perms.has(p)),
    create: perms.has('expenses.create'),
    approve,
    manage,
    /** يرى مصروفات الجميع (غير ذلك يرى مصروفاته فقط) */
    seeAll: view || approve || manage,
    profit: perms.has('reports.profit'),
    settings: perms.has('settings.manage'),
    purchasingApprove: perms.has('purchasing.approve'),
  };
}

export function categoryLabel(c: ExpenseCategory | null | undefined, t: (ar: string, en: string) => string): string {
  if (!c) return t('إجمالي المصروفات', 'All expenses');
  const x = EXPENSE_CATEGORIES[c];
  return x ? t(x.ar, x.en) : c;
}

/** «2026-12» ← الشهر الحالي بتوقيت الرياض */
export function currentMonth(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
}

export function shiftMonth(month: string, delta: number): string {
  const [y = 2000, m = 1] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function monthName(month: string, locale: 'ar' | 'en'): string {
  const [y = 2000, m = 1] = month.split('-').map(Number);
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 15)));
}

/** نسبة بنقاط الأساس ← «12.5%» */
export function pctText(bp: number): string {
  return `${Number((bp / 100).toFixed(1))}%`;
}
