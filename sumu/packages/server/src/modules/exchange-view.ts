/**
 * شاشات سوق الأسهم. كل رقم هنا من صفقة أو أمر أو تقرير مسجل، والرسم من الصفقات فقط:
 * سهم بلا تداول يقول «ما فيه تداولات كافية» بدل منحنى مصنوع.
 */
import type {
  ExchangeDto,
  OrderPreviewDto,
  PortfolioDto,
  StockAlertDto,
  StockChartDto,
  StockDetailsDto,
  StockDto,
  StockNewsDto,
  StockOrderDto,
  StockPositionDto,
} from '@sumu/contracts';
import { ERRORS } from '@sumu/contracts';
import {
  EXCHANGES,
  type ExchangeId,
  type ExchangePolicy,
  instantOf,
  isExchangeId,
  liquidityOf,
  orderFees,
  SECTORS,
  sharePpm,
  toRiyals,
  walkBook,
} from '@sumu/economy';
import { type Selectable, sql } from 'kysely';
import type { DB } from '../db/schema.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { searchKey } from '../util/text.ts';
import { shareholders, SYSTEM_INVESTORS } from './companies.ts';
import {
  bandFor,
  currencyOf,
  indexNow,
  ledgerOf,
  marketTerms,
  type OrderInput,
  orderPrice,
  type OrderRow,
  priceOf,
  stockById,
  type StockRow,
  tradingParty,
} from './exchange.ts';
import { offerDtos } from './exchange-offers.ts';
import { watchedBy } from './listings.ts';
import { partyName, type PartyRef } from './party.ts';
import type { PlayerActor } from './players.ts';
import { heldBy, type Held } from './stock-register.ts';

const LISTED_NOW = ['listed', 'halted'] as const;
const me = (actor: PlayerActor): PartyRef => ({ kind: 'character', id: actor.characterId });

/* ---------- الأسواق ---------- */

export async function exchanges(
  deps: Deps,
  actor: PlayerActor,
): Promise<{ serverTime: string; items: ExchangeDto[] }> {
  const now = deps.clock.now();
  const { db } = deps;
  const rows = await db
    .selectFrom('stock_exchanges')
    .select('id')
    .where('world_id', '=', actor.worldId)
    .execute();
  const items: ExchangeDto[] = [];
  for (const id of Object.keys(EXCHANGES).filter(isExchangeId)) {
    if (!rows.some((row) => row.id === id)) continue;
    const { policy, session } = await marketTerms(db, id, now);
    const [value, days, stocks] = await Promise.all([
      indexNow(db, actor.worldId, id),
      db
        .selectFrom('exchange_days')
        .select(['day_key', 'close_index'])
        .where('world_id', '=', actor.worldId)
        .where('exchange_id', '=', id)
        .orderBy('day_key', 'desc')
        .limit(31)
        .execute(),
      db
        .selectFrom('stocks')
        .select(['last_minor', 'prev_close_minor'])
        .where('world_id', '=', actor.worldId)
        .where('exchange_id', '=', id)
        .where('status', 'in', LISTED_NOW)
        .execute(),
    ]);
    const past = days.filter((day) => day.day_key < session.dayKey);
    const before = Number(past[0]?.close_index ?? 0);
    const moved = (direction: 1 | -1) =>
      stocks.filter(
        (stock) => Math.sign(Number(priceOf(stock) - stock.prev_close_minor)) === direction,
      ).length;
    items.push({
      id,
      name: EXCHANGES[id].name,
      city: EXCHANGES[id].city,
      currency: EXCHANGES[id].currency,
      open: session.open,
      opensAt: session.opensAt.toISOString(),
      closesAt: session.closesAt.toISOString(),
      hours: policy.sessions[id],
      index: {
        name: EXCHANGES[id].index,
        value,
        changeBps: before === 0 ? 0 : Math.round((value / before - 1) * 10_000),
        history: [
          ...past.toReversed().map((day) => ({ day: day.day_key, value: Number(day.close_index) })),
          ...(days.some((day) => day.day_key === session.dayKey)
            ? [{ day: session.dayKey, value }]
            : []),
        ],
      },
      stocks: stocks.length,
      rising: moved(1),
      falling: moved(-1),
    });
  }
  return { serverTime: now.toISOString(), items };
}

/* ---------- الأسهم ---------- */

interface Extras {
  readonly watched: ReadonlySet<string>;
  readonly mine: ReadonlyMap<string, bigint>;
  readonly spark: ReadonlyMap<string, number[]>;
  readonly depth: ReadonlyMap<string, bigint>;
}

