/**
 * البناء (القسم 22): أرض وتصريح، ثم مخطط وعروض مقاولين وعقد ومواد ومراحل، ففحص وتسليم.
 *
 * المعتمد: 6 ساعات للمحل و30 يوماً للحي السكني. المدد الوسطى والهوامش مقترحة وتتغير من الإعدادات.
 * تكلفة المشروع محسوبة من قيمة المبنى بعد التسليم ناقص قيمة الأرض وهامش المطوّر، فالربح مقابل
 * الوقت والمتابعة، والبيع الفوري للسوق يأكل أغلبه في المشاريع القصيرة.
 */
import { allocateByWeights } from './money.ts';
import { unitOf } from './noise.ts';
import {
  PROPERTY_TYPES,
  propertyDistrict,
  type PropertyFacts,
  propertyValueMinor,
} from './property.ts';

export const BUILD_KINDS = [
  'shop',
  'office',
  'warehouse',
  'villa',
  'building',
  'factory',
  'hotel',
  'palace',
  'tower',
  'quarter',
] as const;
export type BuildKind = (typeof BUILD_KINDS)[number];

export interface BuildingDef {
  readonly id: BuildKind;
  /** مساحة الأرض المقبولة بالمتر. */
  readonly land: readonly [number, number];
  /** المساحة المبنية لكل متر أرض بالمخطط القياسي. */
  readonly ratio: number;
  /** حصة المطوّر من قيمة المبنى بعد التسليم. */
  readonly margin: number;
}
const building = (
  id: BuildKind,
  land: readonly [number, number],
  ratio: number,
  margin: number,
): BuildingDef => ({ id, land, ratio, margin });

export const BUILDINGS: Readonly<Record<BuildKind, BuildingDef>> = {
  shop: building('shop', [350, 900], 0.9, 0.025),
  office: building('office', [350, 1_200], 1.1, 0.035),
  warehouse: building('warehouse', [350, 3_000], 1, 0.04),
  villa: building('villa', [350, 1_000], 0.95, 0.045),
  building: building('building', [500, 1_800], 1.9, 0.09),
  factory: building('factory', [800, 5_000], 1, 0.08),
  hotel: building('hotel', [900, 3_000], 2.6, 0.13),
  palace: building('palace', [1_800, 9_000], 1.3, 0.14),
  tower: building('tower', [1_200, 4_000], 6, 0.19),
  quarter: building('quarter', [4_000, 9_000], 1.6, 0.3),
};

/** المدتان المعتمدتان في الوثيقة: المحل والحي السكني. */
export interface BuildAnchors {
  readonly shop: number;
  readonly quarter: number;
}
export const BUILD_ANCHORS: BuildAnchors = { shop: 6, quarter: 720 };

export interface ConstructionPolicy {
  /** مدد الأبنية الوسطى من توقيع العقد للتسليم بالساعات، بلا تأخير. */
  readonly hours: Readonly<Record<Exclude<BuildKind, keyof BuildAnchors>, number>>;
  readonly permitBps: number;
  readonly permitMinMinor: string;
  /** أقصى خصم من دفعة المرحلة عند تأخير المقاول. */
  readonly penaltyCapBps: number;
  /** ما يدفعه المالك من بقية العقد لو أنهاه بنفسه. */
  readonly terminationBps: number;
}
export const CONSTRUCTION_POLICY: ConstructionPolicy = {
  hours: {
    office: 12,
    warehouse: 18,
    villa: 24,
    building: 72,
    factory: 96,
    hotel: 168,
    palace: 240,
    tower: 360,
  },
  permitBps: 60,
  permitMinMinor: '50000',
  penaltyCapBps: 2_000,
  terminationBps: 600,
};

export const buildHours = (
  kind: BuildKind,
  policy: ConstructionPolicy,
  anchors: BuildAnchors,
): number => (kind === 'shop' || kind === 'quarter' ? anchors[kind] : policy.hours[kind]);

/* ---------- المخططات ---------- */

