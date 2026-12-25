/**
 * شركات طيران اللاعبين (القسم 23): أسطول ومسارات وسعة وتسعير وحجوزات وطاقم وربحية.
 *
 * الشركة القائمة تفتح خطها، وطيارتها مملوكة أو مستأجرة وتخدم مساراً واحداً ذهاباً وإياباً. كل إقلاع
 * يتحاسب مرة واحدة بعد موعده: ركاب السوق حسب السعر والسمعة والمنافسة، وتذاكر اللاعبين من الضمان،
 * وتكلفة الوقود والطاقم والمطار من الخزينة. رحلة ما تقدر الشركة تغطيها ما تقلع، وركابها ترجع فلوسهم.
 */
import type {
  AirlineCardDto,
  AirlineDetailsDto,
  AirlinePlaneDto,
  AirlineRouteDto,
  FaresDto,
  RouteDayDto,
  RoutePlanDto,
} from '@sumu/contracts';
import {
  AIRLINE_SECTORS,
  type AirlinePolicy,
  blockMinutes,
  carrierAppeal,
  CITIES,
  CITY_IDS,
  type CityId,
  convertMinor,
  costMinor,
  type CurrencyCode,
  distanceKm,
  flightNo,
  flightPassengers,
  forecastRoute,
  isCityId,
  layoutSeats,
  legCost,
  PLANE_WEAR_PER_1000KM,
  planeLeaseMinor,
  planeRangeKm,
  referenceFareMinor,
  repairMinor,
  returnOffset,
  rotationDepartures,
  SEAT_CLASSES,
  SEAT_LAYOUT_IDS,
  SEAT_LAYOUTS,
  type SeatClass,
  type SeatLayout,
  SECTORS,
  shortestCycle,
  SYSTEM_AIRLINES,
  type VehicleModel,
  vehicleModel,
  VEHICLES,
} from '@sumu/economy';
import type { Selectable } from 'kysely';
import { attempt, lockFor } from '../db/lock.ts';
import type { DB } from '../db/schema.ts';
import { json } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId, randomDigits } from '../util/ids.ts';
import { isReservedName } from '../util/text.ts';
import { book, dayKey, recentDays } from './books.ts';
import {
  access,
  type CompanyRow,
  isLive,
  LIVE,
  requireClean,
  requireLive,
  tellCompany,
} from './companies.ts';
import { registerCompanyEnd } from './company-end.ts';
import { emit, notify } from './events.ts';
import { once } from './idempotency.ts';
import { headline } from './news.ts';
import { accountOf, audienceOf, company as firm, settle } from './party.ts';
import type { PlayerActor } from './players.ts';
import { setting } from './settings.ts';
import { cancelBooked, type CarrierFlight, registerCarriers } from './travel.ts';
import { vehicleValue } from './vehicle-value.ts';
import { lockVehicle, vehicleLog } from './vehicles.ts';
import { openTrips } from './whereabouts.ts';

type AirlineRow = Selectable<DB['airlines']>;
type PlaneRow = Selectable<DB['airline_planes']>;
type RouteRow = Selectable<DB['airline_routes']>;
type Fares = Record<SeatClass, bigint>;

const MINUTE = 60_000;
const DAY = 86_400_000;
/** أول إقلاع بعد فتح المسار، لأقرب خمس دقائق. */
const LEAD_MINUTES = 30;
/** طيارة حالتها أقل من هذا ما تقلع حتى تتصلح. */
const SAFE_PPM = 350_000;
const STARTING = 'الخزينة ما غطت تكلفة الرحلة';

const policyOf = async (db: DbOrTrx, now: Date): Promise<AirlinePolicy> =>
  (await setting(db, 'airline.policy', now)).value;
const place = (id: string) => ({ id, name: isCityId(id) ? CITIES[id].name : id });
const cityOf = (id: string): CityId => {
  if (!isCityId(id)) throw new AppError('VALIDATION', { field: 'city' });
  return id;
};
const modelOf = (id: string): VehicleModel => {
  const item = vehicleModel(id);
  invariant(item !== undefined, `unknown plane ${id}`);
  return item;
};
const each = <T>(value: (cabin: SeatClass) => T): Record<SeatClass, T> => ({
  economy: value('economy'),
  business: value('business'),
  first: value('first'),
});
const faresOf = (row: RouteRow): Fares => each((cabin) => BigInt(row.fares[cabin]));
const text = (fares: Fares): FaresDto => each((cabin) => fares[cabin].toString());

/** السعر المرجعي للمسار بعملة الشركة. */
const referenceFares = (from: CityId, to: CityId, currency: CurrencyCode, at: Date): Fares =>
  each((cabin) => convertMinor(referenceFareMinor(from, to, cabin, at), 'SAR', currency, at));

/* ---------- المنافسة والركاب ---------- */

interface Operating {
  readonly route: RouteRow;
  readonly model: string;
  readonly layout: SeatLayout;
  readonly currency: CurrencyCode;
  readonly reputation: number;
  readonly conditionPpm: number;
  readonly code: string;
  readonly carrier: string;
  readonly colour: string;
  readonly companyId: string;
}

/** المسارات الشغّالة بين مدينتين بكل ما يأثر على اختيار المسافر. */
async function operating(
  db: DbOrTrx,
  worldId: string,
  filter: { pair?: readonly [string, string]; routeId?: string },
): Promise<Operating[]> {
  let query = db
    .selectFrom('airline_routes as r')
    .innerJoin('airline_planes as p', 'p.id', 'r.plane_id')
    .innerJoin('airlines as a', 'a.id', 'r.airline_id')
    .innerJoin('companies as c', 'c.id', 'a.company_id')
    .leftJoin('vehicles as v', 'v.id', 'p.vehicle_id')
    .selectAll('r')
    .select([
      'p.model',
      'p.layout',
      'c.currency',
      'c.reputation',
      'v.condition_ppm',
      'a.code',
      'a.name as carrier',
      'a.colour',
      'c.id as company_id',
    ])
    .where('r.world_id', '=', worldId);
  if (filter.routeId !== undefined) query = query.where('r.id', '=', filter.routeId);
  else query = query.where('r.status', '=', 'active');
  if (filter.pair !== undefined) {
    const [from, to] = filter.pair;
    query = query.where('r.from_city', 'in', [from, to]).where('r.to_city', 'in', [from, to]);
  }
  const rows = await query.orderBy('r.id').execute();
  return rows.map((row) => ({
    route: row,
    model: row.model,
    layout: row.layout,
    currency: row.currency,
    reputation: row.reputation,
    conditionPpm: row.condition_ppm ?? 1_000_000,
    code: row.code,
    carrier: row.carrier,
    colour: row.colour,
    companyId: row.company_id,
  }));
}

const NONE: Record<SeatClass, number> = { economy: 0, business: 0, first: 0 };

/** جاذبية الخط في اتجاه واحد. الطيارة المتهالكة تنفّر الركاب. */
function appealOf(item: Operating, from: CityId, to: CityId, at: Date): Record<SeatClass, number> {
  const fares = faresOf(item.route);
  const reference = referenceFares(from, to, item.currency, at);
  const comfort = 0.6 + (0.4 * item.conditionPpm) / 1_000_000;
  return each((cabin) => carrierAppeal(fares[cabin], reference[cabin], item.reputation) * comfort);
}

const sum = (list: readonly Record<SeatClass, number>[]): Record<SeatClass, number> =>
  list.reduce((all, one) => each((cabin) => all[cabin] + one[cabin]), NONE);

/** ركاب السوق على رحلة بعينها. نفس المدخلات تعطي نفس العدد دائماً. */
function passengersOn(
  item: Operating,
  rivals: readonly Operating[],
  from: CityId,
  to: CityId,
  departsAt: Date,
): Record<SeatClass, number> {
  return flightPassengers({
    from,
    to,
    departsAt,
    everyMinutes: item.route.every_minutes,
    seats: layoutSeats(modelOf(item.model), item.layout),
    appeal: appealOf(item, from, to, departsAt),
    rivals: sum(rivals.map((rival) => appealOf(rival, from, to, departsAt))),
    seed: item.route.id,
  });
}