/** المملوك من كل سهم: مراكز الشركات الأصلية، وحصص الشركات المدرجة من سجلها. */
async function sharesOf(
  db: DbOrTrx,
  party: PartyRef,
  ids: readonly string[],
): Promise<Map<string, bigint>> {
  if (ids.length === 0) return new Map();
  const { rows } = await sql<{ id: string; shares: bigint }>`
    select s.id, coalesce(p.shares, c.shares) as shares
      from stocks s
      left join stock_positions p on p.stock_id = s.id and s.company_id is null
           and p.holder_kind = ${party.kind} and p.holder_id = ${party.id}
      left join company_shares c on c.company_id = s.company_id
           and c.holder_kind = ${party.kind} and c.holder_id = ${party.id}
     where s.id in (${sql.join(ids)}) and coalesce(p.shares, c.shares) > 0`.execute(db);
  return new Map(rows.map((row) => [row.id, BigInt(row.shares)]));
}

async function extrasOf(
  db: DbOrTrx,
  actor: PlayerActor,
  rows: readonly StockRow[],
  party: PartyRef = me(actor),
): Promise<Extras> {
  const ids = rows.map((row) => row.id);
  if (ids.length === 0) {
    return { watched: new Set(), mine: new Map(), spark: new Map(), depth: new Map() };
  }
  const [watched, mine, closes, depth] = await Promise.all([
    watchedBy(db, actor.characterId, 'stock'),
    sharesOf(db, party, ids),
    sql<{ stock_id: string; closes: number[] }>`
      select c.stock_id, array_agg(c.close_minor::float8 order by c.day_key) as closes
        from (select stock_id, day_key, close_minor,
                     row_number() over (partition by stock_id order by day_key desc) as back
                from stock_candles where stock_id in (${sql.join(ids)})) c
       where c.back <= 20 group by c.stock_id`.execute(db),
    sql<{ stock_id: string; value: string }>`
      select stock_id, sum((quantity - filled)::numeric * price_minor)::text as value
        from stock_orders where status = 'open' and stock_id in (${sql.join(ids)})
       group by stock_id`.execute(db),
  ]);
  const spark = new Map(closes.rows.map((row) => [row.stock_id, row.closes.map(Number)]));
  // سهم جديد ما له إلا يوم واحد: حركة يومه أصدق من نقطة وحيدة.
  const young = ids.filter((id) => (spark.get(id)?.length ?? 0) < 3);
  if (young.length > 0) {
    const { rows: today } = await sql<{ stock_id: string; prices: number[] }>`
      select stock_id, array_agg(price order by slot) as prices
        from (select distinct on (stock_id, slot) stock_id, slot, price from (
                select stock_id, price_minor::float8 as price, created_at,
                       floor(extract(epoch from created_at) / 1800) as slot
                  from stock_trades where stock_id in (${sql.join(young)})) t
              order by stock_id, slot, created_at desc) s
       group by stock_id`.execute(db);
    for (const row of today) spark.set(row.stock_id, row.prices.slice(-20).map(Number));
  }
  return {
    watched,
    mine,
    spark,
    depth: new Map(depth.rows.map((row) => [row.stock_id, BigInt(row.value)])),
  };
}

function stockDto(row: StockRow, extras: Extras, open: boolean): StockDto {
  invariant(row.status !== 'cancelled', 'a cancelled offer is not a stock');
  const last = priceOf(row);
  const change = last - row.prev_close_minor;
  // خارج الجلسة ما فيه أوامر للنظام، فالسيولة من قيمة تداول آخر يوم.
  const depth = open ? (extras.depth.get(row.id) ?? 0n) : row.value_minor / 8n;
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    sector: SECTORS[row.sector].name,
    exchange: row.exchange_id,
    currency: currencyOf(row),
    status: row.status,
    playerOwned: row.company_id !== null,
    lastMinor: last.toString(),
    traded: row.last_minor !== null,
    changeMinor: change.toString(),
    changeBps: Number((change * 10_000n) / row.prev_close_minor),
    volume: (row.volume + row.system_volume).toString(),
    liquidity: liquidityOf(depth, last * row.total_shares),
    watched: extras.watched.has(row.id),
    myShares: (extras.mine.get(row.id) ?? 0n).toString(),
    spark: extras.spark.get(row.id) ?? [],
  };
}

