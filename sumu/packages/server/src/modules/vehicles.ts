/** المركبات (القسم 23): شراء وتأجير وإصلاح وتأمين وفحص وشحن، بسجل يبقى مع المركبة مهما انتقلت. */
import type { VehicleDetailsDto, VehicleDto, VehicleOfferDto } from '@sumu/contracts';
import {
  CITIES,
  CITY_IDS,
  type CityId,
  cityOfVehicle,
  conditionBand,
  COVER_BPS,
  dealerMinor,
  dealerStock,
  distanceKm,
  haulMinor,
  haulMinutes,
  INSURANCE_DAYS,
  isCityId,
  premiumMinor,
  rentalMinor,
  repairMinor,
  soldIn,
  toRiyals,
  upkeepMinor,
  VEHICLE_CLASSES,
  VEHICLE_COLOURS,
  vehicleInstantMinor,
  type VehicleModel,
  vehicleModel,
  VEHICLES,
  vehicleValueMinor,
} from '@sumu/economy';
import { type Selectable, sql } from 'kysely';
import type { DB } from '../db/schema.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId, randomDigits } from '../util/ids.ts';
import { registerSystemLot } from './auctions.ts';
import { access, controls, requireLive } from './companies.ts';
import { registerCompanyEnd } from './company-end.ts';
import { emit } from './events.ts';
import { registerWealthSource } from './finance.ts';
import { once } from './idempotency.ts';
import { registerAsset } from './listings.ts';
import { placeOfPlayer } from './market.ts';
import {
  character,
  company as firm,
  eventsFor,
  type PartyRef,
  partyName,
  settle,
} from './party.ts';
import type { PlayerActor } from './players.ts';

export type VehicleRow = Selectable<DB['vehicles']>;
const DAY = 86_400_000;
/** ما ينقص من الحالة لكل يوم تأجير. */
const RENT_WEAR = 6_000;
/** رسوم التسجيل واللوحة من السعر. */
const REGISTRY_BPS = 150n;
const INSPECTION_MINOR = 25_000n;

const modelOf = (row: Pick<VehicleRow, 'model'>): VehicleModel => {
  const item = vehicleModel(row.model);
  invariant(item !== undefined, `unknown vehicle model ${row.model}`);
  return item;
};

export const vehicleValue = (row: VehicleRow, now: Date): bigint =>
  vehicleValueMinor(
    {
      model: modelOf(row),
      cityId: cityOfVehicle(row.city_id),
      ageDays: Math.max(0, now.getTime() - row.made_at.getTime()) / DAY,
      mileageKm: row.mileage_km,
      conditionPpm: row.condition_ppm,
    },
    now,
  );

export const lockVehicle = async (trx: Trx, id: string): Promise<VehicleRow> =>
  found(
    await trx
      .selectFrom('vehicles')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst(),
  );

export async function vehicleLog(
  trx: Trx,
  deps: Deps,
  row: Pick<VehicleRow, 'id' | 'world_id'>,
  kind: DB['vehicle_history']['kind'],
  extra: {
    owner?: string | null;
    priceMinor?: bigint | null;
    detail?: string | null;
    eventKey?: string;
  } = {},
): Promise<boolean> {
  const inserted = await trx
    .insertInto('vehicle_history')
    .values({
      id: newId(deps),
      world_id: row.world_id,
      vehicle_id: row.id,
      kind,
      owner_name: extra.owner ?? null,
      price_minor: extra.priceMinor ?? null,
      detail: extra.detail ?? null,
      event_key: extra.eventKey ?? null,
      created_at: deps.clock.now(),
    })
    .onConflict((oc) => oc.columns(['vehicle_id', 'event_key']).doNothing())
    .returning('id')
    .executeTakeFirst();
  return inserted !== undefined;
}

const cityRef = (id: string) => ({ id, name: isCityId(id) ? CITIES[id].name : id });
const ownerOf = (row: VehicleRow): PartyRef | null =>
  row.owner_kind === 'system' || row.owner_id === null
    ? null
    : { kind: row.owner_kind, id: row.owner_id };

async function mayManage(db: DbOrTrx, actor: PlayerActor, row: VehicleRow): Promise<PartyRef> {
  const owner = ownerOf(row);
  if (owner === null || row.world_id !== actor.worldId) throw new AppError('NOT_FOUND');
  if (owner.kind === 'character') {
    if (owner.id !== actor.characterId) throw new AppError('NOT_FOUND');
  } else await access(db, actor, owner.id, 'money');
  return owner;
}

