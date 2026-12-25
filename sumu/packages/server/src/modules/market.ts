/**
 * سوق المدينة (القسم 20): سعر اليوم الحقيقي، ومتاجر اللاعبين بأسعارها ومخزونها، والمقتنيات.
 *
 * الشراء من متجر لاعب يقفل صف المخزون أول، فآخر حبة لمشترٍ واحد. متاجر النظام مخزونها مفتوح
 * بسعر السوق حتى ما يوقف اللاعب، ولا تنافس الفروع على زبائن المدينة.
 */
import type {
  BelongingDto,
  MarketGoodDetailsDto,
  MarketGoodDto,
  ShipmentDto,
} from '@sumu/contracts';
import {
  dayIndex,
  dayOfIndex,
  districtOf,
  GOOD_CATEGORIES,
  type GoodDef,
  goodOf,
  GOODS,
  localMinor,
  type MarketPolicy,
  shopPriceMinor,
  wholesaleMinor,
} from '@sumu/economy';
import type { DB } from '../db/schema.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId, newReference } from '../util/ids.ts';
import { addBelongings, takeBelongings } from './belongings.ts';
import { book, dayKey } from './books.ts';
import { changeBps, controls, LIVE, tellCompany } from './companies.ts';
import { emit } from './events.ts';
import { registerWealthSource, tally } from './finance.ts';
import { once } from './idempotency.ts';
import { watchedBy } from './listings.ts';
import type { PlayerActor } from './players.ts';
import { setting } from './settings.ts';
import { freeUnits, lockStock, takeStock } from './stock.ts';
import { shipmentById } from './supply.ts';
import { chargeCard, receive } from './wallet.ts';
import { requirePresence } from './whereabouts.ts';

interface Place {
  readonly id: string;
  readonly name: string;
  readonly currency: DB['listings']['currency'];
}

export const placeOfPlayer = (db: DbOrTrx, characterId: string): Promise<Place> =>
  db
    .selectFrom('characters as c')
    .innerJoin('cities', 'cities.id', 'c.city_id')
    .innerJoin('countries', 'countries.code', 'cities.country_code')
    .select(['cities.id', 'cities.name_ar as name', 'countries.currency'])
    .where('c.id', '=', characterId)
    .executeTakeFirstOrThrow();

/** رفوف متاجر اللاعبين المفتوحة في المدينة. */
const shelves = (db: DbOrTrx, worldId: string, cityId: string) =>
  db
    .selectFrom('branch_products as p')
    .innerJoin('branches as b', 'b.id', 'p.branch_id')
    .innerJoin('companies as c', 'c.id', 'b.company_id')
    .innerJoin('stock_items as s', (join) =>
      join.onRef('s.branch_id', '=', 'b.id').onRef('s.good_id', '=', 'p.product_id'),
    )
    .select([
      'p.product_id',
      'p.price_minor',
      'b.id as branch_id',
      'b.district_id',
      'b.reputation',
      'c.id as company_id',
      'c.name',
      'c.logo',
      'c.colour',
    ])
    .select((eb) => eb('s.quantity', '-', eb.ref('s.reserved')).as('left'))
    .where('b.world_id', '=', worldId)
    .where('b.city_id', '=', cityId)
    .where('b.status', '=', 'open')
    .where('c.status', 'in', LIVE)
    .where('p.active', '=', true)
    .whereRef('s.quantity', '>', 's.reserved');

/** البيع الفوري: التحف والذهب قريبة من سعر الجملة لأنها استثمار، والمستعمل من غيرها أقل. */
export function resaleMinor(item: GoodDef, cityId: string, at: Date, policy: MarketPolicy): bigint {
  const price =
    item.category === 'luxury'
      ? (wholesaleMinor(item, cityId, at) * 96n) / 100n
      : (shopPriceMinor(item, cityId, at) * BigInt(policy.resaleBps)) / 10_000n;
  return price > 0n ? price : 1n;
}

