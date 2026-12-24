/**
 * شركات الطيران (القسم 23): أسطول ومسارات وسعة وتسعير وحجوزات وطاقم وربحية لكل مسار.
 *
 * الطيارة تخدم مساراً واحداً ذهاباً وإياباً. ركاب النظام يتوزعون بين الشركات حسب السعر والسمعة
 * والمنافسة، وعددهم محدود، فالطيارة الأكبر أو الرحلات الأكثر ما تعني ربحاً مضموناً.
 * كل المقادير مقترحة للمعايرة.
 */
import { dayIndex, unitOf, wave } from './noise.ts';
import { CITY_ZONES, type CityId } from './places.ts';
import { civilAt } from './time.ts';
import { type Cabin, CABINS, distanceKm, flightMinutes } from './travel.ts';
import type { VehicleModel } from './vehicles.ts';

export type SeatClass = Exclude<Cabin, 'jet'>;
export const SEAT_CLASSES: readonly SeatClass[] = ['economy', 'business', 'first'];

export interface AirlinePolicy {
  readonly licenceMinor: string;
  /** تأمين المستأجرة بعدد أيام إيجار، يرجع عند إرجاعها. */
  readonly depositDays: number;
  /** إيجار اليوم من سعر الطيارة الجديدة. */
  readonly leaseBps: number;
  readonly turnaroundMinutes: number;
  readonly maxIntervalMinutes: number;
  /** حدود السعر مقارنة بالسعر المرجعي للمسار. */
  readonly minFareBps: number;
  readonly maxFareBps: number;
  readonly maxPlanes: number;
}
export const AIRLINE_POLICY: AirlinePolicy = {
  licenceMinor: '25000000',
  depositDays: 10,
  leaseBps: 26,
  turnaroundMinutes: 12,
  maxIntervalMinutes: 720,
  minFareBps: 4_000,
  maxFareBps: 25_000,
  maxPlanes: 40,
};
export const AIRLINE_SECTORS = ['transport', 'tourism'] as const;

/* ---------- توزيع المقاعد ---------- */

export type SeatLayout = 'economy' | 'mixed' | 'full';
export const SEAT_LAYOUTS: Readonly<
  Record<SeatLayout, { readonly name: string; readonly business: number; readonly first: number }>
> = {
  economy: { name: 'اقتصادية كلها', business: 0, first: 0 },
  mixed: { name: 'اقتصادية وأعمال', business: 0.2, first: 0 },
  full: { name: 'ثلاث درجات', business: 0.18, first: 0.1 },
};
export const SEAT_LAYOUT_IDS = Object.keys(SEAT_LAYOUTS) as SeatLayout[];

/** مقعد الأعمال ياخذ مكان اثنين، والأولى مكان أربعة. */
export function layoutSeats(item: VehicleModel, layout: SeatLayout): Record<SeatClass, number> {
  const { business, first } = SEAT_LAYOUTS[layout];
  const seats = {
    business: Math.floor((item.seats * business) / 2),
    first: Math.floor((item.seats * first) / 4),
  };
  return { economy: item.seats - seats.business * 2 - seats.first * 4, ...seats };
}

/* ---------- الجدول ---------- */

/** زمن الطيارة على المسار، بمدة الاقتصادية. */
export const blockMinutes = (km: number): number => flightMinutes('economy', km);
/** أقصر دورة: ذهاب وتجهيز وإياب وتجهيز. */
export const shortestCycle = (km: number, policy: AirlinePolicy): number =>
  2 * (blockMinutes(km) + policy.turnaroundMinutes);

export interface Rotation {
  /** أول إقلاع من مدينة البداية. */
  readonly startsAt: Date;
  readonly everyMinutes: number;
  /** الدقائق من إقلاع الذهاب لإقلاع الإياب. */
  readonly returnMinutes: number;
}
/** إقلاع الإياب بعد وصول الذهاب وتجهيزه. */
export const returnOffset = (km: number, policy: AirlinePolicy): number =>
  blockMinutes(km) + policy.turnaroundMinutes;

const MINUTE = 60_000;
/** إقلاعات اتجاه واحد في فترة (`after` ما تدخل، و`through` تدخل). */
export function rotationDepartures(
  rotation: Rotation,
  direction: 'out' | 'back',
  after: Date,
  through: Date,
  limit = 1_000,
): Date[] {
  const start =
    rotation.startsAt.getTime() + (direction === 'out' ? 0 : rotation.returnMinutes * MINUTE);
  const step = rotation.everyMinutes * MINUTE;
  const first = Math.max(0, Math.floor((after.getTime() - start) / step) + 1);
  const list: Date[] = [];
  for (let index = first; list.length < limit; index += 1) {
    const at = start + index * step;
    if (at > through.getTime()) break;
    list.push(new Date(at));
  }
  return list;
}