const ownCompanies = async (db: DbOrTrx, characterId: string): Promise<string[]> => {
  const held = await db
    .selectFrom('company_shares')
    .select('company_id')
    .where('holder_kind', '=', 'character')
    .where('holder_id', '=', characterId)
    .execute();
  const ids: string[] = [];
  for (const row of held) {
    if (await controls(db, characterId, row.company_id)) ids.push(row.company_id);
  }
  return ids;
};

export async function vehicleDtos(
  db: DbOrTrx,
  actor: PlayerActor,
  rows: readonly VehicleRow[],
  now: Date,
): Promise<VehicleDto[]> {
  if (rows.length === 0) return [];
  const mine = new Set([actor.characterId, ...(await ownCompanies(db, actor.characterId))]);
  const names = new Map<string, string>();
  for (const row of rows) {
    const owner = ownerOf(row);
    if (owner !== null && !names.has(owner.id)) names.set(owner.id, await partyName(db, owner));
  }
  const inspected = new Set(
    (
      await db
        .selectFrom('vehicle_history')
        .select('vehicle_id')
        .where(
          'vehicle_id',
          'in',
          rows.map((row) => row.id),
        )
        .where('event_key', '=', `inspect:${actor.characterId}`)
        .execute()
    ).map((row) => row.vehicle_id),
  );
  return rows.map((row) => {
    const item = modelOf(row);
    const value = vehicleValue(row, now);
    const own = row.owner_id !== null && mine.has(row.owner_id);
    const city = cityOfVehicle(row.city_id);
    return {
      id: row.id,
      model: item.id,
      name: item.name,
      about: item.about,
      kind: item.kind,
      kindName: VEHICLE_CLASSES[item.kind],
      rarity: item.rarity,
      image: item.image,
      seats: item.seats,
      vin: row.vin,
      plate: row.plate,
      colour: row.colour,
      owner: row.owner_id === null ? null : (names.get(row.owner_id) ?? null),
      ownerKind: row.owner_kind,
      mine: own,
      city: cityRef(row.city_id),
      conditionPpm: own || inspected.has(row.id) ? row.condition_ppm : null,
      condition: conditionBand(row.condition_ppm),
      mileageKm: row.mileage_km,
      use: row.use,
      busy: row.locked_by !== null || row.use !== 'idle',
      insuredUntil:
        row.insured_until !== null && row.insured_until > now
          ? row.insured_until.toISOString()
          : null,
      until: (row.use === 'rented' ? row.next_rent_at : row.arrives_at)?.toISOString() ?? null,
      valueMinor: value.toString(),
      currency: CITIES[city].currency,
      costMinor: row.cost_minor.toString(),
      rentMinor: rentalMinor(value, item).toString(),
      upkeepMinor: upkeepMinor(value, item).toString(),
    };
  });
}

/* ---------- الوكالة ---------- */

const registered = (price: bigint) => price + (price * REGISTRY_BPS) / 10_000n;

async function soldToday(db: DbOrTrx, worldId: string, cityId: string, model: string, now: Date) {
  const start = new Date(Math.floor((now.getTime() + 3 * 3_600_000) / DAY) * DAY - 3 * 3_600_000);
  const row = await db
    .selectFrom('vehicles')
    .select((eb) => eb.fn.countAll<bigint>().as('count'))
    .where('world_id', '=', worldId)
    .where('model', '=', model)
    .where('city_id', '=', cityId)
    .where('made_at', '>=', start)
    .executeTakeFirstOrThrow();
  return Number(row.count);
}

export async function vehicleMarket(deps: Deps, actor: PlayerActor) {
  const { db } = deps;
  const now = deps.clock.now();
  const place = await placeOfPlayer(db, actor.characterId);
  const city = cityOfVehicle(place.id);
  const items: VehicleOfferDto[] = [];
  for (const item of VEHICLES) {
    if (!soldIn(item, city)) continue;
    const price = dealerMinor(item, city, now);
    const stock = dealerStock(item, city, now);
    items.push({
      model: item.id,
      name: item.name,
      about: item.about,
      kind: item.kind,
      kindName: VEHICLE_CLASSES[item.kind],
      rarity: item.rarity,
      image: item.image,
      seats: item.seats,
      priceMinor: price.toString(),
      totalMinor: registered(price).toString(),
      currency: CITIES[city].currency,
      rentMinor: rentalMinor(price, item).toString(),
      left:
        stock === null
          ? null
          : Math.max(0, stock - (await soldToday(db, actor.worldId, city, item.id, now))),
      companyOnly: item.kind === 'plane',
    });
  }
  return {
    city: cityRef(city),
    currency: CITIES[city].currency,
    colours: [...VEHICLE_COLOURS],
    items,
  };
}

