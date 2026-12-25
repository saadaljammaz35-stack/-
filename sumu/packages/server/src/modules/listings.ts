/**
 * سوق اللاعبين (القسم 20): عرض أصل، ومساومة، وصفقة تنقل الأصل والمال في معاملة واحدة.
 *
 * كل نوع أصل له محوّل واحد: يحجز عند العرض، ويفك عند السحب، ويسلّم عند البيع. المزادات تستعمل
 * المحوّلات نفسها، فما فيه طريقان لنقل ملكية شيء واحد.
 */
import type { AssetKindDto, EntryKind, ListingDto, OfferDto } from '@sumu/contracts';
import { goodOf, productName, SECTORS, SHARE_LOT, sharePpm } from '@sumu/economy';
import type { Selectable } from 'kysely';
import type { DB } from '../db/schema.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId, newReference } from '../util/ids.ts';
import { searchKey } from '../util/text.ts';
import { addBelongings, takeBelongings } from './belongings.ts';
import { book } from './books.ts';
import { catchUp } from './branches.ts';
import { access, addShares, isLive, requireLive } from './companies.ts';
import { listedStock } from './company-listing.ts';
import { settleCrew } from './company-pay.ts';
import { emit, notify } from './events.ts';
import { once } from './idempotency.ts';
import { closeHold, placeHold } from './ledger.ts';
import {
  accountOf,
  character,
  company as firm,
  eventsFor,
  partyName,
  type PartyRef,
  settle,
} from './party.ts';
import type { PlayerActor } from './players.ts';
import { lockProperty, transferProperty } from './property.ts';
import { setting } from './settings.ts';
import { freeUnits, takeStock } from './stock.ts';
import { branchById } from './supply.ts';

export type ListingRow = Selectable<DB['listings']>;
type OfferRow = Selectable<DB['listing_offers']>;

const MAX_OPEN = 40;
const TRADE_MINUTES = 30;

/* ---------- المحوّلات ---------- */

export interface Claimed {
  readonly title: string;
  readonly goodId: string | null;
  readonly cityId: string;
  readonly currency: ListingRow['currency'];
}

export interface Handover {
  readonly worldId: string;
  readonly assetKind: AssetKindDto;
  readonly assetId: string;
  readonly seller: PartyRef;
  readonly buyer: PartyRef;
  /** فرع الاستلام إن كان المشتري شركة تشتري بضاعة. */
  readonly branchId: string | null;
  readonly quantity: bigint;
  readonly priceMinor: bigint;
  readonly currency: ListingRow['currency'];
  /** قفل الأصل المفرد الذي وضعه العرض أو المزاد. */
  readonly lock: string;
}

interface Adapter {
  claim(
    trx: Trx,
    deps: Deps,
    actor: PlayerActor,
    seller: PartyRef,
    assetId: string,
    quantity: bigint,
    lock: string,
  ): Promise<Claimed>;
  release(trx: Trx, deps: Deps, assetId: string, quantity: bigint, seller: PartyRef): Promise<void>;
  deliver(trx: Trx, deps: Deps, input: Handover): Promise<void>;
}

const single = (quantity: bigint) => {
  if (quantity !== 1n) throw new AppError('VALIDATION', { field: 'quantity' });
};
const homeCity = async (trx: Trx, characterId: string) =>
  trx
    .selectFrom('characters as c')
    .innerJoin('cities', 'cities.id', 'c.city_id')
    .innerJoin('countries', 'countries.code', 'cities.country_code')
    .select(['cities.id', 'countries.currency'])
    .where('c.id', '=', characterId)
    .executeTakeFirstOrThrow();

const lockBelonging = (trx: Trx, id: string) =>
  trx.selectFrom('belongings').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
const lockItem = (trx: Trx, id: string) =>
  trx.selectFrom('stock_items').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();

/** يسلّم بضاعة للمشتري: لمقتنيات اللاعب مباشرة، أو بشحنة لفرع شركته. */
async function deliverGoods(
  trx: Trx,
  deps: Deps,
  input: Handover,
  goodId: string,
  quality: number,
  fromBranch: string | null,
): Promise<void> {
  const units = Number(input.quantity);
  if (input.buyer.kind === 'character') {
    await addBelongings(trx, deps, {
      worldId: input.worldId,
      characterId: input.buyer.id,
      goodId,
      units,
      costMinor: input.priceMinor,
    });
    return;
  }
  const now = deps.clock.now();
  await trx
    .insertInto('shipments')
    .values({
      id: newId(deps),
      world_id: input.worldId,
      reference: newReference(deps.random),
      kind: 'trade',
      source: 'player',
      seller_name: await partyName(trx, input.seller),
      seller_company: input.seller.kind === 'company' ? input.seller.id : null,
      buyer_company: input.buyer.id,
      buyer_branch: found(input.branchId),
      from_branch: fromBranch,
      good_id: goodId,
      quantity: units,
      quality,
      currency: input.currency,
      unit_minor: input.priceMinor / input.quantity,
      goods_minor: input.priceMinor,
      total_minor: input.priceMinor,
      cost_minor: input.priceMinor,
      status: 'transit',
      created_at: now,
      due_at: new Date(now.getTime() + TRADE_MINUTES * 60_000),
    })
    .execute();
}

export const personalOnly = (buyer: PartyRef, goodId: string) => {
  if (buyer.kind === 'character' && goodOf(goodId)?.personal !== true) {
    throw new AppError('NOT_SUITABLE');
  }
};

