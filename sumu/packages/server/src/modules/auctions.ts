/**
 * المزادات (القسم 22): حجز أعلى مزايدة، وفك السابقة في اللحظة نفسها، وإغلاق مرة واحدة.
 *
 * الوقت من الخادم، والمتساويتان يفصل بينهما ترتيب القبول لأن الثانية لازم تزيد. الأصل مقفل من
 * طرحه حتى نقله أو إرجاعه. كل المزايدات على صف المزاد المقفل، فلا يسبق إغلاقٌ مزايدةً مقبولة.
 */
import type { AuctionDetailsDto, AuctionDto } from '@sumu/contracts';
import {
  type AuctionPolicy,
  civilAt,
  dealerMinor,
  DISTRICTS,
  formatMinor,
  goodOf,
  GOODS,
  instantOf,
  RIYADH,
  shopPriceMinor,
  toRiyals,
  VEHICLE_CLASSES,
  VEHICLES,
} from '@sumu/economy';
import type { Selectable } from 'kysely';
import type { DB } from '../db/schema.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId, newReference, randomInt } from '../util/ids.ts';
import { addBelongings } from './belongings.ts';
import { access, controls } from './companies.ts';
import { emit, notify } from './events.ts';
import { once } from './idempotency.ts';
import { closeHold, placeHold } from './ledger.ts';
import { adapterOf } from './listings.ts';
import { headline } from './news.ts';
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
import { marketValueOf } from './property-value.ts';
import { setting } from './settings.ts';

type AuctionRow = Selectable<DB['auctions']>;
const DAY_MS = 86_400_000;

/** الجمعة 21:00 بتوقيت الرياض القادمة، وهي نهاية المزاد العالمي. */
export function nextWeekly(now: Date): Date {
  const today = civilAt(now, RIYADH);
  const at = instantOf({ ...today, hour: 21, minute: 0, second: 0 }, RIYADH);
  const weekday = new Date(Date.UTC(today.year, today.month - 1, today.day)).getUTCDay();
  const ahead = (5 - weekday + 7) % 7;
  const target = new Date(at.getTime() + ahead * DAY_MS);
  return target > now ? target : new Date(target.getTime() + 7 * DAY_MS);
}

/** أقل زيادة: نسبة من سعر البداية مقربة لوحدة عملة كاملة. */
const stepOf = (startMinor: bigint, policy: AuctionPolicy): bigint => {
  const raw = (startMinor * BigInt(policy.incrementBps)) / 10_000n;
  return raw <= 100n ? 100n : ((raw + 99n) / 100n) * 100n;
};
const nextOf = (row: AuctionRow) =>
  row.top_minor === null ? row.start_minor : row.top_minor + row.increment_minor;
const winFee = (row: Pick<AuctionRow, 'fee_bps'>, amount: bigint) =>
  (amount * BigInt(row.fee_bps)) / 10_000n;

/* ---------- العرض ---------- */

async function toDtos(
  db: DbOrTrx,
  actor: PlayerActor,
  rows: readonly AuctionRow[],
): Promise<AuctionDto[]> {
  if (rows.length === 0) return [];
  const mine = await db
    .selectFrom('auction_bids')
    .select((eb) => ['auction_id', eb.fn.max<bigint>('amount_minor').as('best')])
    .where('bidder_id', '=', actor.characterId)
    .where(
      'auction_id',
      'in',
      rows.map((row) => row.id),
    )
    .groupBy('auction_id')
    .execute();
  const best = new Map(mine.map((row) => [row.auction_id, row.best]));
  return rows.map((row) => ({
    id: row.id,
    reference: row.reference,
    kind: row.asset_kind,
    assetId: row.asset_id,
    goodId: row.good_id,
    title: row.title,
    detail: row.detail,
    seller: row.seller_name,
    mine: row.seller_kind === 'character' && row.seller_id === actor.characterId,
    weekly: row.weekly,
    currency: row.currency,
    startMinor: row.start_minor.toString(),
    incrementMinor: row.increment_minor.toString(),
    feeBps: row.fee_bps,
    topMinor: row.top_minor?.toString() ?? null,
    nextMinor: nextOf(row).toString(),
    reserveMet: row.top_minor !== null && row.top_minor >= row.reserve_minor,
    bids: row.bids,
    myBidMinor: best.get(row.id)?.toString() ?? null,
    leading: row.top_bidder === actor.characterId,
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    status: row.status,
  }));
}