export async function garage(deps: Deps, actor: PlayerActor) {
  const { db } = deps;
  const now = deps.clock.now();
  const rows = await db
    .selectFrom('vehicles')
    .selectAll()
    .where('world_id', '=', actor.worldId)
    .where('owner_id', 'in', [actor.characterId, ...(await ownCompanies(db, actor.characterId))])
    .orderBy('acquired_at', 'desc')
    .execute();
  const items = await vehicleDtos(db, actor, rows, now);
  const own = items.filter((item) => item.ownerKind === 'character');
  const sum = (list: readonly VehicleDto[], of: (item: VehicleDto) => string) =>
    list
      .reduce((total, item) => total + toRiyals(BigInt(of(item)), item.currency, now), 0n)
      .toString();
  return {
    items,
    valueMinor: sum(own, (item) => item.valueMinor),
    rentMinor: sum(
      own.filter((item) => item.use === 'rented'),
      (item) => item.rentMinor,
    ),
    currency: 'SAR' as const,
  };
}

export async function vehicleDetails(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<VehicleDetailsDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const row = found(
    await db
      .selectFrom('vehicles')
      .selectAll()
      .where('id', '=', id)
      .where('world_id', '=', actor.worldId)
      .executeTakeFirst(),
  );
  const [card] = await vehicleDtos(db, actor, [row], now);
  const [listing, history] = await Promise.all([
    db
      .selectFrom('listings')
      .select(['id', 'unit_minor', 'currency'])
      .where('asset_kind', '=', 'vehicle')
      .where('asset_id', '=', id)
      .where('status', '=', 'open')
      .executeTakeFirst(),
    db
      .selectFrom('vehicle_history')
      .selectAll()
      .where('vehicle_id', '=', id)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(40)
      .execute(),
  ]);
  const value = vehicleValue(row, now);
  const from = cityOfVehicle(row.city_id);
  const base = found(card);
  // الحوادث والإصلاحات تظهر للمالك أو لمن فحصها. غيره يعرف أن فيه سجلاً ما ظهر له، بدون تلميح لمحتواه.
  const seesAll = base.conditionPpm !== null;
  const visible = history.filter(
    (item) => seesAll || (item.kind !== 'accident' && item.kind !== 'repaired'),
  );
  return {
    ...base,
    repairMinor: repairMinor(value, row.condition_ppm).toString(),
    premiumMinor: premiumMinor(value).toString(),
    sellNowMinor: vehicleInstantMinor(value).toString(),
    listing:
      listing === undefined
        ? null
        : {
            id: listing.id,
            priceMinor: listing.unit_minor.toString(),
            currency: listing.currency,
          },
    moves: base.mine
      ? CITY_IDS.filter((city) => city !== from && soldIn(modelOf(row), city)).map((city) => {
          const km = distanceKm(from, city);
          return {
            city: cityRef(city),
            priceMinor: haulMinor(value, km).toString(),
            minutes: haulMinutes(km),
          };
        })
      : [],
    fullHistory: seesAll,
    history: visible.map((item) => ({
      kind: item.kind,
      owner: item.owner_name,
      priceMinor: item.price_minor?.toString() ?? null,
      detail: item.detail,
      at: item.created_at.toISOString(),
    })),
  };
}

/** مركبة جديدة من الوكالة أو المزاد. الهيكل واللوحة افتراضيان وفريدان في العالم. */
export async function makeVehicle(
  trx: Trx,
  deps: Deps,
  input: {
    worldId: string;
    model: VehicleModel;
    colour: string;
    cityId: CityId;
    owner: PartyRef;
    priceMinor: bigint;
    via: 'bought' | 'auctioned';
  },
): Promise<string> {
  const now = deps.clock.now();
  const id = newId(deps);
  await trx
    .insertInto('vehicles')
    .values({
      id,
      world_id: input.worldId,
      model: input.model.id,
      vin: `SUMU-${input.model.id.slice(0, 3).toUpperCase()}-${randomDigits(deps.random, 9)}`,
      plate: `سمو ${randomDigits(deps.random, 6)}`,
      colour: input.colour,
      owner_kind: input.owner.kind,
      owner_id: input.owner.id,
      city_id: input.cityId,
      condition_ppm: 1_000_000,
      cost_minor: input.priceMinor,
      made_at: now,
      acquired_at: now,
      updated_at: now,
    })
    .execute();
  const row = { id, world_id: input.worldId };
  await vehicleLog(trx, deps, row, 'made', { detail: input.model.name });
  await vehicleLog(trx, deps, row, input.via, {
    owner: await partyName(trx, input.owner),
    priceMinor: input.priceMinor,
  });
  return id;
}