const unavailable: Adapter = {
  claim: () => Promise.reject(new AppError('NOT_ELIGIBLE')),
  release: () => Promise.reject(new AppError('NOT_ELIGIBLE')),
  deliver: () => Promise.reject(new AppError('NOT_ELIGIBLE')),
};

const ADAPTERS: Record<AssetKindDto, Adapter> = {
  belonging: {
    async claim(trx, _deps, actor, seller, assetId, quantity) {
      const row = found(await lockBelonging(trx, assetId));
      if (seller.kind !== 'character' || row.character_id !== seller.id) {
        throw new AppError('NOT_FOUND');
      }
      const free = row.quantity - row.reserved;
      if (BigInt(free) < quantity) throw new AppError('NO_STOCK', { have: free });
      await trx
        .updateTable('belongings')
        .set({ reserved: row.reserved + Number(quantity) })
        .where('id', '=', assetId)
        .execute();
      const place = await homeCity(trx, actor.characterId);
      return {
        title: productName(row.good_id),
        goodId: row.good_id,
        cityId: place.id,
        currency: place.currency,
      };
    },
    async release(trx, _deps, assetId, quantity) {
      await trx
        .updateTable('belongings')
        .set((eb) => ({ reserved: eb('reserved', '-', Number(quantity)) }))
        .where('id', '=', assetId)
        .execute();
    },
    async deliver(trx, deps, input) {
      const row = found(await lockBelonging(trx, input.assetId));
      await takeBelongings(trx, deps, row, Number(input.quantity), 'reserved');
      await deliverGoods(trx, deps, input, row.good_id, 60, null);
    },
  },

  stock: {
    async claim(trx, _deps, actor, seller, assetId, quantity) {
      const row = found(await lockItem(trx, assetId));
      if (seller.kind !== 'company' || row.company_id !== seller.id)
        throw new AppError('NOT_FOUND');
      await access(trx, actor, seller.id, 'manage', row.branch_id);
      if (BigInt(freeUnits(row)) < quantity)
        throw new AppError('NO_STOCK', { have: freeUnits(row) });
      await trx
        .updateTable('stock_items')
        .set({ reserved: row.reserved + Number(quantity) })
        .where('id', '=', assetId)
        .execute();
      const branch = await trx
        .selectFrom('branches as b')
        .innerJoin('companies as c', 'c.id', 'b.company_id')
        .select(['b.city_id', 'c.currency'])
        .where('b.id', '=', row.branch_id)
        .executeTakeFirstOrThrow();
      return {
        title: productName(row.good_id),
        goodId: row.good_id,
        cityId: branch.city_id,
        currency: branch.currency,
      };
    },
    async release(trx, _deps, assetId, quantity) {
      await trx
        .updateTable('stock_items')
        .set((eb) => ({ reserved: eb('reserved', '-', Number(quantity)) }))
        .where('id', '=', assetId)
        .execute();
    },
    async deliver(trx, deps, input) {
      const row = found(await lockItem(trx, input.assetId));
      personalOnly(input.buyer, row.good_id);
      const cost = await takeStock(trx, deps, row, Number(input.quantity), 'reserved');
      const unit = { worldId: input.worldId, companyId: row.company_id, branchId: row.branch_id };
      const now = deps.clock.now();
      await book(trx, unit, now, 'sales', input.priceMinor, Number(input.quantity));
      await book(trx, unit, now, 'cogs', -cost);
      await deliverGoods(trx, deps, input, row.good_id, row.quality, row.branch_id);
    },
  },

  property: {
    async claim(trx, _deps, _actor, seller, assetId, quantity, lock) {
      single(quantity);
      const row = await lockProperty(trx, assetId);
      if (row.owner_kind !== seller.kind || row.owner_id !== seller.id) {
        throw new AppError('NOT_FOUND');
      }
      // المؤجر يُباع بعقده، والمقر والفرع يُفكّان أول.
      if (row.locked_by !== null || !['idle', 'lease'].includes(row.use)) {
        throw new AppError('ASSET_BUSY');
      }
      if (row.develops_until !== null) throw new AppError('ASSET_BUSY');
      if (row.pledged_to !== null) throw new AppError('ASSET_PLEDGED');
      await trx
        .updateTable('properties')
        .set({ locked_by: lock })
        .where('id', '=', assetId)
        .execute();
      return { title: row.title, goodId: null, cityId: row.city_id, currency: row.currency };
    },
    async release(trx, _deps, assetId) {
      await trx
        .updateTable('properties')
        .set({ locked_by: null })
        .where('id', '=', assetId)
        .execute();
    },
    async deliver(trx, deps, input) {
      const row = await lockProperty(trx, input.assetId);
      invariant(row.locked_by === input.lock, 'property is not locked by this deal');
      await transferProperty(trx, deps, row, input.buyer, input.priceMinor);
    },
  },

  shares: {
    async claim(trx, _deps, _actor, seller, assetId, lots) {
      const quantity = lots * SHARE_LOT;
      const company = found(
        await trx.selectFrom('companies').selectAll().where('id', '=', assetId).executeTakeFirst(),
      );
      requireLive(company);
      // المدرجة لها سوق واحد بسعر معلن، فما تنعرض أسهمها خارجه.
      if ((await listedStock(trx, assetId)) !== undefined) throw new AppError('LISTED_COMPANY');
      const row = found(
        await trx
          .selectFrom('company_shares')
          .selectAll()
          .where('company_id', '=', assetId)
          .where('holder_kind', '=', seller.kind)
          .where('holder_id', '=', seller.id)
          .forUpdate()
          .executeTakeFirst(),
      );
      if (row.shares - row.reserved < quantity) {
        throw new AppError('NO_STOCK', {
          have: ((row.shares - row.reserved) / SHARE_LOT).toString(),
        });
      }
      await trx
        .updateTable('company_shares')
        .set({ reserved: row.reserved + quantity })
        .where('company_id', '=', assetId)
        .where('holder_kind', '=', seller.kind)
        .where('holder_id', '=', seller.id)
        .execute();
      return {
        title: `حصة في ${company.name}`,
        goodId: null,
        cityId: company.city_id,
        currency: company.currency,
      };
    },
    async release(trx, _deps, assetId, lots, seller) {
      await trx
        .updateTable('company_shares')
        .set((eb) => ({ reserved: eb('reserved', '-', lots * SHARE_LOT) }))
        .where('company_id', '=', assetId)
        .where('holder_kind', '=', seller.kind)
        .where('holder_id', '=', seller.id)
        .execute();
    },
    async deliver(trx, deps, input) {
      const shares = input.quantity * SHARE_LOT;
      const company = found(
        await trx
          .selectFrom('companies')
          .selectAll()
          .where('id', '=', input.assetId)
          .forUpdate()
          .executeTakeFirst(),
      );
      requireLive(company);
      if (input.buyer.kind === 'company') {
        if (await owns(trx, company.id, input.buyer.id)) throw new AppError('OWNERSHIP_LOOP');
      }
      const row = found(
        await trx
          .selectFrom('company_shares')
          .selectAll()
          .where('company_id', '=', input.assetId)
          .where('holder_kind', '=', input.seller.kind)
          .where('holder_id', '=', input.seller.id)
          .forUpdate()
          .executeTakeFirst(),
      );
      invariant(row.reserved >= shares, 'shares are not reserved');
      if (row.shares === shares) {
        await trx
          .deleteFrom('company_shares')
          .where('company_id', '=', input.assetId)
          .where('holder_kind', '=', input.seller.kind)
          .where('holder_id', '=', input.seller.id)
          .execute();
      } else {
        await trx
          .updateTable('company_shares')
          .set({
            shares: row.shares - shares,
            reserved: row.reserved - shares,
            cost_minor: row.cost_minor - (row.cost_minor * shares) / row.shares,
            updated_at: deps.clock.now(),
          })
          .where('company_id', '=', input.assetId)
          .where('holder_kind', '=', input.seller.kind)
          .where('holder_id', '=', input.seller.id)
          .execute();
      }
      await addShares(
        trx,
        deps,
        company,
        input.buyer.kind,
        input.buyer.id,
        shares,
        input.priceMinor,
      );
    },
  },

  /** بيع فرع كامل بتجهيزاته ومخزونه وفريقه لشركة من النشاط نفسه. */
  branch: {
    async claim(trx, _deps, actor, seller, assetId, quantity) {
      single(quantity);
      const branch = await branchById(trx, actor.worldId, assetId);
      if (seller.kind !== 'company' || branch.company_id !== seller.id) {
        throw new AppError('NOT_FOUND');
      }
      const { company } = await access(trx, actor, seller.id, 'money');
      if (branch.status === 'closed') throw new AppError('STAGE_PASSED');
      if (branch.property_id !== null) throw new AppError('ASSET_BUSY');
      return {
        title: `${branch.name} (${SECTORS[company.sector].name})`,
        goodId: null,
        cityId: branch.city_id,
        currency: company.currency,
      };
    },
    release: () => Promise.resolve(),
    async deliver(trx, deps, input) {
      const branch = await branchById(trx, input.worldId, input.assetId);
      if (input.buyer.kind !== 'company') throw new AppError('NOT_SUITABLE');
      const [from, to] = await Promise.all(
        [input.seller.id, input.buyer.id].map(async (id) =>
          found(
            await trx.selectFrom('companies').selectAll().where('id', '=', id).executeTakeFirst(),
          ),
        ),
      );
      if (from === undefined || to === undefined || !isLive(to))
        throw new AppError('COMPANY_INACTIVE');
      if (to.sector !== from.sector || to.form === 'holding' || to.currency !== from.currency) {
        throw new AppError('NOT_SUITABLE');
      }
      const busy = await trx
        .selectFrom('shipments')
        .select('id')
        .where('status', 'in', ['transit', 'arrived'])
        .where((eb) =>
          eb.or([eb('buyer_branch', '=', branch.id), eb('from_branch', '=', branch.id)]),
        )
        .limit(1)
        .executeTakeFirst();
      if (busy !== undefined) throw new AppError('ASSET_BUSY');
      await catchUp(trx, deps, from, deps.clock.now());
      await settleCrew(trx, deps, from, branch);
      const move = { company_id: to.id };
      await trx.updateTable('branches').set(move).where('id', '=', branch.id).execute();
      await trx.updateTable('stock_items').set(move).where('branch_id', '=', branch.id).execute();
      await trx
        .updateTable('production_runs')
        .set(move)
        .where('branch_id', '=', branch.id)
        .execute();
      await trx
        .updateTable('employment_contracts')
        .set({ ...move, employer_name: to.name })
        .where('branch_id', '=', branch.id)
        .where('status', '=', 'active')
        .execute();
      await trx
        .updateTable('job_openings')
        .set({ ...move, employer_name: to.name })
        .where('branch_id', '=', branch.id)
        .execute();
      await trx
        .updateTable('leases')
        .set({ tenant_id: to.id, tenant_name: to.name })
        .where('tenant_kind', '=', 'company')
        .where('tenant_id', '=', from.id)
        .where('id', '=', branch.lease_id ?? '00000000-0000-0000-0000-000000000000')
        .execute();
      await trx
        .deleteFrom('company_roles')
        .where('company_id', '=', from.id)
        .where('branch_id', '=', branch.id)
        .execute();
    },
  },

  vehicle: unavailable,
};

