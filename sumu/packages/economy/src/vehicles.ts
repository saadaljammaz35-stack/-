/**
 * المركبات (القسم 23): الموديلات أسماؤها أصلية من سُمُوّ، ورقم الهيكل واللوحة افتراضيان بصيغة ما تشبه
 * الحقيقي. القيمة من السوق والحالة والندرة، والمحدود ما ينقص مع العمر.
 */
import { dayIndex, unitOf, wave } from './noise.ts';
import { CITIES, type CityId } from './places.ts';
import { localMinor } from './goods.ts';

export type VehicleClass =
  'car' | 'suv' | 'sport' | 'luxury' | 'pickup' | 'truck' | 'yacht' | 'jet' | 'plane';
export type Rarity = 'common' | 'rare' | 'limited';

export interface VehicleModel {
  readonly id: string;
  readonly name: string;
  readonly about: string;
  readonly kind: VehicleClass;
  readonly riyals: number;
  readonly rarity: Rarity;
  readonly seats: number;
  /** تشغيل كل كيلومتر بالريال: وقود وطاقم. */
  readonly perKm: number;
  /** صيانة وإيواء كل يوم تأجير، من القيمة. */
  readonly upkeepBps: number;
  /** دخل يوم التأجير من القيمة. صفر = ما يتأجر. */
  readonly rentBps: number;
  readonly image: string;
}

export const VEHICLE_CLASSES: Readonly<Record<VehicleClass, string>> = {
  car: 'سيارات',
  suv: 'دفع رباعي',
  sport: 'رياضية',
  luxury: 'فاخرة',
  pickup: 'بيك أب',
  truck: 'شاحنات',
  yacht: 'يخوت',
  jet: 'طيارات خاصة',
  plane: 'طيارات ركاب',
};
export const RARITY_NAMES: Readonly<Record<Rarity, string>> = {
  common: 'متوفرة',
  rare: 'نادرة',
  limited: 'إصدار محدود',
};

const model = (
  id: string,
  name: string,
  about: string,
  kind: VehicleClass,
  riyals: number,
  extra: Partial<Omit<VehicleModel, 'id' | 'name' | 'about' | 'kind' | 'riyals'>> = {},
): VehicleModel => ({
  id,
  name,
  about,
  kind,
  riyals,
  rarity: 'common',
  seats: 5,
  perKm: 0.4,
  upkeepBps: 6,
  rentBps: 28,
  image: kind,
  ...extra,
});