const tell = async (trx: Trx, deps: Deps, actor: PlayerActor, owner: PartyRef) =>
  emit(
    trx,
    deps,
    actor.worldId,
    await eventsFor(trx, [
      { party: owner, types: ['balance', 'garage'] },
      { party: character(actor.characterId), types: ['garage'] },
    ]),
  );

export async function buyVehicle(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: { model: string; colour: string; totalMinor: string; companyId?: string | undefined },
): Promise<VehicleDetailsDto> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'vehicles.buy',
      key,
      request: input,
    },
    async (trx) => {
      const item = found(vehicleModel(input.model));
      if (!VEHICLE_COLOURS.some((colour) => colour === input.colour)) {
        throw new AppError('VALIDATION', { field: 'colour' });
      }
      let buyer = character(actor.characterId);
      if (input.companyId !== undefined) {
        const { company } = await access(trx, actor, input.companyId, 'money');
        requireLive(company);
        buyer = firm(company.id);
      } else if (item.kind === 'plane') throw new AppError('NOT_ELIGIBLE');
      const vehicleId = await acquireVehicle(trx, deps, actor, {
        item,
        colour: input.colour,
        buyer,
        totalMinor: input.totalMinor,
        key,
      });
      await tell(trx, deps, actor, buyer);
      return { id: vehicleId };
    },
  );
  return vehicleDetails(deps, actor, id);
}

/** سعر الوكالة في مدينة اللاعب: السيارة والتسجيل. */
export async function dealerPrice(
  db: DbOrTrx,
  worldId: string,
  characterId: string,
  item: VehicleModel,
  now: Date,
) {
  const place = await placeOfPlayer(db, characterId);
  const city = cityOfVehicle(place.id);
  const stock = dealerStock(item, city, now);
  const left = stock === null ? null : stock - (await soldToday(db, worldId, city, item.id, now));
  const value = dealerMinor(item, city, now);
  return {
    city,
    currency: CITIES[city].currency,
    value,
    total: registered(value),
    available: soldIn(item, city) && (left === null || left > 0),
  };
}

/** يشتري مركبة من الوكالة بنقد المشتري، أو بدفعة منه والباقي تمويل، في معاملة واحدة. */
export async function acquireVehicle(
  trx: Trx,
  deps: Deps,
  actor: PlayerActor,
  input: {
    readonly item: VehicleModel;
    readonly colour: string;
    readonly buyer: PartyRef;
    readonly totalMinor: string;
    readonly key: string;
    readonly financed?: { readonly loanId: string; readonly amountMinor: bigint };
  },
): Promise<string> {
  const now = deps.clock.now();
  const { item, buyer, financed } = input;
  const place = await placeOfPlayer(trx, actor.characterId);
  // قفل واحد لكل موديل ومدينة، فآخر قطعة يأخذها مشترٍ واحد.
  await trx.executeQuery(dealerLock(trx, `${actor.worldId}:${cityOfVehicle(place.id)}:${item.id}`));
  const price = await dealerPrice(trx, actor.worldId, actor.characterId, item, now);
  if (!price.available) throw new AppError('SOLD_OUT');
  if (price.total.toString() !== input.totalMinor) {
    throw new AppError('PRICE_CHANGED', { totalMinor: price.total.toString() });
  }
  await settle(trx, deps, {
    worldId: actor.worldId,
    kind: 'vehicle_purchase',
    dedupeKey: `vehicle-buy:${actor.characterId}:${input.key}`,
    currency: price.currency,
    from: buyer,
    to: { system: 'market' },
    amountMinor: price.value - (financed?.amountMinor ?? 0n),
    fromKind: 'vehicle_purchase',
    toKind: 'vehicle_purchase',
    subject: financed === undefined ? item.name : `الدفعة الأولى: ${item.name}`,
    fees: [
      {
        amountMinor: price.total - price.value,
        payer: 'from',
        to: 'treasury',
        entryKind: 'government_fee',
        subject: 'تسجيل ولوحة',
      },
    ],
  });
  const vehicleId = await makeVehicle(trx, deps, {
    worldId: actor.worldId,
    model: item,
    colour: input.colour,
    cityId: price.city,
    owner: buyer,
    priceMinor: price.total,
    via: 'bought',
  });
  if (financed !== undefined) {
    await trx
      .updateTable('vehicles')
      .set({ pledged_to: financed.loanId })
      .where('id', '=', vehicleId)
      .execute();
  }
  return vehicleId;
}

