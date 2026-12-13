import { assertNonNegativeHalalas, type Halalas, percentOf, roundDiv, sum } from './money.js';

/**
 * محرك تسعير اشتراكات تسنّد.
 * الأسعار المعتمدة من المؤسس — لا تُعدّل هنا إلا بقرار موثق.
 * الاشتراكات سنوية فقط.
 */
export type PlanCode = 'LAUNCH' | 'GROWTH' | 'PIONEER';

export interface PlanVersion {
  /** معرف نسخة السعر (يُحفظ مع كل عرض سعر وفاتورة حتى لا تتأثر الفواتير القديمة). */
  id: string;
  planCode: PlanCode;
  nameAr: string;
  nameEn: string;
  annualPrice: Halalas;
  /** نسبة خصم الفرع الإضافي بنقاط الأساس (5000 = 50%). */
  additionalBranchDiscountBp: number;
  /** رسوم التطبيق الخاص لمرة واحدة. صفر يعني أنه مجاني ضمن الباقة. */
  applicationFee: Halalas;
  /** رسوم الكاميرا السنوية لكل كاميرا. */
  cameraAnnualPrice: Halalas;
  isHighlighted?: boolean;
}

/** الأسعار الرسمية المعتمدة (بالهللات). */
export const OFFICIAL_PLANS: readonly Omit<PlanVersion, 'id'>[] = [
  {
    planCode: 'LAUNCH',
    nameAr: 'انطلاقة',
    nameEn: 'Launch',
    annualPrice: 82_800,
    additionalBranchDiscountBp: 5000,
    applicationFee: 100_000,
    cameraAnnualPrice: 19_900,
  },
  {
    planCode: 'GROWTH',
    nameAr: 'نمو',
    nameEn: 'Growth',
    annualPrice: 168_000,
    additionalBranchDiscountBp: 5000,
    applicationFee: 0,
    cameraAnnualPrice: 19_900,
    isHighlighted: true,
  },
  {
    planCode: 'PIONEER',
    nameAr: 'ريادة',
    nameEn: 'Pioneer',
    annualPrice: 1_198_800,
    additionalBranchDiscountBp: 5000,
    applicationFee: 0,
    cameraAnnualPrice: 19_900,
  },
];

export const PRICING_LIMITS = { maxBranches: 500, maxCameras: 2000 } as const;

export type PlatformVatMode = 'NONE' | 'EXCLUSIVE' | 'INCLUSIVE';

export interface PlatformTaxConfig {
  /** NONE: لم يُحدد الوضع الضريبي بعد (الافتراضي قبل التشغيل التجاري). */
  mode: PlatformVatMode;
  rateBp: number;
}

export interface QuoteInput {
  branchCount: number;
  cameraCount: number;
  /** في باقة انطلاقة التطبيق اختياري برسوم لمرة واحدة. في نمو وريادة مشمول مجانًا. */
  withApplication: boolean;
}

export type QuoteLineKind = 'PLAN' | 'ADDITIONAL_BRANCH' | 'CAMERA' | 'APPLICATION';

export interface QuoteLine {
  kind: QuoteLineKind;
  quantity: number;
  unitPrice: Halalas;
  total: Halalas;
  recurring: boolean;
  descriptionAr: string;
  descriptionEn: string;
}

export interface Quote {
  planVersionId: string;
  planCode: PlanCode;
  lines: QuoteLine[];
  subtotal: Halalas;
  /** الجزء المتكرر سنويًا (يستخدم في التجديد وعمولة الشركاء). */
  recurringSubtotal: Halalas;
  oneTimeSubtotal: Halalas;
  vatMode: PlatformVatMode;
  vatRateBp: number;
  vat: Halalas;
  total: Halalas;
}

export class PricingError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'PricingError';
  }
}

export function additionalBranchPrice(plan: Pick<PlanVersion, 'annualPrice' | 'additionalBranchDiscountBp'>): Halalas {
  return plan.annualPrice - percentOf(plan.annualPrice, plan.additionalBranchDiscountBp);
}

