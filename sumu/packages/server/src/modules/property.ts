/**
 * العقار (القسم 22): سوق المدينة، والملكية، والإيجار، والتطوير، والصيانة، والمقر.
 *
 * لكل عقار استعمال واحد في الوقت نفسه، فلا يدخل مؤجر وهو مقر. ثمن الشراء ونقل الصك في معاملة
 * واحدة. إيجار النظام ينصرف كل 24 ساعة من بداية العقد، والصيانة تنخصم منه ببند ظاهر.
 */
import type { PropertyDetailsDto, PropertyDto } from '@sumu/contracts';
import {
  CITIES,
  CITY_IDS,
  dailyMaintenanceMinor,
  developmentCostMinor,
  developmentHours,
  DISTRICTS,
  districtsIn,
  type DistrictDef,
  fairRentMinor,
  hqFactor,
  hqScore,
  instantSaleMinor,
  isCityId,
  MAX_DEVELOPMENT,
  premisesRentMinor,
  PROPERTY_TYPES,
  type PropertyPolicy,
  propertyDistrict,
  type PropertyType,
  propertyIndex,
  propertyValueMinor,
  repairCostMinor,
  SECTORS,
  tenantWaitHours,
  toRiyals,
} from '@sumu/economy';
import { type Selectable, sql } from 'kysely';
import type { DB } from '../db/schema.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId, randomDigits, randomInt } from '../util/ids.ts';
import { book } from './books.ts';
import { access, controls, requireLive } from './companies.ts';
import { emit, notify } from './events.ts';
import { registerWealthSource, tally } from './finance.ts';
import { hqOutlook, setHeadquarters as applyHeadquarters } from './freelance.ts';
import { once } from './idempotency.ts';
import { character, company as firm, eventsFor, type PartyRef, settle } from './party.ts';
import type { PlayerActor } from './players.ts';
import { buildingSpends, factsOf, marketValueOf, type PropertyRow } from './property-value.ts';
import { setting } from './settings.ts';

type LeaseRow = Selectable<DB['leases']>;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/* ---------- عرض المدينة ---------- */

/** المتاح دائماً من السوق في كل حي. ما ينباع يتعوض في جولة التعبئة. */
const STOCKED: Partial<Record<PropertyType, number>> = {
  studio: 2,
  apartment: 2,
  villa: 1,
  shop: 2,
  office: 2,
  building: 1,
  land: 2,
  warehouse: 2,
  factory: 2,
  farm: 2,
};
/** نادر: عدده في المدينة كلها ثابت، وبعد ما يخلص ما ينشرى إلا من لاعب. */
const RARE: Partial<Record<PropertyType, number>> = { hotel: 2, tower: 2, palace: 2 };

const fits = (type: PropertyType, place: DistrictDef): boolean => {
  const { zone } = PROPERTY_TYPES[type];
  return zone === 'any' || (zone === 'industrial') === (place.industrial === true);
};

function draw(deps: Deps, worldId: string, type: PropertyType, place: DistrictDef) {
  const kind = PROPERTY_TYPES[type];
  const roll = () => randomInt(deps.random, 10_000) / 10_000;
  const [low, high] = kind.area;
  // الأصغر أكثر من الأكبر، والمساحة مقربة لرقم مقروء. الأراضي الكبيرة نادرة.
  const raw = low + (high - low) * roll() ** (type === 'land' ? 3 : 1.6);
  const step = raw >= 1_000 ? 50 : raw >= 100 ? 5 : 1;
  const now = deps.clock.now();
  return {
    id: newId(deps),
    world_id: worldId,
    public_no: randomDigits(deps.random, 9),
    title: `${kind.name} في ${place.name}`,
    city_id: place.cityId,
    district_id: place.id,
    type,
    area: Math.max(low, Math.round(raw / step) * step),
    development: type === 'land' ? 0 : [0, 0, 0, 1, 1, 2][randomInt(deps.random, 6)],
    condition_ppm: type === 'land' ? 1_000_000 : 780_000 + Math.round(roll() * 220_000),
    condition_at: now,
    currency: CITIES[place.cityId].currency,
    owner_kind: 'system' as const,
    owner_id: null,
    created_at: now,
    updated_at: now,
  };
}

/** يكمّل معروض عالم: آمن للتكرار، ويضيف الناقص فقط. */
export async function stockProperties(
  trx: Trx,
  deps: Deps,
  worldId: string,
  cityIds: readonly string[] = CITY_IDS,
): Promise<number> {
  const rows = await trx
    .selectFrom('properties')
    .select((eb) => [
      'district_id',
      'city_id',
      'type',
      eb.fn.countAll<bigint>().as('all'),
      eb.fn
        .countAll<bigint>()
        .filterWhere('owner_kind', '=', 'system')
        .filterWhere('locked_by', 'is', null)
        .as('free'),
    ])
    .where('world_id', '=', worldId)
    .groupBy(['district_id', 'city_id', 'type'])
    .execute();
  const drafts: ReturnType<typeof draw>[] = [];
  for (const place of DISTRICTS) {
    if (!cityIds.includes(place.cityId)) continue;
    for (const [id, wanted] of Object.entries(STOCKED)) {
      const type = id as PropertyType;
      if (!fits(type, place)) continue;
      const free = Number(
        rows.find((row) => row.district_id === place.id && row.type === type)?.free ?? 0n,
      );
      for (let i = free; i < wanted; i += 1) drafts.push(draw(deps, worldId, type, place));
    }
  }
  for (const cityId of cityIds) {
    const best = DISTRICTS.filter((place) => place.cityId === cityId && place.industrial !== true)
      .toSorted((a, b) => b.score - a.score)
      .slice(0, 3);
    for (const [id, wanted] of Object.entries(RARE)) {
      const type = id as PropertyType;
      const all = rows
        .filter((row) => row.city_id === cityId && row.type === type)
        .reduce((sum, row) => sum + Number(row.all), 0);
      for (let i = all; i < wanted; i += 1) {
        const place = best[i % best.length];
        if (place !== undefined) drafts.push(draw(deps, worldId, type, place));
      }
    }
  }
  if (drafts.length > 0) await trx.insertInto('properties').values(drafts).execute();
  return drafts.length;
}