const dealerLock = (trx: Trx, id: string) =>
  sql`select pg_advisory_xact_lock(hashtextextended(${`dealer:${id}`}, 0))`.compile(trx);

/* ---------- الملكية ---------- */

/** ينقل الملكية مع سداد في المعاملة نفسها. التأمين يتبع صاحبه فينتهي، والمخالفات تبقى على من ارتكبها. */
export async function transferVehicle(
  trx: Trx,
  deps: Deps,
  row: VehicleRow,
  buyer: PartyRef | null,
  priceMinor: bigint,
  via: 'sold' | 'auctioned' = 'sold',
): Promise<void> {
  const now = deps.clock.now();
  await trx
    .updateTable('vehicles')
    .set({
      owner_kind: buyer?.kind ?? 'system',
      owner_id: buyer?.id ?? null,
      locked_by: null,
      pledged_to: null,
      use: 'idle',
      next_rent_at: null,
      insured_until: null,
      cost_minor: priceMinor,
      acquired_at: now,
      updated_at: now,
    })
    .where('id', '=', row.id)
    .execute();
  await vehicleLog(trx, deps, row, via, {
    owner: buyer === null ? 'معرض المستعمل' : await partyName(trx, buyer),
    priceMinor,
  });
}

const requireFree = (row: VehicleRow, uses: readonly VehicleRow['use'][] = ['idle']) => {
  if (row.locked_by !== null || !uses.includes(row.use)) throw new AppError('ASSET_BUSY');
};

const priced = (actual: bigint, sent: string) => {
  if (actual.toString() !== sent) {
    throw new AppError('PRICE_CHANGED', { priceMinor: actual.toString() });
  }
};

export async function sellVehicle(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  priceMinor: string,
) {
  return once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'vehicles.sell',
      key,
      request: { id, priceMinor },
    },
    async (trx) => {
      const row = await lockVehicle(trx, id);
      const owner = await mayManage(trx, actor, row);
      requireFree(row);
      if (row.pledged_to !== null) throw new AppError('ASSET_PLEDGED');
      const price = vehicleInstantMinor(vehicleValue(row, deps.clock.now()));
      priced(price, priceMinor);
      const paid = await settle(trx, deps, {
        worldId: actor.worldId,
        kind: 'vehicle_sale',
        dedupeKey: `vehicle-sell:${id}:${key}`,
        currency: CITIES[cityOfVehicle(row.city_id)].currency,
        from: { system: 'market' },
        to: owner,
        amountMinor: price,
        fromKind: 'vehicle_sale',
        toKind: 'vehicle_sale',
        subject: modelOf(row).name,
      });
      await transferVehicle(trx, deps, row, null, price);
      await tell(trx, deps, actor, owner);
      return { entryId: paid.toEntry.id, balanceMinor: paid.toEntry.balanceMinor.toString() };
    },
  );
}

/** دفعة تشغيل من مالك المركبة. */
const charge = (
  trx: Trx,
  deps: Deps,
  row: VehicleRow,
  owner: PartyRef,
  input: { kind: string; key: string; amountMinor: bigint; subject: string; to?: 'insurance' },
) =>
  settle(trx, deps, {
    worldId: row.world_id,
    kind: input.kind,
    dedupeKey: input.key,
    currency: CITIES[cityOfVehicle(row.city_id)].currency,
    from: owner,
    to: { system: input.to ?? 'market' },
    amountMinor: input.amountMinor,
    fromKind: 'vehicle_cost',
    toKind: 'vehicle_cost',
    subject: input.subject,
  });

async function act(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  scope: string,
  id: string,
  request: unknown,
  work: (trx: Trx, row: VehicleRow, owner: PartyRef, now: Date) => Promise<void>,
): Promise<VehicleDetailsDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope,
      key,
      request: { id, request },
    },
    async (trx) => {
      const row = await lockVehicle(trx, id);
      const owner = await mayManage(trx, actor, row);
      await work(trx, row, owner, deps.clock.now());
      await tell(trx, deps, actor, owner);
      return {};
    },
  );
  return vehicleDetails(deps, actor, id);
}