function validateInput(input: QuoteInput): void {
  if (!Number.isInteger(input.branchCount) || input.branchCount < 1) {
    throw new PricingError('INVALID_BRANCH_COUNT', 'عدد الفروع لازم يكون رقم صحيح من ١ وفوق');
  }
  if (input.branchCount > PRICING_LIMITS.maxBranches) {
    throw new PricingError('TOO_MANY_BRANCHES', 'عدد الفروع أكبر من الحد المسموح، تواصل معنا');
  }
  if (!Number.isInteger(input.cameraCount) || input.cameraCount < 0) {
    throw new PricingError('INVALID_CAMERA_COUNT', 'عدد الكاميرات لازم يكون رقم صحيح من صفر وفوق');
  }
  if (input.cameraCount > PRICING_LIMITS.maxCameras) {
    throw new PricingError('TOO_MANY_CAMERAS', 'عدد الكاميرات أكبر من الحد المسموح، تواصل معنا');
  }
}

export function applyVat(subtotal: Halalas, tax: PlatformTaxConfig): { vat: Halalas; total: Halalas } {
  assertNonNegativeHalalas(subtotal);
  if (tax.mode === 'NONE' || tax.rateBp === 0) return { vat: 0, total: subtotal };
  if (tax.mode === 'EXCLUSIVE') {
    const vat = percentOf(subtotal, tax.rateBp);
    return { vat, total: subtotal + vat };
  }
  // INCLUSIVE: السعر المعلن يشمل الضريبة
  const net = roundDiv(subtotal * 10000, 10000 + tax.rateBp);
  return { vat: subtotal - net, total: subtotal };
}

/**
 * annualTotal = basePlanPrice + additionalBranches * (basePlanPrice / 2)
 *             + cameraCount * 19900 + oneTimeApplicationFee
 */
export function computeQuote(
  plan: PlanVersion,
  input: QuoteInput,
  tax: PlatformTaxConfig = { mode: 'NONE', rateBp: 0 },
  options: { renewal?: boolean } = {},
): Quote {
  validateInput(input);
  const lines: QuoteLine[] = [];
  lines.push({
    kind: 'PLAN',
    quantity: 1,
    unitPrice: plan.annualPrice,
    total: plan.annualPrice,
    recurring: true,
    descriptionAr: `باقة ${plan.nameAr} — اشتراك سنوي (يشمل الفرع الرئيسي)`,
    descriptionEn: `${plan.nameEn} plan — annual (includes main branch)`,
  });
  const extraBranches = input.branchCount - 1;
  if (extraBranches > 0) {
    const unit = additionalBranchPrice(plan);
    lines.push({
      kind: 'ADDITIONAL_BRANCH',
      quantity: extraBranches,
      unitPrice: unit,
      total: unit * extraBranches,
      recurring: true,
      descriptionAr: 'فرع إضافي — خصم ٥٠٪ — سنوي',
      descriptionEn: 'Additional branch — 50% off — annual',
    });
  }
  if (input.cameraCount > 0) {
    lines.push({
      kind: 'CAMERA',
      quantity: input.cameraCount,
      unitPrice: plan.cameraAnnualPrice,
      total: plan.cameraAnnualPrice * input.cameraCount,
      recurring: true,
      descriptionAr: 'تحليل الكاميرات الذكي — لكل كاميرا — سنوي',
      descriptionEn: 'Smart camera analytics — per camera — annual',
    });
  }
  if (input.withApplication && plan.applicationFee > 0 && !options.renewal) {
    lines.push({
      kind: 'APPLICATION',
      quantity: 1,
      unitPrice: plan.applicationFee,
      total: plan.applicationFee,
      recurring: false,
      descriptionAr: 'التطبيق الخاص — رسوم لمرة واحدة',
      descriptionEn: 'Branded app — one-time fee',
    });
  }
  const subtotal = sum(lines.map((l) => l.total));
  const recurringSubtotal = sum(lines.filter((l) => l.recurring).map((l) => l.total));
  const { vat, total } = applyVat(subtotal, tax);
  return {
    planVersionId: plan.id,
    planCode: plan.planCode,
    lines,
    subtotal,
    recurringSubtotal,
    oneTimeSubtotal: subtotal - recurringSubtotal,
    vatMode: tax.mode,
    vatRateBp: tax.rateBp,
    vat,
    total,
  };
}

/** هل التطبيق الخاص مشمول في الاشتراك (مدفوع أو مجاني ضمن الباقة)؟ */
export function applicationIncluded(plan: PlanVersion, withApplication: boolean): boolean {
  return plan.applicationFee === 0 || withApplication;
}