export const VEHICLES: readonly VehicleModel[] = [
  model('nasma', 'نسمة', 'صغيرة واقتصادية للمشاوير', 'car', 42_000, { perKm: 0.28 }),
  model('rahhal', 'رحّال', 'سيدان مريحة للطريق الطويل', 'car', 78_000, { perKm: 0.34 }),
  model('sidra', 'سدرة', 'سيدان كاملة المواصفات', 'car', 118_000),
  model('tuwaiq', 'طويق', 'عائلية عالية بسبع مقاعد', 'suv', 165_000, { seats: 7, perKm: 0.5 }),
  model('nafud', 'نفود', 'للبر والكثبان', 'suv', 235_000, { perKm: 0.62 }),
  model('hammal', 'حمّال', 'بيك أب للشغل والمزرعة', 'pickup', 96_000, {
    seats: 3,
    perKm: 0.55,
    rentBps: 34,
  }),
  model('naqel', 'ناقل', 'فان توصيل مقفل', 'truck', 138_000, {
    seats: 2,
    perKm: 0.6,
    rentBps: 38,
  }),
  model('jabbar', 'جبّار', 'شاحنة نقل ثقيل بين المدن', 'truck', 415_000, {
    seats: 2,
    perKm: 1.6,
    upkeepBps: 9,
    rentBps: 44,
  }),
  model('shaheen', 'شاهين', 'رياضية ببابين وصوت يعرفونه', 'sport', 430_000, {
    seats: 2,
    perKm: 0.9,
    rentBps: 30,
  }),
  model('barq', 'برق', 'خارقة بهيكل كربون', 'sport', 1_350_000, {
    seats: 2,
    perKm: 1.8,
    rarity: 'rare',
    rentBps: 26,
  }),
  model('majlis', 'مجلس', 'فاخرة بمقاعد خلفية ملكية', 'luxury', 790_000, {
    perKm: 0.8,
    rarity: 'rare',
    rentBps: 26,
  }),
  model('diriyah', 'الدرعية ٦٥', 'كلاسيكية مرممة بالكامل', 'luxury', 2_400_000, {
    seats: 4,
    perKm: 1.4,
    rarity: 'limited',
    rentBps: 14,
  }),
  model('mawj', 'موج', 'يخت يومي لعشر ضيوف', 'yacht', 1_900_000, {
    seats: 10,
    perKm: 22,
    upkeepBps: 9,
    rentBps: 30,
  }),
  model('lulwa', 'لؤلؤة', 'يخت بثلاث طوابق وخمس غرف', 'yacht', 9_600_000, {
    seats: 14,
    perKm: 90,
    rarity: 'rare',
    upkeepBps: 8,
    rentBps: 24,
  }),
  model('sultana', 'سلطانة', 'قصر على البحر بمهبط ومسبح', 'yacht', 64_000_000, {
    seats: 28,
    perKm: 420,
    rarity: 'limited',
    upkeepBps: 7,
    rentBps: 18,
  }),
  model('nasr_light', 'نسر', 'طيارة خاصة خفيفة لستة ركاب', 'jet', 14_500_000, {
    seats: 6,
    perKm: 9,
    upkeepBps: 7,
    rentBps: 21,
  }),
  model('nasr_royal', 'نسر ملكي', 'مجلس وغرفة نوم بمدى يعبر القارات', 'jet', 92_000_000, {
    seats: 16,
    perKm: 21,
    rarity: 'limited',
    upkeepBps: 6,
    rentBps: 16,
  }),
  model('ufuq_70', 'أفق 70', 'طيارة ركاب إقليمية', 'plane', 96_000_000, {
    seats: 70,
    perKm: 27,
    upkeepBps: 4,
    rentBps: 0,
  }),
  model('ufuq_180', 'أفق 180', 'ممر واحد للمسارات المتوسطة', 'plane', 245_000_000, {
    seats: 180,
    perKm: 48,
    upkeepBps: 4,
    rentBps: 0,
  }),
  model('ufuq_300', 'أفق 300', 'عريضة للمسارات الطويلة', 'plane', 560_000_000, {
    seats: 300,
    perKm: 86,
    rarity: 'rare',
    upkeepBps: 4,
    rentBps: 0,
  }),
];

const BY_ID = new Map(VEHICLES.map((item) => [item.id, item]));
export const vehicleModel = (id: string): VehicleModel | undefined => BY_ID.get(id);
/** فحص ما قبل الشراء بالريال، يُدفع مرة لكل مركبة. */
export const INSPECTION_MINOR = 25_000n;
export const VEHICLE_COLOURS = ['أبيض لؤلؤي', 'أسود', 'فضي', 'أخضر عميق', 'كحلي', 'عنابي'] as const;

/** يخت يحتاج بحر، والباقي في كل مدينة. */
export const soldIn = (item: VehicleModel, cityId: CityId): boolean =>
  item.kind !== 'yacht' || cityId !== 'riyadh';

const classIndex = (item: VehicleModel, at: Date): number =>
  1 + 0.05 * wave(`vehicle:${item.kind}`, dayIndex(at), 9);

/** سعر الوكالة الجديد بعملة المدينة. */
export const dealerMinor = (item: VehicleModel, cityId: CityId, at: Date): bigint =>
  (localMinor(item.riyals * classIndex(item, at), cityId) / 10_000n) * 10_000n;

/** ما تبيعه الوكالة اليوم من النادر والمحدود في المدينة. المتوفر بلا حد. */
export function dealerStock(item: VehicleModel, cityId: CityId, at: Date): number | null {
  if (item.rarity === 'common') return null;
  const roll = unitOf(`dealer:${item.id}:${cityId}:${dayIndex(at)}`);
  if (item.rarity === 'rare') return Math.floor(roll * 4);
  return roll > 0.7 ? 1 : 0;
}