export async function restockWorlds(trx: Trx, deps: Deps): Promise<void> {
  const worlds = await trx.selectFrom('worlds').select(['id']).where('kind', '=', 'play').execute();
  for (const world of worlds) await stockProperties(trx, deps, world.id);
}

/** استوديو لاعب العرض: مشترى أمس ومؤجر، وقيمته قريبة من ثمنه في الصور المعتمدة. */
export async function openStudio(
  trx: Trx,
  deps: Deps,
  input: {
    worldId: string;
    characterId: string;
    priceMinor: bigint;
    rentMinor: bigint;
    boughtAt: Date;
    paidThrough: Date;
  },
): Promise<void> {
  const place = propertyDistrict('riyadh_malaz');
  const id = newId(deps);
  const now = deps.clock.now();
  const base = { type: 'studio' as const, districtId: place.id, development: 0 };
  const perMeter =
    propertyValueMinor({ ...base, area: 1_000, conditionPpm: 1_000_000 }, now) / 1_000n;
  await trx
    .insertInto('properties')
    .values({
      ...draw(deps, input.worldId, 'studio', place),
      id,
      area: Math.max(20, Math.round(Number(input.priceMinor) / Number(perMeter))),
      development: 0,
      condition_ppm: 1_000_000,
      owner_kind: 'character',
      owner_id: input.characterId,
      use: 'lease',
      cost_minor: input.priceMinor,
      acquired_at: input.boughtAt,
      rent_ask_minor: input.rentMinor,
    })
    .execute();
  await trx
    .insertInto('leases')
    .values({
      id: newId(deps),
      world_id: input.worldId,
      property_id: id,
      landlord_kind: 'character',
      landlord_id: input.characterId,
      tenant_kind: 'system',
      tenant_name: 'موظف بنك',
      rent_minor: input.rentMinor,
      currency: 'SAR',
      starts_at: input.boughtAt,
      ends_at: new Date(input.paidThrough.getTime() + 7 * DAY_MS),
      paid_through: input.paidThrough,
      created_at: input.boughtAt,
    })
    .execute();
  await log(trx, deps, { id, world_id: input.worldId }, 'bought', input.priceMinor);
}

/* ---------- العرض ---------- */

export const lockProperty = async (trx: Trx, id: string): Promise<PropertyRow> =>
  found(
    await trx
      .selectFrom('properties')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst(),
  );

export const ownerOf = (row: PropertyRow): PartyRef | null =>
  row.owner_kind === 'system' || row.owner_id === null
    ? null
    : { kind: row.owner_kind, id: row.owner_id };

const purchase = (value: bigint, policy: PropertyPolicy) => {
  const fee = (value * BigInt(policy.registryBps)) / 10_000n;
  return { fee, total: value + fee };
};

/** يحوّل صفوفاً إلى ما يعرضه التطبيق، بقراءة واحدة للعقود والعروض والأسماء. */
export async function propertyDtos(
  db: DbOrTrx,
  deps: Deps,
  actor: PlayerActor,
  rows: readonly PropertyRow[],
): Promise<PropertyDto[]> {
  if (rows.length === 0) return [];
  const now = deps.clock.now();
  const ids = rows.map((row) => row.id);
  const of = (kind: PartyRef['kind']) => [
    ...new Set(
      rows.flatMap((row) =>
        row.owner_kind === kind && row.owner_id !== null ? [row.owner_id] : [],
      ),
    ),
  ];
  const [leases, offered, people, firms, policy] = await Promise.all([
    db
      .selectFrom('leases')
      .selectAll()
      .where('property_id', 'in', ids)
      .where('status', '=', 'active')
      .execute(),
    db
      .selectFrom('listings')
      .select(['id', 'asset_id', 'unit_minor', 'negotiable'])
      .where('asset_kind', '=', 'property')
      .where('asset_id', 'in', ids)
      .where('status', '=', 'open')
      .execute(),
    of('character').length === 0
      ? []
      : db
          .selectFrom('characters')
          .select(['id', 'display_name as name'])
          .where('id', 'in', of('character'))
          .execute(),
    of('company').length === 0
      ? []
      : db
          .selectFrom('companies')
          .select(['id', 'name'])
          .where('id', 'in', of('company'))
          .execute(),
    setting(db, 'property.policy', now),
  ]);
  const names = new Map([...people, ...firms].map((row) => [row.id, row.name]));
  const own = new Set([actor.characterId]);
  for (const row of firms) if (await controls(db, actor.characterId, row.id)) own.add(row.id);
  const leaseOf = new Map(leases.map((row) => [row.property_id, row]));
  const listingOf = new Map(offered.map((row) => [row.asset_id, row]));
  return rows.map((row) => {
    const facts = factsOf(row, now);
    const place = propertyDistrict(row.district_id);
    const value = marketValueOf(row, now);
    const price = purchase(value, policy.value);
    const system = row.owner_kind === 'system';
    const lease = leaseOf.get(row.id);
    const listing = listingOf.get(row.id);
    return {
      id: row.id,
      publicNo: row.public_no,
      title: row.title,
      type: row.type,
      typeName: PROPERTY_TYPES[row.type].name,
      cityId: row.city_id,
      cityName: CITIES[place.cityId].name,
      districtId: row.district_id,
      districtName: place.name,
      area: row.area,
      development: row.development,
      conditionPpm: facts.conditionPpm,
      currency: row.currency,
      valueMinor: value.toString(),
      priceMinor: system ? price.total.toString() : null,
      feeMinor: system ? price.fee.toString() : null,
      listing:
        listing === undefined
          ? null
          : {
              id: listing.id,
              priceMinor: listing.unit_minor.toString(),
              negotiable: listing.negotiable,
            },
      fairRentMinor: fairRentMinor(facts, now).toString(),
      maintenanceMinor: dailyMaintenanceMinor(facts, now).toString(),
      hqFactorPpm: Number(hqFactor(row.type === 'land' ? 0n : hqScore(facts).scorePpm)),
      ownerKind: row.owner_kind,
      owner: row.owner_id === null ? null : (names.get(row.owner_id) ?? null),
      mine: row.owner_id !== null && own.has(row.owner_id),
      companyId: row.owner_kind === 'company' ? row.owner_id : null,
      use: row.use,
      busy: row.locked_by !== null || row.develops_until !== null,
      rent:
        row.rent_ask_minor === null && lease === undefined
          ? null
          : {
              askedMinor: (row.rent_ask_minor ?? lease?.rent_minor ?? 0n).toString(),
              tenant: lease?.tenant_name ?? null,
              at: (lease?.ends_at ?? row.tenant_due_at)?.toISOString() ?? null,
              rentMinor: lease?.rent_minor.toString() ?? null,
            },
      developsUntil: row.develops_until?.toISOString() ?? null,
      costMinor: row.cost_minor.toString(),
      ...spot(row, place),
    };
  });
}