const PERSONAL = GOODS.filter((item) => item.personal);

export async function cityMarket(deps: Deps, actor: PlayerActor) {
  const { db } = deps;
  const now = deps.clock.now();
  const place = await placeOfPlayer(db, actor.characterId);
  const [rows, watched] = await Promise.all([
    shelves(db, actor.worldId, place.id).execute(),
    watchedBy(db, actor.characterId, 'good'),
  ]);
  return {
    cityName: place.name,
    currency: place.currency,
    day: dayKey(now),
    goods: PERSONAL.map((item): MarketGoodDto => {
      const stores = rows.filter((row) => row.product_id === item.id);
      const from = stores.reduce<bigint | null>(
        (low, row) => (low === null || row.price_minor < low ? row.price_minor : low),
        null,
      );
      return {
        id: item.id,
        name: item.name,
        unit: item.unit,
        category: item.category,
        priceMinor: shopPriceMinor(item, place.id, now).toString(),
        currency: place.currency,
        changeBps: changeBps(item.id, place.id, now),
        sellers: stores.length,
        fromMinor: from?.toString() ?? null,
        watched: watched.has(item.id),
      };
    }),
  };
}

const personalGood = (id: string): GoodDef => {
  const item = goodOf(id);
  if (item?.personal !== true) throw new AppError('NOT_FOUND');
  return item;
};

const HISTORY_DAYS = 30;

