/**
 * قواعد القضاء والأمن داخل اللعبة (القسم 24). دوال نقية: وقائع مثبتة ← حكم بمبلغ وأسباب.
 * القاضي ما يقرأ رأياً ولا تصويتاً، يقرأ ما في الملف من سجلات فقط.
 */
import { basisPoints, formatMinor } from './money.ts';
import type { CurrencyCode } from './currencies.ts';

export type CourtId = 'commercial' | 'labour' | 'property' | 'finance' | 'criminal';
export const COURTS: Readonly<Record<CourtId, string>> = {
  commercial: 'المحكمة التجارية',
  labour: 'المحكمة العمالية',
  property: 'المحكمة العقارية',
  finance: 'المحكمة المالية',
  criminal: 'المحكمة الجزائية',
};
export const APPEAL_COURT = 'محكمة الاستئناف';

export const CLAIM_KINDS = [
  'wages',
  'rent',
  'shipment',
  'hidden_accident',
  'double_transfer',
  'late_fee',
  'building_delay',
  'fine_review',
  'conduct',
] as const;
export type ClaimKind = (typeof CLAIM_KINDS)[number];

export interface ClaimDef {
  readonly court: CourtId;
  readonly name: string;
  /** ما يطلبه المدعي بلغة بسيطة. */
  readonly asks: string;
  /** وش يقوّي الملف. يظهر قبل الرفع وداخل القضية. */
  readonly needs: readonly string[];
}

export const CLAIMS: Readonly<Record<ClaimKind, ClaimDef>> = {
  wages: {
    court: 'labour',
    name: 'راتب متأخر',
    asks: 'صرف المتبقي من الراتب وتعويض عن التأخير',
    needs: ['كشف الراتب يدخل الملف تلقائياً'],
  },
  rent: {
    court: 'property',
    name: 'إيجار متأخر',
    asks: 'سداد الإيجار وتعويض عن التأخير',
    needs: ['عقد الإيجار والمطالبة يدخلون الملف تلقائياً'],
  },
  shipment: {
    court: 'commercial',
    name: 'شحنة متأخرة أو تالفة',
    asks: 'تعويض عن التأخير أو التلف اللي يتحمله المورد',
    needs: ['سجل الشحنة يدخل الملف تلقائياً'],
  },
  hidden_accident: {
    court: 'commercial',
    name: 'حادث ما أفصح عنه البائع',
    asks: 'إرجاع جزء من الثمن بقدر الضرر',
    needs: ['أضف سجل الحادث من تاريخ المركبة'],
  },
  double_transfer: {
    court: 'finance',
    name: 'حوالة تكررت بالغلط',
    asks: 'رد المبلغ المكرر',
    needs: ['أضف الحوالة الأولى عشان يبان التكرار'],
  },
  late_fee: {
    court: 'finance',
    name: 'غرامة تأخير بغير حق',
    asks: 'رد غرامة التأخير وشيل أثرها',
    needs: ['كشف حسابك وقت القسط يدخل الملف تلقائياً'],
  },
  building_delay: {
    court: 'property',
    name: 'تأخير المقاول',
    asks: 'حسم التأخير من قيمة المرحلة',
    needs: ['سجل الموقع يدخل الملف تلقائياً'],
  },
  fine_review: {
    court: 'criminal',
    name: 'الطعن في مخالفة',
    asks: 'إلغاء المخالفة',
    needs: ['سجل الجهاز يدخل الملف تلقائياً'],
  },
  conduct: {
    court: 'criminal',
    name: 'مخالفة أنظمة السوق',
    asks: 'عقوبة متناسبة ومؤقتة',
    needs: ['ملف التحقيق يدخل تلقائياً، وتقدر تضيف ما ينفيه'],
  },
};
export const isClaimKind = (value: string): value is ClaimKind =>
  (CLAIM_KINDS as readonly string[]).includes(value);

export interface JusticePolicy {
  /** مهلة رد اللاعب على الدعوى. */
  readonly replyHours: number;
  /** جهة النظام ترد من سجلاتها خلال دقائق. */
  readonly systemReplyMinutes: number;
  readonly hearingMinutes: number;
  readonly appealHours: number;
  readonly appealHearingMinutes: number;
  /** مهلة السداد الاختياري قبل التنفيذ. */
  readonly payHours: number;
  readonly retryHours: number;
  readonly enforceDays: number;
  /** بعد كم ساعة بدون سداد يجي منع السفر المؤقت، ومدته. */
  readonly banAfterHours: number;
  readonly banDays: number;
  readonly banFloorMinor: string;
  readonly protectedMinor: string;
  readonly maxOpenCases: number;
  readonly lateBps: number;
  readonly shipmentToleranceMinutes: number;
  readonly shipmentFullMinutes: number;
  readonly naturalDamageBps: number;
  readonly repeatMinutes: number;
  readonly deviceToleranceKmh: number;
  readonly conductFineBps: number;
  readonly conductMinMinor: string;
  readonly conductMaxMinor: string;
  /** مدة منع التداول بالأيام: أول مرة، ثم المتكررة. */
  readonly conductBanDays: readonly [number, number];
  readonly custodyHours: number;
  readonly investigationMinutes: number;
  readonly settlementHours: number;
}