/** موضع العقار على الخريطة: حول مركز حيه بإزاحة ثابتة من رقم صكه. */
function spot(row: PropertyRow, place: DistrictDef) {
  const digits = Number(row.public_no.slice(-4));
  const angle = (digits % 360) * (Math.PI / 180);
  const radius = 2 + (Math.floor(digits / 360) % 6);
  const clamp = (value: number) => Math.max(4, Math.min(96, Math.round(value * 10) / 10));
  return {
    x: clamp(place.x + Math.cos(angle) * radius),
    y: clamp(place.y + Math.sin(angle) * radius),
  };
}

const cityOf = async (db: DbOrTrx, characterId: string) =>
  (
    await db
      .selectFrom('characters')
      .select('city_id')
      .where('id', '=', characterId)
      .executeTakeFirstOrThrow()
  ).city_id;

export async function properties(deps: Deps, actor: PlayerActor, cityId: string | undefined) {
  const { db } = deps;
  const city = cityId ?? (await cityOf(db, actor.characterId));
  if (!isCityId(city)) throw new AppError('NOT_FOUND');
  const rows = await db
    .selectFrom('properties as p')
    .selectAll('p')
    .where('p.world_id', '=', actor.worldId)
    .where('p.city_id', '=', city)
    .where((eb) =>
      eb.or([
        eb.and([eb('p.owner_kind', '=', 'system'), eb('p.locked_by', 'is', null)]),
        eb.exists(
          eb
            .selectFrom('listings as l')
            .select('l.id')
            .whereRef('l.asset_id', '=', 'p.id')
            .where('l.asset_kind', '=', 'property')
            .where('l.status', '=', 'open'),
        ),
      ]),
    )
    .limit(300)
    .execute();
  const items = await propertyDtos(db, deps, actor, rows);
  const asking = (item: PropertyDto) => BigInt(item.listing?.priceMinor ?? item.priceMinor ?? '0');
  items.sort((a, b) => (asking(a) < asking(b) ? -1 : 1));
  return {
    cityId: city,
    cityName: CITIES[city].name,
    currency: CITIES[city].currency,
    indexBps: Math.round(propertyIndex(city, deps.clock.now()) * 10_000),
    items,
  };
}

const INDEX_DAYS = 30;

/** مؤشرات العقار (القسم 24): من مؤشر المدينة المعلن وصفقات العالم الفعلية. */
export async function propertyMarket(deps: Deps, actor: PlayerActor, cityId?: string) {
  const city = cityId ?? (await cityOf(deps.db, actor.characterId));
  if (!isCityId(city)) throw new AppError('NOT_FOUND');
  const now = deps.clock.now();
  const day = (back: number) => new Date(now.getTime() - back * 24 * HOUR_MS);
  const index = (at: Date) => Math.round(propertyIndex(city, at) * 10_000);
  const sales = await deps.db
    .selectFrom('property_history as h')
    .innerJoin('properties as p', 'p.id', 'h.property_id')
    .select((eb) => [
      'p.district_id',
      eb.fn.countAll<string>().as('deals'),
      sql<string>`round(avg(h.price_minor))::text`.as('average'),
    ])
    .where('h.world_id', '=', actor.worldId)
    .where('p.city_id', '=', city)
    .where('h.kind', 'in', ['bought', 'sold', 'auctioned'])
    .where('h.price_minor', 'is not', null)
    .where('h.created_at', '>', day(INDEX_DAYS))
    .groupBy('p.district_id')
    .execute();
  const byDistrict = new Map(sales.map((row) => [row.district_id, row]));
  const today = index(now);
  return {
    cityId: city,
    cityName: CITIES[city].name,
    currency: CITIES[city].currency,
    indexBps: today,
    weekBps: Math.round((today / index(day(7)) - 1) * 10_000),
    history: Array.from({ length: INDEX_DAYS }, (_, at) => index(day(INDEX_DAYS - 1 - at))),
    deals: sales.reduce((total, row) => total + Number(row.deals), 0),
    districts: districtsIn(city).map((place) => {
      const sold = byDistrict.get(place.id);
      return {
        id: place.id,
        name: place.name,
        perMeterMinor: Math.round((place.perMeter * 100 * today) / 10_000).toString(),
        deals: Number(sold?.deals ?? 0),
        averageMinor: sold?.average ?? null,
      };
    }),
  };
}

export async function myProperties(deps: Deps, actor: PlayerActor) {
  const { db } = deps;
  const held = await db
    .selectFrom('company_shares')
    .select('company_id')
    .where('holder_kind', '=', 'character')
    .where('holder_id', '=', actor.characterId)
    .execute();
  const companies: string[] = [];
  for (const row of held) {
    if (await controls(db, actor.characterId, row.company_id)) companies.push(row.company_id);
  }
  const rows = await db
    .selectFrom('properties')
    .selectAll()
    .where('world_id', '=', actor.worldId)
    .where((eb) =>
      eb.or([
        eb.and([eb('owner_kind', '=', 'character'), eb('owner_id', '=', actor.characterId)]),
        ...(companies.length === 0
          ? []
          : [eb.and([eb('owner_kind', '=', 'company'), eb('owner_id', 'in', companies)])]),
      ]),
    )
    .orderBy('acquired_at', 'desc')
    .execute();
  const items = await propertyDtos(db, deps, actor, rows);
  // المجاميع بعملة واحدة لأملاكه الشخصية، والباقي يظهر بعملته في صفه.
  const mine = items.filter((item) => item.ownerKind === 'character' && item.currency === 'SAR');
  const sum = (of: (item: PropertyDto) => string | null | undefined) =>
    mine.reduce((total, item) => total + BigInt(of(item) ?? '0'), 0n).toString();
  return {
    items,
    valueMinor: sum((item) => item.valueMinor),
    rentMinor: sum((item) => item.rent?.rentMinor),
    maintenanceMinor: sum((item) =>
      (item.rent?.rentMinor ?? null) === null ? '0' : item.maintenanceMinor,
    ),
    currency: 'SAR' as const,
  };
}