const rotationOf = (row: RouteRow) => ({
  startsAt: row.starts_at,
  everyMinutes: row.every_minutes,
  returnMinutes: row.return_minutes,
});
const directionOf = (row: RouteRow, from: string) => (row.from_city === from ? 'out' : 'back');

/* ---------- الربط مع حجز السفر ---------- */

/** مقاعد يحفظها الخط للاعبين الحقيقيين فما تمتلي كلها بركاب السوق. */
const reserved = (capacity: number): number =>
  capacity === 0 ? 0 : Math.max(1, Math.round(capacity / 10));

function asFlight(
  item: Operating,
  all: readonly Operating[],
  from: CityId,
  to: CityId,
  departsAt: Date,
): CarrierFlight {
  const seats = layoutSeats(modelOf(item.model), item.layout);
  const people = passengersOn(
    item,
    all.filter((other) => other.route.id !== item.route.id),
    from,
    to,
    departsAt,
  );
  return {
    code: item.code,
    carrier: item.carrier,
    colour: item.colour,
    companyId: item.companyId,
    routeId: item.route.id,
    flightNo: flightNo(item.code, from, to, departsAt),
    departsAt,
    currency: item.currency,
    cabins: SEAT_CLASSES.filter((cabin) => seats[cabin] > 0).map((cabin) => ({
      id: cabin,
      priceMinor: BigInt(item.route.fares[cabin]),
      capacity: seats[cabin],
      taken: Math.min(people[cabin], seats[cabin] - reserved(seats[cabin])),
    })),
  };
}

registerCarriers({
  async flights(db, worldId, from, to, after, count) {
    const all = await operating(db, worldId, { pair: [from, to] });
    const until = new Date(after.getTime() + 2 * DAY);
    return all.flatMap((item) =>
      rotationDepartures(
        rotationOf(item.route),
        directionOf(item.route, from),
        after,
        until,
        count,
      ).map((at) => asFlight(item, all, from, to, at)),
    );
  },
  async find(db, worldId, code, from, to, departsAt) {
    const all = await operating(db, worldId, { pair: [from, to] });
    for (const item of all) {
      if (item.code !== code) continue;
      const [at] = rotationDepartures(
        rotationOf(item.route),
        directionOf(item.route, from),
        new Date(departsAt.getTime() - 1),
        departsAt,
        1,
      );
      if (at?.getTime() === departsAt.getTime()) return asFlight(item, all, from, to, at);
    }
    return undefined;
  },
});

/* ---------- العرض ---------- */

async function cards(db: DbOrTrx, rows: readonly AirlineRow[]): Promise<AirlineCardDto[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const [companies, planes, routes] = await Promise.all([
    db
      .selectFrom('companies')
      .select(['id', 'name', 'reputation'])
      .where(
        'id',
        'in',
        rows.flatMap((row) => (row.company_id === null ? [] : [row.company_id])),
      )
      .execute(),
    db
      .selectFrom('airline_planes')
      .select((eb) => ['airline_id', eb.fn.countAll<bigint>().as('count')])
      .where('airline_id', 'in', ids)
      .where('status', '=', 'active')
      .groupBy('airline_id')
      .execute(),
    db
      .selectFrom('airline_routes')
      .select((eb) => ['airline_id', eb.fn.countAll<bigint>().as('count')])
      .where('airline_id', 'in', ids)
      .where('status', '=', 'active')
      .groupBy('airline_id')
      .execute(),
  ]);
  const count = (list: readonly { airline_id: string; count: bigint }[], id: string) =>
    Number(list.find((item) => item.airline_id === id)?.count ?? 0);
  return rows.flatMap((row): AirlineCardDto[] => {
    const owner = companies.find((item) => item.id === row.company_id);
    return owner === undefined
      ? []
      : [
          {
            id: row.id,
            code: row.code,
            name: row.name,
            colour: row.colour,
            companyId: owner.id,
            companyName: owner.name,
            reputation: owner.reputation,
            planes: count(planes, row.id),
            routes: count(routes, row.id),
            since: row.created_at.toISOString(),
          },
        ];
  });
}

const feeFor = (policy: AirlinePolicy, currency: CurrencyCode, now: Date): bigint =>
  costMinor(BigInt(policy.licenceMinor), currency, 'SAR', now);

export async function airlines(deps: Deps, actor: PlayerActor) {
  const { db } = deps;
  const now = deps.clock.now();
  const policy = await policyOf(db, now);
  const [rows, owned] = await Promise.all([
    db
      .selectFrom('airlines')
      .selectAll()
      .where('world_id', '=', actor.worldId)
      .where('company_id', 'is not', null)
      .where('status', '=', 'active')
      .orderBy('created_at', 'desc')
      .limit(60)
      .execute(),
    db
      .selectFrom('companies as c')
      .select(['c.id', 'c.name', 'c.currency', 'c.sector'])
      .where('c.world_id', '=', actor.worldId)
      .where('c.status', 'in', LIVE)
      .where((eb) =>
        eb.or([
          eb.exists(
            eb
              .selectFrom('company_shares as s')
              .select('s.shares')
              .whereRef('s.company_id', '=', 'c.id')
              .where('s.holder_kind', '=', 'character')
              .where('s.holder_id', '=', actor.characterId),
          ),
          eb.exists(
            eb
              .selectFrom('company_roles as r')
              .select('r.role')
              .whereRef('r.company_id', '=', 'c.id')
              .where('r.character_id', '=', actor.characterId),
          ),
        ]),
      )
      .orderBy('c.name')
      .execute(),
  ]);
  const flying = new Set(rows.map((row) => row.company_id));
  const mine = owned.map((row) => row.id);
  const eligible = owned.filter(
    (row) => (AIRLINE_SECTORS as readonly string[]).includes(row.sector) && !flying.has(row.id),
  );
  const allowed = await Promise.all(
    eligible.map((row) =>
      access(db, actor, row.id, 'money').then(
        () => true,
        () => false,
      ),
    ),
  );
  return {
    items: await cards(db, rows),
    mine: rows.flatMap((row) =>
      row.company_id !== null && mine.includes(row.company_id) ? [row.id] : [],
    ),
    founding: {
      feeRiyalMinor: policy.licenceMinor,
      sectors: AIRLINE_SECTORS.map((id) => SECTORS[id].name),
      companies: eligible
        .filter((_, index) => allowed[index])
        .map((row) => ({
          id: row.id,
          name: row.name,
          currency: row.currency,
          feeMinor: feeFor(policy, row.currency, now).toString(),
        })),
    },
  };
}

async function airlineOf(db: DbOrTrx, actor: PlayerActor, id: string): Promise<AirlineRow> {
  const row = await db
    .selectFrom('airlines')
    .selectAll()
    .where('world_id', '=', actor.worldId)
    .where('id', '=', id)
    .where('company_id', 'is not', null)
    .executeTakeFirst();
  return found(row);
}

/** مكتب الإدارة: يلزم صلاحية الإدارة، والصرف يلزمه صلاحية المال. */
async function desk(trx: DbOrTrx, actor: PlayerActor, id: string, need: 'manage' | 'money') {
  const row = await airlineOf(trx, actor, id);
  invariant(row.company_id !== null, 'player airline without a company');
  const { company } = await access(trx, actor, row.company_id, need);
  if (row.status !== 'active') throw new AppError('COMPANY_INACTIVE');
  requireLive(company);
  return { row, company };
}

const EMPTY: Omit<RouteDayDto, 'day'> = {
  flights: 0,
  seats: 0,
  passengers: 0,
  players: 0,
  revenueMinor: '0',
  fuelMinor: '0',
  crewMinor: '0',
  airportMinor: '0',
  leaseMinor: '0',
  netMinor: '0',
};
const dayDto = (day: string, row: Selectable<DB['airline_days']> | undefined): RouteDayDto =>
  row === undefined
    ? { day, ...EMPTY }
    : {
        day,
        flights: row.flights,
        seats: row.seats,
        passengers: row.passengers,
        players: row.players,
        revenueMinor: row.revenue_minor.toString(),
        fuelMinor: row.fuel_minor.toString(),
        crewMinor: row.crew_minor.toString(),
        airportMinor: row.airport_minor.toString(),
        leaseMinor: row.lease_minor.toString(),
        netMinor: (
          row.revenue_minor -
          row.fuel_minor -
          row.crew_minor -
          row.airport_minor -
          row.lease_minor
        ).toString(),
      };