export async function marketGood(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<MarketGoodDetailsDto> {
  const { db } = deps;
  const item = personalGood(id);
  const now = deps.clock.now();
  const place = await placeOfPlayer(db, actor.characterId);
  const [market, rows, owned, policy] = await Promise.all([
    cityMarket(deps, actor),
    shelves(db, actor.worldId, place.id)
      .where('p.product_id', '=', id)
      .orderBy('p.price_minor')
      .limit(30)
      .execute(),
    db
      .selectFrom('belongings')
      .select('quantity')
      .where('character_id', '=', actor.characterId)
      .where('good_id', '=', id)
      .executeTakeFirst(),
    setting(db, 'market.policy', now),
  ]);
  const card = found(market.goods.find((row) => row.id === id));
  const today = dayIndex(now);
  const stores = [];
  for (const row of rows) {
    stores.push({
      branchId: row.branch_id,
      companyId: row.company_id,
      company: row.name,
      logo: row.logo,
      colour: row.colour,
      district: districtOf(row.district_id)?.name ?? '',
      priceMinor: row.price_minor.toString(),
      left: Number(row.left),
      reputation: row.reputation,
      mine: await controls(db, actor.characterId, row.company_id),
    });
  }
  return {
    ...card,
    history: Array.from({ length: HISTORY_DAYS }, (_, index) => {
      const at = dayOfIndex(today - (HISTORY_DAYS - 1 - index));
      const noon = new Date(at.getTime() + 9 * 3_600_000);
      return {
        at: noon.toISOString(),
        priceMinor: shopPriceMinor(item, place.id, noon).toString(),
      };
    }),
    stores,
    owned: owned?.quantity ?? 0,
    resaleMinor: resaleMinor(item, place.id, now, policy.value).toString(),
    deliveryMinor: localMinor(Number(policy.value.deliveryMinor) / 100, place.id).toString(),
    deliveryMinutes: policy.value.deliveryMinutes,
  };
}

export interface PurchaseInput {
  readonly goodId: string;
  readonly quantity: number;
  readonly unitMinor: string;
  /** null = متاجر المدينة بسعر السوق. */
  readonly branchId: string | null;
  readonly delivery: boolean;
  readonly cardId?: string | undefined;
}

export async function buyGood(deps: Deps, actor: PlayerActor, key: string, input: PurchaseInput) {
  const result = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'market.buy',
      key,
      request: input,
    },
    async (trx) => {
      const item = personalGood(input.goodId);
      const now = deps.clock.now();
      const place = await placeOfPlayer(trx, actor.characterId);
      // الاستلام من المتجر يحتاج حضور، والتوصيل يطلبه حتى وهو بالطريق.
      if (!input.delivery) await requirePresence(trx, actor.characterId, now);
      const { value: policy } = await setting(trx, 'market.policy', now);
      const owner = { worldId: actor.worldId, characterId: actor.characterId };
      const units = BigInt(input.quantity);
      const subject = `${item.name} × ${input.quantity.toLocaleString('en-US')}`;
      const price = (actual: bigint) => {
        if (actual.toString() !== input.unitMinor) {
          throw new AppError('PRICE_CHANGED', { unitMinor: actual.toString() });
        }
        return actual * units;
      };
      const charge = {
        owner,
        kind: 'market_purchase' as const,
        entryKind: 'market_purchase' as const,
        subject,
        cardId: input.cardId,
        currency: place.currency,
      };
      let goodsMinor: bigint;
      let seller = 'متاجر المدينة';
      let sellerCompany: string | null = null;
      let paid;
      if (input.branchId === null) {
        goodsMinor = price(shopPriceMinor(item, place.id, now));
        paid = await chargeCard(trx, deps, {
          ...charge,
          amountMinor: goodsMinor,
          dedupeKey: `market:${actor.characterId}:${key}`,
          to: { system: 'market' },
        });
      } else {
        const sale = await sellFromShelf(
          trx,
          deps,
          actor,
          place,
          item,
          input.branchId,
          input.quantity,
          price,
        );
        goodsMinor = sale.totalMinor;
        seller = sale.company;
        sellerCompany = sale.companyId;
        paid = await chargeCard(trx, deps, {
          ...charge,
          amountMinor: goodsMinor,
          dedupeKey: `market:${actor.characterId}:${key}`,
          to: { ledgerId: sale.ledgerId, entryKind: 'store_sales' },
        });
      }
      let totalMinor = goodsMinor;
      let deliveryId: string | null = null;
      if (input.delivery) {
        const fee = localMinor(Number(policy.deliveryMinor) / 100, place.id);
        paid = await chargeCard(trx, deps, {
          ...charge,
          kind: 'delivery',
          entryKind: 'shipping',
          subject: `توصيل ${item.name}`,
          amountMinor: fee,
          dedupeKey: `delivery:${actor.characterId}:${key}`,
          to: { system: 'market' },
        });
        totalMinor += fee;
        deliveryId = newId(deps);
        await trx
          .insertInto('shipments')
          .values({
            id: deliveryId,
            world_id: actor.worldId,
            reference: newReference(deps.random),
            kind: 'delivery',
            source: 'shop',
            seller_name: seller,
            seller_company: sellerCompany,
            buyer_character: actor.characterId,
            good_id: item.id,
            quantity: input.quantity,
            currency: place.currency,
            unit_minor: goodsMinor / units,
            goods_minor: goodsMinor,
            shipping_minor: fee,
            total_minor: totalMinor,
            status: 'transit',
            created_at: now,
            due_at: new Date(now.getTime() + policy.deliveryMinutes * 60_000),
          })
          .execute();
      } else {
        await addBelongings(trx, deps, {
          worldId: actor.worldId,
          characterId: actor.characterId,
          goodId: item.id,
          units: input.quantity,
          costMinor: goodsMinor,
        });
      }
      if (sellerCompany !== null) await tellCompany(trx, deps, actor.worldId, sellerCompany);
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['balance', 'market', 'cards'] },
      ]);
      return {
        entryId: paid.entryId,
        balanceMinor: paid.balanceMinor.toString(),
        totalMinor: totalMinor.toString(),
        deliveryId,
      };
    },
  );
  const { deliveryId, ...rest } = result;
  const delivery: ShipmentDto | null =
    deliveryId === null ? null : await shipmentById(deps, actor, deliveryId);
  return { ...rest, delivery };
}