export async function propertyDetails(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<PropertyDetailsDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const row = found(
    await db
      .selectFrom('properties')
      .selectAll()
      .where('id', '=', id)
      .where('world_id', '=', actor.worldId)
      .executeTakeFirst(),
  );
  const facts = factsOf(row, now);
  const score = hqScore(facts);
  const [card, outlook, history] = await Promise.all([
    propertyDtos(db, deps, actor, [row]),
    hqOutlook(db, actor.characterId, row.type === 'land' ? 0n : score.scorePpm),
    db
      .selectFrom('property_history')
      .selectAll()
      .where('property_id', '=', id)
      .orderBy('created_at', 'desc')
      .limit(30)
      .execute(),
  ]);
  const grown = { ...facts, development: row.development + 1, conditionPpm: 1_000_000 };
  return {
    ...found(card[0]),
    hq: {
      location: score.location,
      area: score.area,
      type: score.type,
      development: score.development,
      dayNowMinor: outlook.dayNowMinor.toString(),
      dayAfterMinor: outlook.dayAfterMinor.toString(),
      currentLabel: outlook.label,
    },
    develop:
      row.type === 'land' || row.development >= MAX_DEVELOPMENT
        ? null
        : {
            priceMinor: developmentCostMinor(facts, now).toString(),
            hours: developmentHours(facts),
            valueAfterMinor: marketValueOf(
              {
                ...row,
                development: grown.development,
                condition_ppm: 1_000_000,
                condition_at: now,
              },
              now,
            ).toString(),
            hqFactorAfterPpm: Number(hqFactor(hqScore(grown).scorePpm)),
          },
    repairMinor: repairCostMinor(facts, now).toString(),
    sellNowMinor: instantSaleMinor(facts, now).toString(),
    history: history.map((item) => ({
      kind: item.kind,
      priceMinor: item.price_minor?.toString() ?? null,
      detail: item.detail,
      at: item.created_at.toISOString(),
    })),
  };
}

/* ---------- الملكية ---------- */

export async function log(
  trx: Trx,
  deps: Deps,
  row: Pick<PropertyRow, 'id' | 'world_id'>,
  kind: DB['property_history']['kind'],
  priceMinor: bigint | null = null,
  detail: string | null = null,
): Promise<void> {
  await trx
    .insertInto('property_history')
    .values({
      id: newId(deps),
      world_id: row.world_id,
      property_id: row.id,
      kind,
      price_minor: priceMinor,
      detail,
      created_at: deps.clock.now(),
    })
    .execute();
}

export async function mayManage(
  db: DbOrTrx,
  actor: PlayerActor,
  row: PropertyRow,
): Promise<PartyRef> {
  const owner = ownerOf(row);
  if (owner === null || row.world_id !== actor.worldId) throw new AppError('NOT_FOUND');
  if (owner.kind === 'character') {
    if (owner.id !== actor.characterId) throw new AppError('NOT_FOUND');
  } else {
    await access(db, actor, owner.id, 'money');
  }
  return owner;
}

/** مقر انتقلت ملكيته، ولو جبراً: ما اكتمل قبلها بأثره، وما بعدها بدون أثره. */
async function leaveHeadquarters(trx: Trx, deps: Deps, row: PropertyRow): Promise<void> {
  if (row.use !== 'hq' || row.owner_kind !== 'character' || row.owner_id === null) return;
  await applyHeadquarters(trx, deps, row.owner_id, null);
}

/** ينقل الصك لمشترٍ جديد مع سداد وقع في المعاملة نفسها. العقد الساري يكمل مع المالك الجديد. */
export async function transferProperty(
  trx: Trx,
  deps: Deps,
  row: PropertyRow,
  buyer: PartyRef,
  priceMinor: bigint,
  via: 'bought' | 'sold' | 'auctioned' = 'sold',
): Promise<void> {
  const now = deps.clock.now();
  await leaveHeadquarters(trx, deps, row);
  const lease = await activeLease(trx, row.id);
  await trx
    .updateTable('properties')
    .set({
      owner_kind: buyer.kind,
      owner_id: buyer.id,
      locked_by: null,
      cost_minor: priceMinor,
      acquired_at: now,
      condition_ppm: factsOf(row, now).conditionPpm,
      condition_at: now,
      use: lease === undefined ? 'idle' : row.use,
      rent_ask_minor: lease?.rent_minor ?? null,
      tenant_due_at: null,
      updated_at: now,
    })
    .where('id', '=', row.id)
    .execute();
  if (lease !== undefined) {
    await trx
      .updateTable('leases')
      .set({ landlord_kind: buyer.kind, landlord_id: buyer.id })
      .where('id', '=', lease.id)
      .execute();
  }
  await log(trx, deps, row, via, priceMinor);
}

const activeLease = (db: DbOrTrx, propertyId: string): Promise<LeaseRow | undefined> =>
  db
    .selectFrom('leases')
    .selectAll()
    .where('property_id', '=', propertyId)
    .where('status', '=', 'active')
    .executeTakeFirst();

export async function buyProperty(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { priceMinor: string; companyId?: string | undefined },
): Promise<PropertyDetailsDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'property.buy',
      key,
      request: { id, input },
    },
    async (trx) => {
      let buyer = character(actor.characterId);
      if (input.companyId !== undefined) {
        const { company } = await access(trx, actor, input.companyId, 'money');
        requireLive(company);
        buyer = firm(company.id);
      }
      await acquireProperty(trx, deps, actor, { id, buyer, priceMinor: input.priceMinor, key });
      return {};
    },
  );
  return propertyDetails(deps, actor, id);
}

/** سعر عقار من سوق النظام: قيمته ورسوم نقله. */
export async function propertyPrice(db: DbOrTrx, row: PropertyRow, now: Date) {
  const { value: policy } = await setting(db, 'property.policy', now);
  const value = marketValueOf(row, now);
  return { value, ...purchase(value, policy) };
}

/** جزء يدفعه البنك للبائع مباشرة، والأصل ينتقل مرهوناً لهذا التمويل. */
export interface Financed {
  readonly loanId: string;
  readonly amountMinor: bigint;
}