async function planeDtos(
  db: DbOrTrx,
  airlineId: string,
  currency: CurrencyCode,
  routes: readonly RouteRow[],
  now: Date,
): Promise<AirlinePlaneDto[]> {
  const rows = await db
    .selectFrom('airline_planes')
    .selectAll()
    .where('airline_id', '=', airlineId)
    .where('status', '=', 'active')
    .orderBy('added_at')
    .execute();
  const ids = rows.flatMap((row) => (row.vehicle_id === null ? [] : [row.vehicle_id]));
  const vehicles =
    ids.length === 0
      ? []
      : await db.selectFrom('vehicles').selectAll().where('id', 'in', ids).execute();
  return rows.map((row) => {
    const item = modelOf(row.model);
    const vehicle = vehicles.find((own) => own.id === row.vehicle_id);
    return {
      id: row.id,
      registration: row.registration,
      model: row.model,
      name: item.name,
      seats: layoutSeats(item, row.layout),
      rangeKm: planeRangeKm(item),
      layout: row.layout,
      layoutName: SEAT_LAYOUTS[row.layout].name,
      leased: row.vehicle_id === null,
      leaseMinor: row.lease_minor.toString(),
      depositMinor: row.deposit_minor.toString(),
      nextLeaseAt: row.next_lease_at?.toISOString() ?? null,
      conditionPpm: vehicle?.condition_ppm ?? 1_000_000,
      serviceMinor: (vehicle === undefined ? 0n : serviceMinor(vehicle, currency, now)).toString(),
      routeId: routes.find((route) => route.plane_id === row.id)?.id ?? null,
    };
  });
}

/** صيانة الطيارة بعملة الشركة، وقيمتها بعملة مدينتها. */
const serviceMinor = (
  vehicle: Selectable<DB['vehicles']>,
  currency: CurrencyCode,
  now: Date,
): bigint =>
  costMinor(
    repairMinor(vehicleValue(vehicle, now), vehicle.condition_ppm),
    currency,
    CITIES[cityOf(vehicle.city_id)].currency,
    now,
  );

async function routeDtos(
  db: DbOrTrx,
  airline: AirlineRow,
  routes: readonly RouteRow[],
  planes: readonly AirlinePlaneDto[],
  currency: CurrencyCode,
  now: Date,
): Promise<AirlineRouteDto[]> {
  if (routes.length === 0) return [];
  const keys = recentDays(now, 7);
  const ids = routes.map((row) => row.id);
  const [days, booked] = await Promise.all([
    db
      .selectFrom('airline_days')
      .selectAll()
      .where('route_id', 'in', ids)
      .where('day_key', 'in', keys)
      .execute(),
    db
      .selectFrom('flights as f')
      .innerJoin('trips as t', 't.flight_id', 'f.id')
      .select((eb) => ['f.route_id', eb.fn.countAll<bigint>().as('count')])
      .where('f.route_id', 'in', ids)
      .where('f.departs_at', '>', now)
      .where('t.status', '=', 'booked')
      .groupBy('f.route_id')
      .execute(),
  ]);
  return routes.map((row): AirlineRouteDto => {
    const [from, to] = [cityOf(row.from_city), cityOf(row.to_city)];
    const soon = new Date(now.getTime() + 2 * DAY);
    const next =
      row.status !== 'active'
        ? []
        : (['out', 'back'] as const)
            .flatMap((direction) =>
              rotationDepartures(rotationOf(row), direction, now, soon, 2).map((at) => {
                const [start, end] = direction === 'out' ? [from, to] : [to, from];
                return {
                  flightNo: flightNo(airline.code, start, end, at),
                  from: place(start),
                  to: place(end),
                  departsAt: at.toISOString(),
                };
              }),
            )
            .toSorted((a, b) => (a.departsAt < b.departsAt ? -1 : 1))
            .slice(0, 3);
    const week = keys.map((day) =>
      dayDto(
        day,
        days.find((item) => item.route_id === row.id && item.day_key === day),
      ),
    );
    return {
      id: row.id,
      planeId: row.plane_id,
      planeName: planes.find((plane) => plane.id === row.plane_id)?.name ?? '',
      from: place(from),
      to: place(to),
      km: distanceKm(from, to),
      minutes: blockMinutes(distanceKm(from, to)),
      everyMinutes: row.every_minutes,
      fares: text(faresOf(row)),
      referenceFares: text(referenceFares(from, to, currency, now)),
      status: row.status,
      reason: row.reason,
      next,
      booked: Number(booked.find((item) => item.route_id === row.id)?.count ?? 0),
      today: week.at(-1) ?? { day: dayKey(now), ...EMPTY },
      week,
    };
  });
}

export async function airline(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<AirlineDetailsDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const row = await airlineOf(db, actor, id);
  invariant(row.company_id !== null, 'player airline without a company');
  const [card] = await cards(db, [row]);
  const [routes, seen, owner] = await Promise.all([
    db
      .selectFrom('airline_routes')
      .selectAll()
      .where('airline_id', '=', id)
      .where('status', '<>', 'closed')
      .orderBy('created_at')
      .execute(),
    access(db, actor, row.company_id, 'manage').catch((error: unknown) => {
      if (error instanceof AppError) return null;
      throw error;
    }),
    db
      .selectFrom('companies')
      .select('currency')
      .where('id', '=', row.company_id)
      .executeTakeFirstOrThrow(),
  ]);
  const { currency } = owner;
  const network = routes
    .filter((route) => route.status === 'active')
    .map((route) => ({
      from: place(route.from_city),
      to: place(route.to_city),
      everyMinutes: route.every_minutes,
      fares: text(faresOf(route)),
    }));
  if (seen === null || row.status !== 'active') {
    return { ...found(card), currency, network, desk: null };
  }
  const policy = await policyOf(db, now);
  const [planes, cash, free] = await Promise.all([
    planeDtos(db, id, currency, routes, now),
    accountOf(db, actor.worldId, firm(row.company_id)),
    db
      .selectFrom('vehicles')
      .selectAll()
      .where('owner_kind', '=', 'company')
      .where('owner_id', '=', row.company_id)
      .where('use', '=', 'idle')
      .where('locked_by', 'is', null)
      .execute(),
  ]);
  return {
    ...found(card),
    currency,
    network,
    desk: {
      canSpend: seen.permissions.has('money'),
      cashMinor: cash.availableMinor.toString(),
      planes,
      routes: await routeDtos(db, row, routes, planes, currency, now),
      free: free
        .filter((vehicle) => modelOf(vehicle.model).kind === 'plane')
        .map((vehicle) => ({
          vehicleId: vehicle.id,
          name: modelOf(vehicle.model).name,
          plate: vehicle.plate,
          seats: modelOf(vehicle.model).seats,
          conditionPpm: vehicle.condition_ppm,
        })),
      models: VEHICLES.filter((item) => item.kind === 'plane').map((item) => {
        const { leaseMinor, depositMinor } = leaseTerms(item, currency, policy, now);
        return {
          model: item.id,
          name: item.name,
          seats: item.seats,
          rangeKm: planeRangeKm(item),
          leaseMinor: leaseMinor.toString(),
          depositMinor: depositMinor.toString(),
          buyMinor: costMinor(BigInt(item.riyals) * 100n, currency, 'SAR', now).toString(),
        };
      }),
      layouts: SEAT_LAYOUT_IDS.map((layout) => ({ id: layout, name: SEAT_LAYOUTS[layout].name })),
      cities: CITY_IDS.map(place),
      maxPlanes: policy.maxPlanes,
    },
  };
}

/* ---------- التأسيس ---------- */

