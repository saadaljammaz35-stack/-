import { assertNonNegativeHalalas, type Halalas } from './money.js';
import type { PaymentMethod } from './commission.js';
import type { GiftCardFunding } from './gift-cards.js';

/**
 * المحاسبة بالقيد المزدوج. كل قيد يجب أن يتوازن: مجموع المدين = مجموع الدائن.
 * لا يُحذف قيد مرحّل؛ التصحيح يكون بقيد عكسي مرتبط بالأصل.
 */
export type AccountType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'CONTRA_REVENUE' | 'EXPENSE';

export interface AccountTemplate {
  code: string;
  nameAr: string;
  nameEn: string;
  type: AccountType;
  system: boolean;
}

/** دليل الحسابات الافتراضي لكل منشأة. */
export const DEFAULT_CHART: readonly AccountTemplate[] = [
  { code: '1000', nameAr: 'الصندوق النقدي', nameEn: 'Cash on hand', type: 'ASSET', system: true },
  { code: '1010', nameAr: 'مستحقات أجهزة الشبكة (مدى/بطاقات)', nameEn: 'Card terminal clearing', type: 'ASSET', system: true },
  { code: '1020', nameAr: 'مستحقات بوابة الدفع الإلكتروني', nameEn: 'Online gateway clearing', type: 'ASSET', system: true },
  { code: '1030', nameAr: 'البنك', nameEn: 'Bank', type: 'ASSET', system: true },
  { code: '1100', nameAr: 'الذمم المدينة', nameEn: 'Accounts receivable', type: 'ASSET', system: true },
  { code: '1200', nameAr: 'المخزون', nameEn: 'Inventory', type: 'ASSET', system: true },
  { code: '1300', nameAr: 'ضريبة القيمة المضافة — مدخلات', nameEn: 'VAT input (recoverable)', type: 'ASSET', system: true },
  { code: '1400', nameAr: 'العهد والسلف', nameEn: 'Petty cash advances', type: 'ASSET', system: true },
  { code: '1500', nameAr: 'الأصول الثابتة', nameEn: 'Fixed assets', type: 'ASSET', system: true },
  { code: '2000', nameAr: 'الذمم الدائنة (الموردون)', nameEn: 'Accounts payable', type: 'LIABILITY', system: true },
  { code: '2100', nameAr: 'ضريبة القيمة المضافة — مخرجات', nameEn: 'VAT output payable', type: 'LIABILITY', system: true },
  { code: '2200', nameAr: 'التزامات بطاقات الهدايا', nameEn: 'Gift card liability', type: 'LIABILITY', system: true },
  { code: '2210', nameAr: 'أرصدة محافظ العملاء', nameEn: 'Customer wallet liability', type: 'LIABILITY', system: true },
  { code: '2220', nameAr: 'اشتراكات العملاء المدفوعة مقدمًا', nameEn: 'Customer subscriptions (deferred)', type: 'LIABILITY', system: true },
  { code: '2230', nameAr: 'عرابين الحجوزات', nameEn: 'Booking deposits', type: 'LIABILITY', system: true },
  { code: '2300', nameAr: 'مستحقات منصة تسنّد', nameEn: 'Payable to Tasanad platform', type: 'LIABILITY', system: true },
  { code: '2400', nameAr: 'رواتب مستحقة', nameEn: 'Salaries payable', type: 'LIABILITY', system: true },
  { code: '3000', nameAr: 'رأس المال وجاري المالك', nameEn: "Owner's equity", type: 'EQUITY', system: true },
  { code: '3100', nameAr: 'الأرباح المبقاة', nameEn: 'Retained earnings', type: 'EQUITY', system: true },
  { code: '4000', nameAr: 'إيرادات المبيعات', nameEn: 'Sales revenue', type: 'REVENUE', system: true },
  { code: '4200', nameAr: 'مردودات المبيعات', nameEn: 'Sales returns', type: 'CONTRA_REVENUE', system: true },
  { code: '4900', nameAr: 'إيرادات أخرى', nameEn: 'Other income', type: 'REVENUE', system: true },
  { code: '5000', nameAr: 'تكلفة البضاعة المباعة', nameEn: 'Cost of goods sold', type: 'EXPENSE', system: true },
  { code: '5100', nameAr: 'التالف والهدر', nameEn: 'Waste and spoilage', type: 'EXPENSE', system: true },
  { code: '6100', nameAr: 'الإيجارات', nameEn: 'Rent', type: 'EXPENSE', system: true },
  { code: '6200', nameAr: 'الرواتب والأجور', nameEn: 'Salaries and wages', type: 'EXPENSE', system: true },
  { code: '6300', nameAr: 'الكهرباء والمياه', nameEn: 'Utilities', type: 'EXPENSE', system: true },
  { code: '6400', nameAr: 'الإنترنت والاتصالات', nameEn: 'Internet and telecom', type: 'EXPENSE', system: true },
  { code: '6500', nameAr: 'الصيانة', nameEn: 'Maintenance', type: 'EXPENSE', system: true },
  { code: '6600', nameAr: 'الاشتراكات والرسوم', nameEn: 'Subscriptions and fees', type: 'EXPENSE', system: true },
  { code: '6700', nameAr: 'التسويق', nameEn: 'Marketing', type: 'EXPENSE', system: true },
  { code: '6800', nameAr: 'مصروفات متنوعة', nameEn: 'Miscellaneous expenses', type: 'EXPENSE', system: true },
  { code: '6900', nameAr: 'رسوم المدفوعات وعمولات المنصة', nameEn: 'Payment and platform fees', type: 'EXPENSE', system: true },
  { code: '6950', nameAr: 'عجز وفائض الصندوق', nameEn: 'Cash over/short', type: 'EXPENSE', system: true },
];