/** يشتري عقاراً من سوق النظام بنقد المشتري، أو بدفعة منه والباقي تمويل، في معاملة واحدة. */
export async function acquireProperty(
  trx: Trx,
  deps: Deps,
  actor: PlayerActor,
  input: {
    readonly id: string;
    readonly buyer: PartyRef;
    readonly priceMinor: string;
    readonly key: string;
    readonly financed?: Financed;
  },
): Promise<PropertyRow> {
  const now = deps.clock.now();
  const { id, buyer, financed } = input;
  const row = await lockProperty(trx, id);
  if (row.world_id !== actor.worldId) throw new AppError('NOT_FOUND');
  if (row.owner_kind !== 'system' || row.locked_by !== null) throw new AppError('SOLD_OUT');
  const price = await propertyPrice(trx, row, now);
  if (price.total.toString() !== input.priceMinor) {
    throw new AppError('PRICE_CHANGED', { priceMinor: price.total.toString() });
  }
  await settle(trx, deps, {
    worldId: actor.worldId,
    kind: 'property_purchase',
    dedupeKey: `property-buy:${id}:${input.key}`,
    currency: row.currency,
    from: buyer,
    to: { system: 'market' },
    amountMinor: price.value - (financed?.amountMinor ?? 0n),
    fromKind: 'property_purchase',
    toKind: 'property_purchase',
    subject: financed === undefined ? row.title : `الدفعة الأولى: ${row.title}`,
    fees: [
      {
        amountMinor: price.fee,
        payer: 'from',
        to: 'treasury',
        entryKind: 'government_fee',
        subject: 'نقل ملكية',
      },
    ],
  });
  await transferProperty(trx, deps, row, buyer, price.total, 'bought');
  if (financed !== undefined) {
    await trx
      .updateTable('properties')
      .set({ pledged_to: financed.loanId })
      .where('id', '=', id)
      .execute();
  }
  if (buyer.kind === 'company') {
    await book(
      trx,
      { worldId: actor.worldId, companyId: buyer.id, branchId: null },
      now,
      'fees',
      -price.fee,
    );
  }
  await tell(trx, deps, actor, buyer);
  return row;
}

const tell = async (trx: Trx, deps: Deps, actor: PlayerActor, owner: PartyRef) =>
  emit(
    trx,
    deps,
    actor.worldId,
    await eventsFor(trx, [
      { party: owner, types: ['balance', 'property', 'company'] },
      { party: character(actor.characterId), types: ['property'] },
    ]),
  );

/** استعمال حر: لا مقر ولا فرع ولا قفل من عرض أو تطوير. */
function requireFree(row: PropertyRow, allowed: readonly PropertyRow['use'][]): void {
  if (row.locked_by !== null || row.develops_until !== null || !allowed.includes(row.use)) {
    throw new AppError('ASSET_BUSY');
  }
}

export async function sellProperty(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  priceMinor: string,
): Promise<{ entryId: string | null; balanceMinor: string }> {
  return once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'property.sell',
      key,
      request: { id, priceMinor },
    },
    async (trx) => {
      const now = deps.clock.now();
      const row = await lockProperty(trx, id);
      const seller = await mayManage(trx, actor, row);
      requireFree(row, ['idle', 'lease']);
      if (row.pledged_to !== null) throw new AppError('ASSET_PLEDGED');
      const price = instantSaleMinor(factsOf(row, now), now);
      if (price.toString() !== priceMinor) {
        throw new AppError('PRICE_CHANGED', { priceMinor: price.toString() });
      }
      const moved = await settle(trx, deps, {
        worldId: actor.worldId,
        kind: 'property_sale',
        dedupeKey: `property-sell:${id}:${key}`,
        currency: row.currency,
        from: { system: 'market' },
        to: seller,
        amountMinor: price,
        fromKind: 'property_sale',
        toKind: 'property_sale',
        subject: row.title,
      });
      await returnToMarket(trx, deps, row, 'بيع العقار');
      await log(trx, deps, row, 'sold', price);
      if (seller.kind === 'company') {
        await book(
          trx,
          { worldId: actor.worldId, companyId: seller.id, branchId: null },
          now,
          'other',
          price - row.cost_minor,
        );
      }
      await tell(trx, deps, actor, seller);
      return { entryId: moved.toEntry.id, balanceMinor: moved.toEntry.balanceMinor.toString() };
    },
  );
}

/** يرجع الصك لسوق المدينة وينهي أي عقد عليه. */
export async function returnToMarket(
  trx: Trx,
  deps: Deps,
  row: PropertyRow,
  reason: string,
): Promise<void> {
  const now = deps.clock.now();
  await leaveHeadquarters(trx, deps, row);
  const lease = await activeLease(trx, row.id);
  if (lease !== undefined) await endLease(trx, deps, lease, reason);
  await trx
    .updateTable('properties')
    .set({
      owner_kind: 'system',
      owner_id: null,
      locked_by: null,
      pledged_to: null,
      develops_until: null,
      use: 'idle',
      cost_minor: 0n,
      acquired_at: null,
      rent_ask_minor: null,
      tenant_due_at: null,
      condition_ppm: factsOf(row, now).conditionPpm,
      condition_at: now,
      updated_at: now,
    })
    .where('id', '=', row.id)
    .execute();
}

/* ---------- الإيجار ---------- */