/** يشغّل خطوة إدارية: قفل الشركة أولاً، ثم العمل، ثم إشعار من يخصهم. */
async function act(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  scope: string,
  id: string,
  request: unknown,
  need: 'manage' | 'money',
  work: (trx: Trx, row: AirlineRow, company: CompanyRow, now: Date) => Promise<void>,
): Promise<AirlineDetailsDto> {
  await once(
    deps,
    { actorId: actor.characterId, worldId: actor.worldId, scope, key, request: { id, request } },
    async (trx) => {
      const known = await airlineOf(trx, actor, id);
      invariant(known.company_id !== null, 'player airline without a company');
      await lockFor(trx, 'company', known.company_id);
      const { row, company } = await desk(trx, actor, id, need);
      await work(trx, row, company, deps.clock.now());
      await tellCompany(trx, deps, actor.worldId, company.id);
      return {};
    },
  );
  return airline(deps, actor, id);
}

export async function foundAirline(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: { companyId: string; name: string; code: string; colour: string; feeMinor: string },
): Promise<AirlineDetailsDto> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'airlines.found',
      key,
      request: input,
    },
    async (trx) => {
      await lockFor(trx, 'company', input.companyId);
      const { company } = await access(trx, actor, input.companyId, 'money');
      requireLive(company);
      await requireClean(trx, company.id);
      if (!(AIRLINE_SECTORS as readonly string[]).includes(company.sector)) {
        throw new AppError('NOT_SUITABLE');
      }
      if (isReservedName(input.name)) throw new AppError('NAME_NOT_ALLOWED');
      const now = deps.clock.now();
      const policy = await policyOf(trx, now);
      const fee = feeFor(policy, company.currency, now);
      if (fee.toString() !== input.feeMinor) {
        throw new AppError('PRICE_CHANGED', { priceMinor: fee.toString() });
      }
      const flying = await trx
        .selectFrom('airlines')
        .select('id')
        .where('company_id', '=', company.id)
        .where('status', '=', 'active')
        .executeTakeFirst();
      if (flying !== undefined) throw new AppError('LIMIT_REACHED', { max: 1 });
      await lockFor(trx, 'airline-code', `${actor.worldId}:${input.code}`);
      const taken = await trx
        .selectFrom('airlines')
        .select('id')
        .where('world_id', '=', actor.worldId)
        .where((eb) => eb.or([eb('code', '=', input.code), eb('name', '=', input.name)]))
        .executeTakeFirst();
      if (taken !== undefined || SYSTEM_AIRLINES.some((item) => item.code === input.code)) {
        throw new AppError('NAME_TAKEN');
      }
      const airlineId = newId(deps);
      await settle(trx, deps, {
        worldId: actor.worldId,
        kind: 'airline_licence',
        dedupeKey: `airline-licence:${airlineId}`,
        currency: company.currency,
        from: firm(company.id),
        to: { system: 'treasury' },
        amountMinor: fee,
        fromKind: 'government_fee',
        toKind: 'government_fee',
        subject: `رخصة طيران ${input.name}`,
      });
      await book(
        trx,
        { worldId: actor.worldId, companyId: company.id, branchId: null },
        now,
        'setup',
        -fee,
      );
      await trx
        .insertInto('airlines')
        .values({
          id: airlineId,
          world_id: actor.worldId,
          code: input.code,
          name: input.name,
          colour: input.colour,
          company_id: company.id,
          founded_by: actor.characterId,
          created_at: now,
          updated_at: now,
        })
        .execute();
      await headline(trx, deps, {
        worldId: actor.worldId,
        topic: 'aviation',
        cityId: company.city_id,
        title: `انطلقت ${input.name}`,
        body: `شركة طيران جديدة برمز ${input.code} تملكها ${company.name}.`,
        link: { type: 'module', id: 'aviation', ref: airlineId },
        sourceKey: `airline:${airlineId}`,
      });
      await tellCompany(trx, deps, actor.worldId, company.id);
      return { id: airlineId };
    },
  );
  return airline(deps, actor, id);
}

/* ---------- الأسطول ---------- */

function leaseTerms(
  item: VehicleModel,
  currency: CurrencyCode,
  policy: AirlinePolicy,
  now: Date,
): { leaseMinor: bigint; depositMinor: bigint } {
  const leaseMinor = costMinor(
    planeLeaseMinor(BigInt(item.riyals) * 100n, policy),
    currency,
    'SAR',
    now,
  );
  return { leaseMinor, depositMinor: leaseMinor * BigInt(policy.depositDays) };
}

export type PlaneInput =
  | { readonly vehicleId: string; readonly layout: SeatLayout }
  | { readonly model: string; readonly layout: SeatLayout; readonly priceMinor: string };

export const addPlane = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: PlaneInput,
) =>
  act(deps, actor, key, 'airlines.plane', id, input, 'money', async (trx, row, company, now) => {
    const policy = await policyOf(trx, now);
    const { count } = await trx
      .selectFrom('airline_planes')
      .select((eb) => eb.fn.countAll<bigint>().as('count'))
      .where('airline_id', '=', id)
      .where('status', '=', 'active')
      .executeTakeFirstOrThrow();
    if (Number(count) >= policy.maxPlanes) {
      throw new AppError('LIMIT_REACHED', { max: policy.maxPlanes });
    }
    const planeId = newId(deps);
    const base = {
      id: planeId,
      world_id: actor.worldId,
      airline_id: id,
      layout: input.layout,
      added_at: now,
    };
    if ('vehicleId' in input) {
      const vehicle = await lockVehicle(trx, input.vehicleId);
      if (vehicle.owner_kind !== 'company' || vehicle.owner_id !== company.id) {
        throw new AppError('NOT_FOUND');
      }
      if (modelOf(vehicle.model).kind !== 'plane') throw new AppError('NOT_SUITABLE');
      if (vehicle.use !== 'idle' || vehicle.locked_by !== null) throw new AppError('ASSET_BUSY');
      await trx
        .updateTable('vehicles')
        .set({ use: 'fleet', locked_by: `air:${planeId}`, updated_at: now })
        .where('id', '=', vehicle.id)
        .execute();
      await trx
        .insertInto('airline_planes')
        .values({
          ...base,
          model: vehicle.model,
          registration: vehicle.plate,
          vehicle_id: vehicle.id,
        })
        .execute();
      return;
    }
    await requireClean(trx, company.id);
    const item = vehicleModel(input.model);
    if (item?.kind !== 'plane') throw new AppError('NOT_FOUND');
    const { leaseMinor, depositMinor } = leaseTerms(item, company.currency, policy, now);
    const total = leaseMinor + depositMinor;
    if (total.toString() !== input.priceMinor) {
      throw new AppError('PRICE_CHANGED', { priceMinor: total.toString() });
    }
    await settle(trx, deps, {
      worldId: actor.worldId,
      kind: 'plane_deposit',
      dedupeKey: `plane-deposit:${planeId}`,
      currency: company.currency,
      from: firm(company.id),
      to: { system: 'escrow' },
      amountMinor: depositMinor,
      fromKind: 'vehicle_cost',
      toKind: 'vehicle_cost',
      subject: `تأمين استئجار ${item.name}`,
    });
    await trx
      .insertInto('airline_planes')
      .values({
        ...base,
        model: item.id,
        registration: `SU-${randomDigits(deps.random, 6)}`,
        lease_minor: leaseMinor,
        deposit_minor: depositMinor,
        next_lease_at: now,
      })
      .execute();
    // إيجار أول يوم ينخصم الحين، وبعده كل 24 ساعة.
    const plane = await lockPlane(trx, planeId);
    if (!(await payLease(trx, deps, row, company, plane, now))) {
      throw new AppError('INSUFFICIENT_FUNDS');
    }
  });

const lockPlane = async (trx: Trx, id: string): Promise<PlaneRow> =>
  found(
    await trx
      .selectFrom('airline_planes')
      .selectAll()
      .where('id', '=', id)
      .where('status', '=', 'active')
      .forUpdate()
      .executeTakeFirst(),
  );

const openRouteOf = (db: DbOrTrx, planeId: string): Promise<RouteRow | undefined> =>
  db
    .selectFrom('airline_routes')
    .selectAll()
    .where('plane_id', '=', planeId)
    .where('status', '<>', 'closed')
    .executeTakeFirst();