export const ACCOUNTS = {
  CASH: '1000',
  CARD_CLEARING: '1010',
  GATEWAY_CLEARING: '1020',
  BANK: '1030',
  RECEIVABLE: '1100',
  INVENTORY: '1200',
  VAT_INPUT: '1300',
  PAYABLE: '2000',
  VAT_OUTPUT: '2100',
  GIFT_CARD_LIABILITY: '2200',
  WALLET_LIABILITY: '2210',
  PLATFORM_PAYABLE: '2300',
  EQUITY: '3000',
  SALES: '4000',
  SALES_RETURNS: '4200',
  COGS: '5000',
  WASTE: '5100',
  MARKETING: '6700',
  PLATFORM_FEES: '6900',
  CASH_OVER_SHORT: '6950',
} as const;

export interface JournalLineDraft {
  accountCode: string;
  debit: Halalas;
  credit: Halalas;
  memo?: string;
}

export class UnbalancedJournalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnbalancedJournalError';
  }
}

export function validateJournal(lines: readonly JournalLineDraft[]): { totalDebit: Halalas; totalCredit: Halalas } {
  const nonZero = lines.filter((l) => l.debit !== 0 || l.credit !== 0);
  if (nonZero.length < 2) throw new UnbalancedJournalError('journal needs at least two non-zero lines');
  let d = 0;
  let c = 0;
  for (const l of nonZero) {
    assertNonNegativeHalalas(l.debit, 'debit');
    assertNonNegativeHalalas(l.credit, 'credit');
    if (l.debit > 0 && l.credit > 0) throw new UnbalancedJournalError('a line cannot be both debit and credit');
    d += l.debit;
    c += l.credit;
  }
  if (d !== c) throw new UnbalancedJournalError(`unbalanced journal: debit ${d} != credit ${c}`);
  return { totalDebit: d, totalCredit: c };
}