/** ينهي عقد إيجار. الفرع المستأجر ينتقل لمكان في الحي نفسه بإيجار السوق ويستمر بالعمل. */
export async function endLease(
  trx: Trx,
  deps: Deps,
  lease: LeaseRow,
  reason: string,
): Promise<void> {
  const now = deps.clock.now();
  await trx
    .updateTable('leases')
    .set({ status: 'ended', ends_at: now, ended_reason: reason })
    .where('id', '=', lease.id)
    .execute();
  await trx
    .updateTable('properties')
    .set({ use: 'idle', updated_at: now })
    .where('id', '=', lease.property_id)
    .execute();
  await log(
    trx,
    deps,
    { id: lease.property_id, world_id: lease.world_id },
    'lease_ended',
    null,
    lease.tenant_name,
  );
  if (lease.tenant_kind !== 'company') return;
  const branch = await trx
    .selectFrom('branches as b')
    .innerJoin('companies as c', 'c.id', 'b.company_id')
    .select(['b.id', 'b.name', 'b.district_id', 'b.level', 'b.company_id', 'c.sector'])
    .where('b.lease_id', '=', lease.id)
    .where('b.status', '<>', 'closed')
    .executeTakeFirst();
  if (branch === undefined) return;
  const rent = premisesRentMinor(SECTORS[branch.sector], branch.district_id, branch.level);
  await trx
    .updateTable('branches')
    .set({ lease_id: null, rent_minor: rent, updated_at: now })
    .where('id', '=', branch.id)
    .execute();
  for (const batch of await eventsFor(trx, [
    { party: firm(branch.company_id), types: ['company', 'notification'] },
  ])) {
    await notify(trx, deps, {
      worldId: lease.world_id,
      characterId: batch.characterId,
      eventKey: `lease-over:${lease.id}`,
      kind: 'system',
      subject: `انتهى إيجار ${branch.name}، وانتقل لمكان بإيجار السوق`,
      amountMinor: rent,
      currency: lease.currency,
      link: { type: 'module', id: 'company_hub', ref: branch.company_id },
    });
    await emit(trx, deps, lease.world_id, [batch]);
  }
}

/** متى يجي المستأجر بهذا السعر، من لحظة العرض. null = السعر أعلى من السوق. */
function tenantDue(row: PropertyRow, askedMinor: bigint, now: Date): Date | null {
  const fair = fairRentMinor(factsOf(row, now), now);
  const hours = tenantWaitHours(askedMinor, fair, `${row.id}:${now.getTime()}`);
  return hours === null ? null : new Date(now.getTime() + Math.round(hours * HOUR_MS));
}

export async function rentProperty(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  rentMinor: string | null,
): Promise<PropertyDetailsDto> {
  await transact(deps, async (trx) => {
    const now = deps.clock.now();
    const row = await lockProperty(trx, id);
    const owner = await mayManage(trx, actor, row);
    if (PROPERTY_TYPES[row.type].rent === 0) throw new AppError('NOT_SUITABLE');
    requireFree(row, ['idle', 'lease']);
    const asked = rentMinor === null ? null : BigInt(rentMinor);
    await trx
      .updateTable('properties')
      .set({
        rent_ask_minor: asked,
        // السعر الجديد على عقد جاري يسري عند نهايته فقط.
        tenant_due_at: asked === null || row.use === 'lease' ? null : tenantDue(row, asked, now),
        updated_at: now,
      })
      .where('id', '=', id)
      .execute();
    await tell(trx, deps, actor, owner);
  });
  return propertyDetails(deps, actor, id);
}

const TENANTS: Partial<Record<PropertyType, readonly string[]>> = {
  studio: ['موظف بنك', 'طالب جامعي', 'مهندس شاب'],
  apartment: ['عائلة صغيرة', 'زوجين جدد', 'معلم وعائلته'],
  villa: ['عائلة كبيرة', 'مدير شركة', 'طبيب وعائلته'],
  shop: ['محل ورد', 'مكتبة', 'صالون', 'محل عصيرات'],
  office: ['مكتب محاماة', 'مكتب هندسي', 'وكالة تسويق'],
  warehouse: ['شركة توزيع', 'مخزن أثاث'],
  factory: ['ورشة ألمنيوم', 'مصنع تغليف'],
  farm: ['مشتل زراعي', 'مزارع نخيل'],
  building: ['شركة إدارة أملاك', 'سكن موظفين'],
  hotel: ['مشغّل فنادق'],
  tower: ['مجموعة استثمارية'],
  quarter: ['شركة إدارة مجتمعات سكنية'],
};

/** يفتح عقد إيجار على عقار مقفل. المستأجر شركة لاعب أو مستأجر من النظام. */
export async function openLease(
  trx: Trx,
  deps: Deps,
  row: PropertyRow,
  tenant: { kind: 'system'; name: string } | { kind: 'company'; id: string; name: string },
  rentMinor: bigint,
  days: number,
): Promise<string> {
  const now = deps.clock.now();
  const landlord = ownerOf(row);
  if (landlord === null) throw new AppError('NOT_ELIGIBLE');
  const id = newId(deps);
  await trx
    .insertInto('leases')
    .values({
      id,
      world_id: row.world_id,
      property_id: row.id,
      landlord_kind: landlord.kind,
      landlord_id: landlord.id,
      tenant_kind: tenant.kind,
      tenant_id: tenant.kind === 'company' ? tenant.id : null,
      tenant_name: tenant.name,
      rent_minor: rentMinor,
      currency: row.currency,
      starts_at: now,
      ends_at: new Date(now.getTime() + days * DAY_MS),
      paid_through: now,
      created_at: now,
    })
    .execute();
  await trx
    .updateTable('properties')
    .set({ use: 'lease', tenant_due_at: null, updated_at: now })
    .where('id', '=', row.id)
    .execute();
  await log(trx, deps, row, 'leased', rentMinor, tenant.name);
  return id;
}

/* ---------- المقر ---------- */

export async function setHeadquarters(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  on: boolean,
): Promise<PropertyDetailsDto> {
  await transact(deps, async (trx) => {
    const now = deps.clock.now();
    const row = await lockProperty(trx, id);
    if (row.owner_kind !== 'character' || row.owner_id !== actor.characterId) {
      throw new AppError('NOT_FOUND');
    }
    const current = await trx
      .selectFrom('properties')
      .select('id')
      .where('owner_kind', '=', 'character')
      .where('owner_id', '=', actor.characterId)
      .where('use', '=', 'hq')
      .execute();
    if (on) {
      if (row.use === 'hq') return;
      if (PROPERTY_TYPES[row.type].office === 0) throw new AppError('NOT_SUITABLE');
      requireFree(row, ['idle']);
    } else if (row.use !== 'hq') return;
    // المقر القديم يرجع فاضي، والإنتاج السابق يتسوّى بمعامله قبل التبديل.
    for (const old of current) {
      await trx
        .updateTable('properties')
        .set({ use: 'idle', updated_at: now })
        .where('id', '=', old.id)
        .execute();
    }
    if (on) {
      await trx
        .updateTable('properties')
        .set({ use: 'hq', rent_ask_minor: null, tenant_due_at: null, updated_at: now })
        .where('id', '=', id)
        .execute();
    }
    await applyHeadquarters(
      trx,
      deps,
      actor.characterId,
      on ? { scorePpm: hqScore(factsOf(row, now)).scorePpm, label: row.title } : null,
    );
    await emit(trx, deps, actor.worldId, [
      { characterId: actor.characterId, types: ['property', 'freelance', 'balance'] },
    ]);
  });
  return propertyDetails(deps, actor, id);
}

