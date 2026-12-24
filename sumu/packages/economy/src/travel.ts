/**
 * السفر (القسم 23). الدرجة الأعلى أسرع بالترتيب المعتمد: اقتصادية، أعمال، فرست كلاس، طيارة خاصة.
 * مسار الرياض–لندن مضبوط على 30 و20 و10 و3 دقائق حقيقية، وباقي المسارات بنسبة مسافتها.
 */
import { dayIndex, unitOf, wave } from './noise.ts';
import { CITIES, type CityId } from './places.ts';

export type Cabin = 'economy' | 'business' | 'first' | 'jet';
export type TravelMode = 'flight' | 'train' | 'bus' | 'car';

export interface CabinDef {
  readonly id: Cabin;
  readonly name: string;
  /** ثابت وجزء متغير بالمسافة، ومجموعهما على أطول مسار هو المدة المعتمدة. */
  readonly minutes: readonly [number, number];
  readonly fare: number;
}

export const CABINS: Readonly<Record<Cabin, CabinDef>> = {
  economy: { id: 'economy', name: 'اقتصادية', minutes: [5, 25], fare: 1 },
  business: { id: 'business', name: 'أعمال', minutes: [4, 16], fare: 3.1 },
  first: { id: 'first', name: 'فرست كلاس', minutes: [3, 7], fare: 6.4 },
  jet: { id: 'jet', name: 'طيارة خاصة', minutes: [1, 2], fare: 0 },
};
export const CABIN_IDS = Object.keys(CABINS) as readonly Cabin[];

const REFERENCE_KM = 4_950;
const KM: Readonly<Record<string, number>> = {
  'jeddah:riyadh': 850,
  'dammam:riyadh': 400,
  'dubai:riyadh': 870,
  'london:riyadh': REFERENCE_KM,
  'dammam:jeddah': 1_250,
  'dubai:jeddah': 1_700,
  'jeddah:london': 4_750,
  'dammam:dubai': 480,
  'dammam:london': 5_060,
  'dubai:london': 5_480,
};

export const distanceKm = (from: CityId, to: CityId): number =>
  KM[[from, to].toSorted().join(':')] ?? 0;

export const isDomestic = (from: CityId, to: CityId): boolean =>
  CITIES[from].currency === 'SAR' && CITIES[to].currency === 'SAR';

export function flightMinutes(cabin: Cabin, km: number): number {
  const [fixed, moving] = CABINS[cabin].minutes;
  return Math.max(1, Math.round(fixed + (moving * km) / REFERENCE_KM));
}

/** سعر المقعد بالريال: مسافة ثم حركة اليوم ثم زحمة وقت الإقلاع. */
export function fareMinor(input: {
  readonly from: CityId;
  readonly to: CityId;
  readonly cabin: Exclude<Cabin, 'jet'>;
  readonly departsAt: Date;
  readonly factor: number;
}): bigint {
  const km = distanceKm(input.from, input.to);
  const route = `${input.from}:${input.to}`;
  const day = wave(`fare:${route}`, dayIndex(input.departsAt), 5);
  const slot = unitOf(`fare-slot:${route}:${input.departsAt.toISOString()}`);
  const riyals =
    (110 + 0.31 * km) *
    CABINS[input.cabin].fare *
    input.factor *
    (1 + 0.14 * day) *
    (0.92 + 0.18 * slot);
  return BigInt(Math.round(riyals)) * 100n;
}

/** الطيارة الخاصة بسعر الطيارة كلها. */
export const charterMinor = (from: CityId, to: CityId): bigint =>
  BigInt(Math.round((14_000 + 19 * distanceKm(from, to)) / 100) * 100) * 100n;

/** تشغيل طيارة يملكها اللاعب: وقود وطاقم ومطارات. */
export const ownJetMinor = (from: CityId, to: CityId, perKm: number): bigint =>
  BigInt(Math.round(3_500 + perKm * distanceKm(from, to))) * 100n;

export interface SystemAirline {
  readonly code: string;
  readonly name: string;
  readonly factor: number;
  readonly everyMinutes: number;
  readonly offsetMinutes: number;
  readonly seats: Readonly<Record<Exclude<Cabin, 'jet'>, number>>;
  readonly colour: string;
}