export const JUSTICE_POLICY: JusticePolicy = {
  replyHours: 24,
  systemReplyMinutes: 10,
  hearingMinutes: 30,
  appealHours: 24,
  appealHearingMinutes: 60,
  payHours: 12,
  retryHours: 6,
  enforceDays: 14,
  banAfterHours: 72,
  banDays: 7,
  banFloorMinor: '100000',
  protectedMinor: '50000',
  maxOpenCases: 5,
  lateBps: 500,
  shipmentToleranceMinutes: 90,
  shipmentFullMinutes: 480,
  naturalDamageBps: 200,
  repeatMinutes: 15,
  deviceToleranceKmh: 15,
  conductFineBps: 500,
  conductMinMinor: '50000',
  conductMaxMinor: '25000000',
  conductBanDays: [3, 7],
  custodyHours: 12,
  investigationMinutes: 30,
  settlementHours: 24,
};

export interface Judgement {
  readonly outcome: 'granted' | 'partial' | 'refused';
  readonly awardMinor: bigint;
  /** أسباب الحكم كما ثبتت، تُقرأ كاملة للطرفين. */
  readonly reasons: readonly string[];
}

const refused = (...reasons: string[]): Judgement => ({
  outcome: 'refused',
  awardMinor: 0n,
  reasons,
});
const award = (awardMinor: bigint, askedMinor: bigint, reasons: string[]): Judgement =>
  awardMinor <= 0n
    ? { outcome: 'refused', awardMinor: 0n, reasons }
    : { outcome: awardMinor >= askedMinor ? 'granted' : 'partial', awardMinor, reasons };

/** راتب أو إيجار ثابت بذمة مسجلة: المتبقي منها مع تعويض التأخير. */
export function judgeDebt(input: {
  readonly policy: JusticePolicy;
  readonly currency: CurrencyCode;
  readonly dueMinor: bigint;
  readonly leftMinor: bigint;
  readonly what: 'راتب' | 'إيجار';
}): Judgement {
  const { policy, currency, dueMinor, leftMinor, what } = input;
  if (leftMinor <= 0n) return refused(`المتبقي من ال${what} انسدد قبل الجلسة، فما بقي شيء يُحكم به`);
  const extra = basisPoints(leftMinor, BigInt(policy.lateBps));
  return {
    outcome: 'granted',
    awardMinor: leftMinor + extra,
    reasons: [
      `السجل يثبت ${what} قدره ${formatMinor(dueMinor, currency)} والباقي منه ${formatMinor(leftMinor, currency)}`,
      `تعويض التأخير ${policy.lateBps / 100}%: ${formatMinor(extra, currency)}`,
    ],
  };
}

/** المورد يتحمل التأخير فوق السماح، والتلف فوق الطبيعي إن ما كانت الشحنة مؤمّنة. */
export function judgeShipment(input: {
  readonly policy: JusticePolicy;
  readonly currency: CurrencyCode;
  readonly quantity: number;
  readonly damaged: number;
  readonly delayMinutes: number;
  readonly insured: boolean;
  readonly goodsMinor: bigint;
  readonly shippingMinor: bigint;
}): Judgement {
  const { policy, currency } = input;
  const reasons: string[] = [];
  let total = 0n;
  const over = input.delayMinutes - policy.shipmentToleranceMinutes;
  if (over > 0) {
    const span = policy.shipmentFullMinutes - policy.shipmentToleranceMinutes;
    const back = (input.shippingMinor * BigInt(Math.min(over, span))) / BigInt(span);
    total += back;
    reasons.push(
      `الشحنة تأخرت ${input.delayMinutes} دقيقة والسماح ${policy.shipmentToleranceMinutes}، فيرجع من الشحن ${formatMinor(back, currency)}`,
    );
  } else if (input.delayMinutes > 0) {
    reasons.push(
      `التأخير ${input.delayMinutes} دقيقة وهو داخل السماح (${policy.shipmentToleranceMinutes})`,
    );
  }
  if (input.damaged > 0 && input.insured) {
    reasons.push('التلف عوّضه التأمين وقت الاستلام، وما يُعوّض مرتين');
  } else if (input.damaged > 0) {
    const value = (input.goodsMinor * BigInt(input.damaged)) / BigInt(input.quantity);
    const natural = basisPoints(input.goodsMinor, BigInt(policy.naturalDamageBps));
    const back = value > natural ? value - natural : 0n;
    total += back;
    reasons.push(
      back > 0n
        ? `التلف ${input.damaged} من ${input.quantity}، والتغليف على المورد فيما زاد عن ${policy.naturalDamageBps / 100}%: ${formatMinor(back, currency)}`
        : `التلف ${input.damaged} من ${input.quantity} وهو ضمن الطبيعي بالطريق، والشحنة بدون تأمين`,
    );
  }
  if (reasons.length === 0) reasons.push('سجل الشحنة ما فيه تأخير ولا تلف');
  return award(total, total, reasons);
}