export async function auctions(deps: Deps, actor: PlayerActor) {
  const { db } = deps;
  const now = deps.clock.now();
  const base = () => db.selectFrom('auctions').selectAll().where('world_id', '=', actor.worldId);
  const [open, mine, closed] = await Promise.all([
    base().where('status', '=', 'open').orderBy('ends_at').limit(80).execute(),
    base()
      .where((eb) =>
        eb.or([
          eb.and([eb('seller_kind', '=', 'character'), eb('seller_id', '=', actor.characterId)]),
          eb.exists(
            eb
              .selectFrom('auction_bids as b')
              .select('b.id')
              .whereRef('b.auction_id', '=', 'auctions.id')
              .where('b.bidder_id', '=', actor.characterId),
          ),
        ]),
      )
      .orderBy('created_at', 'desc')
      .limit(40)
      .execute(),
    base()
      .where('status', 'in', ['sold', 'unsold'])
      .orderBy('closed_at', 'desc')
      .limit(20)
      .execute(),
  ]);
  return {
    serverTime: now.toISOString(),
    weeklyAt: nextWeekly(now).toISOString(),
    open: await toDtos(db, actor, open),
    mine: await toDtos(db, actor, mine),
    closed: await toDtos(db, actor, closed),
  };
}

const auctionRow = async (db: DbOrTrx, actor: PlayerActor, id: string) =>
  found(
    await db
      .selectFrom('auctions')
      .selectAll()
      .where('id', '=', id)
      .where('world_id', '=', actor.worldId)
      .executeTakeFirst(),
  );

const auctionDto = async (deps: Deps, actor: PlayerActor, id: string): Promise<AuctionDto> =>
  found((await toDtos(deps.db, actor, [await auctionRow(deps.db, actor, id)]))[0]);