export const BUILD_PLAN_IDS = ['basic', 'standard', 'luxury'] as const;
export type BuildPlanId = (typeof BUILD_PLAN_IDS)[number];
export interface BuildPlan {
  readonly name: string;
  readonly text: string;
  readonly ratio: number;
  readonly development: number;
  readonly feeBps: number;
}
export const BUILD_PLANS: Readonly<Record<BuildPlanId, BuildPlan>> = {
  basic: {
    name: 'اقتصادي',
    text: 'مساحة أصغر وتشطيب بسيط، وتكلفته أقل',
    ratio: 0.85,
    development: 0,
    feeBps: 80,
  },
  standard: {
    name: 'قياسي',
    text: 'المساحة النظامية بتشطيب جيد',
    ratio: 1,
    development: 1,
    feeBps: 120,
  },
  luxury: {
    name: 'فاخر',
    text: 'مساحة أكبر وتشطيب عالي ومستوى ثالث من البداية',
    ratio: 1.1,
    development: 3,
    feeBps: 180,
  },
};

/** سبب يمنع هذا المبنى على هذي الأرض، أو null. */
export function buildProblem(
  kind: BuildKind,
  land: PropertyFacts,
): 'zone' | 'small' | 'big' | null {
  const place = propertyDistrict(land.districtId);
  const { zone } = PROPERTY_TYPES[kind];
  if (zone !== 'any' && (zone === 'industrial') !== (place.industrial === true)) return 'zone';
  const [low, high] = BUILDINGS[kind].land;
  return land.area < low ? 'small' : land.area > high ? 'big' : null;
}

/** المبنى بعد التسليم. */
export function builtFacts(kind: BuildKind, plan: BuildPlanId, land: PropertyFacts): PropertyFacts {
  const raw = land.area * BUILDINGS[kind].ratio * BUILD_PLANS[plan].ratio;
  const step = raw >= 1_000 ? 50 : 5;
  return {
    type: kind,
    districtId: land.districtId,
    area: Math.round(raw / step) * step,
    development: BUILD_PLANS[plan].development,
    conditionPpm: 1_000_000,
  };
}

const roundUp = (value: bigint): bigint => ((value + 9_999n) / 10_000n) * 10_000n;

/** تكلفة التنفيذ المرجعية قبل فرق المقاول. */
export function buildCostMinor(
  kind: BuildKind,
  plan: BuildPlanId,
  land: PropertyFacts,
  at: Date,
): bigint {
  const after = propertyValueMinor(builtFacts(kind, plan, land), at);
  const margin = BigInt(Math.round(BUILDINGS[kind].margin * 10_000));
  const cost = (after * (10_000n - margin)) / 10_000n - propertyValueMinor(land, at);
  const floor = (after * 15n) / 100n;
  return roundUp(cost > floor ? cost : floor);
}

export const permitFeeMinor = (costMinor: bigint, policy: ConstructionPolicy): bigint => {
  const fee = roundUp((costMinor * BigInt(policy.permitBps)) / 10_000n);
  const least = BigInt(policy.permitMinMinor);
  return fee > least ? fee : least;
};
export const planFeeMinor = (costMinor: bigint, plan: BuildPlanId): bigint =>
  roundUp((costMinor * BigInt(BUILD_PLANS[plan].feeBps)) / 10_000n);
/** مراجعة التصريح: 2% من مدة البناء، بين 10 دقائق و6 ساعات. */
export const permitMinutes = (hours: number): number =>
  Math.min(360, Math.max(10, Math.round(hours * 1.2)));

/* ---------- المقاولون ---------- */