/* ---------- التطوير والصيانة ---------- */

export async function developProperty(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  priceMinor: string,
): Promise<PropertyDetailsDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'property.develop',
      key,
      request: { id, priceMinor },
    },
    async (trx) => {
      const now = deps.clock.now();
      const row = await lockProperty(trx, id);
      const owner = await mayManage(trx, actor, row);
      if (row.type === 'land') throw new AppError('NOT_SUITABLE');
      if (row.development >= MAX_DEVELOPMENT) {
        throw new AppError('LIMIT_REACHED', { max: MAX_DEVELOPMENT });
      }
      requireFree(row, ['idle', 'hq', 'branch']);
      const facts = factsOf(row, now);
      const price = developmentCostMinor(facts, now);
      if (price.toString() !== priceMinor) {
        throw new AppError('PRICE_CHANGED', { priceMinor: price.toString() });
      }
      await settle(trx, deps, {
        worldId: actor.worldId,
        kind: 'property_development',
        dedupeKey: `property-develop:${id}:${row.development + 1}:${key}`,
        currency: row.currency,
        from: owner,
        to: { system: 'market' },
        amountMinor: price,
        fromKind: 'construction',
        toKind: 'construction',
        subject: `تطوير ${row.title}`,
      });
      await trx
        .updateTable('properties')
        .set({
          develops_until: new Date(now.getTime() + developmentHours(facts) * HOUR_MS),
          cost_minor: row.cost_minor + price,
          tenant_due_at: null,
          updated_at: now,
        })
        .where('id', '=', id)
        .execute();
      await tell(trx, deps, actor, owner);
      return {};
    },
  );
  return propertyDetails(deps, actor, id);
}

export async function repairProperty(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  priceMinor: string,
): Promise<PropertyDetailsDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'property.repair',
      key,
      request: { id, priceMinor },
    },
    async (trx) => {
      const now = deps.clock.now();
      const row = await lockProperty(trx, id);
      const owner = await mayManage(trx, actor, row);
      const price = repairCostMinor(factsOf(row, now), now);
      if (price === 0n) throw new AppError('NOT_ELIGIBLE');
      if (price.toString() !== priceMinor) {
        throw new AppError('PRICE_CHANGED', { priceMinor: price.toString() });
      }
      await settle(trx, deps, {
        worldId: actor.worldId,
        kind: 'property_repair',
        dedupeKey: `property-repair:${id}:${key}`,
        currency: row.currency,
        from: owner,
        to: { system: 'market' },
        amountMinor: price,
        fromKind: 'maintenance',
        toKind: 'maintenance',
        subject: `صيانة ${row.title}`,
      });
      await trx
        .updateTable('properties')
        .set({ condition_ppm: 1_000_000, condition_at: now, updated_at: now })
        .where('id', '=', id)
        .execute();
      if (owner.kind === 'company') {
        await book(
          trx,
          { worldId: actor.worldId, companyId: owner.id, branchId: null },
          now,
          'maintenance',
          -price,
        );
      }
      await log(trx, deps, row, 'repaired', price);
      await tell(trx, deps, actor, owner);
      return {};
    },
  );
  return propertyDetails(deps, actor, id);
}

/* ---------- الأعمال المجدولة ---------- */

const BATCH = 50;

/** تطوير خلص، ومستأجر وصل، وإيجار استحق، وعقد انتهى. */
export async function propertyRounds(trx: Trx, deps: Deps): Promise<boolean> {
  const counts = [
    await finishDevelopment(trx, deps),
    await welcomeTenants(trx, deps),
    await collectRents(trx, deps),
    await finishLeases(trx, deps),
  ];
  return counts.some((count) => count === BATCH);
}

async function finishDevelopment(trx: Trx, deps: Deps): Promise<number> {
  const now = deps.clock.now();
  const rows = await trx
    .selectFrom('properties')
    .selectAll()
    .where('develops_until', '<=', now)
    .orderBy('develops_until')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of rows) {
    const done = found(
      await trx
        .updateTable('properties')
        .set({
          development: row.development + 1,
          develops_until: null,
          condition_ppm: 1_000_000,
          condition_at: now,
          tenant_due_at:
            row.rent_ask_minor !== null && row.use === 'idle'
              ? tenantDue({ ...row, development: row.development + 1 }, row.rent_ask_minor, now)
              : null,
          updated_at: now,
        })
        .where('id', '=', row.id)
        .returningAll()
        .executeTakeFirst(),
    );
    await log(trx, deps, row, 'developed', null, `المستوى ${done.development}`);
    const owner = ownerOf(done);
    if (owner === null) continue;
    if (done.use === 'hq' && owner.kind === 'character') {
      await applyHeadquarters(trx, deps, owner.id, {
        scorePpm: hqScore(factsOf(done, now)).scorePpm,
        label: done.title,
      });
    }
    for (const batch of await eventsFor(trx, [
      { party: owner, types: ['property', 'freelance', 'notification'] },
    ])) {
      await notify(trx, deps, {
        worldId: row.world_id,
        characterId: batch.characterId,
        eventKey: `developed:${row.id}:${done.development}`,
        kind: 'construction_done',
        subject: `${done.title}: المستوى ${done.development}`,
        link: { type: 'module', id: 'real_estate', ref: row.id },
      });
      await emit(trx, deps, row.world_id, [batch]);
    }
  }
  return rows.length;
}