/** يسحب من رف متجر لاعب ويسجل البيع في دفاتر الفرع. الدفع يتم في المعاملة نفسها. */
async function sellFromShelf(
  trx: Trx,
  deps: Deps,
  actor: PlayerActor,
  place: Place,
  item: GoodDef,
  branchId: string,
  quantity: number,
  price: (unitMinor: bigint) => bigint,
) {
  const row = found(
    await trx
      .selectFrom('branches as b')
      .innerJoin('companies as c', 'c.id', 'b.company_id')
      .innerJoin('branch_products as p', (join) =>
        join.onRef('p.branch_id', '=', 'b.id').on('p.product_id', '=', item.id),
      )
      .select([
        'b.status',
        'b.city_id',
        'c.id',
        'c.name',
        'c.status as company_status',
        'c.ledger_account_id',
        'p.price_minor',
        'p.active',
      ])
      .where('b.id', '=', branchId)
      .where('b.world_id', '=', actor.worldId)
      .executeTakeFirst(),
  );
  if (row.city_id !== place.id || row.status !== 'open' || !row.active)
    throw new AppError('SOLD_OUT');
  if (row.company_status !== 'active' && row.company_status !== 'restructuring') {
    throw new AppError('SOLD_OUT');
  }
  // البيع لنفسك يرفع السمعة والمبيعات بلا زبون حقيقي.
  if (await controls(trx, actor.characterId, row.id)) throw new AppError('OWN_LISTING');
  const stock = await lockStock(trx, branchId, item.id);
  const left = stock === undefined ? 0 : freeUnits(stock);
  if (stock === undefined || left < quantity) throw new AppError('SOLD_OUT', { left });
  const totalMinor = price(row.price_minor);
  const cost = await takeStock(trx, deps, stock, quantity);
  const now = deps.clock.now();
  const unit = { worldId: actor.worldId, companyId: row.id, branchId };
  await book(trx, unit, now, 'sales', totalMinor, quantity);
  await book(trx, unit, now, 'cogs', -cost);
  await trx
    .insertInto('branch_sales')
    .values({
      world_id: actor.worldId,
      branch_id: branchId,
      product_id: item.id,
      day_key: dayKey(now),
      units: BigInt(quantity),
      revenue_minor: totalMinor,
      cost_minor: cost,
    })
    .onConflict((oc) =>
      oc.columns(['branch_id', 'product_id', 'day_key']).doUpdateSet((eb) => ({
        units: eb('branch_sales.units', '+', BigInt(quantity)),
        revenue_minor: eb('branch_sales.revenue_minor', '+', totalMinor),
        cost_minor: eb('branch_sales.cost_minor', '+', cost),
      })),
    )
    .execute();
  return { totalMinor, company: row.name, companyId: row.id, ledgerId: row.ledger_account_id };
}

/* ---------- المقتنيات ---------- */

export async function belongings(deps: Deps, actor: PlayerActor) {
  const { db } = deps;
  const now = deps.clock.now();
  const [place, rows, policy] = await Promise.all([
    placeOfPlayer(db, actor.characterId),
    db
      .selectFrom('belongings')
      .selectAll()
      .where('character_id', '=', actor.characterId)
      .where('quantity', '>', 0)
      .execute(),
    setting(db, 'market.policy', now),
  ]);
  const items = rows.flatMap((row): BelongingDto[] => {
    const item = goodOf(row.good_id);
    if (item === undefined) return [];
    return [
      {
        id: row.id,
        goodId: item.id,
        name: item.name,
        unit: item.unit,
        category: GOOD_CATEGORIES[item.category],
        quantity: row.quantity,
        reserved: row.reserved,
        costMinor: row.cost_minor.toString(),
        resaleMinor: resaleMinor(item, place.id, now, policy.value).toString(),
        currency: place.currency,
      },
    ];
  });
  const value = (item: BelongingDto) => BigInt(item.resaleMinor) * BigInt(item.quantity);
  items.sort((a, b) => (value(a) > value(b) ? -1 : 1));
  return {
    items,
    totalMinor: items.reduce((sum, item) => sum + value(item), 0n).toString(),
    currency: place.currency,
  };
}