export interface Contractor {
  readonly id: string;
  readonly name: string;
  readonly text: string;
  readonly price: number;
  readonly pace: number;
  /** احتمال الالتزام بالمواعيد. */
  readonly reliability: number;
  readonly quality: number;
}
export const CONTRACTORS: readonly Contractor[] = [
  {
    id: 'sawaed',
    name: 'سواعد الديرة',
    text: 'سعره أقل، وسجله فيه تأخير متكرر',
    price: 0.94,
    pace: 1.08,
    reliability: 0.5,
    quality: 0.6,
  },
  {
    id: 'rukn',
    name: 'ركن العارض',
    text: 'اقتصادي ومقبول في أغلب مشاريعه',
    price: 0.965,
    pace: 1.04,
    reliability: 0.65,
    quality: 0.7,
  },
  {
    id: 'bunyan',
    name: 'بنيان الواحة',
    text: 'سعر السوق والتزام جيد',
    price: 1,
    pace: 1,
    reliability: 0.78,
    quality: 0.82,
  },
  {
    id: 'asas',
    name: 'أساس طويق',
    text: 'تنفيذ متقن وملاحظات الفحص عنده قليلة',
    price: 1.025,
    pace: 1,
    reliability: 0.86,
    quality: 0.94,
  },
  {
    id: 'injaz',
    name: 'إنجاز الجزيرة',
    text: 'أسرع فريق، وسعره أعلى',
    price: 1.05,
    pace: 0.88,
    reliability: 0.9,
    quality: 0.86,
  },
  {
    id: 'itqan',
    name: 'إتقان الشمال',
    text: 'أعلى تقييم في الالتزام والجودة',
    price: 1.07,
    pace: 0.94,
    reliability: 0.96,
    quality: 0.97,
  },
];
const CONTRACTOR_BY_ID = new Map(CONTRACTORS.map((item) => [item.id, item]));
export const contractorOf = (id: string): Contractor | undefined => CONTRACTOR_BY_ID.get(id);

export interface BuildOffer {
  readonly contractorId: string;
  readonly priceMinor: bigint;
  readonly hours: number;
}
/** ثلاثة عروض: اقتصادي ومتوسط وعالي، من بذرة المشروع. */
export function buildOffers(seed: string, costMinor: bigint, hours: number): BuildOffer[] {
  return [0, 2, 4].map((tier) => {
    const pick = CONTRACTORS[tier + (unitOf(`${seed}:pick:${tier}`) < 0.5 ? 0 : 1)] as Contractor;
    const move = 0.99 + 0.02 * unitOf(`${seed}:price:${pick.id}`);
    return {
      contractorId: pick.id,
      priceMinor: roundUp(
        (costMinor * BigInt(Math.round(pick.price * move * 1_000_000))) / 1_000_000n,
      ),
      hours: Math.max(1, Math.round(hours * pick.pace * 10) / 10),
    };
  });
}

/* ---------- المواد والمراحل ---------- */

export const SUPPLY_IDS = ['local', 'import'] as const;
export type SupplyId = (typeof SUPPLY_IDS)[number];
export const SUPPLIES: Readonly<
  Record<
    SupplyId,
    { readonly name: string; readonly text: string; readonly bps: number; readonly delay: number }
  >
> = {
  local: {
    name: 'مواد من السوق المحلي',
    text: 'يوفرها المقاول، وتأخرها على مسؤوليته',
    bps: 0,
    delay: 0.06,
  },
  import: {
    name: 'مواد مستوردة',
    text: 'أرخص 3% من العقد، وتأخر الشحنة على مسؤوليتك',
    bps: -300,
    delay: 0.36,
  },
};

export const BUILD_STAGES = [
  { id: 'materials', name: 'توريد المواد وتجهيز الموقع', time: 12, cost: 20 },
  { id: 'foundations', name: 'الحفر والأساسات', time: 20, cost: 20 },
  { id: 'structure', name: 'الهيكل', time: 30, cost: 25 },
  { id: 'finishing', name: 'التشطيب والتمديدات', time: 26, cost: 25 },
  { id: 'handover', name: 'الفحص والتسليم', time: 12, cost: 10 },
] as const;

export interface BuildTerms {
  readonly priceMinor: bigint;
  readonly stages: readonly { readonly minutes: number; readonly amountMinor: bigint }[];
}
/** بنود العقد: السعر النهائي ودفعة كل مرحلة ومدتها. */
export function buildTerms(offer: BuildOffer, supply: SupplyId): BuildTerms {
  const priceMinor = roundUp((offer.priceMinor * BigInt(10_000 + SUPPLIES[supply].bps)) / 10_000n);
  const amounts = allocateByWeights(
    priceMinor,
    BUILD_STAGES.map((stage) => BigInt(stage.cost)),
  );
  return {
    priceMinor,
    stages: BUILD_STAGES.map((stage, index) => ({
      minutes: Math.max(1, Math.round((offer.hours * 60 * stage.time) / 100)),
      amountMinor: amounts[index] ?? 0n,
    })),
  };
}

