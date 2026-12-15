import { type Halalas, percentOf, roundDiv } from './money.js';
import { addYearsUtc } from './subscription.js';

/**
 * برنامج شركاء تسنّد:
 * - عمولة ١٠٪ على الاشتراكات المحصلة فعليًا (بدون الضريبة وبعد خصم الاستردادات).
 * - تستمر ١٢ شهرًا من تاريخ الإحالة المؤهلة.
 * - الحد الأدنى للسحب ١٠٠ ريال.
 * - منع الإحالة الذاتية واحتساب العميل أكثر من مرة.
 */
export interface PartnerProgramConfig {
  rateBp: number;
  durationMonths: number;
  minPayout: Halalas;
  /** هل تدخل رسوم التطبيق لمرة واحدة في وعاء العمولة؟ الافتراضي لا (الاشتراكات فقط). */
  includeOneTimeFees: boolean;
  /** أيام تبقى فيها العمولة «معلقة» بعد الدفع قبل أن تصير متاحة للسحب (مهلة الاسترداد). */
  holdDays: number;
}

export const DEFAULT_PARTNER_PROGRAM: PartnerProgramConfig = {
  rateBp: 1000,
  durationMonths: 12,
  minPayout: 10_000,
  includeOneTimeFees: false,
  holdDays: 30,
};

/** كم يوم يبقى رابط الإحالة محسوبًا للشريك في متصفح الزائر. */
export const REFERRAL_COOKIE_DAYS = 60;

/** حروف كود الشريك: بدون الأحرف الملتبسة (0 وO و1 وI وL). */
export const PARTNER_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const PARTNER_CODE_LENGTH = 7;

/** يطبّع الكود كما يكتبه الشخص: أحرف كبيرة بدون مسافات أو شرطات. يرجع null إذا ما كان كودًا صالحًا. */
export function normalizePartnerCode(input: string | null | undefined): string | null {
  if (!input) return null;
  const c = input.normalize('NFKC').replace(/[\s\-_]/g, '').toUpperCase();
  return /^[A-Z0-9]{4,12}$/.test(c) ? c : null;
}

/**
 * وعاء العمولة من فاتورة اشتراك مدفوعة: المبلغ قبل الضريبة، والرسوم لمرة واحدة فقط إذا كانت السياسة تشملها.
 * إذا كانت الأسعار شاملة الضريبة (INCLUSIVE) فالمجاميع الفرعية فيها ضريبة: نستبعد حصتها بالتناسب،
 * فيصير الوعاء دائمًا صافيًا من الضريبة أيًا كان وضعها.
 */
export function commissionBase(
  invoice: { recurringSubtotal: Halalas; oneTimeSubtotal: Halalas; vatMode?: 'NONE' | 'EXCLUSIVE' | 'INCLUSIVE'; vat?: Halalas },
  includeOneTimeFees: boolean,
): Halalas {
  const gross = invoice.recurringSubtotal + (includeOneTimeFees ? invoice.oneTimeSubtotal : 0);
  const subtotal = invoice.recurringSubtotal + invoice.oneTimeSubtotal;
  const vat = invoice.vat ?? 0;
  if (invoice.vatMode !== 'INCLUSIVE' || vat <= 0 || subtotal <= 0) return gross;
  return roundDiv(gross * (subtotal - vat), subtotal);
}

/**
 * عكس العمولة عند الاسترداد بنسبة المسترد من الدفعة. يُحسب على المجموع التراكمي حتى لا تتراكم فروق التقريب:
 * مجموع ما عُكس بعد كل استرداد = round(العمولة × مجموع المسترد ÷ مبلغ الدفعة)، والاسترداد الكامل يعكس العمولة كلها.
 * يرجع مبلغًا سالبًا (أو صفرًا).
 */
export function commissionReversal(commission: Halalas, paymentAmount: Halalas, refundedBefore: Halalas, refundedNow: Halalas): Halalas {
  if (commission <= 0 || paymentAmount <= 0 || refundedNow <= 0) return 0;
  const cumulative = Math.min(paymentAmount, refundedBefore + refundedNow);
  const reversedBefore = Math.round((commission * Math.min(paymentAmount, refundedBefore)) / paymentAmount);
  const reversedAfter = Math.round((commission * cumulative) / paymentAmount);
  return reversedBefore - reversedAfter;
}

/** معدل التحويل = المشتركون ÷ الزيارات (null إذا ما فيه زيارات). */
export function conversionRate(subscribers: number, visits: number): number | null {
  if (visits <= 0) return null;
  return subscribers / visits;
}

/** آيبان سعودي: SA + ٢٢ رقمًا، والتحقق بخوارزمية mod 97. */
export function normalizeIban(input: string): string {
  return input
    .normalize('NFKC')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[\s\-]/g, '')
    .toUpperCase();
}

export function isValidSaudiIban(input: string): boolean {
  const iban = normalizeIban(input);
  if (!/^SA\d{22}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of rearranged) {
    const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of v) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}

/** للعرض فقط: آخر ٤ أرقام. */
export function maskIban(iban: string): string {
  const n = normalizeIban(iban);
  return `SA•• •••• •••• •••• •••• ${n.slice(-4)}`;
}

export interface CommissionableInvoice {
  paidAt: Date;
  /** المبلغ المتكرر قبل الضريبة */
  recurringNet: Halalas;
  oneTimeNet: Halalas;
  refundedNet: Halalas;
}

export function referralWindowEnds(qualifiedAt: Date, cfg: PartnerProgramConfig = DEFAULT_PARTNER_PROGRAM): Date {
  const years = Math.floor(cfg.durationMonths / 12);
  const d = addYearsUtc(qualifiedAt, years);
  const months = cfg.durationMonths % 12;
  if (months) d.setUTCMonth(d.getUTCMonth() + months);
  return d;
}

export function partnerCommission(
  invoice: CommissionableInvoice,
  qualifiedAt: Date,
  cfg: PartnerProgramConfig = DEFAULT_PARTNER_PROGRAM,
): Halalas {
  if (invoice.paidAt < qualifiedAt) return 0;
  if (invoice.paidAt >= referralWindowEnds(qualifiedAt, cfg)) return 0;
  const base = invoice.recurringNet + (cfg.includeOneTimeFees ? invoice.oneTimeNet : 0) - invoice.refundedNet;
  if (base <= 0) return 0;
  return percentOf(base, cfg.rateBp);
}

export function isSelfReferral(partner: { userId: string; email?: string | null; phone?: string | null }, merchant: { userId: string; email?: string | null; phone?: string | null }): boolean {
  if (partner.userId === merchant.userId) return true;
  if (partner.email && merchant.email && partner.email.toLowerCase() === merchant.email.toLowerCase()) return true;
  if (partner.phone && merchant.phone && partner.phone === merchant.phone) return true;
  return false;
}

export function canRequestPayout(available: Halalas, cfg: PartnerProgramConfig = DEFAULT_PARTNER_PROGRAM): boolean {
  return available >= cfg.minPayout;
}
