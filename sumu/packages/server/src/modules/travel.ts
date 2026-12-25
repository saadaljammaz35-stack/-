/**
 * السفر (القسم 23): حجز بمقعد وسعر مثبتين، ورحلة تكمل والتطبيق مقفل، ووصول واحد لا يتكرر.
 *
 * موقع الشخصية يتغير هنا فقط، عند الوصول. رحلتان مفتوحتان كحد أعلى، والثانية تبدأ من وجهة الأولى.
 */
import type {
  CityCompareDto,
  FlightOptionDto,
  GroundOptionDto,
  JetOptionDto,
  RequirementDto,
  TripDto,
} from '@sumu/contracts';
import {
  type Cabin,
  CABINS,
  charterMinor,
  CITIES,
  type CityId,
  type CurrencyCode,
  departuresAfter,
  distanceKm,
  entryRules,
  fareMinor,
  flightMinutes,
  flightNo,
  fxRatePpm,
  GROUND,
  groundMinor,
  groundMinutes,
  hasTrain,
  isCityId,
  isDomestic,
  ownJetMinor,
  propertyIndex,
  refundBps,
  roadFate,
  SYSTEM_AIRLINES,
  systemSeats,
  toRiyals,
  type TravelMode,
  VEHICLE_CLASSES,
  vehicleModel,
} from '@sumu/economy';
import { type Selectable, sql } from 'kysely';
import { lockFor } from '../db/lock.ts';
import type { DB, SystemAccountKind } from '../db/schema.ts';
import { json, transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId, newReference } from '../util/ids.ts';
import { emit, notify } from './events.ts';
import { addFine, validDocument } from './government.ts';
import { once } from './idempotency.ts';
import { cities, type PlayerActor } from './players.ts';
import { applyAccident, lockVehicle, vehicleLog } from './vehicles.ts';
import { chargeCard, pay, receive, refundCharge } from './wallet.ts';
import { activeRestriction, openTrips } from './whereabouts.ts';

type TripRow = Selectable<DB['trips']>;
const MINUTE = 60_000;
const MAX_OPEN = 2;
/** وقت الاستعداد قبل رحلة خاصة أو برية. */
const READY_MINUTES = 1;
const ROAD_KINDS = ['car', 'suv', 'sport', 'luxury', 'pickup'] as const;
const ROAD_WEAR_PER_KM = 12;
const JET_WEAR_PER_KM = 4;

const cityRef = (id: string) => ({ id, name: isCityId(id) ? CITIES[id].name : id });
const cityOf = (id: string): CityId => {
  if (!isCityId(id)) throw new AppError('NOT_FOUND');
  return id;
};

/* ---------- الناقلون ---------- */

export interface CarrierFlight {
  readonly code: string;
  readonly carrier: string;
  readonly colour: string;
  /** null لشركات النظام. */
  readonly companyId: string | null;
  readonly routeId: string | null;
  readonly flightNo: string;
  readonly departsAt: Date;
  readonly currency: CurrencyCode;
  readonly cabins: readonly {
    readonly id: Exclude<Cabin, 'jet'>;
    readonly priceMinor: bigint;
    readonly capacity: number;
    /** مقاعد مسافري النظام على هذه الرحلة. */
    readonly taken: number;
  }[];
}

/** مصدر رحلات. شركات النظام هنا، وشركات اللاعبين تسجل نفسها من وحدتها. */
export interface CarrierSource {
  readonly flights: (
    db: DbOrTrx,
    worldId: string,
    from: CityId,
    to: CityId,
    after: Date,
    count: number,
  ) => Promise<CarrierFlight[]>;
  readonly find: (
    db: DbOrTrx,
    worldId: string,
    code: string,
    from: CityId,
    to: CityId,
    departsAt: Date,
  ) => Promise<CarrierFlight | undefined>;
}

function systemFlight(
  airline: (typeof SYSTEM_AIRLINES)[number],
  from: CityId,
  to: CityId,
  departsAt: Date,
): CarrierFlight {
  const route = `${from}:${to}`;
  return {
    code: airline.code,
    carrier: airline.name,
    colour: airline.colour,
    companyId: null,
    routeId: null,
    flightNo: flightNo(airline.code, from, to, departsAt),
    departsAt,
    currency: 'SAR',
    cabins: (['economy', 'business', 'first'] as const).map((id) => ({
      id,
      priceMinor: fareMinor({ from, to, cabin: id, departsAt, factor: airline.factor }),
      capacity: airline.seats[id],
      taken: systemSeats(airline.code, route, departsAt, id, airline.seats[id]),
    })),
  };
}