/** يدمج الأسطر المتشابهة ويحذف الأصفار. */
export function compactLines(lines: readonly JournalLineDraft[]): JournalLineDraft[] {
  const map = new Map<string, { debit: number; credit: number }>();
  for (const l of lines) {
    const cur = map.get(l.accountCode) ?? { debit: 0, credit: 0 };
    cur.debit += l.debit;
    cur.credit += l.credit;
    map.set(l.accountCode, cur);
  }
  const out: JournalLineDraft[] = [];
  for (const [accountCode, v] of map) {
    const net = v.debit - v.credit;
    if (net > 0) out.push({ accountCode, debit: net, credit: 0 });
    else if (net < 0) out.push({ accountCode, debit: 0, credit: -net });
  }
  return out;
}

export function accountForPayment(method: PaymentMethod): string {
  switch (method) {
    case 'CASH':
      return ACCOUNTS.CASH;
    case 'CARD_TERMINAL':
      return ACCOUNTS.CARD_CLEARING;
    case 'ONLINE_GATEWAY':
      return ACCOUNTS.GATEWAY_CLEARING;
    case 'BANK_TRANSFER':
      return ACCOUNTS.BANK;
    case 'PAY_AT_PICKUP':
      return ACCOUNTS.RECEIVABLE;
    case 'GIFT_CARD':
      return ACCOUNTS.GIFT_CARD_LIABILITY;
    case 'WALLET':
      return ACCOUNTS.WALLET_LIABILITY;
    case 'LOYALTY_POINTS':
      // النقاط تُعامل كخصم ممول من التاجر: تقلل الإيراد بدل حساب مستقل
      return ACCOUNTS.SALES;
  }
}

export interface SalePostingInput {
  total: Halalas;
  vat: Halalas;
  payments: { method: PaymentMethod; amount: Halalas }[];
}

/**
 * قيد البيع:
 *   مدين  حسابات التحصيل (نقد/شبكة/بوابة/...)   = الإجمالي
 *   دائن  إيرادات المبيعات                        = الإجمالي - الضريبة
 *   دائن  ضريبة المخرجات                          = الضريبة
 */
export function salePosting(input: SalePostingInput): JournalLineDraft[] {
  const paid = input.payments.reduce((s, p) => s + p.amount, 0);
  if (paid !== input.total) {
    throw new UnbalancedJournalError(`payments (${paid}) must equal order total (${input.total})`);
  }
  const lines: JournalLineDraft[] = input.payments.map((p) => ({
    accountCode: accountForPayment(p.method),
    debit: p.amount,
    credit: 0,
  }));
  lines.push({ accountCode: ACCOUNTS.SALES, debit: 0, credit: input.total - input.vat });
  if (input.vat > 0) lines.push({ accountCode: ACCOUNTS.VAT_OUTPUT, debit: 0, credit: input.vat });
  const out = compactLines(lines);
  validateJournal(out);
  return out;
}

/**
 * قيد المرتجع: مدين مردودات المبيعات والضريبة، دائن حساب الاسترداد.
 * giftCardAmount: الجزء الذي يرجع لبطاقة الهدية (يعيد الالتزام) والباقي بطريقة الاسترداد.
 */
export function refundPosting(input: { amount: Halalas; vat: Halalas; method: PaymentMethod; giftCardAmount?: Halalas }): JournalLineDraft[] {
  const gift = input.giftCardAmount ?? 0;
  if (gift < 0 || gift > input.amount) throw new UnbalancedJournalError('gift card part must be within the refund amount');
  const lines = compactLines([
    { accountCode: ACCOUNTS.SALES_RETURNS, debit: input.amount - input.vat, credit: 0 },
    { accountCode: ACCOUNTS.VAT_OUTPUT, debit: input.vat, credit: 0 },
    { accountCode: accountForPayment(input.method), debit: 0, credit: input.amount - gift },
    { accountCode: ACCOUNTS.GIFT_CARD_LIABILITY, debit: 0, credit: gift },
  ]);
  validateJournal(lines);
  return lines;
}