/** إيجار يوم واحد من موعده. يرجع false إذا ما كفت الخزينة. */
async function payLease(
  trx: Trx,
  deps: Deps,
  row: AirlineRow,
  company: CompanyRow,
  plane: PlaneRow,
  dueAt: Date,
): Promise<boolean> {
  const { availableMinor } = await accountOf(trx, company.world_id, firm(company.id));
  if (availableMinor < plane.lease_minor) return false;
  await settle(trx, deps, {
    worldId: company.world_id,
    kind: 'plane_lease',
    dedupeKey: `plane-lease:${plane.id}:${dueAt.toISOString()}`,
    currency: company.currency,
    from: firm(company.id),
    to: { system: 'market' },
    amountMinor: plane.lease_minor,
    fromKind: 'vehicle_cost',
    toKind: 'vehicle_cost',
    subject: `إيجار ${modelOf(plane.model).name}`,
  });
  await trx
    .updateTable('airline_planes')
    .set({ next_lease_at: new Date(dueAt.getTime() + DAY) })
    .where('id', '=', plane.id)
    .execute();
  await book(
    trx,
    { worldId: company.world_id, companyId: company.id, branchId: null },
    dueAt,
    'rent',
    -plane.lease_minor,
  );
  const route = await openRouteOf(trx, plane.id);
  if (route !== undefined) {
    await addDay(trx, row.world_id, route.id, dayKey(dueAt), { lease_minor: plane.lease_minor });
  }
  return true;
}

/** يخرج الطيارة من الأسطول: المملوكة ترجع للكراج، والمستأجرة يرجع تأمينها بعد خصم ما عليها. */
async function releasePlane(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  plane: PlaneRow,
  owedMinor = 0n,
): Promise<void> {
  const now = deps.clock.now();
  if (plane.vehicle_id !== null) {
    await trx
      .updateTable('vehicles')
      .set({ use: 'idle', locked_by: null, updated_at: now })
      .where('id', '=', plane.vehicle_id)
      .where('locked_by', '=', `air:${plane.id}`)
      .execute();
  }
  const owed = owedMinor < plane.deposit_minor ? owedMinor : plane.deposit_minor;
  const back = plane.deposit_minor - owed;
  if (plane.deposit_minor > 0n) {
    const parts = [
      { to: firm(company.id), amountMinor: back, key: 'back' },
      { to: { system: 'market' as const }, amountMinor: owed, key: 'owed' },
    ];
    for (const part of parts) {
      if (part.amountMinor === 0n) continue;
      await settle(trx, deps, {
        worldId: company.world_id,
        kind: 'plane_return',
        dedupeKey: `plane-return:${plane.id}:${part.key}`,
        currency: company.currency,
        from: { system: 'escrow' },
        to: part.to,
        amountMinor: part.amountMinor,
        fromKind: 'refund',
        toKind: 'refund',
        subject: `تأمين ${modelOf(plane.model).name}`,
      });
    }
  }
  if (owed > 0n) {
    await book(
      trx,
      { worldId: company.world_id, companyId: company.id, branchId: null },
      now,
      'rent',
      -owed,
    );
  }
  await trx
    .updateTable('airline_planes')
    .set({ status: 'returned', removed_at: now, next_lease_at: null, deposit_minor: 0n })
    .where('id', '=', plane.id)
    .execute();
}

export const returnPlane = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  planeId: string,
) =>
  act(deps, actor, key, 'airlines.return', id, planeId, 'money', async (trx, _row, company) => {
    const plane = await lockPlane(trx, planeId);
    if (plane.airline_id !== id) throw new AppError('NOT_FOUND');
    if ((await openRouteOf(trx, planeId)) !== undefined) throw new AppError('ASSET_BUSY');
    await releasePlane(trx, deps, company, plane);
  });

export const servicePlane = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  planeId: string,
  priceMinor: string,
) =>
  act(
    deps,
    actor,
    key,
    'airlines.service',
    id,
    { planeId, priceMinor },
    'money',
    async (trx, _row, company, now) => {
      const plane = await lockPlane(trx, planeId);
      if (plane.airline_id !== id || plane.vehicle_id === null) throw new AppError('NOT_FOUND');
      const vehicle = await lockVehicle(trx, plane.vehicle_id);
      const cost = serviceMinor(vehicle, company.currency, now);
      if (cost <= 0n) throw new AppError('STAGE_PASSED');
      if (cost.toString() !== priceMinor) {
        throw new AppError('PRICE_CHANGED', { priceMinor: cost.toString() });
      }
      await settle(trx, deps, {
        worldId: company.world_id,
        kind: 'plane_service',
        dedupeKey: `plane-service:${planeId}:${key}`,
        currency: company.currency,
        from: firm(company.id),
        to: { system: 'market' },
        amountMinor: cost,
        fromKind: 'vehicle_cost',
        toKind: 'vehicle_cost',
        subject: `صيانة ${modelOf(plane.model).name}`,
      });
      await trx
        .updateTable('vehicles')
        .set({ condition_ppm: 1_000_000, updated_at: now })
        .where('id', '=', vehicle.id)
        .execute();
      await vehicleLog(trx, deps, vehicle, 'repaired', { priceMinor: cost });
      await book(
        trx,
        { worldId: company.world_id, companyId: company.id, branchId: null },
        now,
        'maintenance',
        -cost,
      );
    },
  );

/* ---------- المسارات ---------- */

const bounds = (reference: Fares, bps: number): Fares =>
  each((cabin) => (reference[cabin] * BigInt(bps)) / 10_000n);

function checkFares(fares: Fares, reference: Fares, policy: AirlinePolicy): void {
  const [low, high] = [bounds(reference, policy.minFareBps), bounds(reference, policy.maxFareBps)];
  for (const cabin of SEAT_CLASSES) {
    if (fares[cabin] < low[cabin] || fares[cabin] > high[cabin]) {
      throw new AppError('FARE_OUT_OF_RANGE', {
        cabin,
        lowMinor: low[cabin].toString(),
        highMinor: high[cabin].toString(),
      });
    }
  }
}

const parseFares = (fares: FaresDto): Fares => each((cabin) => BigInt(fares[cabin]));

/** يتحقق من المدينتين والمدى، ويرجع الجدول المسموح. */
function checkPair(item: VehicleModel, fromId: string, toId: string, policy: AirlinePolicy) {
  const [from, to] = [cityOf(fromId), cityOf(toId)];
  if (from === to) throw new AppError('VALIDATION', { field: 'to' });
  const km = distanceKm(from, to);
  if (km > planeRangeKm(item)) {
    throw new AppError('OUT_OF_RANGE', { km, rangeKm: planeRangeKm(item) });
  }
  return { from, to, km, shortest: shortestCycle(km, policy) };
}

export async function previewRoute(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  input: {
    planeId: string;
    from: string;
    to: string;
    everyMinutes?: number | undefined;
    fares?: FaresDto | undefined;
  },
): Promise<RoutePlanDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const { company } = await desk(db, actor, id, 'manage');
  const policy = await policyOf(db, now);
  const plane = found(
    await db
      .selectFrom('airline_planes')
      .selectAll()
      .where('id', '=', input.planeId)
      .where('airline_id', '=', id)
      .where('status', '=', 'active')
      .executeTakeFirst(),
  );
  const item = modelOf(plane.model);
  const { from, to, km, shortest } = checkPair(item, input.from, input.to, policy);
  const everyMinutes = Math.min(
    policy.maxIntervalMinutes,
    Math.max(shortest, input.everyMinutes ?? shortest * 2),
  );
  const reference = referenceFares(from, to, company.currency, now);
  const fares = input.fares === undefined ? reference : parseFares(input.fares);
  const rivals = (await operating(db, actor.worldId, { pair: [from, to] })).filter(
    (other) => other.route.plane_id !== plane.id,
  );
  const forecast = forecastRoute({
    item,
    layout: plane.layout,
    from,
    to,
    everyMinutes,
    fares: each((cabin) => convertMinor(fares[cabin], company.currency, 'SAR', now)),
    rivals: sum(rivals.map((rival) => appealOf(rival, from, to, now))),
    reputation: company.reputation,
    leaseMinor: convertMinor(plane.lease_minor, company.currency, 'SAR', now),
    at: now,
    seed: plane.id,
    policy,
  });
  const own = (riyals: bigint) => convertMinor(riyals, 'SAR', company.currency, now).toString();
  return {
    from: place(from),
    to: place(to),
    km,
    minutes: blockMinutes(km),
    everyMinutes,
    shortestMinutes: shortest,
    longestMinutes: policy.maxIntervalMinutes,
    fares: text(fares),
    referenceFares: text(reference),
    minFares: text(bounds(reference, policy.minFareBps)),
    maxFares: text(bounds(reference, policy.maxFareBps)),
    rivals: new Set(
      rivals.filter((rival) => rival.route.airline_id !== id).map((rival) => rival.companyId),
    ).size,
    forecast: {
      flights: forecast.flights,
      seats: forecast.seats,
      passengers: forecast.passengers,
      loadPpm:
        forecast.seats === 0 ? 0 : Math.round((forecast.passengers / forecast.seats) * 1_000_000),
      breakEvenPpm: forecast.breakEvenPpm,
      revenueMinor: own(forecast.revenueMinor),
      fuelMinor: own(forecast.fuelMinor),
      crewMinor: own(forecast.crewMinor),
      airportMinor: own(forecast.airportMinor),
      leaseMinor: own(forecast.leaseMinor),
      netMinor: forecast.netMinor < 0n ? `-${own(-forecast.netMinor)}` : own(forecast.netMinor),
    },
  };
}