const BY: Readonly<
  Record<'name' | 'rising' | 'falling' | 'volume' | 'value', (a: StockDto, b: StockDto) => number>
> = {
  name: (a, b) => a.name.localeCompare(b.name, 'ar'),
  rising: (a, b) => b.changeBps - a.changeBps,
  falling: (a, b) => a.changeBps - b.changeBps,
  volume: (a, b) => Number(BigInt(b.volume) - BigInt(a.volume)),
  value: (a, b) => Number(b.lastMinor) * Number(b.volume) - Number(a.lastMinor) * Number(a.volume),
};

export async function stocks(
  deps: Deps,
  actor: PlayerActor,
  query: {
    exchange: ExchangeId;
    q?: string | undefined;
    sort: keyof typeof BY;
    watched?: '1' | undefined;
  },
): Promise<StockDto[]> {
  const now = deps.clock.now();
  const [{ session }, all] = await Promise.all([
    marketTerms(deps.db, query.exchange, now),
    deps.db
      .selectFrom('stocks')
      .selectAll()
      .where('world_id', '=', actor.worldId)
      .where('exchange_id', '=', query.exchange)
      .where('status', 'in', LISTED_NOW)
      .execute(),
  ]);
  const wanted = query.q === undefined ? '' : searchKey(query.q);
  const rows = all.filter(
    (row) =>
      wanted === '' ||
      searchKey(row.name).includes(wanted) ||
      row.code.toLowerCase().includes(wanted) ||
      searchKey(SECTORS[row.sector].name).includes(wanted),
  );
  const extras = await extrasOf(deps.db, actor, rows);
  return rows
    .map((row) => stockDto(row, extras, session.open))
    .filter((item) => query.watched === undefined || item.watched)
    .toSorted(BY[query.sort]);
}

/* ---------- الأوامر والمراكز ---------- */

async function orderDtos(db: DbOrTrx, rows: readonly OrderRow[]): Promise<StockOrderDto[]> {
  if (rows.length === 0) return [];
  const holds = rows.map((row) => row.hold_id).filter((id) => id !== null);
  const firms = [
    ...new Set(rows.filter((row) => row.party_kind === 'company').map((row) => row.party_id ?? '')),
  ];
  const [stocksOf, held, names] = await Promise.all([
    db
      .selectFrom('stocks')
      .select(['id', 'code', 'name', 'exchange_id'])
      .where('id', 'in', [...new Set(rows.map((row) => row.stock_id))])
      .execute(),
    holds.length === 0
      ? []
      : db
          .selectFrom('ledger_holds')
          .select(['id', 'amount_minor'])
          .where('id', 'in', holds)
          .where('status', '=', 'active')
          .execute(),
    firms.length === 0
      ? []
      : db.selectFrom('companies').select(['id', 'name']).where('id', 'in', firms).execute(),
  ]);
  return rows.map((row) => {
    const stock = found(stocksOf.find((item) => item.id === row.stock_id));
    return {
      id: row.id,
      stockId: row.stock_id,
      code: stock.code,
      name: stock.name,
      currency: currencyOf(stock),
      side: row.side,
      kind: row.kind,
      shares: row.quantity.toString(),
      filled: row.filled.toString(),
      priceMinor: row.price_minor.toString(),
      averageMinor: row.filled === 0n ? null : (row.spent_minor / row.filled).toString(),
      spentMinor: row.spent_minor.toString(),
      feeMinor: row.fee_minor.toString(),
      heldMinor: (held.find((hold) => hold.id === row.hold_id)?.amount_minor ?? 0n).toString(),
      status: row.status,
      reason: row.close_reason,
      expiresAt: row.expires_at?.toISOString() ?? null,
      createdAt: row.created_at.toISOString(),
      closedAt: row.closed_at?.toISOString() ?? null,
      company: names.find((item) => item.id === row.party_id)?.name ?? null,
    };
  });
}