export async function auction(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<AuctionDetailsDto> {
  const [dto, log] = await Promise.all([
    auctionDto(deps, actor, id),
    deps.db
      .selectFrom('auction_bids as b')
      .innerJoin('characters as c', 'c.id', 'b.bidder_id')
      .select(['b.amount_minor', 'b.created_at', 'b.bidder_id', 'c.display_name'])
      .where('b.auction_id', '=', id)
      .orderBy('b.seq', 'desc')
      .limit(50)
      .execute(),
  ]);
  return {
    ...dto,
    log: log.map((row) => ({
      bidder: row.display_name,
      mine: row.bidder_id === actor.characterId,
      amountMinor: row.amount_minor.toString(),
      at: row.created_at.toISOString(),
    })),
  };
}

/* ---------- الطرح ---------- */

/** البائع هو صاحب الأصل نفسه: اللاعب، أو شركة له صلاحية مالها. */
async function sellerOf(
  trx: Trx,
  actor: PlayerActor,
  kind: AuctionRow['asset_kind'],
  assetId: string,
): Promise<PartyRef> {
  if (kind !== 'property') return character(actor.characterId);
  const row = await lockProperty(trx, assetId);
  if (row.owner_kind !== 'company' || row.owner_id === null) return character(actor.characterId);
  await access(trx, actor, row.owner_id, 'money');
  return firm(row.owner_id);
}

export async function createAuction(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: {
    kind: AuctionRow['asset_kind'];
    assetId: string;
    startMinor: string;
    reserveMinor: string;
    /** null = المزاد العالمي يوم الجمعة. */
    hours: number | null;
  },
): Promise<AuctionDto> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'auction.create',
      key,
      request: input,
    },
    async (trx) => {
      const now = deps.clock.now();
      const { value: policy } = await setting(trx, 'auction.policy', now);
      const auctionId = newId(deps);
      const seller = await sellerOf(trx, actor, input.kind, input.assetId);
      const claimed = await adapterOf(input.kind).claim(
        trx,
        deps,
        actor,
        seller,
        input.assetId,
        1n,
        `auction:${auctionId}`,
      );
      const start = BigInt(input.startMinor);
      const ends =
        input.hours === null ? nextWeekly(now) : new Date(now.getTime() + input.hours * 3_600_000);
      await trx
        .insertInto('auctions')
        .values({
          id: auctionId,
          world_id: actor.worldId,
          reference: newReference(deps.random),
          seller_kind: seller.kind,
          seller_id: seller.id,
          seller_name: await partyName(trx, seller),
          asset_kind: input.kind,
          asset_id: input.assetId,
          good_id: claimed.goodId,
          title: claimed.title,
          currency: claimed.currency,
          start_minor: start,
          reserve_minor: BigInt(input.reserveMinor),
          increment_minor: stepOf(start, policy),
          fee_bps: policy.feeBps,
          starts_at: now,
          ends_at: ends,
          weekly: input.hours === null,
          created_at: now,
        })
        .execute();
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['auction', 'property', 'market'] },
      ]);
      return { id: auctionId };
    },
  );
  return auctionDto(deps, actor, id);
}

const lockAuction = async (trx: Trx, worldId: string, id: string): Promise<AuctionRow> =>
  found(
    await trx
      .selectFrom('auctions')
      .selectAll()
      .where('id', '=', id)
      .where('world_id', '=', worldId)
      .forUpdate()
      .executeTakeFirst(),
  );

/** المزاد يُسحب ما دام ما فيه مزايدة. بعد أول مزايدة ما له إلا نهايته. */
export async function cancelAuction(deps: Deps, actor: PlayerActor, id: string): Promise<void> {
  await transact(deps, async (trx) => {
    const row = await lockAuction(trx, actor.worldId, id);
    const seller = sellerRef(row);
    if (seller === null) throw new AppError('NOT_FOUND');
    if (seller.kind === 'company') await access(trx, actor, seller.id, 'money');
    else if (seller.id !== actor.characterId) throw new AppError('NOT_FOUND');
    if (row.status !== 'open' || row.bids > 0) throw new AppError('STAGE_PASSED');
    await adapterOf(row.asset_kind).release(trx, deps, found(row.asset_id), 1n, seller);
    await trx
      .updateTable('auctions')
      .set({ status: 'cancelled', closed_at: deps.clock.now() })
      .where('id', '=', id)
      .execute();
    await emit(trx, deps, actor.worldId, [
      { characterId: actor.characterId, types: ['auction', 'property', 'market'] },
    ]);
  });
}

const sellerRef = (row: AuctionRow): PartyRef | null =>
  row.seller_kind === 'system' || row.seller_id === null
    ? null
    : { kind: row.seller_kind, id: row.seller_id };

/* ---------- المزايدة ---------- */