export const adapterOf = (kind: AssetKindDto): Adapter => ADAPTERS[kind];
/** المراحل اللاحقة تسجل محوّلها بدل تكرار السوق والمزاد. */
export const registerAsset = (kind: AssetKindDto, adapter: Adapter) => {
  ADAPTERS[kind] = adapter;
};
export type AssetAdapter = Adapter;

/** هل تملك `ownerId` حصة في `targetId` مباشرة أو عبر سلسلة شركات؟ */
export async function owns(
  db: DbOrTrx,
  ownerId: string,
  targetId: string,
  depth = 0,
): Promise<boolean> {
  if (ownerId === targetId) return true;
  if (depth > 6) return true;
  const holders = await db
    .selectFrom('company_shares')
    .select('holder_id')
    .where('company_id', '=', targetId)
    .where('holder_kind', '=', 'company')
    .execute();
  for (const holder of holders) {
    if (holder.holder_id === ownerId) return true;
    if (await owns(db, ownerId, holder.holder_id, depth + 1)) return true;
  }
  return false;
}

/* ---------- العرض ---------- */

async function mineFilter(db: DbOrTrx, actor: PlayerActor): Promise<ReadonlySet<string>> {
  const rows = await db
    .selectFrom('company_shares')
    .select('company_id')
    .where('holder_kind', '=', 'character')
    .where('holder_id', '=', actor.characterId)
    .execute();
  const roles = await db
    .selectFrom('company_roles')
    .select('company_id')
    .where('character_id', '=', actor.characterId)
    .where('role', '=', 'ceo')
    .execute();
  return new Set([
    actor.characterId,
    ...rows.map((r) => r.company_id),
    ...roles.map((r) => r.company_id),
  ]);
}

