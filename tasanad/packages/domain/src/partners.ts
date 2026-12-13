import { type Halalas, percentOf } from './money.js';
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
}

export const DEFAULT_PARTNER_PROGRAM: PartnerProgramConfig = {
  rateBp: 1000,
  durationMonths: 12,
  minPayout: 10_000,
  includeOneTimeFees: false,
};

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