/* ---------- الأسعار والطلب ---------- */

/** سعر المقعد المرجعي بالريال على المسار، بلا زحمة الموعد. */
export function referenceFareMinor(from: CityId, to: CityId, cabin: SeatClass, at: Date): bigint {
  const route = `${from}:${to}`;
  const day = wave(`fare:${route}`, dayIndex(at), 5);
  const riyals = (110 + 0.31 * distanceKm(from, to)) * CABINS[cabin].fare * (1 + 0.14 * day);
  return BigInt(Math.round(riyals)) * 100n;
}

/** مسافرو اليوم في الاتجاه الواحد خارج شركات النظام. */
const DAILY: Readonly<Record<string, number>> = {
  'jeddah:riyadh': 5_800,
  'dammam:riyadh': 5_600,
  'dubai:riyadh': 5_300,
  'london:riyadh': 4_600,
  'dammam:jeddah': 2_900,
  'dubai:jeddah': 3_000,
  'jeddah:london': 4_000,
  'dammam:dubai': 2_600,
  'dammam:london': 2_300,
  'dubai:london': 4_600,
};
const MIX: Readonly<Record<SeatClass, number>> = { economy: 0.91, business: 0.072, first: 0.018 };
/** حجم المنافسة خارج شركات اللاعبين. */
const OUTSIDE = 2.4;
const ELASTICITY = 2.2;
/** المسافر ما ينتظر الرحلة الواحدة أكثر من كذا دقيقة. */
const PATIENCE = 240;

/** نشاط السفر حسب ساعة مدينة المغادرة، ومعدله 1. */
const hourFactor = (hour: number): number =>
  hour < 5 ? 0.45 : hour < 8 ? 1.05 : hour < 12 ? 1.25 : hour < 17 ? 1.1 : hour < 22 ? 1.3 : 0.75;

/** جاذبية الشركة على المسار لدرجة واحدة: السعر أولاً ثم السمعة. */
export const carrierAppeal = (
  fareMinor: bigint,
  referenceMinor: bigint,
  reputation: number,
): number =>
  fareMinor <= 0n
    ? 0
    : (Number(referenceMinor) / Number(fareMinor)) ** ELASTICITY * (0.6 + (0.8 * reputation) / 100);

export interface FlightDemand {
  readonly from: CityId;
  readonly to: CityId;
  readonly departsAt: Date;
  /** الدقائق من إقلاع الشركة السابق في نفس الاتجاه. */
  readonly everyMinutes: number;
  readonly seats: Readonly<Record<SeatClass, number>>;
  readonly appeal: Readonly<Record<SeatClass, number>>;
  /** مجموع جاذبية شركات اللاعبين الأخرى على نفس الاتجاه. */
  readonly rivals: Readonly<Record<SeatClass, number>>;
  readonly seed: string;
}

/** ركاب النظام على رحلة وحدة لكل درجة، وما يتعدون المقاعد. */
export function flightPassengers(input: FlightDemand): Record<SeatClass, number> {
  const pair = [input.from, input.to].toSorted().join(':');
  const { hour } = civilAt(input.departsAt, CITY_ZONES[input.from]);
  const day = 1 + 0.12 * wave(`air:${pair}`, dayIndex(input.departsAt), 7);
  const pool =
    ((DAILY[pair] ?? 0) / 1_440) *
    Math.min(PATIENCE, input.everyMinutes) *
    hourFactor(hour) *
    day *
    (0.88 + 0.24 * unitOf(`${input.seed}:${input.departsAt.toISOString()}`));
  const seat = (cabin: SeatClass) => {
    const appeal = input.appeal[cabin];
    const share = appeal / (appeal + input.rivals[cabin] + OUTSIDE);
    return Math.min(input.seats[cabin], Math.floor(pool * MIX[cabin] * share));
  };
  return { economy: seat('economy'), business: seat('business'), first: seat('first') };
}

/* ---------- التكلفة ---------- */

export interface LegCost {
  readonly fuelMinor: bigint;
  readonly crewMinor: bigint;
  readonly airportMinor: bigint;
  readonly totalMinor: bigint;
}
const riyalMinor = (value: number): bigint => BigInt(Math.round(value)) * 100n;

/** أبعد مسار لكل طيارة بالكيلومتر، فالإقليمية ما تعبر القارات. */
export const planeRangeKm = (item: VehicleModel): number =>
  item.seats <= 100 ? 1_800 : item.seats <= 200 ? 3_500 : 9_000;