export async function bid(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  amountMinor: string,
): Promise<AuctionDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'auction.bid',
      key,
      request: { id, amountMinor },
    },
    async (trx) => {
      const row = await lockAuction(trx, actor.worldId, id);
      const now = deps.clock.now();
      if (row.status !== 'open' || row.ends_at <= now) throw new AppError('AUCTION_CLOSED');
      const seller = sellerRef(row);
      if (
        seller !== null &&
        (seller.kind === 'character'
          ? seller.id === actor.characterId
          : await controls(trx, actor.characterId, seller.id))
      ) {
        throw new AppError('OWN_LISTING');
      }
      const amount = BigInt(amountMinor);
      const next = nextOf(row);
      if (amount < next) throw new AppError('BID_TOO_LOW', { nextMinor: next.toString() });
      const { value: policy } = await setting(trx, 'auction.policy', now);

      // الأعلى السابق يرجع له مبلغه قبل حجز الجديد، حتى لو كان هو نفسه يرفع مزايدته.
      const previous = await trx
        .selectFrom('auction_bids')
        .selectAll()
        .where('auction_id', '=', id)
        .where('status', '=', 'top')
        .executeTakeFirst();
      if (previous !== undefined) {
        if (previous.hold_id !== null) await closeHold(trx, deps, previous.hold_id, 'released');
        await trx
          .updateTable('auction_bids')
          .set({ status: 'outbid', hold_id: null })
          .where('id', '=', previous.id)
          .execute();
      }
      const extended = new Date(now.getTime() + policy.extendSeconds * 1_000);
      const ends = row.ends_at < extended ? extended : row.ends_at;
      const account = await accountOf(
        trx,
        actor.worldId,
        character(actor.characterId),
        row.currency,
      );
      const bidId = newId(deps);
      const holdId = await placeHold(trx, deps, {
        worldId: actor.worldId,
        accountId: account.ledgerId,
        amountMinor: amount + winFee(row, amount),
        reason: 'auction',
        sourceKey: `bid:${bidId}`,
        expiresAt: new Date(ends.getTime() + 7 * DAY_MS),
      });
      await trx
        .insertInto('auction_bids')
        .values({
          id: bidId,
          world_id: actor.worldId,
          auction_id: id,
          bidder_id: actor.characterId,
          amount_minor: amount,
          hold_id: holdId,
          status: 'top',
          created_at: now,
        })
        .execute();
      await trx
        .updateTable('auctions')
        .set({
          top_minor: amount,
          top_bidder: actor.characterId,
          bids: row.bids + 1,
          ends_at: ends,
        })
        .where('id', '=', id)
        .execute();
      const beaten =
        previous !== undefined && previous.bidder_id !== actor.characterId ? previous : undefined;
      if (beaten !== undefined) {
        await notify(trx, deps, {
          worldId: actor.worldId,
          characterId: beaten.bidder_id,
          eventKey: `outbid:${beaten.id}`,
          kind: 'outbid',
          subject: row.title,
          amountMinor: amount,
          currency: row.currency,
          link: { type: 'module', id: 'auctions', ref: id },
        });
      }
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['balance', 'auction'] },
        ...(beaten === undefined
          ? []
          : [
              {
                characterId: beaten.bidder_id,
                types: ['balance', 'auction', 'notification'] as const,
              },
            ]),
        ...(row.seller_kind === 'character' && row.seller_id !== null
          ? [{ characterId: row.seller_id, types: ['auction'] as const }]
          : []),
      ]);
      return {};
    },
  );
  return auctionDto(deps, actor, id);
}

/** لاعب حذف حسابه: أعلى مزايدة له تنلغي ويرجع المزاد لسعر بدايته، ومزاداته بلا مزايدات تنسحب. */
export async function withdrawBids(trx: Trx, deps: Deps, characterId: string): Promise<void> {
  const rows = await trx
    .selectFrom('auctions')
    .selectAll()
    .where('status', '=', 'open')
    .where((eb) =>
      eb.or([
        eb('top_bidder', '=', characterId),
        eb.and([eb('seller_kind', '=', 'character'), eb('seller_id', '=', characterId)]),
      ]),
    )
    .orderBy('id')
    .forUpdate()
    .execute();
  for (const row of rows) {
    if (row.top_bidder === characterId) {
      const top = await trx
        .updateTable('auction_bids')
        .set({ status: 'released' })
        .where('auction_id', '=', row.id)
        .where('status', '=', 'top')
        .returning('hold_id')
        .executeTakeFirst();
      const holdId = top?.hold_id ?? null;
      if (holdId !== null) await closeHold(trx, deps, holdId, 'released');
      await trx
        .updateTable('auctions')
        .set({ top_minor: null, top_bidder: null })
        .where('id', '=', row.id)
        .execute();
    } else if (row.bids === 0) {
      await adapterOf(row.asset_kind).release(trx, deps, found(row.asset_id), 1n, {
        kind: 'character',
        id: characterId,
      });
      await trx
        .updateTable('auctions')
        .set({ status: 'cancelled', closed_at: deps.clock.now() })
        .where('id', '=', row.id)
        .execute();
    }
  }
}