const SOURCES: CarrierSource[] = [
  {
    flights: (_db, _worldId, from, to, after, count) =>
      Promise.resolve(
        SYSTEM_AIRLINES.flatMap((airline) =>
          departuresAfter(after, airline.everyMinutes, airline.offsetMinutes, count).map((at) =>
            systemFlight(airline, from, to, at),
          ),
        ),
      ),
    find: (_db, _worldId, code, from, to, departsAt) => {
      const airline = SYSTEM_AIRLINES.find((item) => item.code === code);
      if (airline === undefined) return Promise.resolve(undefined);
      const [scheduled] = departuresAfter(
        new Date(departsAt.getTime() - 1),
        airline.everyMinutes,
        airline.offsetMinutes,
        1,
      );
      return Promise.resolve(
        scheduled?.getTime() === departsAt.getTime()
          ? systemFlight(airline, from, to, departsAt)
          : undefined,
      );
    },
  },
];
export const registerCarriers = (source: CarrierSource): void => {
  SOURCES.push(source);
};

const flightKey = (flight: CarrierFlight, from: string, to: string) =>
  `${flight.code}|${from}|${to}|${flight.departsAt.toISOString()}`;

/** المقاعد التي حجزها اللاعبون على رحلات بعينها. */
async function soldSeats(
  db: DbOrTrx,
  worldId: string,
  from: string,
  to: string,
  departures: readonly Date[],
): Promise<Map<string, Partial<Record<Cabin, number>>>> {
  if (departures.length === 0) return new Map();
  const rows = await db
    .selectFrom('flights as f')
    .innerJoin('airlines as a', 'a.id', 'f.airline_id')
    .select(['a.code', 'f.departs_at', 'f.sold'])
    .where('f.world_id', '=', worldId)
    .where('f.from_city', '=', from)
    .where('f.to_city', '=', to)
    .where('f.departs_at', 'in', departures)
    .execute();
  return new Map(rows.map((row) => [`${row.code}|${row.departs_at.toISOString()}`, row.sold]));
}

/* ---------- الشروط ---------- */

/** شروط الدخول على موعد الوصول نفسه: تأشيرة تنتهي قبله ما تنفع. */
async function requirementsFor(
  db: DbOrTrx,
  characterId: string,
  from: CityId,
  to: CityId,
  arrivesAt: Date,
  now: Date,
): Promise<RequirementDto[]> {
  const list: RequirementDto[] = [];
  for (const rule of entryRules(to, isDomestic(from, to))) {
    if (rule === 'passport') {
      const row = await validDocument(db, characterId, 'passport', 'SA', arrivesAt);
      list.push({ id: rule, label: 'جواز سفر ساري', met: row !== undefined });
    } else {
      const [visa, home] = await Promise.all([
        validDocument(db, characterId, 'visa', 'GB', arrivesAt),
        validDocument(db, characterId, 'residency', 'GB', arrivesAt),
      ]);
      list.push({
        id: rule,
        label: 'تأشيرة بريطانيا أو إقامتها',
        met: visa !== undefined || home !== undefined,
      });
    }
  }
  const ban = await activeRestriction(db, characterId, 'travel', now);
  if (ban !== undefined) list.push({ id: 'no_ban', label: 'رفع منع السفر', met: false });
  return list;
}

/* ---------- العرض ---------- */

export function tripDto(row: TripRow, now: Date): TripDto {
  const bps = row.status === 'booked' ? refundBps(row.departs_at, now) : 0;
  return {
    id: row.id,
    reference: row.reference,
    mode: row.mode,
    carrier: row.carrier,
    flightNo: row.flight_no,
    cabin: row.cabin,
    seat: row.seat,
    from: cityRef(row.from_city),
    to: cityRef(row.to_city),
    priceMinor: row.price_minor.toString(),
    currency: row.currency,
    status: row.status,
    departsAt: row.departs_at.toISOString(),
    arrivesAt: row.arrives_at.toISOString(),
    bookedAt: row.booked_at.toISOString(),
    refundNowMinor: bps === 0 ? null : ((row.paid_minor * BigInt(bps)) / 10_000n).toString(),
    refundMinor: row.refund_minor.toString(),
    refundCurrency: row.paid_currency,
  };
}

interface Leg {
  /** مدينته الحالية. تتغير عند الوصول فقط. */
  readonly home: CityId;
  readonly from: CityId;
  /** أبكر إقلاع ممكن للرحلة الجاية. */
  readonly after: Date;
  readonly open: readonly TripRow[];
}

/** نقطة بداية الرحلة القادمة: مدينته الحالية، أو وجهة آخر حجز مفتوح. */
async function nextLeg(db: DbOrTrx, characterId: string, now: Date): Promise<Leg> {
  const [open, character] = await Promise.all([
    openTrips(db, characterId),
    db
      .selectFrom('characters')
      .select('city_id')
      .where('id', '=', characterId)
      .executeTakeFirstOrThrow(),
  ]);
  const last = open.at(-1);
  const current = cityOf(character.city_id);
  return last === undefined
    ? { home: current, from: current, after: now, open }
    : { home: current, from: cityOf(last.to_city), after: last.arrives_at, open };
}