/** تكلفة رحلة وحدة بالريال. الوقود والطاقم بحجم الطيارة، والمطار بعدد الركاب. */
export function legCost(item: VehicleModel, km: number, passengers: number, at: Date): LegCost {
  const fuelMinor = riyalMinor(
    item.perKm * km * 0.44 * (1 + 0.08 * wave('jet-fuel', dayIndex(at), 6)),
  );
  const crewMinor = riyalMinor(900 + item.perKm * km * 0.13);
  const airportMinor = riyalMinor(3_600 + 20 * passengers);
  return {
    fuelMinor,
    crewMinor,
    airportMinor,
    totalMinor: fuelMinor + crewMinor + airportMinor,
  };
}

export const planeLeaseMinor = (priceMinor: bigint, policy: AirlinePolicy): bigint =>
  (priceMinor * BigInt(policy.leaseBps)) / 10_000n;

/** ما ينقص من حالة الطيارة المملوكة لكل ألف كيلومتر، بالجزء من المليون. */
export const PLANE_WEAR_PER_1000KM = 45;

/* ---------- التوقع ---------- */

export interface RouteForecast {
  readonly flights: number;
  readonly seats: number;
  readonly passengers: number;
  readonly revenueMinor: bigint;
  readonly fuelMinor: bigint;
  readonly crewMinor: bigint;
  readonly airportMinor: bigint;
  /** إيجار الطيارة لليوم، أو صفر للمملوكة. */
  readonly leaseMinor: bigint;
  readonly netMinor: bigint;
  /** نسبة الامتلاء اللازمة لتغطية المصاريف، بالجزء من المليون. */
  readonly breakEvenPpm: number;
}

/** يوم كامل من التشغيل بالجدول والأسعار المختارة، بالريال. */
export function forecastRoute(input: {
  readonly item: VehicleModel;
  readonly layout: SeatLayout;
  readonly from: CityId;
  readonly to: CityId;
  readonly everyMinutes: number;
  readonly fares: Readonly<Record<SeatClass, bigint>>;
  readonly rivals: Readonly<Record<SeatClass, number>>;
  readonly reputation: number;
  readonly leaseMinor: bigint;
  readonly at: Date;
  readonly seed: string;
  readonly policy: AirlinePolicy;
}): RouteForecast {
  const { item, from, to, everyMinutes, fares, at, policy } = input;
  const km = distanceKm(from, to);
  const seats = layoutSeats(item, input.layout);
  const each = SEAT_CLASSES.reduce((sum, cabin) => sum + seats[cabin], 0);
  const end = new Date(at.getTime() + 86_400_000);
  let [passengers, flights] = [0, 0];
  let [revenue, fuel, crew, airport] = [0n, 0n, 0n, 0n];
  for (const direction of ['out', 'back'] as const) {
    const [start, finish] = direction === 'out' ? [from, to] : [to, from];
    const appeal = {} as Record<SeatClass, number>;
    for (const cabin of SEAT_CLASSES) {
      appeal[cabin] = carrierAppeal(
        fares[cabin],
        referenceFareMinor(start, finish, cabin, at),
        input.reputation,
      );
    }
    for (const departsAt of rotationDepartures(
      { startsAt: at, everyMinutes, returnMinutes: returnOffset(km, policy) },
      direction,
      at,
      end,
    )) {
      const people = flightPassengers({
        from: start,
        to: finish,
        departsAt,
        everyMinutes,
        seats,
        appeal,
        rivals: input.rivals,
        seed: input.seed,
      });
      const count = SEAT_CLASSES.reduce((sum, cabin) => sum + people[cabin], 0);
      const cost = legCost(item, km, count, departsAt);
      flights += 1;
      passengers += count;
      fuel += cost.fuelMinor;
      crew += cost.crewMinor;
      airport += cost.airportMinor;
      for (const cabin of SEAT_CLASSES) revenue += fares[cabin] * BigInt(people[cabin]);
    }
  }
  const costs = fuel + crew + airport + input.leaseMinor;
  const perPassenger = passengers === 0 ? 0 : Number(revenue) / passengers;
  const capacity = flights * each;
  return {
    flights,
    seats: capacity,
    passengers,
    revenueMinor: revenue,
    fuelMinor: fuel,
    crewMinor: crew,
    airportMinor: airport,
    leaseMinor: input.leaseMinor,
    netMinor: revenue - costs,
    breakEvenPpm:
      perPassenger === 0 || capacity === 0
        ? 0
        : Math.round((Number(costs) / perPassenger / capacity) * 1_000_000),
  };
}