/* ---------- الإغلاق ---------- */

const BATCH = 20;

export async function closeAuctions(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const rows = await trx
    .selectFrom('auctions')
    .selectAll()
    .where('status', '=', 'open')
    .where('ends_at', '<=', now)
    .orderBy('ends_at')
    .orderBy('id')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of rows) await close(trx, deps, row, now);
  return rows.length === BATCH;
}

/** أقل مبلغ بالهلل يستاهل خبر: 50 ألف ريال. */
const NEWSWORTHY = 5_000_000n;

async function close(trx: Trx, deps: Deps, row: AuctionRow, now: Date): Promise<void> {
  const seller = sellerRef(row);
  const top = await trx
    .selectFrom('auction_bids')
    .selectAll()
    .where('auction_id', '=', row.id)
    .where('status', '=', 'top')
    .executeTakeFirst();
  const link = { type: 'module' as const, id: 'auctions' as const, ref: row.id };
  const won = top !== undefined && top.amount_minor >= row.reserve_minor;
  if (top !== undefined) {
    invariant(top.hold_id !== null, 'the top bid has no hold');
    await closeHold(trx, deps, top.hold_id, won ? 'captured' : 'released');
    await trx
      .updateTable('auction_bids')
      .set({ status: won ? 'won' : 'released', hold_id: null })
      .where('id', '=', top.id)
      .execute();
  }
  await trx
    .updateTable('auctions')
    .set({ status: won ? 'sold' : 'unsold', closed_at: now })
    .where('id', '=', row.id)
    .execute();
  if (won) {
    const buyer = character(top.bidder_id);
    await settle(trx, deps, {
      worldId: row.world_id,
      kind: 'auction',
      dedupeKey: `auction:${row.id}`,
      currency: row.currency,
      from: buyer,
      to: seller ?? { system: 'market' },
      amountMinor: top.amount_minor,
      fromKind: 'auction_purchase',
      toKind: 'auction_sale',
      subject: row.title,
      fees: [
        {
          amountMinor: winFee(row, top.amount_minor),
          payer: 'from',
          to: 'fees',
          entryKind: 'auction_fee',
          subject: 'رسوم المزاد',
        },
      ],
    });
    await handOver(trx, deps, row, seller, buyer, top.amount_minor);
    await notify(trx, deps, {
      worldId: row.world_id,
      characterId: top.bidder_id,
      eventKey: `auction-won:${row.id}`,
      kind: 'auction_won',
      subject: row.title,
      amountMinor: top.amount_minor,
      currency: row.currency,
      link,
    });
    // الصفقات الكبيرة خبر، بدون اسم المشتري.
    if (toRiyals(top.amount_minor, row.currency, now) >= NEWSWORTHY) {
      await headline(trx, deps, {
        worldId: row.world_id,
        topic: 'auction',
        title: `انباع بالمزاد: ${row.title}`,
        body: `رسا على ${formatMinor(top.amount_minor, row.currency)}.`,
        link,
        sourceKey: `auction:${row.id}`,
        at: now,
      });
    }
  } else if (seller !== null) {
    await adapterOf(row.asset_kind).release(trx, deps, found(row.asset_id), 1n, seller);
  } else if (row.asset_kind === 'property' && row.asset_id !== null) {
    await trx
      .updateTable('properties')
      .set({ locked_by: null, updated_at: now })
      .where('id', '=', row.asset_id)
      .execute();
  }
  const sellers =
    seller === null
      ? []
      : await eventsFor(trx, [
          { party: seller, types: ['balance', 'auction', 'property', 'market', 'notification'] },
        ]);
  for (const { characterId } of sellers) {
    await notify(trx, deps, {
      worldId: row.world_id,
      characterId,
      eventKey: `auction-closed:${row.id}`,
      kind: won ? 'auction_sold' : 'auction_unsold',
      subject: row.title,
      ...(won ? { amountMinor: top.amount_minor, currency: row.currency } : {}),
      link,
    });
  }
  await emit(trx, deps, row.world_id, [
    ...sellers,
    ...(top === undefined
      ? []
      : [
          {
            characterId: top.bidder_id,
            types: ['balance', 'auction', 'property', 'market', 'garage', 'notification'] as const,
          },
        ]),
  ]);
}