export async function travel(deps: Deps, actor: PlayerActor) {
  await landDue(deps, actor);
  const { db } = deps;
  const now = deps.clock.now();
  const [leg, past, list, jobs] = await Promise.all([
    nextLeg(db, actor.characterId, now),
    db
      .selectFrom('trips')
      .selectAll()
      .where('character_id', '=', actor.characterId)
      .where('status', '<>', 'booked')
      .orderBy('departs_at', 'desc')
      .limit(20)
      .execute(),
    cities(db),
    db
      .selectFrom('job_openings')
      .select(['city_id'])
      .select((eb) => eb.fn.countAll<bigint>().as('count'))
      .where('world_id', '=', actor.worldId)
      .where('status', '=', 'open')
      .whereRef('filled', '<', 'seats')
      .groupBy('city_id')
      .execute(),
  ]);
  const base = propertyIndex('riyadh', now) * CITIES.riyadh.priceLevel;
  const compare: CityCompareDto[] = [];
  for (const city of list) {
    const id = cityOf(city.id);
    const here = id === leg.from;
    const { currency, priceLevel } = CITIES[id];
    const km = distanceKm(leg.from, id);
    const domestic = isDomestic(leg.from, id);
    const [nearest] = here
      ? []
      : systemOptions(leg.from, id, leg.after).toSorted((a, b) => Number(a - b));
    const ground = here || !domestic ? null : groundMinor('bus', km);
    const cheapest =
      nearest === undefined ? null : ground !== null && ground < nearest ? ground : nearest;
    compare.push({
      city,
      here,
      pricePercent: Math.round(priceLevel * 100),
      rentPercent: Math.round((propertyIndex(id, now) * priceLevel * 100) / base),
      jobs: Number(jobs.find((row) => row.city_id === id)?.count ?? 0),
      ratePpm: fxRatePpm(currency, now).toString(),
      livingCostRiyalMinor: toRiyals(BigInt(city.livingCostDailyMinor), currency, now).toString(),
      requirements: here
        ? []
        : await requirementsFor(db, actor.characterId, leg.from, id, leg.after, now),
      fromMinor: cheapest?.toString() ?? null,
      fastestMinutes: here ? null : flightMinutes('jet', km),
    });
  }
  return {
    serverTime: now.toISOString(),
    city: cityRef(leg.home),
    next: { city: cityRef(leg.from), after: leg.after.toISOString() },
    open: leg.open.map((row) => tripDto(row, now)),
    past: past.map((row) => tripDto(row, now)),
    cities: compare,
  };
}

const systemOptions = (from: CityId, to: CityId, after: Date): bigint[] =>
  SYSTEM_AIRLINES.flatMap((airline) =>
    departuresAfter(after, airline.everyMinutes, airline.offsetMinutes, 2).map((departsAt) =>
      fareMinor({ from, to, cabin: 'economy', departsAt, factor: airline.factor }),
    ),
  );

/** أول موعد لرحلة خاصة أو برية: بعد الاستعداد، ومجبور للدقيقة ليثبت السعر والموعد بين العرض والحجز. */
const readyAt = (after: Date, now: Date): Date => {
  const start = Math.max(after.getTime(), now.getTime()) + READY_MINUTES * MINUTE;
  return new Date(Math.ceil(start / MINUTE) * MINUTE);
};

const ownVehicles = (db: DbOrTrx, characterId: string, cityId: string) =>
  db
    .selectFrom('vehicles')
    .selectAll()
    .where('owner_kind', '=', 'character')
    .where('owner_id', '=', characterId)
    .where('city_id', '=', cityId)
    .orderBy('acquired_at')
    .execute();

const isRoad = (kind: string) => ROAD_KINDS.some((item) => item === kind);