type ListingWithCity = ListingRow & { city_name: string; total_shares: bigint | null };
const listingRows = (db: DbOrTrx, worldId: string) =>
  db
    .selectFrom('listings as l')
    .innerJoin('cities', 'cities.id', 'l.city_id')
    .selectAll('l')
    .leftJoin('companies as firm', 'firm.id', 'l.asset_id')
    .select(['cities.name_ar as city_name', 'firm.total_shares'])
    .where('l.world_id', '=', worldId);

const listingDto = (
  row: ListingWithCity,
  mine: ReadonlySet<string>,
  watched: ReadonlySet<string>,
): ListingDto => ({
  id: row.id,
  reference: row.reference,
  kind: row.asset_kind,
  assetId: row.asset_id,
  goodId: row.good_id,
  title: row.title,
  detail: row.detail,
  seller: row.seller_name,
  sellerKind: row.seller_kind,
  quantity: Number(row.quantity),
  left: Number(row.left_units),
  sharePpm:
    row.asset_kind === 'shares'
      ? sharePpm(row.left_units * SHARE_LOT, row.total_shares ?? 0n)
      : null,
  unitMinor: row.unit_minor.toString(),
  currency: row.currency,
  cityName: row.city_name,
  negotiable: row.negotiable,
  status: row.status,
  mine: mine.has(row.seller_id),
  watched: watched.has(row.id),
  createdAt: row.created_at.toISOString(),
});

export async function watchedBy(
  db: DbOrTrx,
  characterId: string,
  kind: Selectable<DB['watchlist']>['kind'],
): Promise<ReadonlySet<string>> {
  const rows = await db
    .selectFrom('watchlist')
    .select('ref')
    .where('character_id', '=', characterId)
    .where('kind', '=', kind)
    .execute();
  return new Set(rows.map((row) => row.ref));
}

export async function oneListing(db: DbOrTrx, actor: PlayerActor, id: string): Promise<ListingDto> {
  const row = found(await listingRows(db, actor.worldId).where('l.id', '=', id).executeTakeFirst());
  const [mine, watched] = await Promise.all([
    mineFilter(db, actor),
    watchedBy(db, actor.characterId, 'listing'),
  ]);
  return listingDto(row, mine, watched);
}

export async function listings(
  deps: Deps,
  actor: PlayerActor,
  filter: { kind?: AssetKindDto | undefined; q?: string | undefined },
): Promise<{ items: ListingDto[]; feeBps: number }> {
  let query = listingRows(deps.db, actor.worldId).where('l.status', '=', 'open');
  if (filter.kind !== undefined) query = query.where('l.asset_kind', '=', filter.kind);
  const text = filter.q === undefined ? '' : searchKey(filter.q).replace(/[%_\\]/g, '');
  if (text !== '') {
    query = query.where((eb) =>
      eb.or([eb('l.title', 'ilike', `%${text}%`), eb('l.seller_name', 'ilike', `%${text}%`)]),
    );
  }
  const [rows, mine, watched, policy] = await Promise.all([
    query.orderBy('l.created_at', 'desc').limit(100).execute(),
    mineFilter(deps.db, actor),
    watchedBy(deps.db, actor.characterId, 'listing'),
    setting(deps.db, 'market.policy', deps.clock.now()),
  ]);
  return {
    items: rows.map((row) => listingDto(row, mine, watched)),
    feeBps: policy.value.feeBps,
  };
}

const offerDto = (row: OfferRow, listing: ListingDto, actor: PlayerActor): OfferDto => ({
  id: row.id,
  listing,
  buyer: row.buyer_name,
  quantity: Number(row.quantity),
  unitMinor: row.unit_minor.toString(),
  totalMinor: (row.unit_minor * row.quantity).toString(),
  status: row.status,
  mine: row.actor_id === actor.characterId,
  expiresAt: row.expires_at.toISOString(),
  createdAt: row.created_at.toISOString(),
});

