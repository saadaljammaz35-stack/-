/** التمويل (القسم 11): مرابحة بربح معلن من البداية، أقساط يومية، وسداد مبكر يسقط ربح الأيام الباقية. */
import type { CreditGrade } from './credit.ts';
import { allocateByWeights } from './money.ts';

export type LoanProductId = 'personal' | 'property' | 'vehicle' | 'project';

export interface LoanProduct {
  readonly id: LoanProductId;
  readonly name: string;
  readonly about: string;
  readonly days: readonly number[];
  /** ربح اليوم من أصل المبلغ بأجزاء المليون، قبل هامش البنك. */
  readonly dailyPpm: number;
  readonly borrower: 'character' | 'company';
}

export const LOAN_PRODUCTS: Readonly<Record<LoanProductId, LoanProduct>> = {
  personal: {
    id: 'personal',
    name: 'تمويل شخصي',
    about: 'مبلغ ينزل في حسابك بضمان دخلك',
    days: [7, 14, 30, 60],
    dailyPpm: 1_800,
    borrower: 'character',
  },
  property: {
    id: 'property',
    name: 'تمويل عقاري',
    about: 'تدفع جزء وتسكن أو تؤجر، والعقار مرهون لين تخلص',
    days: [30, 60, 120, 180],
    dailyPpm: 900,
    borrower: 'character',
  },
  vehicle: {
    id: 'vehicle',
    name: 'تمويل مركبة',
    about: 'تدفع جزء وتستعملها، ومرهونة لين تخلص',
    days: [14, 30, 60, 90],
    dailyPpm: 1_200,
    borrower: 'character',
  },
  project: {
    id: 'project',
    name: 'تمويل مشروع',
    about: 'لخزينة شركتك على قدر أرباحها',
    days: [14, 30, 60, 90],
    dailyPpm: 1_100,
    borrower: 'company',
  },
};
export const LOAN_PRODUCT_IDS = Object.keys(LOAN_PRODUCTS) as LoanProductId[];

export interface LoanPolicy {
  /** أقل مبلغ للتمويل بالريال وحداته الصغرى. */
  readonly minMinor: string;
  /** أيام الدخل اللي يوصلها التمويل الشخصي حسب الدرجة. */
  readonly incomeDays: Readonly<Record<CreditGrade, number>>;
  /** نسبة التمويل من سعر الأصل حسب الدرجة، بنقاط الأساس. */
  readonly assetBps: Readonly<Record<CreditGrade, number>>;
  /** نسبة تمويل الشركة من صافي قيمتها حسب الدرجة. */
  readonly equityBps: Readonly<Record<CreditGrade, number>>;
  /** أعلى نسبة من الدخل اليومي تروح للأقساط. */
  readonly burdenBps: number;
  readonly maxOpen: number;
  readonly quoteMinutes: number;
  /** ساعات قبل غرامة التأخير، ونسبتها من القسط، مرة وحدة لكل قسط. */
  readonly graceHours: number;
  readonly lateFeeBps: number;
  /** أيام التأخر قبل إعلان التعثر، ثم قبل شطب الباقي. */
  readonly defaultDays: number;
  readonly writeOffDays: number;
  /** ربح أيام إضافية يُدفع عند السداد المبكر. */
  readonly earlyDays: number;
  /** ما يبقى للاعب المتعثر في حسابه، فما يبدأ من تحت الصفر. */
  readonly protectedMinor: string;
}

export const LOAN_POLICY: LoanPolicy = {
  minMinor: '50000',
  incomeDays: { new: 6, troubled: 0, weak: 0, fair: 12, good: 20, very_good: 30, excellent: 45 },
  assetBps: {
    new: 6_000,
    troubled: 0,
    weak: 0,
    fair: 6_500,
    good: 7_500,
    very_good: 8_000,
    excellent: 8_500,
  },
  equityBps: {
    new: 3_000,
    troubled: 0,
    weak: 0,
    fair: 5_000,
    good: 8_000,
    very_good: 12_000,
    excellent: 15_000,
  },
  burdenBps: 4_500,
  maxOpen: 4,
  quoteMinutes: 10,
  graceHours: 24,
  lateFeeBps: 100,
  defaultDays: 7,
  writeOffDays: 30,
  earlyDays: 2,
  protectedMinor: '50000',
};

export const loanProfitMinor = (principalMinor: bigint, dailyPpm: number, days: number): bigint =>
  (principalMinor * BigInt(dailyPpm) * BigInt(days)) / 1_000_000n;

export interface Instalment {
  readonly no: number;
  readonly principalMinor: bigint;
  readonly profitMinor: bigint;
}

/** أقساط يومية متساوية، وفرق التقريب موزع بحيث يطابق المجموع الأصل والربح بالضبط. */
export function loanSchedule(
  principalMinor: bigint,
  profitMinor: bigint,
  days: number,
): Instalment[] {
  const even = Array.from({ length: days }, () => 1n);
  const principal = allocateByWeights(principalMinor, even);
  const profit = allocateByWeights(profitMinor, even);
  return even.map((_, index) => ({
    no: index + 1,
    principalMinor: principal[index] ?? 0n,
    profitMinor: profit[index] ?? 0n,
  }));
}

/** المبلغ اللي يقفل التمويل اليوم: الأصل الباقي، وربح ما حل، وربح أيام قليلة بدل الباقي كله. */
export function payoffOf(
  left: readonly {
    readonly principalMinor: bigint;
    readonly profitMinor: bigint;
    readonly due: boolean;
  }[],
  earlyDays: number,
): { readonly principalMinor: bigint; readonly profitMinor: bigint; readonly waivedMinor: bigint } {
  let ahead = 0;
  let principal = 0n;
  let profit = 0n;
  let waived = 0n;
  for (const item of left) {
    principal += item.principalMinor;
    if (!item.due) ahead += 1;
    if (item.due || ahead <= earlyDays) profit += item.profitMinor;
    else waived += item.profitMinor;
  }
  return { principalMinor: principal, profitMinor: profit, waivedMinor: waived };
}