export interface VehicleFacts {
  readonly model: VehicleModel;
  readonly cityId: CityId;
  readonly ageDays: number;
  readonly mileageKm: number;
  readonly conditionPpm: number;
}

/** قيمة المستعمل الآن. */
export function vehicleValueMinor(facts: VehicleFacts, at: Date): bigint {
  const { model: item } = facts;
  const limited = item.rarity === 'limited';
  const age = limited
    ? 1 + Math.min(0.2, facts.ageDays * 0.0008)
    : Math.max(0.45, 1 - facts.ageDays * 0.0014);
  const reach = item.kind === 'jet' || item.kind === 'plane' ? 6_000_000 : 420_000;
  const used = Math.max(0.6, 1 - facts.mileageKm / reach);
  const condition = 0.5 + 0.5 * (facts.conditionPpm / 1_000_000);
  const fresh = facts.mileageKm === 0 && facts.ageDays < 1 ? 0.95 : 0.92;
  const price = Number(dealerMinor(item, facts.cityId, at));
  return BigInt(Math.round((price * fresh * age * used * condition) / 100)) * 100n;
}

/** البيع الفوري لمعرض المستعمل. */
export const vehicleInstantMinor = (value: bigint): bigint => (value * 90n) / 100n;

export const repairMinor = (value: bigint, conditionPpm: number): bigint =>
  (value * BigInt(Math.max(0, 1_000_000 - conditionPpm)) * 42n) / 100_000_000n;
/** تأمين 30 يوماً. */
export const premiumMinor = (value: bigint): bigint => (value * 110n) / 10_000n;
export const INSURANCE_DAYS = 30;
/** ما يغطيه التأمين من الإصلاح. */
export const COVER_BPS = 9_000;
export const rentalMinor = (value: bigint, item: VehicleModel): bigint =>
  (value * BigInt(item.rentBps)) / 10_000n;
export const upkeepMinor = (value: bigint, item: VehicleModel): bigint =>
  (value * BigInt(item.upkeepBps)) / 10_000n;

/** نقل المركبة بين المدن بدون صاحبها. */
export const haulMinor = (value: bigint, km: number): bigint =>
  BigInt(Math.round(600 + km * 1.1)) * 100n + (value * 12n) / 10_000n;
export const haulMinutes = (km: number): number => Math.round(12 + km / 45);

export const CONDITION_BANDS: readonly (readonly [number, string])[] = [
  [930_000, 'ممتازة'],
  [800_000, 'جيدة جداً'],
  [620_000, 'جيدة'],
  [420_000, 'تحتاج شغل'],
  [0, 'متعبة'],
];
export const conditionBand = (ppm: number): string =>
  CONDITION_BANDS.find(([from]) => ppm >= from)?.[1] ?? 'متعبة';

/** ما يصير في الطريق: ثابت لكل رحلة، والقيادة لها احتمال حادث واحتمال مخالفة. */
export interface RoadFate {
  readonly accidentPpm: number;
  readonly fine: { readonly speed: number; readonly limit: number; readonly minor: bigint } | null;
  /** كاميرا ما انفحصت بموعدها تسقط المخالفة بالاعتراض. */
  readonly cameraChecked: boolean;
}
export function roadFate(tripId: string): RoadFate {
  const accident = unitOf(`road:${tripId}:accident`);
  const speeding = unitOf(`road:${tripId}:speed`);
  const over = 12 + Math.floor(unitOf(`road:${tripId}:over`) * 40);
  return {
    accidentPpm: accident < 0.05 ? Math.round(90_000 + accident * 20 * 220_000) : 0,
    fine:
      speeding < 0.16
        ? { speed: 120 + over, limit: 120, minor: over > 30 ? 60_000n : 30_000n }
        : null,
    cameraChecked: unitOf(`road:${tripId}:camera`) > 0.3,
  };
}

export const cityOfVehicle = (cityId: string): CityId =>
  Object.hasOwn(CITIES, cityId) ? (cityId as CityId) : 'riyadh';