/**
 * توزيع مبلغ مرتجع على طرق الدفع الأصلية لطلب فيه جزء ببطاقة هدية:
 * - المرتجع "لبطاقة الهدية" صراحة لا يتجاوز المتاح منها.
 * - المرتجع بطريقة أخرى يأخذ من المدفوع بغير البطاقة أولًا، والزائد يرجع للبطاقة.
 *   (رصيد البطاقة لا يتحول نقدًا أبدًا، والعميل لا يخسر شيئًا)
 */
export function allocateRefund(input: {
  amount: Halalas;
  method: PaymentMethod;
  orderTotal: Halalas;
  refundedTotal: Halalas;
  giftPaid: Halalas;
  giftRefunded: Halalas;
}): { giftCardAmount: Halalas; otherAmount: Halalas } | { error: 'EXCEEDS_GIFT'; available: Halalas } {
  const giftAvailable = Math.max(0, input.giftPaid - input.giftRefunded);
  if (input.method === 'GIFT_CARD') {
    if (input.amount > giftAvailable) return { error: 'EXCEEDS_GIFT', available: giftAvailable };
    return { giftCardAmount: input.amount, otherAmount: 0 };
  }
  const otherAvailable = Math.max(0, input.orderTotal - input.giftPaid - (input.refundedTotal - input.giftRefunded));
  const other = Math.min(input.amount, otherAvailable);
  return { giftCardAmount: input.amount - other, otherAmount: other };
}

/**
 * بيع بطاقة هدية: المبلغ التزام على التاجر (إيراد مؤجل) وليس إيرادًا.
 * الإيراد والضريبة يُسجلان عند استخدام البطاقة في طلب (قيد البيع بطريقة GIFT_CARD).
 *   مدين  حساب التحصيل (نقد/شبكة/بنك) أو مصروف التسويق للبطاقة المهداة
 *   دائن  التزامات بطاقات الهدايا
 */
export function giftCardIssuePosting(input: { amount: Halalas; method: GiftCardFunding }): JournalLineDraft[] {
  assertNonNegativeHalalas(input.amount, 'amount');
  if (input.amount === 0) return [];
  const lines = [
    { accountCode: giftCardFundingAccount(input.method), debit: input.amount, credit: 0 },
    { accountCode: ACCOUNTS.GIFT_CARD_LIABILITY, debit: 0, credit: input.amount },
  ];
  validateJournal(lines);
  return lines;
}

/**
 * إلغاء بطاقة هدية برصيدها المتبقي: عكس الالتزام.
 * المباعة: يُرد المبلغ للمشتري بنفس طريقة الرد المختارة. المهداة: يُعكس مصروف التسويق.
 */
export function giftCardCancelPosting(input: { amount: Halalas; method: GiftCardFunding }): JournalLineDraft[] {
  assertNonNegativeHalalas(input.amount, 'amount');
  if (input.amount === 0) return [];
  const lines = [
    { accountCode: ACCOUNTS.GIFT_CARD_LIABILITY, debit: input.amount, credit: 0 },
    { accountCode: giftCardFundingAccount(input.method), debit: 0, credit: input.amount },
  ];
  validateJournal(lines);
  return lines;
}

function giftCardFundingAccount(method: GiftCardFunding): string {
  switch (method) {
    case 'CASH':
      return ACCOUNTS.CASH;
    case 'CARD_TERMINAL':
      return ACCOUNTS.CARD_CLEARING;
    case 'BANK_TRANSFER':
      return ACCOUNTS.BANK;
    case 'COMPLIMENTARY':
      return ACCOUNTS.MARKETING;
  }
}

/** قيد تكلفة البضاعة المباعة. */
export function cogsPosting(cost: Halalas): JournalLineDraft[] {
  if (cost <= 0) return [];
  return [
    { accountCode: ACCOUNTS.COGS, debit: cost, credit: 0 },
    { accountCode: ACCOUNTS.INVENTORY, debit: 0, credit: cost },
  ];
}

export function wastePosting(cost: Halalas): JournalLineDraft[] {
  if (cost <= 0) return [];
  return [
    { accountCode: ACCOUNTS.WASTE, debit: cost, credit: 0 },
    { accountCode: ACCOUNTS.INVENTORY, debit: 0, credit: cost },
  ];
}