export async function travelOptions(deps: Deps, actor: PlayerActor, destination: string) {
  await landDue(deps, actor);
  const { db } = deps;
  const now = deps.clock.now();
  const to = cityOf(destination);
  const leg = await nextLeg(db, actor.characterId, now);
  if (to === leg.from) throw new AppError('VALIDATION', { field: 'id' });
  const { from } = leg;
  const km = distanceKm(from, to);
  const listed = (
    await Promise.all(
      SOURCES.map((source) => source.flights(db, actor.worldId, from, to, leg.after, 6)),
    )
  )
    .flat()
    .toSorted((a, b) => a.departsAt.getTime() - b.departsAt.getTime());
  const sold = await soldSeats(
    db,
    actor.worldId,
    from,
    to,
    listed.map((flight) => flight.departsAt),
  );
  const flights: FlightOptionDto[] = listed.slice(0, 14).map((flight) => {
    const own = sold.get(`${flight.code}|${flight.departsAt.toISOString()}`) ?? {};
    return {
      key: flightKey(flight, from, to),
      carrier: flight.carrier,
      colour: flight.colour,
      playerOwned: flight.companyId !== null,
      flightNo: flight.flightNo,
      departsAt: flight.departsAt.toISOString(),
      currency: flight.currency,
      cabins: flight.cabins.map((cabin) => ({
        id: cabin.id,
        name: CABINS[cabin.id].name,
        minutes: flightMinutes(cabin.id, km),
        priceMinor: cabin.priceMinor.toString(),
        left: Math.max(0, cabin.capacity - cabin.taken - (own[cabin.id] ?? 0)),
      })),
    };
  });
  const [vehicles, licence, requirements] = await Promise.all([
    ownVehicles(db, actor.characterId, from),
    validDocument(db, actor.characterId, 'driving', 'SA', leg.after),
    requirementsFor(db, actor.characterId, from, to, leg.after, now),
  ]);
  const start = readyAt(leg.after, now).toISOString();
  const ground: GroundOptionDto[] = [];
  if (isDomestic(from, to)) {
    for (const mode of ['train', 'bus'] as const) {
      if (mode === 'train' && !hasTrain(from, to)) continue;
      ground.push({
        mode,
        name: GROUND[mode].name,
        vehicleId: null,
        minutes: groundMinutes(mode, km),
        priceMinor: groundMinor(mode, km).toString(),
        departsAt: start,
        problem: null,
      });
    }
    for (const row of vehicles) {
      const item = vehicleModel(row.model);
      if (item === undefined || !isRoad(item.kind)) continue;
      ground.push({
        mode: 'car',
        name: item.name,
        vehicleId: row.id,
        minutes: groundMinutes('car', km),
        priceMinor: groundMinor('car', km).toString(),
        departsAt: start,
        problem:
          row.use !== 'idle' || row.locked_by !== null
            ? 'السيارة مشغولة الحين'
            : licence === undefined
              ? 'تحتاج رخصة قيادة سارية'
              : null,
      });
    }
  }
  const jets: JetOptionDto[] = [
    {
      vehicleId: null,
      name: 'طيارة خاصة مستأجرة',
      minutes: flightMinutes('jet', km),
      priceMinor: charterMinor(from, to).toString(),
      departsAt: start,
    },
  ];
  for (const row of vehicles) {
    const item = vehicleModel(row.model);
    if (item?.kind !== 'jet' || row.use !== 'idle' || row.locked_by !== null) continue;
    jets.unshift({
      vehicleId: row.id,
      name: `طيارتك ${item.name}`,
      minutes: flightMinutes('jet', km),
      priceMinor: ownJetMinor(from, to, item.perKm).toString(),
      departsAt: start,
    });
  }
  return {
    from: cityRef(from),
    to: cityRef(to),
    km,
    requirements,
    flights,
    ground,
    jets,
    refunds: [
      { minutesBefore: 60, percent: 90 },
      { minutesBefore: 0, percent: 70 },
    ],
  };
}

/* ---------- الحجز ---------- */

export type BookingInput =
  | {
      kind: 'flight';
      key: string;
      cabin: Exclude<Cabin, 'jet'>;
      priceMinor: string;
      cardId?: string | undefined;
    }
  | {
      kind: 'ground';
      to: string;
      mode: 'train' | 'bus' | 'car';
      vehicleId: string | null;
      priceMinor: string;
    }
  | { kind: 'jet'; to: string; vehicleId: string | null; priceMinor: string };

interface Plan {
  readonly from: CityId;
  readonly to: CityId;
  readonly mode: TravelMode;
  readonly cabin: Cabin;
  readonly seat: string;
  readonly carrier: string;
  readonly flightNo: string;
  readonly departsAt: Date;
  readonly arrivesAt: Date;
  readonly priceMinor: bigint;
  readonly currency: CurrencyCode;
  readonly flightId: string | null;
  readonly vehicleId: string | null;
  readonly payTo: SystemAccountKind;
}

const SEAT_ROWS: Readonly<Record<Exclude<Cabin, 'jet'>, readonly [number, string]>> = {
  first: [1, 'ABCD'],
  business: [4, 'ABCD'],
  economy: [12, 'ABCDEF'],
};
const seatLabel = (cabin: Exclude<Cabin, 'jet'>, index: number): string => {
  const [row, letters] = SEAT_ROWS[cabin];
  return `${row + Math.floor(index / letters.length)}${letters[index % letters.length] ?? 'A'}`;
};

async function airlineId(trx: Trx, deps: Deps, worldId: string, flight: CarrierFlight) {
  await trx
    .insertInto('airlines')
    .values({
      id: newId(deps),
      world_id: worldId,
      code: flight.code,
      name: flight.carrier,
      colour: flight.colour,
      company_id: flight.companyId,
      created_at: deps.clock.now(),
    })
    .onConflict((oc) => oc.columns(['world_id', 'code']).doNothing())
    .execute();
  const row = await trx
    .selectFrom('airlines')
    .select('id')
    .where('world_id', '=', worldId)
    .where('code', '=', flight.code)
    .executeTakeFirstOrThrow();
  return row.id;
}