export async function trading(deps: Deps, actor: PlayerActor) {
  const { db } = deps;
  const [mine, watched] = await Promise.all([
    mineFilter(db, actor),
    watchedBy(db, actor.characterId, 'listing'),
  ]);
  const own = await listingRows(db, actor.worldId)
    .where('l.seller_id', 'in', [...mine])
    .orderBy((eb) => eb.case().when('l.status', '=', 'open').then(0).else(1).end())
    .orderBy('l.created_at', 'desc')
    .limit(40)
    .execute();
  const collect = async (rows: readonly OfferRow[]) => {
    const list: OfferDto[] = [];
    for (const row of rows) {
      const listing = await listingRows(db, actor.worldId)
        .where('l.id', '=', row.listing_id)
        .executeTakeFirstOrThrow();
      list.push(offerDto(row, listingDto(listing, mine, watched), actor));
    }
    return list;
  };
  const openIds = own.filter((row) => row.status === 'open').map((row) => row.id);
  const [received, sent] = await Promise.all([
    openIds.length === 0
      ? []
      : db
          .selectFrom('listing_offers')
          .selectAll()
          .where('listing_id', 'in', openIds)
          .where('status', '=', 'open')
          .orderBy('unit_minor', 'desc')
          .limit(40)
          .execute(),
    db
      .selectFrom('listing_offers')
      .selectAll()
      .where('actor_id', '=', actor.characterId)
      .orderBy('created_at', 'desc')
      .limit(30)
      .execute(),
  ]);
  return {
    listings: own.map((row) => listingDto(row, mine, watched)),
    received: await collect(received),
    sent: await collect(sent),
  };
}

/* ---------- عرض الأصل وسحبه ---------- */

export async function createListing(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: {
    kind: AssetKindDto;
    assetId: string;
    quantity: number;
    unitMinor: string;
    negotiable: boolean;
    detail: string;
    companyId?: string | undefined;
  },
): Promise<ListingDto> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'listing.create',
      key,
      request: input,
    },
    async (trx) => {
      const seller = await partyFor(
        trx,
        actor,
        input.companyId,
        input.kind === 'stock' ? 'view' : 'money',
      );
      const open = await trx
        .selectFrom('listings')
        .select((eb) => eb.fn.countAll<bigint>().as('count'))
        .where('seller_kind', '=', seller.kind)
        .where('seller_id', '=', seller.id)
        .where('status', '=', 'open')
        .executeTakeFirstOrThrow();
      if (Number(open.count) >= MAX_OPEN) throw new AppError('LIMIT_REACHED', { max: MAX_OPEN });
      const listingId = newId(deps);
      const quantity = BigInt(input.quantity);
      const claimed = await adapterOf(input.kind).claim(
        trx,
        deps,
        actor,
        seller,
        input.assetId,
        quantity,
        `listing:${listingId}`,
      );
      if (input.kind === 'branch') {
        const twice = await trx
          .selectFrom('listings')
          .select('id')
          .where('asset_id', '=', input.assetId)
          .where('status', '=', 'open')
          .executeTakeFirst();
        if (twice !== undefined) throw new AppError('ASSET_BUSY');
      }
      await trx
        .insertInto('listings')
        .values({
          id: listingId,
          world_id: actor.worldId,
          reference: newReference(deps.random),
          seller_kind: seller.kind,
          seller_id: seller.id,
          seller_name: await partyName(trx, seller),
          asset_kind: input.kind,
          asset_id: input.assetId,
          good_id: claimed.goodId,
          title: claimed.title,
          detail: input.detail,
          quantity,
          left_units: quantity,
          unit_minor: BigInt(input.unitMinor),
          currency: claimed.currency,
          city_id: claimed.cityId,
          negotiable: input.negotiable,
          created_at: deps.clock.now(),
        })
        .execute();
      await emit(
        trx,
        deps,
        actor.worldId,
        await eventsFor(trx, [
          { party: seller, types: ['market', 'company'] },
          { party: character(actor.characterId), types: ['market', 'property'] },
        ]),
      );
      return { id: listingId };
    },
  );
  return oneListing(deps.db, actor, id);
}

/** الطرف الذي يتصرف باسمه اللاعب: نفسه أو شركة له صلاحية عليها. */
export async function partyFor(
  db: DbOrTrx,
  actor: PlayerActor,
  companyId: string | undefined,
  need: 'view' | 'money' = 'money',
): Promise<PartyRef> {
  if (companyId === undefined) return character(actor.characterId);
  const { company } = await access(db, actor, companyId, need);
  requireLive(company);
  return firm(companyId);
}

/** يقفل العرض ويرجع الباقي منه لصاحبه، ويفك حجوزات المساومين. */
export async function withdraw(trx: Trx, deps: Deps, row: ListingRow): Promise<void> {
  const now = deps.clock.now();
  const seller: PartyRef = { kind: row.seller_kind, id: row.seller_id };
  if (row.left_units > 0n) {
    await adapterOf(row.asset_kind).release(trx, deps, row.asset_id, row.left_units, seller);
  }
  await trx
    .updateTable('listings')
    .set({ status: 'cancelled', closed_at: now })
    .where('id', '=', row.id)
    .execute();
  await dropOffers(trx, deps, row, 'rejected', 'انسحب البائع');
}