export const repairVehicle = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  priceMinor: string,
) =>
  act(deps, actor, key, 'vehicles.repair', id, priceMinor, async (trx, row, owner, now) => {
    requireFree(row);
    const cost = repairMinor(vehicleValue(row, now), row.condition_ppm);
    if (cost <= 0n) throw new AppError('STAGE_PASSED');
    priced(cost, priceMinor);
    await charge(trx, deps, row, owner, {
      kind: 'vehicle_repair',
      key: `vehicle-repair:${id}:${key}`,
      amountMinor: cost,
      subject: `إصلاح ${modelOf(row).name}`,
    });
    await trx
      .updateTable('vehicles')
      .set({ condition_ppm: 1_000_000, updated_at: now })
      .where('id', '=', id)
      .execute();
    await vehicleLog(trx, deps, row, 'repaired', { priceMinor: cost });
  });

export const insureVehicle = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  priceMinor: string,
) =>
  act(deps, actor, key, 'vehicles.insure', id, priceMinor, async (trx, row, owner, now) => {
    const cost = premiumMinor(vehicleValue(row, now));
    priced(cost, priceMinor);
    await charge(trx, deps, row, owner, {
      kind: 'vehicle_insurance',
      key: `vehicle-insure:${id}:${key}`,
      amountMinor: cost,
      subject: `تأمين ${modelOf(row).name}`,
      to: 'insurance',
    });
    const from = row.insured_until !== null && row.insured_until > now ? row.insured_until : now;
    const until = new Date(from.getTime() + INSURANCE_DAYS * DAY);
    await trx
      .updateTable('vehicles')
      .set({ insured_until: until, updated_at: now })
      .where('id', '=', id)
      .execute();
    await vehicleLog(trx, deps, row, 'insured', { priceMinor: cost });
  });

export const moveVehicle = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { to: string; priceMinor: string },
) =>
  act(deps, actor, key, 'vehicles.move', id, input, async (trx, row, owner, now) => {
    requireFree(row);
    const from = cityOfVehicle(row.city_id);
    if (!isCityId(input.to) || input.to === from || !soldIn(modelOf(row), input.to)) {
      throw new AppError('NOT_SUITABLE');
    }
    const km = distanceKm(from, input.to);
    const cost = haulMinor(vehicleValue(row, now), km);
    priced(cost, input.priceMinor);
    await charge(trx, deps, row, owner, {
      kind: 'vehicle_haul',
      key: `vehicle-move:${id}:${key}`,
      amountMinor: cost,
      subject: `شحن ${modelOf(row).name} إلى ${CITIES[input.to].name}`,
    });
    await trx
      .updateTable('vehicles')
      .set({
        use: 'transit',
        city_id: input.to,
        arrives_at: new Date(now.getTime() + haulMinutes(km) * 60_000),
        updated_at: now,
      })
      .where('id', '=', id)
      .execute();
  });

export async function rentVehicle(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  on: boolean,
): Promise<VehicleDetailsDto> {
  await transact(deps, async (trx) => {
    const row = await lockVehicle(trx, id);
    const owner = await mayManage(trx, actor, row);
    const now = deps.clock.now();
    if (on) {
      if (row.use === 'rented') return;
      requireFree(row);
      if (modelOf(row).rentBps === 0) throw new AppError('NOT_SUITABLE');
    } else if (row.use !== 'rented') return;
    // يوم التأجير غير المكتمل ما ينحسب له دخل ولا عليه تشغيل.
    await trx
      .updateTable('vehicles')
      .set({
        use: on ? 'rented' : 'idle',
        next_rent_at: on ? new Date(now.getTime() + DAY) : null,
        updated_at: now,
      })
      .where('id', '=', id)
      .execute();
    if (on) await vehicleLog(trx, deps, row, 'rented', {});
    await tell(trx, deps, actor, owner);
  });
  return vehicleDetails(deps, actor, id);
}