/** يحجز مقعداً تحت قفل الرحلة، فآخر مقعد يأخذه مسافر واحد. */
async function planFlight(
  trx: Trx,
  deps: Deps,
  worldId: string,
  leg: Leg,
  now: Date,
  input: Extract<BookingInput, { kind: 'flight' }>,
): Promise<Plan> {
  const [code, fromId, toId, iso] = input.key.split('|');
  if (code === undefined || fromId === undefined || toId === undefined || iso === undefined) {
    throw new AppError('VALIDATION', { field: 'key' });
  }
  const [from, to, departsAt] = [cityOf(fromId), cityOf(toId), new Date(iso)];
  if (from !== leg.from || to === from || Number.isNaN(departsAt.getTime())) {
    throw new AppError('VALIDATION', { field: 'key' });
  }
  if (departsAt <= now || departsAt <= leg.after) throw new AppError('STAGE_PASSED');
  let flight: CarrierFlight | undefined;
  for (const source of SOURCES) {
    flight ??= await source.find(trx, worldId, code, from, to, departsAt);
  }
  const cabin = flight?.cabins.find((item) => item.id === input.cabin);
  if (flight === undefined || cabin === undefined) throw new AppError('NOT_FOUND');
  const airline = await airlineId(trx, deps, worldId, flight);
  await trx
    .insertInto('flights')
    .values({
      id: newId(deps),
      world_id: worldId,
      airline_id: airline,
      route_id: flight.routeId,
      flight_no: flight.flightNo,
      from_city: from,
      to_city: to,
      departs_at: departsAt,
      created_at: now,
    })
    .onConflict((oc) =>
      oc.columns(['airline_id', 'from_city', 'to_city', 'departs_at']).doNothing(),
    )
    .execute();
  const row = await trx
    .selectFrom('flights')
    .selectAll()
    .where('airline_id', '=', airline)
    .where('from_city', '=', from)
    .where('to_city', '=', to)
    .where('departs_at', '=', departsAt)
    .forUpdate()
    .executeTakeFirstOrThrow();
  if (row.status !== 'scheduled') throw new AppError('SOLD_OUT');
  const own = row.sold[input.cabin] ?? 0;
  if (cabin.taken + own >= cabin.capacity) throw new AppError('SOLD_OUT');
  await trx
    .updateTable('flights')
    .set({ sold: json({ ...row.sold, [input.cabin]: own + 1 }) })
    .where('id', '=', row.id)
    .execute();
  return {
    from,
    to,
    mode: 'flight',
    cabin: input.cabin,
    seat: seatLabel(input.cabin, cabin.taken + own),
    carrier: flight.carrier,
    flightNo: flight.flightNo,
    departsAt,
    arrivesAt: new Date(
      departsAt.getTime() + flightMinutes(input.cabin, distanceKm(from, to)) * MINUTE,
    ),
    priceMinor: cabin.priceMinor,
    currency: flight.currency,
    flightId: row.id,
    vehicleId: null,
    // فلوس تذكرة شركة لاعب تنتظر بالضمان حتى تقلع الرحلة فعلاً.
    payTo: flight.companyId === null ? 'market' : 'escrow',
  };
}

async function claimVehicle(
  trx: Trx,
  characterId: string,
  vehicleId: string,
  cityId: string,
  fits: (kind: string) => boolean,
) {
  const row = await lockVehicle(trx, vehicleId);
  if (row.owner_kind !== 'character' || row.owner_id !== characterId) {
    throw new AppError('NOT_FOUND');
  }
  const item = found(vehicleModel(row.model));
  if (!fits(item.kind) || row.city_id !== cityId) throw new AppError('NOT_SUITABLE');
  if (row.use !== 'idle' || row.locked_by !== null) throw new AppError('ASSET_BUSY');
  await trx.updateTable('vehicles').set({ use: 'trip' }).where('id', '=', vehicleId).execute();
  return { row, item };
}