async function dropOffers(
  trx: Trx,
  deps: Deps,
  row: Pick<ListingRow, 'id' | 'world_id' | 'title'>,
  status: 'rejected' | 'expired',
  reason: string,
): Promise<void> {
  const offers = await trx
    .selectFrom('listing_offers')
    .selectAll()
    .where('listing_id', '=', row.id)
    .where('status', '=', 'open')
    .orderBy('id')
    .forUpdate()
    .execute();
  for (const offer of offers) await closeOffer(trx, deps, offer, status, `${row.title}: ${reason}`);
}

async function closeOffer(
  trx: Trx,
  deps: Deps,
  offer: OfferRow,
  status: 'rejected' | 'expired' | 'cancelled',
  subject: string,
): Promise<void> {
  if (offer.hold_id !== null) await closeHold(trx, deps, offer.hold_id, 'released');
  await trx
    .updateTable('listing_offers')
    .set({ status, closed_at: deps.clock.now() })
    .where('id', '=', offer.id)
    .execute();
  if (status !== 'cancelled') {
    await notify(trx, deps, {
      worldId: offer.world_id,
      characterId: offer.actor_id,
      eventKey: `offer:${offer.id}:${status}`,
      kind: 'offer_rejected',
      subject,
      link: { type: 'module', id: 'city_market' },
    });
  }
  await emit(
    trx,
    deps,
    offer.world_id,
    await eventsFor(trx, [
      { party: { kind: offer.buyer_kind, id: offer.buyer_id }, types: ['balance', 'market'] },
      { party: character(offer.actor_id), types: ['balance', 'market', 'notification'] },
    ]),
  );
}

export async function cancelListing(deps: Deps, actor: PlayerActor, id: string): Promise<void> {
  await transact(deps, async (trx) => {
    const row = await lockListing(trx, actor.worldId, id);
    await sellerOnly(trx, actor, row);
    if (row.status !== 'open') throw new AppError('STAGE_PASSED');
    await withdraw(trx, deps, row);
    await emit(
      trx,
      deps,
      actor.worldId,
      await eventsFor(trx, [
        { party: { kind: row.seller_kind, id: row.seller_id }, types: ['market', 'company'] },
        { party: character(actor.characterId), types: ['market', 'property'] },
      ]),
    );
  });
}

const lockListing = async (trx: Trx, worldId: string, id: string): Promise<ListingRow> =>
  found(
    await trx
      .selectFrom('listings')
      .selectAll()
      .where('id', '=', id)
      .where('world_id', '=', worldId)
      .forUpdate()
      .executeTakeFirst(),
  );

async function sellerOnly(trx: Trx, actor: PlayerActor, row: ListingRow): Promise<void> {
  if (row.seller_kind === 'character') {
    if (row.seller_id !== actor.characterId) throw new AppError('NOT_FOUND');
  } else {
    await access(trx, actor, row.seller_id, row.asset_kind === 'stock' ? 'manage' : 'money');
  }
}

/* ---------- الصفقة ---------- */

interface Deal {
  readonly buyer: PartyRef;
  readonly branchId: string | null;
  readonly quantity: bigint;
  readonly unitMinor: bigint;
  readonly offerId: string | null;
}

/** ينقل المال والأصل ويحدث العرض في معاملة واحدة. العرض مقفل من المستدعي. */
export async function completeTrade(
  trx: Trx,
  deps: Deps,
  row: ListingRow,
  deal: Deal,
): Promise<{ receivedMinor: bigint }> {
  const now = deps.clock.now();
  const seller: PartyRef = { kind: row.seller_kind, id: row.seller_id };
  const total = deal.unitMinor * deal.quantity;
  const { value: policy } = await setting(trx, 'market.policy', now);
  const fee = (total * BigInt(policy.feeBps)) / 10_000n;
  const tradeId = newId(deps);
  const kinds = {
    belonging: ['market_purchase', 'market_sale'],
    stock:
      deal.buyer.kind === 'company'
        ? ['inventory_order', 'inventory_sale']
        : ['market_purchase', 'inventory_sale'],
    property: ['property_purchase', 'property_sale'],
    shares: ['company_capital', 'company_payout'],
    branch: ['company_capital', 'company_payout'],
    vehicle: ['vehicle_purchase', 'vehicle_sale'],
  } as const;
  const [fromKind, toKind] = kinds[row.asset_kind] as readonly [EntryKind, EntryKind];
  const subject =
    row.asset_kind === 'belonging' || row.asset_kind === 'stock'
      ? `${row.title} × ${deal.quantity.toLocaleString('en-US')}`
      : row.title;
  const moved = await settle(trx, deps, {
    worldId: row.world_id,
    kind: 'trade',
    dedupeKey: `trade:${tradeId}`,
    currency: row.currency,
    from: deal.buyer,
    to: seller,
    amountMinor: total,
    fromKind,
    toKind,
    subject,
    fees: [
      {
        amountMinor: fee,
        payer: 'to',
        to: 'fees',
        entryKind: 'operating_cost',
        subject: 'رسوم السوق',
      },
    ],
  });
  await adapterOf(row.asset_kind).deliver(trx, deps, {
    worldId: row.world_id,
    assetKind: row.asset_kind,
    assetId: row.asset_id,
    seller,
    buyer: deal.buyer,
    branchId: deal.branchId,
    quantity: deal.quantity,
    priceMinor: total,
    currency: row.currency,
    lock: `listing:${row.id}`,
  });
  await trx
    .insertInto('trades')
    .values({
      id: tradeId,
      world_id: row.world_id,
      listing_id: row.id,
      offer_id: deal.offerId,
      buyer_kind: deal.buyer.kind,
      buyer_id: deal.buyer.id,
      quantity: deal.quantity,
      unit_minor: deal.unitMinor,
      total_minor: total,
      fee_minor: fee,
      transaction_id: moved.transactionId,
      created_at: now,
    })
    .execute();
  const left = row.left_units - deal.quantity;
  await trx
    .updateTable('listings')
    .set({ left_units: left, ...(left === 0n ? { status: 'sold' as const, closed_at: now } : {}) })
    .where('id', '=', row.id)
    .execute();
  if (left === 0n) await dropOffers(trx, deps, row, 'rejected', 'انباع');
  const sellers = await eventsFor(trx, [
    { party: seller, types: ['balance', 'market', 'company', 'property', 'notification'] },
  ]);
  for (const { characterId } of sellers) {
    await notify(trx, deps, {
      worldId: row.world_id,
      characterId,
      eventKey: `sold:${tradeId}`,
      kind: 'sold',
      subject,
      amountMinor: total - fee,
      currency: row.currency,
      link: { type: 'module', id: row.asset_kind === 'property' ? 'real_estate' : 'city_market' },
    });
  }
  const buyers = await eventsFor(trx, [
    { party: deal.buyer, types: ['balance', 'market', 'company', 'property'] },
  ]);
  await emit(trx, deps, row.world_id, merge([...sellers, ...buyers]));
  return { receivedMinor: total - fee };
}