/** البائع ما ذكر حادثاً يعرفه: يرجع من الثمن بقدر الضرر المسجل. */
export function judgeHiddenAccident(input: {
  readonly currency: CurrencyCode;
  readonly priceMinor: bigint;
  /** حوادث قبل البيع أثبتها الملف، بنسبة ضررها. */
  readonly accidents: readonly { readonly damagePct: number }[];
  readonly disclosed: boolean;
  /** البائع هو المالك وقت الحادث، وإلا فهو ما يعلم به. */
  readonly sellerKnew: boolean;
}): Judgement {
  if (input.accidents.length === 0) {
    return refused('الملف ما فيه سجل حادث قبل البيع');
  }
  if (input.disclosed) return refused('البائع ذكر الحادث في الإعلان قبل ما تشتري');
  if (!input.sellerKnew) {
    return refused('الحادث صار قبل ما يملكها البائع، وما فيه ما يثبت علمه به');
  }
  const damage = Math.min(
    40,
    input.accidents.reduce((sum, item) => sum + item.damagePct, 0),
  );
  const back = (input.priceMinor * BigInt(damage)) / 100n;
  return award(back, back, [
    `تاريخ المركبة يثبت ${input.accidents.length === 1 ? 'حادث' : `${input.accidents.length} حوادث`} وقت ملكية البائع بضرر ${damage}%`,
    'الإعلان ما ذكر الحادث، والبائع كان يعرف',
    `يرجع من الثمن بقدر الضرر: ${formatMinor(back, input.currency)}`,
  ]);
}

/** حوالتان متطابقتان متقاربتان ولا عملية بين الطرفين تفسر الثانية. */
export function judgeDoubleTransfer(input: {
  readonly policy: JusticePolicy;
  readonly currency: CurrencyCode;
  readonly amountMinor: bigint;
  /** دقائق بين الحوالة والتي قبلها بنفس المبلغ ولنفس المستفيد، من ملف القضية. */
  readonly gapMinutes: number | null;
  /** عمليات بين الطرفين أضافها المدعى عليه. */
  readonly deals: number;
}): Judgement {
  if (input.gapMinutes === null) {
    return refused(
      'الملف ما فيه حوالة ثانية بنفس المبلغ لنفس المستفيد، وشاشة المراجعة عرضت الاسم والمبلغ',
    );
  }
  if (input.gapMinutes > input.policy.repeatMinutes) {
    return refused(
      `بين الحوالتين ${input.gapMinutes} دقيقة، والتكرار بالغلط يُفترض خلال ${input.policy.repeatMinutes} دقيقة`,
    );
  }
  if (input.deals >= 2) {
    return refused('المستلم أثبت عمليتين بينكم، فكل حوالة لها سبب');
  }
  return award(input.amountMinor, input.amountMinor, [
    `الحوالتان متطابقتان وبينهم ${input.gapMinutes} دقيقة`,
    'المستلم ما أثبت عملية تفسر الحوالة الثانية',
  ]);
}

/** الرصيد وقت الموعد يكفي، فالتأخير على البنك. */
export function judgeLateFee(input: {
  readonly currency: CurrencyCode;
  readonly feeMinor: bigint;
  readonly needMinor: bigint;
  readonly hadMinor: bigint;
}): Judgement {
  const { currency } = input;
  if (input.hadMinor < input.needMinor) {
    return refused(
      `رصيدك وقت الموعد ${formatMinor(input.hadMinor, currency)} والقسط ${formatMinor(input.needMinor, currency)}، فالغرامة بمحلها`,
    );
  }
  return award(input.feeMinor, input.feeMinor, [
    `رصيدك وقت الموعد ${formatMinor(input.hadMinor, currency)} وكان يكفي القسط`,
    'البنك ما خصم بوقته، فالغرامة ترجع لك',
  ]);
}