const startAt = (now: Date): Date =>
  new Date(Math.ceil((now.getTime() + LEAD_MINUTES * MINUTE) / (5 * MINUTE)) * 5 * MINUTE);

export const openRoute = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { planeId: string; from: string; to: string; everyMinutes: number; fares: FaresDto },
) =>
  act(deps, actor, key, 'airlines.route', id, input, 'manage', async (trx, row, company, now) => {
    await requireClean(trx, company.id);
    const policy = await policyOf(trx, now);
    const plane = await lockPlane(trx, input.planeId);
    if (plane.airline_id !== id) throw new AppError('NOT_FOUND');
    if ((await openRouteOf(trx, plane.id)) !== undefined) throw new AppError('ASSET_BUSY');
    const routeId = newId(deps);
    const { from, to, km, shortest } = checkPair(
      modelOf(plane.model),
      input.from,
      input.to,
      policy,
    );
    if (input.everyMinutes < shortest || input.everyMinutes > policy.maxIntervalMinutes) {
      throw new AppError('VALIDATION', { field: 'everyMinutes' });
    }
    const fares = parseFares(input.fares);
    checkFares(fares, referenceFares(from, to, company.currency, now), policy);
    await trx
      .insertInto('airline_routes')
      .values({
        id: routeId,
        world_id: actor.worldId,
        airline_id: id,
        plane_id: plane.id,
        from_city: from,
        to_city: to,
        every_minutes: input.everyMinutes,
        return_minutes: returnOffset(km, policy),
        fares: json(text(fares)),
        starts_at: startAt(now),
        settled_through: now,
        created_at: now,
        updated_at: now,
      })
      .execute();
    await headline(trx, deps, {
      worldId: actor.worldId,
      topic: 'aviation',
      cityId: from,
      title: `${row.name} فتحت خط ${CITIES[from].name} و${CITIES[to].name}`,
      body: 'التذاكر معروضة الحين في تطبيق السفر.',
      link: { type: 'module', id: 'aviation', ref: id },
      sourceKey: `route:${routeId}`,
    });
  });

const lockRoute = async (trx: Trx, airlineId: string, id: string): Promise<RouteRow> =>
  found(
    await trx
      .selectFrom('airline_routes')
      .selectAll()
      .where('id', '=', id)
      .where('airline_id', '=', airlineId)
      .forUpdate()
      .executeTakeFirst(),
  );

export const editRoute = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  routeId: string,
  input: { fares?: FaresDto | undefined; status?: 'active' | 'paused' | undefined },
) =>
  act(
    deps,
    actor,
    key,
    'airlines.route_edit',
    id,
    { routeId, input },
    'manage',
    async (trx, _row, company, now) => {
      // إقلاعات ما قبل التعديل تتحاسب بأسعارها هي.
      await settleRoute(trx, deps, routeId, now);
      const row = await lockRoute(trx, id, routeId);
      if (row.status === 'closed') throw new AppError('STAGE_PASSED');
      if (input.fares !== undefined) {
        const fares = parseFares(input.fares);
        const [from, to] = [cityOf(row.from_city), cityOf(row.to_city)];
        const policy = await policyOf(trx, now);
        checkFares(fares, referenceFares(from, to, company.currency, now), policy);
        await trx
          .updateTable('airline_routes')
          .set({ fares: json(text(fares)), updated_at: now })
          .where('id', '=', routeId)
          .execute();
      }
      if (input.status === undefined || input.status === row.status) return;
      if (input.status === 'paused') {
        await stopRoute(trx, deps, row, 'paused', 'موقوف بقرار الإدارة', now);
        return;
      }
      await requireClean(trx, company.id);
      await trx
        .updateTable('airline_routes')
        .set({
          status: 'active',
          reason: null,
          starts_at: startAt(now),
          settled_through: now,
          updated_at: now,
        })
        .where('id', '=', routeId)
        .execute();
    },
  );

export const closeRoute = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  routeId: string,
) =>
  act(
    deps,
    actor,
    key,
    'airlines.route_close',
    id,
    routeId,
    'manage',
    async (trx, _row, _co, now) => {
      await settleRoute(trx, deps, routeId, now);
      const row = await lockRoute(trx, id, routeId);
      if (row.status === 'closed') throw new AppError('STAGE_PASSED');
      await stopRoute(trx, deps, row, 'closed', 'أقفلته الإدارة', now);
    },
  );

/**
 * يوقف المسار ويلغي كل رحلة محجوزة ما أقلعت. اللاعب يرجع له كل اللي دفعه، ورحلته المتصلة بعدها
 * تنلغي معها بكامل مبلغها لأنه ما راح يوصل مدينتها.
 */
async function stopRoute(
  trx: Trx,
  deps: Deps,
  route: RouteRow,
  status: 'paused' | 'closed',
  reason: string,
  after: Date,
): Promise<void> {
  const now = deps.clock.now();
  await trx
    .updateTable('airline_routes')
    .set({
      status,
      reason,
      updated_at: now,
      ...(status === 'closed' ? { closed_at: now } : {}),
    })
    .where('id', '=', route.id)
    .execute();
  const booked = await trx
    .selectFrom('trips as t')
    .innerJoin('flights as f', 'f.id', 't.flight_id')
    .select('t.character_id')
    .distinct()
    .where('f.route_id', '=', route.id)
    .where('f.departs_at', '>', after)
    .where('t.status', '=', 'booked')
    .orderBy('t.character_id')
    .execute();
  for (const { character_id: id } of booked) await lockFor(trx, 'travel', id);
  const flights = await trx
    .updateTable('flights')
    .set({ status: 'cancelled' })
    .where('route_id', '=', route.id)
    .where('departs_at', '>', after)
    .where('status', '=', 'scheduled')
    .returning('id')
    .execute();
  if (flights.length === 0) return;
  const ids = flights.map((flight) => flight.id);
  const people = await trx
    .selectFrom('trips')
    .select('character_id')
    .distinct()
    .where('flight_id', 'in', ids)
    .where('status', '=', 'booked')
    .orderBy('character_id')
    .execute();
  for (const { character_id: characterId } of people) {
    const open = await openTrips(trx, characterId);
    const first = open.findIndex((row) => row.flight_id !== null && ids.includes(row.flight_id));
    if (first < 0) continue;
    const label = `${place(route.from_city).name} – ${place(route.to_city).name}`;
    for (const row of open.slice(first).toReversed()) {
      await cancelBooked(trx, deps, row, 10_000, `إلغاء رحلة ${label}`);
    }
    await notify(trx, deps, {
      worldId: route.world_id,
      characterId,
      eventKey: `flight-cancelled:${open[first]?.id ?? route.id}`,
      kind: 'flight_cancelled',
      subject: label,
      link: { type: 'module', id: 'booking' },
    });
    await emit(trx, deps, route.world_id, [
      { characterId, types: ['balance', 'travel', 'notification'] },
    ]);
  }
}

/* ---------- الإقلاعات ---------- */

type DayPart = Partial<
  Record<'flights' | 'seats' | 'passengers' | 'players', number> &
    Record<'revenue_minor' | 'fuel_minor' | 'crew_minor' | 'airport_minor' | 'lease_minor', bigint>