const merge = (batches: Awaited<ReturnType<typeof eventsFor>>) => {
  const all = new Map<string, Set<(typeof batches)[number]['types'][number]>>();
  for (const { characterId, types } of batches) {
    const known = all.get(characterId) ?? new Set();
    for (const type of types) known.add(type);
    all.set(characterId, known);
  }
  return [...all].map(([characterId, types]) => ({ characterId, types: [...types] }));
};

/** يتحقق أن المشتري يصلح لهذا الأصل، ويحدد فرع الاستلام. */
async function buyerFor(
  trx: Trx,
  actor: PlayerActor,
  row: ListingRow,
  input: { companyId?: string | undefined; branchId?: string | undefined },
): Promise<{ buyer: PartyRef; branchId: string | null }> {
  const buyer = await partyFor(trx, actor, input.companyId);
  if (buyer.kind === row.seller_kind && buyer.id === row.seller_id)
    throw new AppError('OWN_LISTING');
  const goods = row.asset_kind === 'stock' || row.asset_kind === 'belonging';
  if (buyer.kind === 'character') {
    if (row.asset_kind === 'branch') throw new AppError('NOT_SUITABLE');
    if (row.good_id !== null) personalOnly(buyer, row.good_id);
    return { buyer, branchId: null };
  }
  if (!goods) return { buyer, branchId: null };
  if (input.branchId === undefined) throw new AppError('VALIDATION', { field: 'branchId' });
  const branch = await branchById(trx, actor.worldId, input.branchId);
  if (branch.company_id !== buyer.id || branch.status === 'closed')
    throw new AppError('NOT_SUITABLE');
  return { buyer, branchId: branch.id };
}

export async function buyListing(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: {
    quantity: number;
    unitMinor: string;
    companyId?: string | undefined;
    branchId?: string | undefined;
  },
): Promise<ListingDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'listing.buy',
      key,
      request: { id, input },
    },
    async (trx) => {
      const row = await lockListing(trx, actor.worldId, id);
      const quantity = BigInt(input.quantity);
      if (row.status !== 'open' || row.left_units < quantity) {
        throw new AppError('SOLD_OUT', { left: row.left_units.toString() });
      }
      if (row.unit_minor.toString() !== input.unitMinor) {
        throw new AppError('PRICE_CHANGED', { unitMinor: row.unit_minor.toString() });
      }
      const target = await buyerFor(trx, actor, row, input);
      await completeTrade(trx, deps, row, {
        ...target,
        quantity,
        unitMinor: row.unit_minor,
        offerId: null,
      });
      return {};
    },
  );
  return oneListing(deps.db, actor, id);
}

/* ---------- المساومة ---------- */

export async function makeOffer(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: {
    quantity: number;
    unitMinor: string;
    companyId?: string | undefined;
    branchId?: string | undefined;
  },
): Promise<OfferDto> {
  const { offerId } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'listing.offer',
      key,
      request: { id, input },
    },
    async (trx) => {
      const row = await lockListing(trx, actor.worldId, id);
      const quantity = BigInt(input.quantity);
      if (row.status !== 'open' || row.left_units < quantity) {
        throw new AppError('SOLD_OUT', { left: row.left_units.toString() });
      }
      if (!row.negotiable) throw new AppError('NOT_ELIGIBLE');
      const { buyer, branchId } = await buyerFor(trx, actor, row, input);
      const waiting = await trx
        .selectFrom('listing_offers')
        .select('id')
        .where('listing_id', '=', id)
        .where('buyer_kind', '=', buyer.kind)
        .where('buyer_id', '=', buyer.id)
        .where('status', '=', 'open')
        .executeTakeFirst();
      if (waiting !== undefined) throw new AppError('APPLIED_BEFORE');
      const now = deps.clock.now();
      const { value: policy } = await setting(trx, 'market.policy', now);
      const expiresAt = new Date(now.getTime() + policy.offerHours * 3_600_000);
      const account = await accountOf(trx, actor.worldId, buyer, row.currency);
      const newOfferId = newId(deps);
      const unit = BigInt(input.unitMinor);
      const holdId = await placeHold(trx, deps, {
        worldId: actor.worldId,
        accountId: account.ledgerId,
        amountMinor: unit * quantity,
        reason: 'offer',
        sourceKey: `offer:${newOfferId}`,
        expiresAt,
      });
      const buyerName = await partyName(trx, buyer);
      await trx
        .insertInto('listing_offers')
        .values({
          id: newOfferId,
          world_id: actor.worldId,
          listing_id: id,
          buyer_kind: buyer.kind,
          buyer_id: buyer.id,
          buyer_name: buyerName,
          actor_id: actor.characterId,
          branch_id: branchId,
          quantity,
          unit_minor: unit,
          hold_id: holdId,
          expires_at: expiresAt,
          created_at: now,
        })
        .execute();
      const sellers = await eventsFor(trx, [
        {
          party: { kind: row.seller_kind, id: row.seller_id },
          types: ['market', 'notification'],
        },
      ]);
      for (const { characterId } of sellers) {
        await notify(trx, deps, {
          worldId: actor.worldId,
          characterId,
          eventKey: `offer-in:${newOfferId}`,
          kind: 'offer_in',
          subject: `${buyerName}: ${row.title}`,
          amountMinor: unit * quantity,
          currency: row.currency,
          link: { type: 'module', id: 'city_market', ref: 'trading' },
        });
      }
      const buyers = await eventsFor(trx, [
        { party: buyer, types: ['balance', 'market', 'company'] },
        { party: character(actor.characterId), types: ['balance', 'market'] },
      ]);
      await emit(trx, deps, actor.worldId, merge([...sellers, ...buyers]));
      return { offerId: newOfferId };
    },
  );
  return oneOffer(deps, actor, offerId);
}

