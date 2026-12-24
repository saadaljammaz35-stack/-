/**
 * العقار (القسمان 18 و22): التقييم والإيجار والصيانة والتطوير ومعامل المقر.
 * المعتمد: المعامل = 1 + 4 × المتوسط الموزون، وأقصاه ×5. الباقي مقترح للمعايرة، ومرساته مثال
 * العرض المعتمد: استوديو بـ64,000 ريال يأجّر بـ360 باليوم.
 */
import { DISTRICTS, type DistrictDef, propertyIndex } from './places.ts';
import { unitOf } from './noise.ts';

export interface PropertyTypeDef {
  readonly id: PropertyType;
  readonly name: string;
  /** سعر المتر مقارنة بالسكني العادي. */
  readonly factor: number;
  readonly area: readonly [number, number];
  /** إيجار اليوم بجزء من مئة ألف من القيمة. صفر = ما يتأجر. */
  readonly rent: number;
  /** ملاءمته مقراً من 0 إلى 1. */
  readonly office: number;
  readonly zone: 'city' | 'industrial' | 'any';
}

export type PropertyType =
  | 'studio'
  | 'apartment'
  | 'villa'
  | 'shop'
  | 'office'
  | 'warehouse'
  | 'factory'
  | 'farm'
  | 'land'
  | 'building'
  | 'hotel'
  | 'tower'
  | 'palace'
  | 'quarter';

const type = (
  id: PropertyType,
  name: string,
  factor: number,
  area: readonly [number, number],
  rent: number,
  office: number,
  zone: PropertyTypeDef['zone'] = 'city',
): PropertyTypeDef => ({ id, name, factor, area, rent, office, zone });

export const PROPERTY_TYPES: Readonly<Record<PropertyType, PropertyTypeDef>> = {
  studio: type('studio', 'استوديو', 1, [24, 38], 562, 0.3),
  apartment: type('apartment', 'شقة', 0.95, [80, 190], 500, 0.35),
  villa: type('villa', 'فيلا', 1.05, [280, 620], 420, 0.45),
  shop: type('shop', 'محل تجاري', 1.3, [30, 120], 540, 0.55),
  office: type('office', 'مكتب', 1.2, [45, 260], 520, 0.85),
  warehouse: type('warehouse', 'مستودع', 0.8, [300, 1_400], 480, 0.25, 'industrial'),
  factory: type('factory', 'مصنع', 1.1, [800, 3_600], 460, 0.4, 'industrial'),
  farm: type('farm', 'مزرعة', 0.14, [6_000, 30_000], 380, 0.1, 'industrial'),
  land: type('land', 'أرض', 0.6, [350, 9_000], 0, 0, 'any'),
  building: type('building', 'عمارة سكنية', 1, [900, 2_600], 450, 0.6),
  hotel: type('hotel', 'فندق', 1.35, [1_800, 6_000], 430, 0.7),
  tower: type('tower', 'برج أعمال', 1.6, [6_000, 24_000], 400, 1),
  palace: type('palace', 'قصر', 2.2, [2_500, 9_000], 0, 0.9),
  // ما ينباع من السوق: يطلع من مشاريع اللاعبين فقط.
  quarter: type('quarter', 'حي سكني', 1.15, [6_000, 16_000], 430, 0.5),
};
export const PROPERTY_TYPE_IDS = Object.keys(PROPERTY_TYPES) as PropertyType[];

/** أنواع العقار التي تنفع لكل نشاط. */
const SUITABLE: Partial<Record<PropertyType, readonly PropertyType[]>> = {
  shop: ['shop', 'building'],
  office: ['office', 'tower', 'building', 'villa'],
  warehouse: ['warehouse', 'factory'],
  factory: ['factory'],
  farm: ['farm'],
  building: ['building', 'tower', 'hotel'],
  hotel: ['hotel', 'building', 'palace'],
};
export const suits = (needed: PropertyType, offered: PropertyType): boolean =>
  (SUITABLE[needed] ?? [needed]).includes(offered);

export const MAX_DEVELOPMENT = 5;
/** صيانة اليوم بجزء من مئة ألف من القيمة. */
export const MAINTENANCE_RATE = 50;
/** تنقص الحالة نقطة ونصفاً بالألف يومياً، والصيانة ترجعها كاملة. */
export const WEAR_PPM_PER_DAY = 1_500;

export interface PropertyFacts {
  readonly type: PropertyType;
  readonly districtId: string;
  readonly area: number;
  readonly development: number;
  /** الحالة من 0 إلى مليون. */
  readonly conditionPpm: number;
}