export const SYSTEM_AIRLINES: readonly SystemAirline[] = [
  {
    code: 'SM',
    name: 'طيران سمو',
    factor: 1,
    everyMinutes: 10,
    offsetMinutes: 0,
    seats: { economy: 120, business: 24, first: 8 },
    colour: '#075247',
  },
  {
    code: 'OF',
    name: 'طيران الأفق',
    factor: 0.84,
    everyMinutes: 15,
    offsetMinutes: 7,
    seats: { economy: 162, business: 12, first: 4 },
    colour: '#2E5E8C',
  },
];

/** مقاعد حجزها مسافرو النظام على رحلة بعينها، ثابتة لكل رحلة ودرجة. */
export function systemSeats(
  airline: string,
  route: string,
  departsAt: Date,
  cabin: string,
  capacity: number,
): number {
  const share =
    0.42 + 0.56 * unitOf(`seats:${airline}:${route}:${cabin}:${departsAt.toISOString()}`);
  return Math.min(capacity, Math.floor(capacity * share));
}

export function flightNo(code: string, from: CityId, to: CityId, departsAt: Date): string {
  const cities = Object.keys(CITIES);
  const route = cities.indexOf(from) * 10 + cities.indexOf(to) + 1;
  const minute = Math.floor(departsAt.getTime() / 60_000) % 1_440;
  return `${code}${route}${String(Math.floor(minute / 5)).padStart(3, '0')}`;
}

/** أقرب مواعيد الإقلاع بعد لحظة معينة. */
export function departuresAfter(
  after: Date,
  everyMinutes: number,
  offsetMinutes: number,
  count: number,
): Date[] {
  const step = everyMinutes * 60_000;
  const offset = offsetMinutes * 60_000;
  const first = Math.ceil((after.getTime() - offset + 1) / step) * step + offset;
  return Array.from({ length: count }, (_, index) => new Date(first + index * step));
}

/* ---------- النقل البري داخل السعودية ---------- */

export interface GroundDef {
  readonly id: 'train' | 'bus' | 'car';
  readonly name: string;
  readonly minutes: readonly [number, number];
  readonly perKm: number;
  readonly base: number;
}
export const GROUND: Readonly<Record<GroundDef['id'], GroundDef>> = {
  train: { id: 'train', name: 'قطار', minutes: [6, 16], perKm: 0.19, base: 32 },
  bus: { id: 'bus', name: 'حافلة', minutes: [8, 30], perKm: 0.09, base: 18 },
  car: { id: 'car', name: 'سيارتك', minutes: [7, 24], perKm: 0.17, base: 0 },
};
/** القطار يربط الرياض بالدمام وجدة، والباقي بري. */
export const hasTrain = (from: CityId, to: CityId): boolean =>
  isDomestic(from, to) && (from === 'riyadh' || to === 'riyadh');

export const groundMinutes = (mode: GroundDef['id'], km: number): number => {
  const [fixed, moving] = GROUND[mode].minutes;
  return Math.round(fixed + (moving * km) / 1_250);
};
export const groundMinor = (mode: GroundDef['id'], km: number): bigint =>
  BigInt(Math.round(GROUND[mode].base + GROUND[mode].perKm * km)) * 100n;

/* ---------- شروط الدخول ---------- */

export type EntryDocument = 'passport' | 'visa_gb';
/** داخل السعودية بالهوية، ودبي بجواز ساري، ولندن بجواز وتأشيرة. */
export function entryRules(to: CityId, domestic: boolean): readonly EntryDocument[] {
  if (domestic) return [];
  return to === 'london' ? ['passport', 'visa_gb'] : ['passport'];
}

/** ما يرجع عند الإلغاء قبل الإقلاع، بنقاط الأساس. */
export function refundBps(departsAt: Date, now: Date): number {
  const minutes = (departsAt.getTime() - now.getTime()) / 60_000;
  if (minutes <= 0) return 0;
  return minutes >= 60 ? 9_000 : 7_000;
}