/** فحص مستقل لمركبة ما هي ملكه: يكشف نسبة حالتها بالضبط، ويُسجل مرة لكل فاحص. */
export async function inspectVehicle(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
): Promise<VehicleDetailsDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'vehicles.inspect',
      key,
      request: id,
    },
    async (trx) => {
      const row = await lockVehicle(trx, id);
      if (row.world_id !== actor.worldId || row.owner_kind === 'system') {
        throw new AppError('NOT_FOUND');
      }
      const fresh = await vehicleLog(trx, deps, row, 'inspected', {
        detail: conditionBand(row.condition_ppm),
        eventKey: `inspect:${actor.characterId}`,
      });
      if (!fresh) return {};
      await charge(trx, deps, row, character(actor.characterId), {
        kind: 'vehicle_inspection',
        key: `vehicle-inspect:${id}:${actor.characterId}`,
        amountMinor: INSPECTION_MINOR,
        subject: `فحص ${modelOf(row).name}`,
      });
      await tell(trx, deps, actor, character(actor.characterId));
      return {};
    },
  );
  return vehicleDetails(deps, actor, id);
}

/* ---------- المهام ---------- */

/** دخل يوم تأجير مكتمل، ووصول المشحون. كل يوم له مفتاح فلا يُدفع مرتين. */
export async function vehicleRounds(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const batch = 60;
  const rented = await trx
    .selectFrom('vehicles')
    .selectAll()
    .where('use', '=', 'rented')
    .where('next_rent_at', '<=', now)
    .orderBy('next_rent_at')
    .orderBy('id')
    .limit(batch)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of rented) {
    const owner = ownerOf(row);
    const due = row.next_rent_at;
    if (owner === null || due === null) continue;
    const item = modelOf(row);
    const value = vehicleValue(row, due);
    const net = rentalMinor(value, item) - upkeepMinor(value, item);
    if (net > 0n) {
      await settle(trx, deps, {
        worldId: row.world_id,
        kind: 'vehicle_rent',
        dedupeKey: `vehicle-rent:${row.id}:${due.toISOString()}`,
        currency: CITIES[cityOfVehicle(row.city_id)].currency,
        from: { system: 'market' },
        to: owner,
        amountMinor: net,
        fromKind: 'vehicle_income',
        toKind: 'vehicle_income',
        subject: `تأجير ${item.name}`,
        occurredAt: due,
      });
    }
    const condition = Math.max(100_000, row.condition_ppm - RENT_WEAR);
    await trx
      .updateTable('vehicles')
      .set({
        next_rent_at: new Date(due.getTime() + DAY),
        condition_ppm: condition,
        mileage_km: row.mileage_km + (item.kind === 'yacht' ? 40 : item.kind === 'jet' ? 900 : 180),
        updated_at: now,
      })
      .where('id', '=', row.id)
      .execute();
    await emit(
      trx,
      deps,
      row.world_id,
      await eventsFor(trx, [{ party: owner, types: ['balance', 'garage'] }]),
    );
  }
  const arrived = await trx
    .updateTable('vehicles')
    .set({ use: 'idle', arrives_at: null, updated_at: now })
    .where('use', '=', 'transit')
    .where('arrives_at', '<=', now)
    .returningAll()
    .execute();
  for (const row of arrived) {
    const owner = ownerOf(row);
    await vehicleLog(trx, deps, row, 'delivered', { detail: cityRef(row.city_id).name });
    if (owner === null) continue;
    await emit(
      trx,
      deps,
      row.world_id,
      await eventsFor(trx, [{ party: owner, types: ['garage'] }]),
    );
  }
  return rented.length === batch;
}

/** تلف حادث: ينقص الحالة، ويرجع التأمين الساري نصيبه مرة واحدة لكل حادث. */
export async function applyAccident(
  trx: Trx,
  deps: Deps,
  row: VehicleRow,
  damagePpm: number,
  eventKey: string,
  at: Date,
): Promise<bigint> {
  const fresh = await vehicleLog(trx, deps, row, 'accident', {
    detail: `ضرر ${Math.round(damagePpm / 10_000)}%`,
    eventKey,
  });
  if (!fresh) return 0n;
  const condition = Math.max(50_000, row.condition_ppm - damagePpm);
  await trx
    .updateTable('vehicles')
    .set({ condition_ppm: condition, updated_at: deps.clock.now() })
    .where('id', '=', row.id)
    .execute();
  const owner = ownerOf(row);
  if (owner === null || row.insured_until === null || row.insured_until <= at) return 0n;
  const payout =
    (repairMinor(vehicleValue(row, at), 1_000_000 - damagePpm) * BigInt(COVER_BPS)) / 10_000n;
  if (payout <= 0n) return 0n;
  await settle(trx, deps, {
    worldId: row.world_id,
    kind: 'vehicle_claim',
    dedupeKey: `vehicle-claim:${row.id}:${eventKey}`,
    currency: CITIES[cityOfVehicle(row.city_id)].currency,
    from: { system: 'insurance' },
    to: owner,
    amountMinor: payout,
    fromKind: 'insurance_payout',
    toKind: 'insurance_payout',
    subject: `تأمين ${modelOf(row).name}`,
  });
  return payout;
}