async function handOver(
  trx: Trx,
  deps: Deps,
  row: AuctionRow,
  seller: PartyRef | null,
  buyer: PartyRef,
  priceMinor: bigint,
): Promise<void> {
  if (seller !== null) {
    await adapterOf(row.asset_kind).deliver(trx, deps, {
      worldId: row.world_id,
      assetKind: row.asset_kind,
      assetId: found(row.asset_id),
      seller,
      buyer,
      branchId: null,
      quantity: 1n,
      priceMinor,
      currency: row.currency,
      lock: `auction:${row.id}`,
    });
    return;
  }
  const lot = SYSTEM_LOTS[row.asset_kind];
  await lot(trx, deps, row, buyer, priceMinor);
}

type LotDelivery = (
  trx: Trx,
  deps: Deps,
  row: AuctionRow,
  buyer: PartyRef,
  priceMinor: bigint,
) => Promise<void>;

/** تسليم قطع النظام: عقار من سوق المدينة، أو تحفة، أو مركبة تسجلها مرحلتها. */
const SYSTEM_LOTS: Record<AuctionRow['asset_kind'], LotDelivery> = {
  async property(trx, deps, row, buyer, priceMinor) {
    const property = await lockProperty(trx, found(row.asset_id));
    invariant(property.locked_by === `auction:${row.id}`, 'property is not locked by its auction');
    await transferProperty(trx, deps, property, buyer, priceMinor, 'auctioned');
  },
  async belonging(trx, deps, row, buyer, priceMinor) {
    await addBelongings(trx, deps, {
      worldId: row.world_id,
      characterId: buyer.id,
      goodId: found(row.good_id),
      units: 1,
      costMinor: priceMinor,
    });
  },
  vehicle: () => Promise.reject(new AppError('NOT_ELIGIBLE')),
};
export const registerSystemLot = (kind: AuctionRow['asset_kind'], deliver: LotDelivery) => {
  SYSTEM_LOTS[kind] = deliver;
};

/* ---------- المزاد العالمي ---------- */