async function planOther(
  trx: Trx,
  characterId: string,
  leg: Leg,
  now: Date,
  input: Exclude<BookingInput, { kind: 'flight' }>,
): Promise<Plan> {
  const { from } = leg;
  const to = cityOf(input.to);
  if (to === from) throw new AppError('VALIDATION', { field: 'to' });
  const km = distanceKm(from, to);
  const departsAt = readyAt(leg.after, now);
  const plan = (
    rest: Pick<Plan, 'mode' | 'cabin' | 'carrier' | 'flightNo' | 'priceMinor'> & {
      minutes: number;
      vehicleId: string | null;
    },
  ): Plan => {
    const { minutes, ...fields } = rest;
    return {
      ...fields,
      from,
      to,
      seat: rest.vehicleId === null && rest.mode !== 'flight' ? 'مفتوح' : 'لك',
      departsAt,
      arrivesAt: new Date(departsAt.getTime() + minutes * MINUTE),
      currency: 'SAR',
      flightId: null,
      payTo: 'market',
    };
  };
  if (input.kind === 'jet') {
    if (input.vehicleId === null) {
      return plan({
        mode: 'flight',
        cabin: 'jet',
        carrier: 'طيارة خاصة مستأجرة',
        flightNo: 'خاصة',
        priceMinor: charterMinor(from, to),
        minutes: flightMinutes('jet', km),
        vehicleId: null,
      });
    }
    const { row, item } = await claimVehicle(
      trx,
      characterId,
      input.vehicleId,
      from,
      (kind) => kind === 'jet',
    );
    return plan({
      mode: 'flight',
      cabin: 'jet',
      carrier: `طيارتك ${item.name}`,
      flightNo: row.plate,
      priceMinor: ownJetMinor(from, to, item.perKm),
      minutes: flightMinutes('jet', km),
      vehicleId: row.id,
    });
  }
  if (!isDomestic(from, to)) throw new AppError('NOT_SUITABLE');
  if (input.mode === 'train' && !hasTrain(from, to)) throw new AppError('NOT_SUITABLE');
  if (input.mode !== 'car') {
    return plan({
      mode: input.mode,
      cabin: 'economy',
      carrier: GROUND[input.mode].name,
      flightNo: 'بري',
      priceMinor: groundMinor(input.mode, km),
      minutes: groundMinutes(input.mode, km),
      vehicleId: null,
    });
  }
  if (input.vehicleId === null) throw new AppError('VALIDATION', { field: 'vehicleId' });
  const licence = await validDocument(trx, characterId, 'driving', 'SA', departsAt);
  if (licence === undefined) throw new AppError('NOT_ELIGIBLE', { missing: ['رخصة قيادة سارية'] });
  const { row, item } = await claimVehicle(trx, characterId, input.vehicleId, from, isRoad);
  return plan({
    mode: 'car',
    cabin: 'economy',
    carrier: `${VEHICLE_CLASSES[item.kind]} ${item.name}`,
    flightNo: row.plate,
    priceMinor: groundMinor('car', km),
    minutes: groundMinutes('car', km),
    vehicleId: row.id,
  });
}

export async function bookTrip(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: BookingInput,
): Promise<TripDto> {
  await landDue(deps, actor);
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'travel.book',
      key,
      request: input,
    },
    async (trx) => {
      await lockFor(trx, 'travel', actor.characterId);
      const now = deps.clock.now();
      if ((await activeRestriction(trx, actor.characterId, 'travel', now)) !== undefined) {
        throw new AppError('TRAVEL_BANNED');
      }
      const leg = await nextLeg(trx, actor.characterId, now);
      if (leg.open.length >= MAX_OPEN) throw new AppError('TRIP_OPEN', { max: MAX_OPEN });
      const plan =
        input.kind === 'flight'
          ? await planFlight(trx, deps, actor.worldId, leg, now, input)
          : await planOther(trx, actor.characterId, leg, now, input);
      if (plan.priceMinor.toString() !== input.priceMinor) {
        throw new AppError('PRICE_CHANGED', { priceMinor: plan.priceMinor.toString() });
      }
      const checks = await requirementsFor(
        trx,
        actor.characterId,
        plan.from,
        plan.to,
        plan.arrivesAt,
        now,
      );
      const missing = checks.filter((check) => !check.met).map((check) => check.label);
      if (missing.length > 0) throw new AppError('NOT_ELIGIBLE', { missing });
      const tripId = newId(deps);
      const payment = {
        owner: actor,
        amountMinor: plan.priceMinor,
        currency: plan.currency,
        kind: 'travel' as const,
        entryKind: 'flight_ticket' as const,
        subject: `${CITIES[plan.from].name} – ${CITIES[plan.to].name}`,
        dedupeKey: `trip:${tripId}`,
        to: { system: plan.payTo } as const,
      };
      // الطيارة الخاصة من الحساب مباشرة، وباقي التذاكر بالبطاقة وعليها استرجاعها النقدي.
      const byCard = input.kind !== 'jet';
      const paid = byCard
        ? await chargeCard(trx, deps, {
            ...payment,
            cardId: input.kind === 'flight' ? input.cardId : undefined,
          })
        : { ...(await pay(trx, deps, payment)), cashbackMinor: 0n };
      await trx
        .insertInto('trips')
        .values({
          id: tripId,
          world_id: actor.worldId,
          reference: newReference(deps.random),
          character_id: actor.characterId,
          mode: plan.mode,
          flight_id: plan.flightId,
          carrier: plan.carrier,
          flight_no: plan.flightNo,
          cabin: plan.cabin,
          seat: plan.seat,
          vehicle_id: plan.vehicleId,
          from_city: plan.from,
          to_city: plan.to,
          price_minor: plan.priceMinor,
          currency: plan.currency,
          transaction_id: paid.transactionId,
          by_card: byCard,
          paid_account: paid.walletId,
          paid_currency: paid.currency,
          paid_minor: paid.ownMinor - paid.cashbackMinor,
          escrow_minor: plan.payTo === 'escrow' ? plan.priceMinor : 0n,
          departs_at: plan.departsAt,
          arrives_at: plan.arrivesAt,
          booked_at: now,
        })
        .execute();
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['balance', 'travel', 'garage'] },
      ]);
      return { id: tripId };
    },
  );
  return trip(deps, actor, id);
}