/* ---------- البيع بين اللاعبين والمزاد ---------- */

registerAsset('vehicle', {
  async claim(trx, _deps, _actor, seller, assetId, quantity, lock) {
    if (quantity !== 1n) throw new AppError('VALIDATION', { field: 'quantity' });
    const row = await lockVehicle(trx, assetId);
    if (row.owner_kind !== seller.kind || row.owner_id !== seller.id) {
      throw new AppError('NOT_FOUND');
    }
    requireFree(row);
    if (row.pledged_to !== null) throw new AppError('ASSET_PLEDGED');
    await trx.updateTable('vehicles').set({ locked_by: lock }).where('id', '=', assetId).execute();
    return {
      title: modelOf(row).name,
      goodId: null,
      cityId: row.city_id,
      currency: CITIES[cityOfVehicle(row.city_id)].currency,
    };
  },
  async release(trx, _deps, assetId) {
    await trx.updateTable('vehicles').set({ locked_by: null }).where('id', '=', assetId).execute();
  },
  async deliver(trx, deps, input) {
    const row = await lockVehicle(trx, input.assetId);
    invariant(row.locked_by === input.lock, 'vehicle is not locked by this deal');
    if (modelOf(row).kind === 'plane' && input.buyer.kind !== 'company') {
      throw new AppError('NOT_ELIGIBLE');
    }
    await transferVehicle(trx, deps, row, input.buyer, input.priceMinor);
  },
});

registerSystemLot('vehicle', async (trx, deps, row, winner, priceMinor) => {
  const item = found(vehicleModel(row.good_id ?? ''));
  await makeVehicle(trx, deps, {
    worldId: row.world_id,
    model: item,
    colour: VEHICLE_COLOURS[0],
    cityId: 'riyadh',
    owner: winner,
    priceMinor,
    via: 'auctioned',
  });
});

registerWealthSource(async (db, owner, now) => {
  const rows = await db
    .selectFrom('vehicles')
    .selectAll()
    .where('owner_kind', '=', 'character')
    .where('owner_id', '=', owner.characterId)
    .execute();
  return {
    kind: 'vehicles',
    assetsMinor: rows.reduce(
      (sum, row) =>
        sum + toRiyals(vehicleValue(row, now), CITIES[cityOfVehicle(row.city_id)].currency, now),
      0n,
    ),
  };
});

export async function releaseVehicles(trx: Trx, deps: Deps, characterId: string): Promise<void> {
  const rows = await trx
    .selectFrom('vehicles')
    .selectAll()
    .where('owner_kind', '=', 'character')
    .where('owner_id', '=', characterId)
    .where('locked_by', 'is', null)
    .orderBy('id')
    .forUpdate()
    .execute();
  for (const row of rows) await transferVehicle(trx, deps, row, null, 0n);
}

registerCompanyEnd({
  async sell(trx, deps, company) {
    const rows = await trx
      .selectFrom('vehicles')
      .selectAll()
      .where('owner_kind', '=', 'company')
      .where('owner_id', '=', company.id)
      .orderBy('id')
      .forUpdate()
      .execute();
    for (const row of rows) {
      if (row.locked_by !== null) throw new AppError('ASSET_BUSY');
      const price = vehicleInstantMinor(vehicleValue(row, deps.clock.now()));
      await settle(trx, deps, {
        worldId: company.world_id,
        kind: 'vehicle_sale',
        dedupeKey: `vehicle-end:${row.id}:${company.id}`,
        currency: CITIES[cityOfVehicle(row.city_id)].currency,
        from: { system: 'market' },
        to: firm(company.id),
        amountMinor: price,
        fromKind: 'vehicle_sale',
        toKind: 'vehicle_sale',
        subject: modelOf(row).name,
      });
      await transferVehicle(trx, deps, row, null, price);
    }
  },
  async merge(trx, _deps, company, into) {
    await trx
      .updateTable('vehicles')
      .set({ owner_id: into.id })
      .where('owner_kind', '=', 'company')
      .where('owner_id', '=', company.id)
      .execute();
  },
});