/** يجهّز قطع الجمعة القادمة مرة واحدة: عقارات وتحف تبدأ من أقل من قيمتها. */
export async function openWeekly(trx: Trx, deps: Deps, worldId: string): Promise<number> {
  const now = deps.clock.now();
  const ends = nextWeekly(now);
  const existing = await trx
    .selectFrom('auctions')
    .select('id')
    .where('world_id', '=', worldId)
    .where('seller_kind', '=', 'system')
    .where('ends_at', '>=', ends)
    .limit(1)
    .executeTakeFirst();
  if (existing !== undefined) return 0;
  const { value: policy } = await setting(trx, 'auction.policy', now);
  const base = {
    world_id: worldId,
    seller_kind: 'system' as const,
    seller_id: null,
    seller_name: 'المزاد العالمي',
    fee_bps: policy.feeBps,
    starts_at: now,
    ends_at: ends,
    weekly: true,
    created_at: now,
  };
  const round = (value: bigint) => (value / 10_000n) * 10_000n;
  let lots = 0;
  const wanted = Math.ceil(policy.weeklyLots / 2);
  const free = await trx
    .selectFrom('properties')
    .selectAll()
    .where('world_id', '=', worldId)
    .where('owner_kind', '=', 'system')
    .where('locked_by', 'is', null)
    .where('currency', '=', 'SAR')
    .where('type', 'in', ['land', 'villa', 'shop', 'building'])
    .orderBy('id')
    .forUpdate()
    .skipLocked()
    .execute();
  for (let i = 0; i < wanted && free.length > 0; i += 1) {
    const [row] = free.splice(randomInt(deps.random, free.length), 1);
    if (row === undefined) break;
    const id = newId(deps);
    const value = marketValueOf(row, now);
    const start = round((value * 60n) / 100n);
    await trx
      .updateTable('properties')
      .set({ locked_by: `auction:${id}` })
      .where('id', '=', row.id)
      .execute();
    await trx
      .insertInto('auctions')
      .values({
        ...base,
        id,
        reference: newReference(deps.random),
        asset_kind: 'property',
        asset_id: row.id,
        title: row.title,
        detail: `${row.area.toLocaleString('en-US')} م² في حي ${DISTRICTS.find((place) => place.id === row.district_id)?.name ?? ''}`,
        currency: row.currency,
        start_minor: start,
        reserve_minor: round((value * 75n) / 100n),
        increment_minor: stepOf(start, policy),
      })
      .execute();
    lots += 1;
  }
  const rides = VEHICLES.filter((item) => item.rarity !== 'common' && item.kind !== 'plane');
  for (let i = 0; i < Math.floor(policy.weeklyLots / 4) && rides.length > 0; i += 1) {
    const [item] = rides.splice(randomInt(deps.random, rides.length), 1);
    if (item === undefined) break;
    const value = dealerMinor(item, 'riyadh', now);
    const start = round((value * 58n) / 100n);
    await trx
      .insertInto('auctions')
      .values({
        ...base,
        id: newId(deps),
        reference: newReference(deps.random),
        asset_kind: 'vehicle',
        asset_id: null,
        good_id: item.id,
        title: item.name,
        detail: `${VEHICLE_CLASSES[item.kind]} جديدة بالرياض`,
        currency: 'SAR',
        start_minor: start,
        reserve_minor: round((value * 72n) / 100n),
        increment_minor: stepOf(start, policy),
      })
      .execute();
    lots += 1;
  }
  const treasures = GOODS.filter((item) => item.category === 'luxury').map((item) => item.id);
  for (let i = lots; i < policy.weeklyLots && treasures.length > 0; i += 1) {
    const [goodId] = treasures.splice(randomInt(deps.random, treasures.length), 1);
    const item = goodId === undefined ? undefined : goodOf(goodId);
    if (item === undefined) break;
    const value = shopPriceMinor(item, 'riyadh', now);
    const start = round((value * 55n) / 100n);
    await trx
      .insertInto('auctions')
      .values({
        ...base,
        id: newId(deps),
        reference: newReference(deps.random),
        asset_kind: 'belonging',
        asset_id: null,
        good_id: item.id,
        title: item.name,
        detail: 'قطعة أصلية بشهادة',
        currency: 'SAR',
        start_minor: start,
        reserve_minor: round((value * 70n) / 100n),
        increment_minor: stepOf(start, policy),
      })
      .execute();
    lots += 1;
  }
  return lots;
}

export async function openWeeklies(trx: Trx, deps: Deps): Promise<void> {
  const worlds = await trx.selectFrom('worlds').select('id').where('kind', '=', 'play').execute();
  for (const world of worlds) await openWeekly(trx, deps, world.id);
}