async function oneOffer(deps: Deps, actor: PlayerActor, id: string): Promise<OfferDto> {
  const row = found(
    await deps.db
      .selectFrom('listing_offers')
      .selectAll()
      .where('id', '=', id)
      .where('world_id', '=', actor.worldId)
      .executeTakeFirst(),
  );
  return offerDto(row, await oneListing(deps.db, actor, row.listing_id), actor);
}

export async function answerOffer(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  accept: boolean,
): Promise<OfferDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'listing.answer',
      key,
      request: { id, accept },
    },
    async (trx) => {
      const { listing_id: listingId } = found(
        await trx
          .selectFrom('listing_offers')
          .select('listing_id')
          .where('id', '=', id)
          .where('world_id', '=', actor.worldId)
          .executeTakeFirst(),
      );
      const row = await lockListing(trx, actor.worldId, listingId);
      await sellerOnly(trx, actor, row);
      const offer = await trx
        .selectFrom('listing_offers')
        .selectAll()
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (offer.status !== 'open' || row.status !== 'open') throw new AppError('STAGE_PASSED');
      if (!accept) {
        await closeOffer(trx, deps, offer, 'rejected', row.title);
        await emit(trx, deps, actor.worldId, [
          { characterId: actor.characterId, types: ['market'] },
        ]);
        return {};
      }
      if (row.left_units < offer.quantity) {
        throw new AppError('SOLD_OUT', { left: row.left_units.toString() });
      }
      const now = deps.clock.now();
      if (offer.hold_id !== null) await closeHold(trx, deps, offer.hold_id, 'captured');
      await trx
        .updateTable('listing_offers')
        .set({ status: 'accepted', closed_at: now })
        .where('id', '=', id)
        .execute();
      await notify(trx, deps, {
        worldId: actor.worldId,
        characterId: offer.actor_id,
        eventKey: `offer:${id}:accepted`,
        kind: 'offer_accepted',
        subject: row.title,
        amountMinor: offer.unit_minor * offer.quantity,
        currency: row.currency,
        link: { type: 'module', id: 'city_market' },
      });
      await completeTrade(trx, deps, row, {
        buyer: { kind: offer.buyer_kind, id: offer.buyer_id },
        branchId: offer.branch_id,
        quantity: offer.quantity,
        unitMinor: offer.unit_minor,
        offerId: id,
      });
      return {};
    },
  );
  return oneOffer(deps, actor, id);
}

export async function cancelOffer(deps: Deps, actor: PlayerActor, id: string): Promise<void> {
  await transact(deps, async (trx) => {
    const offer = found(
      await trx
        .selectFrom('listing_offers')
        .selectAll()
        .where('id', '=', id)
        .where('actor_id', '=', actor.characterId)
        .forUpdate()
        .executeTakeFirst(),
    );
    if (offer.status !== 'open') throw new AppError('STAGE_PASSED');
    await closeOffer(trx, deps, offer, 'cancelled', '');
  });
}

/** يسحب كل عروض السعر المفتوحة للاعب ويفك حجوزاتها. */
export async function withdrawOffers(trx: Trx, deps: Deps, characterId: string): Promise<void> {
  const offers = await trx
    .selectFrom('listing_offers')
    .selectAll()
    .where('actor_id', '=', characterId)
    .where('status', '=', 'open')
    .orderBy('id')
    .forUpdate()
    .execute();
  for (const offer of offers) await closeOffer(trx, deps, offer, 'cancelled', '');
}

const BATCH = 50;

export async function expireOffers(trx: Trx, deps: Deps): Promise<boolean> {
  const rows = await trx
    .selectFrom('listing_offers')
    .selectAll()
    .where('status', '=', 'open')
    .where('expires_at', '<=', deps.clock.now())
    .orderBy('expires_at')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const offer of rows) {
    const { title } = await trx
      .selectFrom('listings')
      .select('title')
      .where('id', '=', offer.listing_id)
      .executeTakeFirstOrThrow();
    await closeOffer(trx, deps, offer, 'expired', `${title}: انتهت مدة عرضك`);
  }
  return rows.length === BATCH;
}