export async function sellBelonging(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { quantity: number; unitMinor: string },
) {
  return once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'market.resell',
      key,
      request: { id, input },
    },
    async (trx) => {
      const now = deps.clock.now();
      const row = found(
        await trx
          .selectFrom('belongings')
          .selectAll()
          .where('id', '=', id)
          .where('character_id', '=', actor.characterId)
          .forUpdate()
          .executeTakeFirst(),
      );
      const item = personalGood(row.good_id);
      const place = await placeOfPlayer(trx, actor.characterId);
      const { value: policy } = await setting(trx, 'market.policy', now);
      const unit = resaleMinor(item, place.id, now, policy);
      if (unit.toString() !== input.unitMinor) {
        throw new AppError('PRICE_CHANGED', { unitMinor: unit.toString() });
      }
      await takeBelongings(trx, deps, row, input.quantity);
      const totalMinor = unit * BigInt(input.quantity);
      const moved = await receive(trx, deps, {
        owner: { worldId: actor.worldId, characterId: actor.characterId },
        amountMinor: totalMinor,
        currency: place.currency,
        kind: 'market_sale',
        entryKind: 'market_sale',
        subject: `${item.name} × ${input.quantity.toLocaleString('en-US')}`,
        dedupeKey: `resell:${id}:${key}`,
        from: { system: 'market' },
      });
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['balance', 'market'] },
      ]);
      return {
        entryId: moved.entryId,
        balanceMinor: moved.balanceMinor.toString(),
        totalMinor: totalMinor.toString(),
      };
    },
  );
}

export async function watch(
  deps: Deps,
  actor: PlayerActor,
  input: { kind: DB['watchlist']['kind']; ref: string; on: boolean },
): Promise<void> {
  await transact(deps, async (trx) => {
    if (!input.on) {
      await trx
        .deleteFrom('watchlist')
        .where('character_id', '=', actor.characterId)
        .where('kind', '=', input.kind)
        .where('ref', '=', input.ref)
        .execute();
      return;
    }
    const { count } = await trx
      .selectFrom('watchlist')
      .select((eb) => eb.fn.countAll<bigint>().as('count'))
      .where('character_id', '=', actor.characterId)
      .executeTakeFirstOrThrow();
    if (Number(count) >= 200) throw new AppError('LIMIT_REACHED', { max: 200 });
    await trx
      .insertInto('watchlist')
      .values({
        world_id: actor.worldId,
        character_id: actor.characterId,
        kind: input.kind,
        ref: input.ref,
        created_at: deps.clock.now(),
      })
      .onConflict((oc) => oc.columns(['character_id', 'kind', 'ref']).doNothing())
      .execute();
  });
}

registerWealthSource(async (db, owners, now) => {
  const [rows, policy] = await Promise.all([
    db
      .selectFrom('belongings')
      .select(['character_id', 'good_id', 'quantity'])
      .where('character_id', 'in', owners)
      .execute(),
    setting(db, 'market.policy', now),
  ]);
  // التقييم بسعر الرياض دائماً، فالسفر ما يغيّر الثروة.
  const prices = new Map<string, bigint>();
  const priceIn = (goodId: string) => {
    const known = prices.get(goodId);
    if (known !== undefined) return known;
    const item = goodOf(goodId);
    const price = item === undefined ? 0n : resaleMinor(item, 'riyadh', now, policy.value);
    prices.set(goodId, price);
    return price;
  };
  return {
    kind: 'belongings',
    assets: tally(
      rows,
      (row) => row.character_id,
      (row) => priceIn(row.good_id) * BigInt(row.quantity),
    ),
  };
});