>;

async function addDay(
  trx: Trx,
  worldId: string,
  routeId: string,
  day: string,
  part: DayPart,
): Promise<void> {
  await trx
    .insertInto('airline_days')
    .values({ world_id: worldId, route_id: routeId, day_key: day, ...part })
    .onConflict((oc) =>
      oc.columns(['route_id', 'day_key']).doUpdateSet((eb) => ({
        flights: eb('airline_days.flights', '+', part.flights ?? 0),
        seats: eb('airline_days.seats', '+', part.seats ?? 0),
        passengers: eb('airline_days.passengers', '+', part.passengers ?? 0),
        players: eb('airline_days.players', '+', part.players ?? 0),
        revenue_minor: eb('airline_days.revenue_minor', '+', part.revenue_minor ?? 0n),
        fuel_minor: eb('airline_days.fuel_minor', '+', part.fuel_minor ?? 0n),
        crew_minor: eb('airline_days.crew_minor', '+', part.crew_minor ?? 0n),
        airport_minor: eb('airline_days.airport_minor', '+', part.airport_minor ?? 0n),
        lease_minor: eb('airline_days.lease_minor', '+', part.lease_minor ?? 0n),
      })),
    )
    .execute();
}

/**
 * يحاسب كل إقلاع مضى موعده من آخر محاسبة، بترتيبه ومرة واحدة. الرحلة اللي ما تغطيها الخزينة ما
 * تقلع: يتوقف المسار وترجع فلوس ركابها وركاب ما بعدها.
 */
async function settleRoute(trx: Trx, deps: Deps, routeId: string, through: Date): Promise<void> {
  const [item] = await operating(
    trx,
    (
      await trx
        .selectFrom('airline_routes')
        .select('world_id')
        .where('id', '=', routeId)
        .forUpdate()
        .executeTakeFirstOrThrow()
    ).world_id,
    { routeId },
  );
  invariant(item !== undefined, 'route without a plane');
  const { route } = item;
  if (route.status !== 'active' || route.settled_through >= through) return;
  const [from, to] = [cityOf(route.from_city), cityOf(route.to_city)];
  const km = distanceKm(from, to);
  const model = modelOf(item.model);
  const seats = layoutSeats(model, item.layout);
  const capacity = SEAT_CLASSES.reduce((total, cabin) => total + seats[cabin], 0);
  const departures = (['out', 'back'] as const)
    .flatMap((direction) =>
      rotationDepartures(rotationOf(route), direction, route.settled_through, through).map(
        (at) => ({
          at,
          start: direction === 'out' ? from : to,
          end: direction === 'out' ? to : from,
        }),
      ),
    )
    .toSorted((a, b) => a.at.getTime() - b.at.getTime());
  const done = (until: Date) =>
    trx
      .updateTable('airline_routes')
      .set({ settled_through: until })
      .where('id', '=', routeId)
      .execute();
  if (departures.length === 0) {
    await done(through);
    return;
  }
  const rivals = (await operating(trx, route.world_id, { pair: [from, to] })).filter(
    (other) => other.route.id !== routeId,
  );
  const flights = await trx
    .selectFrom('flights')
    .selectAll()
    .where('route_id', '=', routeId)
    .where('departs_at', '>', route.settled_through)
    .where('departs_at', '<=', through)
    .where('status', '=', 'scheduled')
    .orderBy('id')
    .forUpdate()
    .execute();
  const tickets =
    flights.length === 0
      ? []
      : await trx
          .selectFrom('trips')
          .select(['id', 'flight_id', 'cabin', 'status', 'escrow_minor'])
          .where(
            'flight_id',
            'in',
            flights.map((flight) => flight.id),
          )
          .orderBy('id')
          .forUpdate()
          .execute();

  const fares = faresOf(route);
  const own = (riyals: bigint, at: Date) => costMinor(riyals, item.currency, 'SAR', at);
  const { availableMinor } = await accountOf(trx, route.world_id, firm(item.companyId));
  let cash = availableMinor;
  const total = { market: 0n, tickets: 0n, fuel: 0n, crew: 0n, airport: 0n, people: 0 };
  const days = new Map<string, Required<Omit<DayPart, 'lease_minor'>>>();
  const paidTrips: string[] = [];
  let flown = 0;
  let grounded: { at: Date; reason: string } | undefined;
  for (const { at, start, end } of departures) {
    const flight = flights.find(
      (row) => row.from_city === start && row.departs_at.getTime() === at.getTime(),
    );
    const own_tickets = tickets.filter((ticket) => ticket.flight_id === flight?.id);
    const aboard = own_tickets.filter((ticket) => ticket.status !== 'cancelled');
    const people = passengersOn(item, rivals, start, end, at);
    const market = each((cabin) =>
      Math.min(
        people[cabin],
        seats[cabin] - aboard.filter((ticket) => ticket.cabin === cabin).length,
      ),
    );
    const count = SEAT_CLASSES.reduce((all, cabin) => all + market[cabin], 0) + aboard.length;
    const revenue = SEAT_CLASSES.reduce(
      (all, cabin) => all + fares[cabin] * BigInt(market[cabin]),
      0n,
    );
    const held = own_tickets.reduce((all, ticket) => all + ticket.escrow_minor, 0n);
    const cost = legCost(model, km, count, at);
    const [fuel, crew, airport] = [
      own(cost.fuelMinor, at),
      own(cost.crewMinor, at),
      own(cost.airportMinor, at),
    ];
    const condition = item.conditionPpm - Math.round((PLANE_WEAR_PER_1000KM * km * flown) / 1_000);
    if (condition < SAFE_PPM) {
      grounded = { at, reason: 'الطيارة تحتاج صيانة قبل ما تقلع' };
      break;
    }
    if (cash + revenue + held < fuel + crew + airport) {
      grounded = { at, reason: STARTING };
      break;
    }
    cash += revenue + held - fuel - crew - airport;
    flown += 1;
    total.market += revenue;
    total.tickets += held;
    total.fuel += fuel;
    total.crew += crew;
    total.airport += airport;
    total.people += count;
    paidTrips.push(...own_tickets.filter((t) => t.escrow_minor > 0n).map((ticket) => ticket.id));
    const key = dayKey(at);
    const day = days.get(key) ?? {
      flights: 0,
      seats: 0,
      passengers: 0,
      players: 0,
      revenue_minor: 0n,
      fuel_minor: 0n,
      crew_minor: 0n,
      airport_minor: 0n,
    };
    days.set(key, {
      flights: day.flights + 1,
      seats: day.seats + capacity,
      passengers: day.passengers + count,
      players: day.players + aboard.length,
      revenue_minor: day.revenue_minor + revenue + held,
      fuel_minor: day.fuel_minor + fuel,
      crew_minor: day.crew_minor + crew,
      airport_minor: day.airport_minor + airport,
    });
  }

  const until = grounded === undefined ? through : new Date(grounded.at.getTime() - 1);
  const label = `${CITIES[from].name} – ${CITIES[to].name}`;
  const base = {
    worldId: route.world_id,
    currency: item.currency,
    subject: `رحلات ${label}`,
  };
  const batch = `${routeId}:${until.toISOString()}`;
  if (total.market > 0n) {
    await settle(trx, deps, {
      ...base,
      kind: 'flight_sales',
      dedupeKey: `air-sales:${batch}`,
      from: { system: 'market' },
      to: firm(item.companyId),
      amountMinor: total.market,
      fromKind: 'flight_sales',
      toKind: 'flight_sales',
    });
  }
  if (total.tickets > 0n) {
    await settle(trx, deps, {
      ...base,
      kind: 'flight_tickets',
      dedupeKey: `air-tickets:${batch}`,
      from: { system: 'escrow' },
      to: firm(item.companyId),
      amountMinor: total.tickets,
      fromKind: 'flight_sales',
      toKind: 'flight_sales',
      subject: `تذاكر لاعبين ${label}`,
    });
    await trx.updateTable('trips').set({ escrow_minor: 0n }).where('id', 'in', paidTrips).execute();
  }
  const costs = total.fuel + total.crew + total.airport;
  if (costs > 0n) {
    await settle(trx, deps, {
      ...base,
      kind: 'flight_costs',
      dedupeKey: `air-costs:${batch}`,
      from: firm(item.companyId),
      to: { system: 'market' },
      amountMinor: costs,
      fromKind: 'operating_cost',
      toKind: 'operating_cost',
      subject: `وقود وطاقم ومطار ${label}`,
    });
  }
  for (const [key, day] of days) {
    await addDay(trx, route.world_id, routeId, key, day);
    const unit = { worldId: route.world_id, companyId: item.companyId, branchId: null };
    const at = new Date(`${key}T12:00:00Z`);
    await book(trx, unit, at, 'sales', day.revenue_minor, day.passengers);
    await book(trx, unit, at, 'cogs', -(day.fuel_minor + day.airport_minor));
    await book(trx, unit, at, 'wages', -day.crew_minor);
  }
  await done(until);
  const flownKm = flown * km;
  if (flownKm > 0) {
    await trx
      .updateTable('vehicles as v')
      .from('airline_planes as p')
      .set((eb) => ({
        mileage_km: eb('v.mileage_km', '+', flownKm),
        condition_ppm: eb.fn<number>('greatest', [
          eb.lit(0),
          eb('v.condition_ppm', '-', Math.round((PLANE_WEAR_PER_1000KM * flownKm) / 1_000)),
        ]),
      }))
      .whereRef('v.id', '=', 'p.vehicle_id')
      .where('p.id', '=', route.plane_id)
      .execute();
  }
  if (grounded !== undefined) {
    await stopRoute(trx, deps, route, 'paused', grounded.reason, until);
    await tellGrounded(trx, deps, item, `${label}: ${grounded.reason}`, grounded.at);
  }
}