export function judgeBuildingDelay(input: {
  readonly currency: CurrencyCode;
  readonly fault: 'contractor' | 'owner' | 'weather' | string;
  readonly reason: string;
  readonly minutes: number;
  readonly deductionMinor: bigint;
}): Judgement {
  if (input.fault !== 'contractor') {
    return refused(`سجل الموقع: ${input.reason}. وهذا مو على المقاول`);
  }
  return award(input.deductionMinor, input.deductionMinor, [
    `سجل الموقع: ${input.reason}`,
    `المقاول تأخر ${input.minutes} دقيقة، والعقد يحسم ${formatMinor(input.deductionMinor, input.currency)}`,
  ]);
}

export function judgeFine(input: {
  readonly policy: JusticePolicy;
  readonly amountMinor: bigint;
  readonly speed: number | null;
  readonly limit: number | null;
  readonly cameraChecked: boolean;
}): Judgement {
  if (!input.cameraChecked) {
    return award(input.amountMinor, input.amountMinor, [
      'الكاميرا ما انفحصت بموعدها، فقراءتها ما تُعتمد',
    ]);
  }
  if (input.speed === null || input.limit === null) return refused('سجل الجهاز كامل وما فيه خطأ');
  const over = input.speed - input.limit;
  if (over <= input.policy.deviceToleranceKmh) {
    return award(input.amountMinor, input.amountMinor, [
      `الزيادة ${over} كم وهي داخل هامش الجهاز (${input.policy.deviceToleranceKmh})`,
    ]);
  }
  return refused(
    `الكاميرا مفحوصة وسجلت ${input.speed} في طريق حده ${input.limit}، والهامش ${input.policy.deviceToleranceKmh} كم فقط`,
  );
}

export interface Penalty {
  readonly fineMinor: bigint;
  readonly tradeBanDays: number;
  readonly custodyHours: number;
  readonly reasons: readonly string[];
}

/** عقوبة متناسبة مع القيمة وسوابق اللاعب، ومؤقتة دائماً. */
export function conductPenalty(input: {
  readonly policy: JusticePolicy;
  readonly currency: CurrencyCode;
  readonly valueMinor: bigint;
  readonly priors: number;
}): Penalty {
  const { policy, currency } = input;
  const raw = basisPoints(input.valueMinor, BigInt(policy.conductFineBps));
  const low = BigInt(policy.conductMinMinor);
  const high = BigInt(policy.conductMaxMinor);
  const fineMinor = raw < low ? low : raw > high ? high : raw;
  const tradeBanDays = policy.conductBanDays[input.priors > 0 ? 1 : 0];
  const custodyHours = input.priors >= 2 ? policy.custodyHours : 0;
  return {
    fineMinor,
    tradeBanDays,
    custodyHours,
    reasons: [
      `قيمة المخالفة الثابتة ${formatMinor(input.valueMinor, currency)}، والغرامة ${policy.conductFineBps / 100}% منها بحدها الأدنى والأعلى: ${formatMinor(fineMinor, currency)}`,
      input.priors === 0
        ? `أول مخالفة: منع تداول ${tradeBanDays} أيام`
        : `مخالفة متكررة: منع تداول ${tradeBanDays} أيام`,
      ...(custodyHours > 0
        ? [`تكررت أكثر من مرتين: توقيف مؤقت ${custodyHours} ساعة، وحسابك وشكواك ما ينقفلون`]
        : []),
    ],
  };
}

/* ---------- البلاغات ---------- */

export type ReportTrack = 'world' | 'platform';
export interface ReportCategory {
  readonly track: ReportTrack;
  readonly name: string;
  /** مسار خاص ما يشوفه إلا أصحاب الصلاحية. */
  readonly sensitive: boolean;
}
export const REPORT_CATEGORIES = {
  market: { track: 'world', name: 'تلاعب بالسوق', sensitive: false },
  unpaid: { track: 'world', name: 'ما يسدد الأحكام', sensitive: false },
  abuse: { track: 'platform', name: 'إساءة أو كلام جارح', sensitive: false },
  spam: { track: 'platform', name: 'إزعاج أو إعلان مضلل', sensitive: false },
  exploit: { track: 'platform', name: 'استغلال ثغرة أو حسابات وهمية', sensitive: false },
  impersonation: { track: 'platform', name: 'انتحال شخصية', sensitive: false },
  privacy: { track: 'platform', name: 'نشر معلومات خاصة', sensitive: true },
  safety: { track: 'platform', name: 'تهديد أو خطر على شخص', sensitive: true },
} as const satisfies Readonly<Record<string, ReportCategory>>;
export type ReportCategoryId = keyof typeof REPORT_CATEGORIES;
export const REPORT_CATEGORY_IDS = Object.keys(REPORT_CATEGORIES) as ReportCategoryId[];