export type DelayFault = 'contractor' | 'owner' | 'weather';
export interface StageDelay {
  readonly minutes: number;
  readonly fault: DelayFault;
  readonly reason: string;
}
const pick = <T>(items: readonly T[], seed: string): T =>
  items[Math.min(items.length - 1, Math.floor(unitOf(seed) * items.length))] as T;

/** ما يصير للمرحلة عند موعدها: تسليم في وقتها، أو تأخير بسبب معلوم ومسؤول عنه طرف محدد. */
export function stageDelay(input: {
  readonly seed: string;
  readonly stage: number;
  readonly minutes: number;
  readonly contractor: Contractor;
  readonly supply: SupplyId;
}): StageDelay | null {
  const { seed, stage, contractor, supply } = input;
  const key = `${seed}:stage:${stage}`;
  const roll = unitOf(`${key}:roll`);
  const size = unitOf(`${key}:size`);
  const extend = (low: number, high: number) =>
    Math.max(1, Math.round(input.minutes * (low + (high - low) * size)));
  if (stage === 0) {
    if (roll >= SUPPLIES[supply].delay) return null;
    return supply === 'import'
      ? { minutes: extend(0.3, 0.8), fault: 'owner', reason: 'تأخرت شحنة المواد المستوردة' }
      : { minutes: extend(0.2, 0.5), fault: 'contractor', reason: 'المقاول تأخر في توريد المواد' };
  }
  if (stage === BUILD_STAGES.length - 1) {
    if (roll >= (1 - contractor.quality) * 0.75) return null;
    return {
      minutes: extend(0.5, 1.2),
      fault: 'contractor',
      reason: pick(
        [
          'الفحص سجّل ملاحظات على التمديدات، والمقاول يعالجها على حسابه',
          'الفحص سجّل ملاحظات على العزل، والمقاول يعالجها على حسابه',
          'الفحص سجّل ملاحظات على السلامة، والمقاول يعالجها على حسابه',
        ],
        `${key}:why`,
      ),
    };
  }
  const slip = (1 - contractor.reliability) * 0.5;
  if (roll < slip) {
    return {
      minutes: extend(0.15, 0.5),
      fault: 'contractor',
      reason: pick(
        ['نقص عمالة عند المقاول', 'إعادة تنفيذ جزء ما طابق المخطط', 'تعطلت معدات المقاول'],
        `${key}:why`,
      ),
    };
  }
  if (roll > 0.93) {
    return {
      minutes: extend(0.1, 0.3),
      fault: 'weather',
      reason: pick(['موجة غبار أوقفت العمل', 'أمطار أوقفت العمل بالموقع'], `${key}:why`),
    };
  }
  return null;
}

/** خصم التأخير: نصف نسبة التأخير من دفعة المرحلة، وله سقف. */
export function delayDeductionMinor(
  stageMinor: bigint,
  delayMinutes: number,
  stageMinutes: number,
  policy: ConstructionPolicy,
): bigint {
  const bps = Math.min(
    policy.penaltyCapBps,
    Math.round((delayMinutes / Math.max(1, stageMinutes)) * 5_000),
  );
  return (stageMinor * BigInt(bps)) / 10_000n;
}

/** ما يستحقه المقاول لو أنهى المالك العقد: عمل المرحلة الجارية بنسبة وقتها، وتعويض من الباقي. */
export function terminationMinor(input: {
  readonly stageMinor: bigint;
  readonly donePpm: number;
  readonly laterMinor: bigint;
  readonly policy: ConstructionPolicy;
}): bigint {
  const done =
    (input.stageMinor * BigInt(Math.min(1_000_000, Math.max(0, input.donePpm)))) / 1_000_000n;
  const rest = input.stageMinor - done + input.laterMinor;
  return done + (rest * BigInt(input.policy.terminationBps)) / 10_000n;
}
