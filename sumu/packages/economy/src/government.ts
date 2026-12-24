/** الخدمات الحكومية والوثائق (القسم 24). كل الأرقام والوثائق افتراضية داخل اللعبة. */

export type DocumentKind = 'passport' | 'visa' | 'residency' | 'driving' | 'flying';
export type CivicServiceId =
  'passport' | 'driving' | 'visa_gb' | 'residency_ae' | 'residency_gb' | 'support';
export type ConditionId =
  | 'passport'
  | 'no_fines'
  | 'no_ban'
  | 'funds'
  | 'low_wealth'
  | 'low_income'
  | 'no_recent_gift'
  | 'support_gap';

export interface CivicServiceDef {
  readonly id: CivicServiceId;
  readonly name: string;
  readonly about: string;
  readonly document: DocumentKind | null;
  readonly country: 'SA' | 'AE' | 'GB';
  readonly feeMinor: bigint;
  /** مدة المراجعة الحقيقية. */
  readonly minutes: number;
  readonly validDays: number | null;
  readonly needs: readonly ConditionId[];
}

const service = (
  id: CivicServiceId,
  name: string,
  about: string,
  document: DocumentKind | null,
  country: CivicServiceDef['country'],
  feeRiyals: number,
  minutes: number,
  validDays: number | null,
  needs: readonly ConditionId[],
): [CivicServiceId, CivicServiceDef] => [
  id,
  {
    id,
    name,
    about,
    document,
    country,
    feeMinor: BigInt(feeRiyals) * 100n,
    minutes,
    validDays,
    needs,
  },
];

export const CIVIC_SERVICES = Object.fromEntries([
  service('passport', 'جواز السفر', 'تحتاجه لكل رحلة برا السعودية', 'passport', 'SA', 300, 3, 180, [
    'no_fines',
    'no_ban',
  ]),
  service(
    'driving',
    'رخصة القيادة',
    'عشان تسوق سيارتك بين المدن وتشغّلها',
    'driving',
    'SA',
    400,
    4,
    180,
    ['no_fines'],
  ),
  service('visa_gb', 'تأشيرة بريطانيا', 'تدخلك لندن مع جواز ساري', 'visa', 'GB', 650, 5, 30, [
    'passport',
    'funds',
    'no_ban',
  ]),
  service(
    'residency_ae',
    'إقامة الإمارات',
    'تأسس فيها شركة في دبي',
    'residency',
    'AE',
    2_200,
    6,
    90,
    ['passport', 'no_fines', 'no_ban'],
  ),
  service(
    'residency_gb',
    'إقامة بريطانيا',
    'تأسس فيها شركة في لندن',
    'residency',
    'GB',
    3_900,
    8,
    90,
    ['passport', 'no_fines', 'no_ban'],
  ),
  service(
    'support',
    'الدعم الحكومي',
    'مبلغ أسبوعي لمن ماله ودخله تحت الحد',
    null,
    'SA',
    0,
    5,
    null,
    ['low_wealth', 'low_income', 'no_recent_gift', 'support_gap'],
  ),
]) as Readonly<Record<CivicServiceId, CivicServiceDef>>;

export const CIVIC_SERVICE_IDS = Object.keys(CIVIC_SERVICES) as readonly CivicServiceId[];
export const isCivicServiceId = (value: string): value is CivicServiceId =>
  Object.hasOwn(CIVIC_SERVICES, value);

/** مقترح: حدود الدعم الأسبوعي بالهللة. */
export const SUPPORT = {
  amountMinor: 60_000n,
  wealthMinor: 200_000n,
  weekIncomeMinor: 100_000n,
  giftMinor: 50_000n,
  gapDays: 7,
} as const;
/** ما يلزم إثباته في الحساب لتأشيرة بريطانيا. */
export const VISA_FUNDS_MINOR = 300_000n;

/* ---------- خدمات المدينة: صحة وضيافة واتصالات ---------- */

export type PerkKind = 'health' | 'hospitality' | 'telecom';
export interface PerkDef {
  readonly id: string;
  readonly kind: PerkKind;
  readonly name: string;
  readonly about: string;
  readonly riyals: number;
  readonly hours: number;
  /** زيادة راحتك، وترفع إنتاجية وظيفتك وأنت غايب. */
  readonly comfortPpm: number;
}

export const PERKS: readonly PerkDef[] = [
  {
    id: 'checkup',
    kind: 'health',
    name: 'فحص شامل',
    about: 'تحاليل وكشف عام',
    riyals: 260,
    hours: 168,
    comfortPpm: 40_000,
  },
  {
    id: 'clinic',
    kind: 'health',
    name: 'عيادة الأسنان',
    about: 'تنظيف وعلاج',
    riyals: 420,
    hours: 336,
    comfortPpm: 50_000,
  },
  {
    id: 'gym',
    kind: 'health',
    name: 'اشتراك نادي رياضي',
    about: 'شهر كامل بكل الأجهزة',
    riyals: 480,
    hours: 720,
    comfortPpm: 60_000,
  },
  {
    id: 'cafe',
    kind: 'hospitality',
    name: 'جلسة قهوة وحلا',
    about: 'ترويحة ساعتين مع الربع',
    riyals: 60,
    hours: 12,
    comfortPpm: 25_000,
  },
  {
    id: 'hotel',
    kind: 'hospitality',
    name: 'ليلة فندق أربع نجوم',
    about: 'في مدينتك الحالية مع الفطور',
    riyals: 540,
    hours: 24,
    comfortPpm: 60_000,
  },
  {
    id: 'resort',
    kind: 'hospitality',
    name: 'منتجع نهاية أسبوع',
    about: 'ليلتين بإطلالة وخدمة كاملة',
    riyals: 2_400,
    hours: 72,
    comfortPpm: 110_000,
  },
  {
    id: 'plan_basic',
    kind: 'telecom',
    name: 'باقة أساسية',
    about: 'إنترنت يكفيك أسبوع',
    riyals: 45,
    hours: 168,
    comfortPpm: 20_000,
  },
  {
    id: 'plan_fibre',
    kind: 'telecom',
    name: 'ألياف سريعة',
    about: 'شهر بسرعة عالية للبيت',
    riyals: 290,
    hours: 720,
    comfortPpm: 45_000,
  },
  {
    id: 'plan_business',
    kind: 'telecom',
    name: 'باقة الأعمال',
    about: 'خطين وأولوية بالشبكة لشهر',
    riyals: 620,
    hours: 720,
    comfortPpm: 70_000,
  },
];
export const perkOf = (id: string): PerkDef | undefined => PERKS.find((item) => item.id === id);
/** أقصى راحة من كل الخدمات مجتمعة. */
export const MAX_COMFORT_PPM = 200_000;