/** عمولة تسنّد على الطلب الإلكتروني: مصروف على التاجر والتزام للمنصة. */
export function platformCommissionPosting(amount: Halalas): JournalLineDraft[] {
  if (amount <= 0) return [];
  return [
    { accountCode: ACCOUNTS.PLATFORM_FEES, debit: amount, credit: 0 },
    { accountCode: ACCOUNTS.PLATFORM_PAYABLE, debit: 0, credit: amount },
  ];
}

export function expensePosting(input: {
  expenseAccountCode: string;
  amount: Halalas;
  vat: Halalas;
  paidFrom: 'CASH' | 'BANK' | 'PAYABLE';
}): JournalLineDraft[] {
  const credit =
    input.paidFrom === 'CASH' ? ACCOUNTS.CASH : input.paidFrom === 'BANK' ? ACCOUNTS.BANK : ACCOUNTS.PAYABLE;
  const lines = compactLines([
    { accountCode: input.expenseAccountCode, debit: input.amount - input.vat, credit: 0 },
    { accountCode: ACCOUNTS.VAT_INPUT, debit: input.vat, credit: 0 },
    { accountCode: credit, debit: 0, credit: input.amount },
  ]);
  validateJournal(lines);
  return lines;
}

export function purchaseReceiptPosting(input: { cost: Halalas; vat: Halalas }): JournalLineDraft[] {
  const lines = compactLines([
    { accountCode: ACCOUNTS.INVENTORY, debit: input.cost, credit: 0 },
    { accountCode: ACCOUNTS.VAT_INPUT, debit: input.vat, credit: 0 },
    { accountCode: ACCOUNTS.PAYABLE, debit: 0, credit: input.cost + input.vat },
  ]);
  validateJournal(lines);
  return lines;
}

/** حركات الصندوق: إيداع من المالك، سحب، مصروف نقدي، فرق الإغلاق. */
export function cashMovementPosting(
  kind: 'PAY_IN' | 'PAY_OUT' | 'OVER' | 'SHORT',
  amount: Halalas,
  counterAccount: string = ACCOUNTS.EQUITY,
): JournalLineDraft[] {
  if (amount <= 0) return [];
  switch (kind) {
    case 'PAY_IN':
      return [
        { accountCode: ACCOUNTS.CASH, debit: amount, credit: 0 },
        { accountCode: counterAccount, debit: 0, credit: amount },
      ];
    case 'PAY_OUT':
      return [
        { accountCode: counterAccount, debit: amount, credit: 0 },
        { accountCode: ACCOUNTS.CASH, debit: 0, credit: amount },
      ];
    case 'OVER':
      return [
        { accountCode: ACCOUNTS.CASH, debit: amount, credit: 0 },
        { accountCode: ACCOUNTS.CASH_OVER_SHORT, debit: 0, credit: amount },
      ];
    case 'SHORT':
      return [
        { accountCode: ACCOUNTS.CASH_OVER_SHORT, debit: amount, credit: 0 },
        { accountCode: ACCOUNTS.CASH, debit: 0, credit: amount },
      ];
  }
}

/** يعكس أسطر قيد (للتصحيح بقيد عكسي). */
export function reverseLines(lines: readonly JournalLineDraft[]): JournalLineDraft[] {
  return lines.map((l) => ({ accountCode: l.accountCode, debit: l.credit, credit: l.debit, memo: l.memo }));
}

/** نقطة التعادل: المصروفات الثابتة / هامش المساهمة. */
export function breakEvenRevenue(fixedCosts: Halalas, revenue: Halalas, variableCosts: Halalas): Halalas | null {
  if (revenue <= 0) return null;
  const marginRatio = (revenue - variableCosts) / revenue;
  if (marginRatio <= 0) return null;
  return Math.ceil(fixedCosts / marginRatio);
}