/** أوامر لاعب أو شركة. أمر الشركة يشوفه من وضعه، والباقي لأهل الصلاحية من شاشة الشركة. */
export async function orderById(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<StockOrderDto> {
  const row = found(
    await deps.db
      .selectFrom('stock_orders')
      .selectAll()
      .where('id', '=', id)
      .where('world_id', '=', actor.worldId)
      .where('source', '=', 'player')
      .executeTakeFirst(),
  );
  return found((await orderDtos(deps.db, [row]))[0]);
}

const ordersOf = (db: DbOrTrx, party: PartyRef, open: boolean, stockId?: string) => {
  let query = db
    .selectFrom('stock_orders')
    .selectAll()
    .where('party_kind', '=', party.kind)
    .where('party_id', '=', party.id)
    .where('status', open ? '=' : '<>', 'open')
    .orderBy('created_at', 'desc')
    .limit(open ? 60 : 40);
  if (stockId !== undefined) query = query.where('stock_id', '=', stockId);
  return query.execute();
};

function positionDto(
  stock: StockRow,
  held: Held,
  results: Selectable<DB['stock_results']> | undefined,
): StockPositionDto {
  const value = priceOf(stock) * held.shares;
  return {
    shares: held.shares.toString(),
    reserved: held.reserved.toString(),
    averageMinor: (held.shares === 0n ? 0n : held.cost_minor / held.shares).toString(),
    costMinor: held.cost_minor.toString(),
    valueMinor: value.toString(),
    unrealisedMinor: (value - held.cost_minor).toString(),
    realisedMinor: (results?.realised_minor ?? 0n).toString(),
    dividendsMinor: (results?.dividends_minor ?? 0n).toString(),
    feesMinor: (results?.fees_minor ?? 0n).toString(),
    ownershipPpm: sharePpm(held.shares, stock.total_shares),
  };
}

const resultsOf = (db: DbOrTrx, party: PartyRef) =>
  db
    .selectFrom('stock_results')
    .selectAll()
    .where('holder_kind', '=', party.kind)
    .where('holder_id', '=', party.id)
    .execute();

/* ---------- صفحة السهم ---------- */

const perShareMilli = (totalMinor: bigint, shares: bigint) =>
  ((totalMinor * 1_000n) / shares).toString();

async function bookOf(db: DbOrTrx, stock: StockRow, actor: PlayerActor) {
  const { rows } = await sql<{
    side: 'buy' | 'sell';
    price_minor: bigint;
    shares: bigint;
    mine: boolean;
  }>`
    select side, price_minor, sum(quantity - filled)::bigint as shares,
           coalesce(bool_or(placed_by = ${actor.characterId}), false) as mine
      from stock_orders where stock_id = ${stock.id} and status = 'open'
     group by side, price_minor`.execute(db);
  const side = (name: 'buy' | 'sell') =>
    rows
      .filter((row) => row.side === name)
      .toSorted((a, b) => Number(a.price_minor - b.price_minor) * (name === 'sell' ? 1 : -1))
      .slice(0, 8)
      .map((row) => ({
        priceMinor: row.price_minor.toString(),
        shares: row.shares.toString(),
        mine: row.mine,
      }));
  return { bids: side('buy'), asks: side('sell') };
}

async function ownersOf(
  db: DbOrTrx,
  stock: StockRow,
  policy: ExchangePolicy,
): Promise<StockDetailsDto['owners']> {
  const big = (shares: bigint) =>
    shares * 10_000n >= stock.total_shares * BigInt(policy.discloseBps);
  if (stock.company_id !== null) {
    const holders = await shareholders(db, stock.company_id);
    return holders
      .filter((holder) => big(holder.shares))
      .map((holder) => ({
        name: holder.name ?? SYSTEM_INVESTORS,
        ppm: sharePpm(holder.shares, stock.total_shares),
      }));
  }
  const rows = await db
    .selectFrom('stock_positions')
    .select(['holder_kind', 'holder_id', 'shares'])
    .where('stock_id', '=', stock.id)
    .orderBy('shares', 'desc')
    .limit(20)
    .execute();
  return Promise.all(
    rows
      .filter((row) => big(row.shares))
      .map(async (row) => ({
        name:
          row.holder_kind === 'system'
            ? SYSTEM_INVESTORS
            : await partyName(db, { kind: row.holder_kind, id: row.holder_id }),
        ppm: sharePpm(row.shares, stock.total_shares),
      })),
  );
}

export async function stockDetails(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<StockDetailsDto> {
  const now = deps.clock.now();
  const { db } = deps;
  const stock = await stockById(db, actor.worldId, id);
  if (stock.status === 'cancelled') throw new AppError('NOT_FOUND');
  const { policy, session } = await marketTerms(db, stock.exchange_id, now);
  const party = me(actor);
  const [extras, book, held, results, orders, alerts, reports, dividends, news, owners, trades] =
    await Promise.all([
      extrasOf(db, actor, [stock]),
      bookOf(db, stock, actor),
      heldBy(db, stock, party),
      resultsOf(db, party),
      ordersOf(db, party, true, id),
      db
        .selectFrom('stock_alerts')
        .selectAll()
        .where('stock_id', '=', id)
        .where('character_id', '=', actor.characterId)
        .orderBy('created_at', 'desc')
        .limit(20)
        .execute(),
      db
        .selectFrom('stock_reports')
        .selectAll()
        .where('stock_id', '=', id)
        .orderBy('no', 'desc')
        .limit(8)
        .execute(),
      db
        .selectFrom('stock_dividends as d')
        .leftJoin('stock_dividend_payments as p', (join) =>
          join
            .onRef('p.dividend_id', '=', 'd.id')
            .on('p.holder_kind', '=', 'character')
            .on('p.holder_id', '=', actor.characterId),
        )
        .selectAll('d')
        .select('p.amount_minor as mine')
        .where('d.stock_id', '=', id)
        .orderBy('d.announced_at', 'desc')
        .limit(6)
        .execute(),
      newsRows(db, actor.worldId, { stockId: id }),
      ownersOf(db, stock, policy),
      db
        .selectFrom('stock_trades')
        .select(['id', 'price_minor', 'shares', 'source', 'created_at'])
        .where('stock_id', '=', id)
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .limit(20)
        .execute(),
    ]);
  const result = results.find((row) => row.stock_id === id);
  const band = bandFor(stock, session, policy);
  return {
    stock: stockDto(stock, extras, session.open),
    serverTime: now.toISOString(),
    bio: stock.bio,
    companyId: stock.company_id,
    haltReason: stock.halt_reason,
    session: {
      open: session.open,
      opensAt: session.opensAt.toISOString(),
      closesAt: session.closesAt.toISOString(),
    },
    day: {
      openMinor: stock.open_minor?.toString() ?? null,
      highMinor: stock.high_minor?.toString() ?? null,
      lowMinor: stock.low_minor?.toString() ?? null,
      previousMinor: stock.prev_close_minor.toString(),
      valueMinor: stock.value_minor.toString(),
      playerVolume: stock.volume.toString(),
      systemVolume: stock.system_volume.toString(),
    },
    band: { lowMinor: band.low.toString(), highMinor: band.high.toString() },
    book,
    totalShares: stock.total_shares.toString(),
    capMinor: (priceOf(stock) * stock.total_shares).toString(),
    fees: {
      brokerBps: policy.brokerBps,
      bankBps: policy.bankBps,
      slippageBps: policy.slippageBps,
      maxSlippageBps: policy.maxSlippageBps,
    },
    orderDays: [...policy.orderDays],
    position: held.shares === 0n && result === undefined ? null : positionDto(stock, held, result),
    orders: await orderDtos(db, orders),
    alerts: alerts.map(alertDto),
    reports: reports.map((row) => ({
      no: row.no,
      from: row.from_at.toISOString(),
      to: row.to_at.toISOString(),
      revenueMinor: row.revenue_minor.toString(),
      profitMinor: row.profit_minor.toString(),
      assetsMinor: row.assets_minor?.toString() ?? null,
      debtMinor: row.debt_minor?.toString() ?? null,
      dividendMinor: row.dividend_minor.toString(),
      perShareMilli: perShareMilli(row.profit_minor, stock.total_shares),
    })),
    dividends: dividends.map((row) => ({
      id: row.id,
      totalMinor: row.total_minor.toString(),
      perShareMilli: perShareMilli(row.total_minor, stock.total_shares),
      recordAt: row.record_at.toISOString(),
      status: row.status,
      // المعلن تقدير على ملكيتك الآن، والمدفوع هو ما وصلك فعلاً.
      myMinor: (row.status === 'announced'
        ? (row.total_minor * held.shares) / stock.total_shares
        : (row.mine ?? 0n)
      ).toString(),
    })),
    news,
    owners,
    trades: trades.map((row) => ({
      id: row.id,
      priceMinor: row.price_minor.toString(),
      shares: row.shares.toString(),
      source: row.source,
      at: row.created_at.toISOString(),
    })),
  };
}

/* ---------- الرسم ---------- */

/** لحظة افتتاح آخر جلسة فيها تداول. */
function sessionStart(stock: StockRow, policy: ExchangePolicy): Date {
  const [year = 2026, month = 1, day = 1] = stock.day_key.split('-').map(Number);
  const [hour = 0, minute = 0] = policy.sessions[stock.exchange_id].opens.split(':').map(Number);
  return instantOf(
    { year, month, day, hour, minute, second: 0 },
    EXCHANGES[stock.exchange_id].timeZone,
  );
}

export async function stockChart(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  range: StockChartDto['range'],
): Promise<StockChartDto> {
  const now = deps.clock.now();
  const stock = await stockById(deps.db, actor.worldId, id);
  if (range === 'day' || range === 'week') {
    const { policy } = await marketTerms(deps.db, stock.exchange_id, now);
    const from =
      range === 'week' || stock.day_key === ''
        ? new Date(now.getTime() - 7 * 86_400_000)
        : sessionStart(stock, policy);
    const step = range === 'day' ? 300 : 3_600;
    const { rows } = await sql<{ at: Date; close: bigint; volume: bigint }>`
      select to_timestamp(slot * ${step}) as at,
             (array_agg(price_minor order by created_at desc, id desc))[1] as close,
             sum(shares)::bigint as volume
        from (select *, floor(extract(epoch from created_at) / ${step}) as slot
                from stock_trades where stock_id = ${id} and created_at >= ${from}) t
       group by slot order by slot`.execute(deps.db);
    return {
      range,
      enough: rows.length >= 2,
      points: rows.map((row) => ({
        at: row.at.toISOString(),
        closeMinor: row.close.toString(),
        volume: row.volume.toString(),
      })),
    };
  }
  const rows = await deps.db
    .selectFrom('stock_candles')
    .select(['day_key', 'close_minor', 'volume', 'system_volume'])
    .where('stock_id', '=', id)
    .orderBy('day_key', 'desc')
    .limit(range === 'month' ? 31 : 366)
    .execute();
  return {
    range,
    enough: rows.length >= 2,
    points: rows.toReversed().map((row) => ({
      at: new Date(`${row.day_key}T12:00:00Z`).toISOString(),
      closeMinor: row.close_minor.toString(),
      volume: (row.volume + row.system_volume).toString(),
    })),
  };
}

/* ---------- معاينة الأمر ---------- */

export async function previewOrder(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  input: OrderInput,
): Promise<OrderPreviewDto> {
  const now = deps.clock.now();
  const { db } = deps;
  const stock = await stockById(db, actor.worldId, id);
  if (stock.status !== 'listed' && stock.status !== 'halted') throw new AppError('NOT_FOUND');
  const terms = await marketTerms(db, stock.exchange_id, now);
  const { policy, session } = terms;
  const party = await tradingParty(db, actor, input.companyId);
  const [account, held, facing] = await Promise.all([
    ledgerOf(db, stock, party),
    heldBy(db, stock, party),
    db
      .selectFrom('stock_orders')
      .select(['price_minor', 'placed_by'])
      .select((eb) => eb('quantity', '-', eb.ref('filled')).as('left'))
      .where('stock_id', '=', id)
      .where('side', '=', input.side === 'buy' ? 'sell' : 'buy')
      .where('status', '=', 'open')
      .orderBy('price_minor', input.side === 'buy' ? 'asc' : 'desc')
      .orderBy('seq')
      .limit(200)
      .execute(),
  ]);
  const shares = BigInt(input.shares);
  let problem: string | null = null;
  const refuse = (code: keyof typeof ERRORS) => {
    problem ??= ERRORS[code].ar;
  };
  if (stock.status === 'halted') refuse('STOCK_HALTED');
  let cap = input.limitMinor === undefined ? priceOf(stock) : BigInt(input.limitMinor);
  try {
    cap = await orderPrice(db, stock, terms, input);
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    refuse(error.code);
  }
  const largest = (stock.total_shares * BigInt(policy.maxOrderBps)) / 10_000n;
  if (shares > largest) refuse('LIMIT_REACHED');
  const levels = session.open
    ? facing.map((row) => ({ priceMinor: row.price_minor, shares: BigInt(row.left) }))
    : [];
  const expected = walkBook(levels, input.side, shares, cap);
  if (
    facing.some(
      (row) =>
        row.placed_by === actor.characterId &&
        (input.side === 'buy' ? row.price_minor <= cap : row.price_minor >= cap),
    )
  ) {
    refuse('SELF_TRADE');
  }
  const free = held.shares - held.reserved;
  const buying = input.side === 'buy';
  if (!buying && free < shares) refuse('NO_STOCK');
  // الرسوم على أقصى قيمة للشراء، وعلى المتوقع عند البيع.
  const fees = orderFees(buying ? shares * cap : expected.valueMinor, policy);
  const cash = buying ? shares * cap + fees.totalMinor : expected.valueMinor - fees.totalMinor;
  const after = buying ? account.availableMinor - cash : account.availableMinor + cash;
  if (buying && after < 0n) refuse('INSUFFICIENT_FUNDS');
  const warnings: string[] = [];
  if (!session.open) warnings.push('السوق مقفل، والأمر ينتظر الافتتاح بترتيب وصوله.');
  else if (expected.filled < shares) {
    warnings.push(
      input.kind === 'market'
        ? 'الكمية الموجودة ضمن حد الانزلاق أقل من طلبك. اللي ما ينفذ ينلغي ويرجع لك.'
        : 'جزء من الأمر ما له مقابل الحين. يبقى مفتوح لين ينفذ أو تلغيه أو تخلص مدته.',
    );
  }
  if (input.kind === 'market') {
    warnings.push('السعر النهائي حسب الأوامر الموجودة لحظة وصول أمرك، وما يتعدى الحد المعروض.');
  }
  const sharesAfter = buying ? held.shares + shares : held.shares - shares;
  return {
    side: input.side,
    kind: input.kind,
    shares: shares.toString(),
    currency: currencyOf(stock),
    expected: {
      shares: expected.filled.toString(),
      valueMinor: expected.valueMinor.toString(),
      averageMinor:
        expected.filled === 0n ? null : (expected.valueMinor / expected.filled).toString(),
    },
    capMinor: cap.toString(),
    fees: {
      brokerMinor: fees.brokerMinor.toString(),
      bankMinor: fees.bankMinor.toString(),
      totalMinor: fees.totalMinor.toString(),
    },
    cashMinor: cash.toString(),
    availableMinor: account.availableMinor.toString(),
    availableAfterMinor: after.toString(),
    sharesBefore: held.shares.toString(),
    sharesAfter: (sharesAfter > 0n ? sharesAfter : 0n).toString(),
    ownershipPpm: sharePpm(sharesAfter > 0n ? sharesAfter : 0n, stock.total_shares),
    marketOpen: session.open,
    warnings,
    problem,
  };
}

/* ---------- المحفظة ---------- */

export async function portfolio(
  deps: Deps,
  actor: PlayerActor,
  companyId: string | undefined,
): Promise<PortfolioDto> {
  const now = deps.clock.now();
  const { db } = deps;
  const party = await tradingParty(db, actor, companyId, 'view');
  const [all, results, open, closed, offers] = await Promise.all([
    db
      .selectFrom('stocks')
      .selectAll()
      .where('world_id', '=', actor.worldId)
      .where('status', 'in', LISTED_NOW)
      .execute(),
    resultsOf(db, party),
    ordersOf(db, party, true),
    ordersOf(db, party, false),
    db
      .selectFrom('stock_offers as o')
      .innerJoin('stock_subscriptions as s', 's.offer_id', 'o.id')
      .selectAll('o')
      .distinct()
      .where('s.party_kind', '=', party.kind)
      .where('s.party_id', '=', party.id)
      .where('s.status', '<>', 'cancelled')
      .orderBy('o.closes_at', 'desc')
      .limit(20)
      .execute(),
  ]);
  const owned = await sharesOf(
    db,
    party,
    all.map((row) => row.id),
  );
  const rows = all.filter(
    (row) => owned.has(row.id) || results.some((result) => result.stock_id === row.id),
  );
  const extras = await extrasOf(db, actor, rows, party);
  const sessions = new Map<ExchangeId, boolean>();
  for (const { exchange_id: id } of rows) {
    if (!sessions.has(id)) sessions.set(id, (await marketTerms(db, id, now)).session.open);
  }
  let [value, cost, realised, dividends, today] = [0n, 0n, 0n, 0n, 0n];
  const items: PortfolioDto['items'] = [];
  for (const row of rows) {
    const held = await heldBy(db, row, party);
    const position = positionDto(
      row,
      held,
      results.find((result) => result.stock_id === row.id),
    );
    const riyals = (minor: bigint | string) => toRiyals(BigInt(minor), currencyOf(row), now);
    value += riyals(position.valueMinor);
    cost += riyals(position.costMinor);
    today += riyals((priceOf(row) - row.prev_close_minor) * held.shares);
    items.push({ stock: stockDto(row, extras, sessions.get(row.exchange_id) ?? false), position });
  }
  // النتائج تشمل أسهماً انباعت كلها أو انشطبت، فمجموعها من سجلها مباشرة.
  const markets = new Map(all.map((row) => [row.id, row.exchange_id]));
  const missing = results.map((row) => row.stock_id).filter((id) => !markets.has(id));
  if (missing.length > 0) {
    const gone = await db
      .selectFrom('stocks')
      .select(['id', 'exchange_id'])
      .where('id', 'in', missing)
      .execute();
    for (const row of gone) markets.set(row.id, row.exchange_id);
  }
  for (const row of results) {
    const exchange = markets.get(row.stock_id);
    if (exchange === undefined) continue;
    const { currency } = EXCHANGES[exchange];
    realised += toRiyals(row.realised_minor, currency, now);
    dividends += toRiyals(row.dividends_minor, currency, now);
  }
  return {
    valueMinor: value.toString(),
    costMinor: cost.toString(),
    unrealisedMinor: (value - cost).toString(),
    realisedMinor: realised.toString(),
    dividendsMinor: dividends.toString(),
    todayMinor: today.toString(),
    items: items.toSorted((a, b) =>
      Number(BigInt(b.position.valueMinor) - BigInt(a.position.valueMinor)),
    ),
    orders: await orderDtos(db, open),
    history: await orderDtos(db, closed),
    offers: await offerDtos(db, actor, offers, now),
  };
}

/* ---------- التنبيهات والإفصاحات ---------- */

const alertDto = (row: Selectable<DB['stock_alerts']>): StockAlertDto => ({
  id: row.id,
  direction: row.direction,
  priceMinor: row.price_minor.toString(),
  firedAt: row.fired_at?.toISOString() ?? null,
});

const MAX_ALERTS = 30;

export async function addAlert(
  deps: Deps,
  actor: PlayerActor,
  stockId: string,
  input: { direction: 'above' | 'below'; priceMinor: string },
): Promise<StockAlertDto> {
  return transact(deps, async (trx) => {
    const stock = await stockById(trx, actor.worldId, stockId);
    if (stock.status !== 'listed' && stock.status !== 'halted') throw new AppError('NOT_FOUND');
    const { count } = await trx
      .selectFrom('stock_alerts')
      .select((eb) => eb.fn.countAll<bigint>().as('count'))
      .where('character_id', '=', actor.characterId)
      .where('fired_at', 'is', null)
      .executeTakeFirstOrThrow();
    if (Number(count) >= MAX_ALERTS) throw new AppError('LIMIT_REACHED', { max: MAX_ALERTS });
    const row = await trx
      .insertInto('stock_alerts')
      .values({
        id: newId(deps),
        world_id: actor.worldId,
        character_id: actor.characterId,
        stock_id: stockId,
        direction: input.direction,
        price_minor: BigInt(input.priceMinor),
        created_at: deps.clock.now(),
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    return alertDto(row);
  });
}

export async function removeAlert(deps: Deps, actor: PlayerActor, id: string): Promise<void> {
  const { numDeletedRows } = await deps.db
    .deleteFrom('stock_alerts')
    .where('id', '=', id)
    .where('character_id', '=', actor.characterId)
    .executeTakeFirst();
  if (numDeletedRows === 0n) throw new AppError('NOT_FOUND');
}

async function newsRows(
  db: DbOrTrx,
  worldId: string,
  only: { stockId?: string; exchange?: ExchangeId | undefined },
): Promise<StockNewsDto[]> {
  let query = db
    .selectFrom('stock_news as n')
    .innerJoin('stocks as s', 's.id', 'n.stock_id')
    .selectAll('n')
    .select(['s.code', 's.name'])
    .where('n.world_id', '=', worldId)
    .orderBy('n.created_at', 'desc')
    .orderBy('n.id', 'desc')
    .limit(only.stockId === undefined ? 40 : 10);
  if (only.stockId !== undefined) query = query.where('n.stock_id', '=', only.stockId);
  if (only.exchange !== undefined) query = query.where('s.exchange_id', '=', only.exchange);
  return (await query.execute()).map((row) => ({
    id: row.id,
    stockId: row.stock_id,
    code: row.code,
    name: row.name,
    kind: row.kind,
    title: row.title,
    body: row.body,
    at: row.created_at.toISOString(),
  }));
}

export const stockNews = (deps: Deps, actor: PlayerActor, exchange: ExchangeId | undefined) =>
  newsRows(deps.db, actor.worldId, { exchange });