async function tellGrounded(
  trx: Trx,
  deps: Deps,
  item: Pick<Operating, 'companyId' | 'route'>,
  subject: string,
  at: Date,
): Promise<void> {
  for (const characterId of await audienceOf(trx, item.companyId)) {
    await notify(trx, deps, {
      worldId: item.route.world_id,
      characterId,
      eventKey: `route-paused:${item.route.id}:${at.toISOString()}`,
      kind: 'company_trouble',
      subject,
      link: { type: 'module', id: 'aviation', ref: item.route.airline_id },
    });
  }
}

const BATCH = 20;
/** المحاسبة كل عشر دقائق تكفي: الأرقام محسوبة من موعد الإقلاع نفسه. */
const SETTLE_MINUTES = 10;

export async function flyAirlines(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const due = await trx
    .selectFrom('airline_routes as r')
    .innerJoin('airlines as a', 'a.id', 'r.airline_id')
    .select(['r.id', 'a.company_id'])
    .where('r.status', '=', 'active')
    .where('r.settled_through', '<=', new Date(now.getTime() - SETTLE_MINUTES * MINUTE))
    .orderBy('r.settled_through')
    .limit(BATCH)
    .execute();
  let failed = 0;
  for (const { id, company_id: companyId } of due) {
    if (companyId === null) continue;
    await attempt(
      trx,
      async () => {
        await lockFor(trx, 'company', companyId);
        await settleRoute(trx, deps, id, now);
      },
      (error) => {
        failed += 1;
        deps.log.error('airline.route_failed', {
          route: id,
          message: error instanceof Error ? error.message : 'unknown error',
        });
      },
    );
  }
  return due.length === BATCH && failed < BATCH;
}

/** إيجار الطيارات اليومي. العجز ينهي الاستئجار من التأمين ويقفل المسار. */
export async function leaseRounds(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const due = await trx
    .selectFrom('airline_planes as p')
    .innerJoin('airlines as a', 'a.id', 'p.airline_id')
    .select(['p.id', 'a.company_id'])
    .where('p.status', '=', 'active')
    .where('p.next_lease_at', '<=', now)
    .orderBy('p.next_lease_at')
    .limit(BATCH)
    .execute();
  for (const { id, company_id: companyId } of due) {
    if (companyId === null) continue;
    await lockFor(trx, 'company', companyId);
    for (;;) {
      const plane = await trx
        .selectFrom('airline_planes')
        .selectAll()
        .where('id', '=', id)
        .where('status', '=', 'active')
        .forUpdate()
        .executeTakeFirst();
      if (plane?.next_lease_at === undefined || plane.next_lease_at === null) break;
      if (plane.next_lease_at > now) break;
      const [row, company] = await Promise.all([
        trx
          .selectFrom('airlines')
          .selectAll()
          .where('id', '=', plane.airline_id)
          .executeTakeFirstOrThrow(),
        trx
          .selectFrom('companies')
          .selectAll()
          .where('id', '=', companyId)
          .executeTakeFirstOrThrow(),
      ]);
      if (await payLease(trx, deps, row, company, plane, plane.next_lease_at)) continue;
      const route = await openRouteOf(trx, id);
      const reason = 'انتهى استئجار الطيارة لأن الخزينة ما غطت إيجار اليوم';
      if (route !== undefined) {
        await stopRoute(trx, deps, route, 'closed', reason, now);
        await tellGrounded(trx, deps, { companyId, route }, reason, now);
      }
      await releasePlane(trx, deps, company, plane, plane.lease_minor);
      break;
    }
    await tellCompany(trx, deps, (await companyWorld(trx, companyId)).world_id, companyId);
  }
  return due.length === BATCH;
}

const companyWorld = (db: DbOrTrx, id: string) =>
  db.selectFrom('companies').select('world_id').where('id', '=', id).executeTakeFirstOrThrow();

/* ---------- نهاية الشركة ---------- */

registerCompanyEnd({
  async stop(trx, deps, company) {
    const now = deps.clock.now();
    const rows = await trx
      .selectFrom('airlines')
      .selectAll()
      .where('company_id', '=', company.id)
      .where('status', '=', 'active')
      .forUpdate()
      .execute();
    for (const row of rows) {
      const routes = await trx
        .selectFrom('airline_routes')
        .selectAll()
        .where('airline_id', '=', row.id)
        .where('status', '<>', 'closed')
        .orderBy('id')
        .forUpdate()
        .execute();
      for (const route of routes) {
        if (isLive(company)) await settleRoute(trx, deps, route.id, now);
        await stopRoute(trx, deps, route, 'closed', 'انقفلت الشركة', now);
      }
      const planes = await trx
        .selectFrom('airline_planes')
        .selectAll()
        .where('airline_id', '=', row.id)
        .where('status', '=', 'active')
        .orderBy('id')
        .forUpdate()
        .execute();
      for (const plane of planes) await releasePlane(trx, deps, company, plane);
      await trx
        .updateTable('airlines')
        .set({ status: 'closed', updated_at: now })
        .where('id', '=', row.id)
        .execute();
    }
  },
  async merge(trx, deps, company, into) {
    const other = await trx
      .selectFrom('airlines')
      .select('id')
      .where('company_id', '=', into.id)
      .where('status', '=', 'active')
      .executeTakeFirst();
    const own = await trx
      .selectFrom('airlines')
      .select('id')
      .where('company_id', '=', company.id)
      .where('status', '=', 'active')
      .executeTakeFirst();
    if (own === undefined) return;
    if (other === undefined) {
      await trx
        .updateTable('airlines')
        .set({ company_id: into.id, updated_at: deps.clock.now() })
        .where('id', '=', own.id)
        .execute();
      return;
    }
    // للشركة الدامجة خطها: الأسطول والمسارات تنضم له، ورمز الخط الثاني ينتهي.
    await trx
      .updateTable('airline_planes')
      .set({ airline_id: other.id })
      .where('airline_id', '=', own.id)
      .where('status', '=', 'active')
      .execute();
    const routes = await trx
      .selectFrom('airline_routes')
      .selectAll()
      .where('airline_id', '=', own.id)
      .where('status', '<>', 'closed')
      .forUpdate()
      .execute();
    for (const route of routes) {
      await stopRoute(trx, deps, route, 'closed', 'اندمجت الشركة', deps.clock.now());
    }
    await trx
      .updateTable('airlines')
      .set({ status: 'closed', updated_at: deps.clock.now() })
      .where('id', '=', own.id)
      .execute();
  },
});