export async function trip(deps: Deps, actor: PlayerActor, id: string): Promise<TripDto> {
  const row = await deps.db
    .selectFrom('trips')
    .selectAll()
    .where('id', '=', id)
    .where('character_id', '=', actor.characterId)
    .executeTakeFirst();
  return tripDto(found(row), deps.clock.now());
}

/** يلغي رحلة لم تقلع. يرجع المبلغ حسب السياسة، أو كاملاً عند إلغاء الناقل. */
export async function cancelBooked(
  trx: Trx,
  deps: Deps,
  row: TripRow,
  bps: number,
  subject: string,
): Promise<void> {
  const now = deps.clock.now();
  const owner = { worldId: row.world_id, characterId: row.character_id };
  const refund = (row.paid_minor * BigInt(bps)) / 10_000n;
  // تذكرة شركة لاعب فلوسها بالضمان بعملة الشركة، والاسترجاع يخرج منها بنفس النسبة.
  const kept = row.escrow_minor;
  const from = { system: kept === 0n ? ('market' as const) : ('escrow' as const) };
  const held =
    kept === 0n
      ? {}
      : { held: { currency: row.currency, amountMinor: (kept * BigInt(bps)) / 10_000n } };
  if (refund > 0n) {
    invariant(row.transaction_id !== null, 'paid trip lost its transaction');
    if (row.by_card) {
      await refundCharge(trx, deps, {
        owner,
        transactionId: row.transaction_id,
        from,
        subject,
        bps,
        ...held,
      });
    } else {
      await receive(trx, deps, {
        owner,
        accountId: row.paid_account,
        amountMinor: refund,
        kind: 'travel_refund',
        entryKind: 'refund',
        subject,
        dedupeKey: `trip-refund:${row.id}`,
        from,
        ...held,
      });
    }
  }
  await trx
    .updateTable('trips')
    .set({
      status: 'cancelled',
      refund_minor: refund,
      closed_at: now,
      escrow_minor: refund > 0n ? kept - (kept * BigInt(bps)) / 10_000n : kept,
    })
    .where('id', '=', row.id)
    .where('status', '=', 'booked')
    .execute();
  if (row.flight_id !== null) {
    await trx
      .updateTable('flights')
      .set({
        sold: sql`jsonb_set(sold, array[${row.cabin}]::text[], to_jsonb(greatest(0, coalesce((sold->>${row.cabin})::int, 0) - 1)))`,
      })
      .where('id', '=', row.flight_id)
      .execute();
  }
  if (row.vehicle_id !== null) {
    await trx
      .updateTable('vehicles')
      .set({ use: 'idle' })
      .where('id', '=', row.vehicle_id)
      .where('use', '=', 'trip')
      .execute();
  }
}

/** الإلغاء قبل الإقلاع. إلغاء الأولى يلغي اللي بعدها لأنها تبدأ من وجهتها. */
export async function cancelTrip(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
): Promise<TripDto> {
  await landDue(deps, actor);
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'travel.cancel',
      key,
      request: id,
    },
    async (trx) => {
      await lockFor(trx, 'travel', actor.characterId);
      const now = deps.clock.now();
      const open = await openTrips(trx, actor.characterId);
      const index = open.findIndex((row) => row.id === id);
      const target = open[index];
      if (target === undefined) {
        const known = await trx
          .selectFrom('trips')
          .select('id')
          .where('id', '=', id)
          .where('character_id', '=', actor.characterId)
          .executeTakeFirst();
        throw new AppError(known === undefined ? 'NOT_FOUND' : 'STAGE_PASSED');
      }
      if (target.departs_at <= now) throw new AppError('STAGE_PASSED');
      for (const row of open.slice(index).toReversed()) {
        await cancelBooked(
          trx,
          deps,
          row,
          refundBps(row.departs_at, now),
          `إلغاء ${cityRef(row.from_city).name} – ${cityRef(row.to_city).name}`,
        );
      }
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['balance', 'travel', 'garage'] },
      ]);
      return {};
    },
  );
  return trip(deps, actor, id);
}

/* ---------- الوصول ---------- */