async function welcomeTenants(trx: Trx, deps: Deps): Promise<number> {
  const now = deps.clock.now();
  const rows = await trx
    .selectFrom('properties')
    .selectAll()
    .where('tenant_due_at', '<=', now)
    .orderBy('tenant_due_at')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  if (rows.length === 0) return 0;
  const { value: policy } = await setting(trx, 'property.policy', now);
  for (const row of rows) {
    const owner = ownerOf(row);
    if (
      owner === null ||
      row.use !== 'idle' ||
      row.rent_ask_minor === null ||
      row.develops_until !== null
    ) {
      await trx
        .updateTable('properties')
        .set({ tenant_due_at: null })
        .where('id', '=', row.id)
        .execute();
      continue;
    }
    const names = TENANTS[row.type] ?? ['مستأجر'];
    const name = names[randomInt(deps.random, names.length)] ?? 'مستأجر';
    await openLease(trx, deps, row, { kind: 'system', name }, row.rent_ask_minor, policy.leaseDays);
    for (const batch of await eventsFor(trx, [
      { party: owner, types: ['property', 'notification'] },
    ])) {
      await notify(trx, deps, {
        worldId: row.world_id,
        characterId: batch.characterId,
        eventKey: `tenant:${row.id}:${now.toISOString()}`,
        kind: 'system',
        subject: `${row.title} انأجر لـ${name}`,
        amountMinor: row.rent_ask_minor,
        currency: row.currency,
        link: { type: 'module', id: 'real_estate', ref: row.id },
      });
      await emit(trx, deps, row.world_id, [batch]);
    }
  }
  return rows.length;
}

/** إيجار مستأجر النظام عن كل 24 ساعة مكتملة. إيجار الشركات يُصرف مع إقفال يومها. */
async function collectRents(trx: Trx, deps: Deps): Promise<number> {
  const now = deps.clock.now();
  const rows = await trx
    .selectFrom('leases')
    .selectAll()
    .where('status', '=', 'active')
    .where('tenant_kind', '=', 'system')
    .where('paid_through', '<=', new Date(now.getTime() - DAY_MS))
    .orderBy('paid_through')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const lease of rows) {
    const property = await trx
      .selectFrom('properties')
      .selectAll()
      .where('id', '=', lease.property_id)
      .executeTakeFirstOrThrow();
    const landlord: PartyRef = { kind: lease.landlord_kind, id: lease.landlord_id };
    let through = lease.paid_through;
    let last: { id: string } | null = null;
    let net = 0n;
    while (through.getTime() + DAY_MS <= Math.min(now.getTime(), lease.ends_at.getTime())) {
      const next = new Date(through.getTime() + DAY_MS);
      const care = dailyMaintenanceMinor(factsOf(property, next), next);
      const maintenance = care < lease.rent_minor ? care : lease.rent_minor;
      const moved = await settle(trx, deps, {
        worldId: lease.world_id,
        kind: 'rent',
        dedupeKey: `rent:${lease.id}:${next.toISOString()}`,
        currency: lease.currency,
        from: { system: 'market' },
        to: landlord,
        amountMinor: lease.rent_minor,
        fromKind: 'rent_income',
        toKind: 'rent_income',
        subject: property.title,
        occurredAt: next,
        fees: [
          {
            amountMinor: maintenance,
            payer: 'to',
            to: 'market',
            entryKind: 'maintenance',
            subject: `صيانة ${property.title}`,
          },
        ],
      });
      if (landlord.kind === 'company') {
        const unit = { worldId: lease.world_id, companyId: landlord.id, branchId: null };
        await book(trx, unit, next, 'other', lease.rent_minor);
        await book(trx, unit, next, 'maintenance', -maintenance);
      }
      last = moved.toEntry;
      net += lease.rent_minor - maintenance;
      through = next;
    }
    if (last === null) {
      // عقد انتهى قبل ما يكمل يوم جديد: جولة الانتهاء تتولاه.
      await trx
        .updateTable('leases')
        .set({ paid_through: now })
        .where('id', '=', lease.id)
        .execute();
      continue;
    }
    await trx
      .updateTable('leases')
      .set({ paid_through: through })
      .where('id', '=', lease.id)
      .execute();
    for (const batch of await eventsFor(trx, [
      { party: landlord, types: ['balance', 'property', 'notification'] },
    ])) {
      await notify(trx, deps, {
        worldId: lease.world_id,
        characterId: batch.characterId,
        eventKey: `rent:${lease.id}:${through.toISOString()}`,
        kind: 'rent_in',
        subject: property.title,
        amountMinor: net,
        currency: lease.currency,
        link:
          landlord.kind === 'character'
            ? { type: 'entry', id: last.id }
            : { type: 'module', id: 'real_estate', ref: property.id },
      });
      await emit(trx, deps, lease.world_id, [batch]);
    }
  }
  return rows.length;
}

async function finishLeases(trx: Trx, deps: Deps): Promise<number> {
  const now = deps.clock.now();
  const rows = await trx
    .selectFrom('leases')
    .selectAll()
    .where('status', '=', 'active')
    .where('ends_at', '<=', now)
    .orderBy('ends_at')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  if (rows.length === 0) return 0;
  const { value: policy } = await setting(trx, 'property.policy', now);
  for (const lease of rows) {
    const row = await lockProperty(trx, lease.property_id);
    const ask = row.rent_ask_minor;
    if (lease.tenant_kind === 'company' && ask !== null && ask <= lease.rent_minor) {
      // العقد يتجدد بشروطه، ورفع السعر يحتاج عقد جديد بموافقة المستأجر.
      await trx
        .updateTable('leases')
        .set({ ends_at: new Date(now.getTime() + policy.leaseDays * DAY_MS), rent_minor: ask })
        .where('id', '=', lease.id)
        .execute();
      continue;
    }
    await endLease(trx, deps, lease, 'انتهاء المدة');
    const owner = ownerOf(row);
    if (owner === null) continue;
    if (ask !== null) {
      await trx
        .updateTable('properties')
        .set({ tenant_due_at: tenantDue(row, ask, now) })
        .where('id', '=', row.id)
        .execute();
    }
    await emit(
      trx,
      deps,
      row.world_id,
      await eventsFor(trx, [{ party: owner, types: ['property'] }]),
    );
  }
  return rows.length;
}

registerWealthSource(async (db, owners, now) => {
  const [rows, building] = await Promise.all([
    db
      .selectFrom('properties')
      .selectAll()
      .where('owner_kind', '=', 'character')
      .where('owner_id', 'in', owners)
      .execute(),
    buildingSpends(db, 'character', owners),
  ]);
  const assets = tally(
    building,
    (row) => row.owner_id,
    (row) => toRiyals(row.paid_minor, row.currency, now),
  );
  tally(
    rows,
    (row) => row.owner_id ?? '',
    (row) => toRiyals(marketValueOf(row, now), row.currency, now),
    assets,
  );
  return { kind: 'property', assets };
});