const districts = new Map(DISTRICTS.map((item) => [item.id, item]));
export function propertyDistrict(id: string): DistrictDef {
  const found = districts.get(id);
  if (found === undefined) throw new Error(`unknown district ${id}`);
  return found;
}

/** القيمة السوقية بأصغر وحدة من عملة المدينة. */
export function propertyValueMinor(facts: PropertyFacts, at: Date): bigint {
  const place = propertyDistrict(facts.districtId);
  const base = facts.area * place.perMeter * PROPERTY_TYPES[facts.type].factor;
  const shape = 1 + 0.07 * facts.development;
  const condition = facts.type === 'land' ? 1 : 0.7 + (0.3 * facts.conditionPpm) / 1_000_000;
  const value = base * shape * condition * propertyIndex(place.cityId, at);
  // نقرّب لأقرب 100 من العملة ليكون السعر مقروءاً.
  return BigInt(Math.max(1, Math.round(value / 100))) * 10_000n;
}

const share = (value: bigint, rate: number) => (value * BigInt(rate)) / 100_000n;

export const fairRentMinor = (facts: PropertyFacts, at: Date): bigint =>
  share(propertyValueMinor(facts, at), PROPERTY_TYPES[facts.type].rent);

export const dailyMaintenanceMinor = (facts: PropertyFacts, at: Date): bigint =>
  facts.type === 'land' ? 0n : share(propertyValueMinor(facts, at), MAINTENANCE_RATE);

/** تكلفة إعادة الحالة كاملة: 40% من القيمة الضائعة بسبب التهالك. */
export function repairCostMinor(facts: PropertyFacts, at: Date): bigint {
  const now = propertyValueMinor(facts, at);
  const perfect = propertyValueMinor({ ...facts, conditionPpm: 1_000_000 }, at);
  return perfect > now ? ((perfect - now) * 60n) / 100n : 0n;
}

export const developmentCostMinor = (facts: PropertyFacts, at: Date): bigint =>
  (propertyValueMinor({ ...facts, development: 0, conditionPpm: 1_000_000 }, at) *
    BigInt(6 + facts.development * 2)) /
  100n;
export const developmentHours = (facts: PropertyFacts): number => 2 * (facts.development + 1);

/** بيع فوري للسوق: 92% من القيمة. */
export const instantSaleMinor = (facts: PropertyFacts, at: Date): bigint =>
  (propertyValueMinor(facts, at) * 92n) / 100n;

/* ---------- المقر ---------- */

/** أوزان منشورة للاعب بالمئة. المدينة والحي داخل الموقع. */
export const HQ_WEIGHTS = { location: 35, area: 25, type: 20, development: 20 } as const;
const CITY_WEIGHT: Readonly<Record<string, number>> = {
  riyadh: 0.95,
  jeddah: 0.88,
  dammam: 0.8,
  dubai: 1,
  london: 1,
};

export interface HqScore {
  readonly location: number;
  readonly area: number;
  readonly type: number;
  readonly development: number;
  readonly scorePpm: bigint;
}

export function hqScore(facts: PropertyFacts): HqScore {
  const place = propertyDistrict(facts.districtId);
  const kind = PROPERTY_TYPES[facts.type];
  const location = place.score * (CITY_WEIGHT[place.cityId] ?? 0.8);
  // المساحة لوحدها ما توصل للسقف: مقياس لوغاريتمي من 20 إلى 12,000 متر.
  const area = Math.min(1, Math.max(0, Math.log(facts.area / 20) / Math.log(600)));
  const development = facts.development / MAX_DEVELOPMENT;
  const mean =
    (location * HQ_WEIGHTS.location +
      area * HQ_WEIGHTS.area * (0.4 + 0.6 * kind.office) +
      kind.office * HQ_WEIGHTS.type +
      development * HQ_WEIGHTS.development) /
    100;
  return {
    location,
    area,
    type: kind.office,
    development,
    scorePpm: BigInt(Math.round(Math.min(1, mean) * 1_000_000)),
  };
}

/* ---------- إيجار النظام ---------- */

/** كم ساعة ياخذ المستأجر حتى يجي حسب السعر المطلوب مقارنة بالعادل. null = ما فيه أحد بهذا السعر. */
export function tenantWaitHours(
  askedMinor: bigint,
  fairMinor: bigint,
  seed: string,
): number | null {
  if (fairMinor <= 0n) return null;
  const ratio = Number(askedMinor) / Number(fairMinor);
  if (ratio > 1.35) return null;
  const base = ratio <= 0.85 ? 0.5 : 1 + (ratio - 0.85) * 40;
  return base * (0.7 + 0.6 * unitOf(seed));
}