/** ينقل المسافر مرة واحدة. شرط الحالة في التحديث نفسه يمنع وصولين لرحلة وحدة. */
async function land(trx: Trx, deps: Deps, row: TripRow): Promise<boolean> {
  const now = deps.clock.now();
  const landed = await trx
    .updateTable('trips')
    .set({ status: 'arrived', closed_at: row.arrives_at })
    .where('id', '=', row.id)
    .where('status', '=', 'booked')
    .returning('id')
    .executeTakeFirst();
  if (landed === undefined) return false;
  const owner = { worldId: row.world_id, characterId: row.character_id };
  if (row.vehicle_id !== null) await arriveVehicle(trx, deps, row, row.vehicle_id);
  await trx
    .updateTable('characters')
    .set({ city_id: row.to_city, updated_at: now })
    .where('id', '=', row.character_id)
    .execute();
  await notify(trx, deps, {
    ...owner,
    eventKey: `landed:${row.id}`,
    kind: 'flight_landed',
    subject: cityRef(row.to_city).name,
    link: { type: 'module', id: 'booking', ref: row.id },
  });
  await emit(trx, deps, row.world_id, [
    {
      characterId: row.character_id,
      types: ['travel', 'profile', 'balance', 'market', 'garage', 'career', 'notification'],
    },
  ]);
  return true;
}

async function arriveVehicle(trx: Trx, deps: Deps, row: TripRow, vehicleId: string): Promise<void> {
  const vehicle = await lockVehicle(trx, vehicleId);
  const km = distanceKm(cityOf(row.from_city), cityOf(row.to_city));
  const wear = km * (row.mode === 'car' ? ROAD_WEAR_PER_KM : JET_WEAR_PER_KM);
  const after = await trx
    .updateTable('vehicles')
    .set({
      use: 'idle',
      city_id: row.to_city,
      mileage_km: vehicle.mileage_km + km,
      condition_ppm: Math.max(100_000, vehicle.condition_ppm - wear),
      updated_at: deps.clock.now(),
    })
    .where('id', '=', vehicleId)
    .returningAll()
    .executeTakeFirstOrThrow();
  await vehicleLog(trx, deps, vehicle, 'trip', {
    detail: `${cityRef(row.from_city).name} – ${cityRef(row.to_city).name} (${km} كم)`,
    eventKey: `trip:${row.id}`,
  });
  if (row.mode !== 'car') return;
  const fate = roadFate(row.id);
  if (fate.accidentPpm > 0) {
    await applyAccident(
      trx,
      deps,
      after,
      fate.accidentPpm,
      `trip-accident:${row.id}`,
      row.arrives_at,
    );
  }
  if (fate.fine !== null) {
    await addFine(
      trx,
      deps,
      { worldId: row.world_id, characterId: row.character_id },
      {
        kind: 'speed',
        subject: `سرعة ${fate.fine.speed} في طريق حده ${fate.fine.limit}`,
        amountMinor: fate.fine.minor,
        sourceKey: `trip:${row.id}`,
        evidence: {
          speed: fate.fine.speed,
          limit: fate.fine.limit,
          cameraChecked: fate.cameraChecked,
          plate: vehicle.plate,
        },
      },
    );
  }
}

const dueTrips = (trx: Trx, now: Date, characterId: string | null, limit: number) => {
  let query = trx
    .selectFrom('trips')
    .selectAll()
    .where('status', '=', 'booked')
    .where('arrives_at', '<=', now)
    .orderBy('arrives_at')
    .orderBy('id')
    .limit(limit)
    .forUpdate();
  if (characterId !== null) query = query.where('character_id', '=', characterId);
  return characterId === null ? query.skipLocked().execute() : query.execute();
};

/** يُوصل اللاعب عند فتح التطبيق إذا سبق المهمة المجدولة. */
export async function landDue(deps: Deps, actor: PlayerActor): Promise<void> {
  const now = deps.clock.now();
  const waiting = await deps.db
    .selectFrom('trips')
    .select('id')
    .where('character_id', '=', actor.characterId)
    .where('status', '=', 'booked')
    .where('arrives_at', '<=', now)
    .limit(1)
    .executeTakeFirst();
  if (waiting === undefined) return;
  await transact(deps, async (trx) => {
    for (const row of await dueTrips(trx, now, actor.characterId, MAX_OPEN)) {
      await land(trx, deps, row);
    }
  });
}

/** مهمة: وصول كل الرحلات التي حان وقتها، والتطبيق مقفل. */
export async function landTrips(trx: Trx, deps: Deps): Promise<boolean> {
  const batch = 60;
  const due = await dueTrips(trx, deps.clock.now(), null, batch);
  for (const row of due) await land(trx, deps, row);
  return due.length === batch;
}

/** حذف الحساب: الحجوزات التي لم تقلع تُلغى، والمقاعد ترجع. */
export async function releaseTrips(trx: Trx, deps: Deps, characterId: string): Promise<void> {
  const now = deps.clock.now();
  for (const row of (await openTrips(trx, characterId)).toReversed()) {
    if (row.departs_at > now) await cancelBooked(trx, deps, row, 0, 'حذف الحساب');
  }
}
