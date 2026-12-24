/**
 * محرك سوق الأسهم (القسم 21). الأولوية للسعر ثم لوقت وصول الأمر للخادم.
 *
 * كل أمر يُحجز مقابله كاملاً قبل دخوله: نقد ورسوم للشراء، وأسهم مملوكة للبيع. التنفيذ دائماً بسعر الأمر
 * الأسبق، وما ينفذ يُقيد فوراً وما يبقى يُحجز بقدره فقط. قفل واحد لكل سهم يصفّ أوامره، فلا يباع سهم مرتين.
 *
 * صانع السوق مالك حقيقي بكمية محدودة، وأوامره صفوف في الدفتر مثل أوامر اللاعبين. تداول مستثمري النظام
 * بينهم مسجل بمصدر منفصل عن تداول اللاعبين.
 */
import {
  companyFairMinor,
  EXCHANGES,
  type ExchangeId,
  type ExchangePolicy,
  fadePressure,
  makerDepthMinor,
  makerQuotes,
  marketCap,
  nextPressure,
  orderFees,
  priceBand,
  reportAt,
  type Session,
  sessionOf,
  stockFairMinor,
  type StockFacts,
  systemTrade,
} from '@sumu/economy';
import { type Selectable, sql } from 'kysely';
import { attempt, lockFor } from '../db/lock.ts';
import type { StockNewsKind } from '../db/exchange-tables.ts';
import type { DB, PlayerEventType } from '../db/schema.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { booksOf, pnl, recentDays } from './books.ts';
import { access, equityOf, isLive } from './companies.ts';
import { emit, notify } from './events.ts';
import { once } from './idempotency.ts';
import { closeHold, placeHold } from './ledger.ts';
import { accountOf, eventsFor, partyName, type PartyRef, settle } from './party.ts';
import type { PlayerActor } from './players.ts';
import { limit } from './rate-limit.ts';
import { setting } from './settings.ts';
import {
  addResult,
  giveShares,
  heldBy,
  type Holder,
  reserveShares,
  type StockRow,
  SYSTEM_HOLDER,
  takeShares,
} from './stock-register.ts';
import { wallet } from './wallet.ts';
import { activeRestriction } from './whereabouts.ts';

export type OrderRow = Selectable<DB['stock_orders']>;
export type { StockRow };

export const currencyOf = (stock: Pick<StockRow, 'exchange_id'>) =>
  EXCHANGES[stock.exchange_id].currency;
export const priceOf = (stock: Pick<StockRow, 'last_minor' | 'prev_close_minor'>) =>
  stock.last_minor ?? stock.prev_close_minor;

export async function stockById(db: DbOrTrx, worldId: string, id: string): Promise<StockRow> {
  return found(
    await db
      .selectFrom('stocks')
      .selectAll()
      .where('world_id', '=', worldId)
      .where('id', '=', id)
      .executeTakeFirst(),
  );
}

export async function marketTerms(db: DbOrTrx, exchange: ExchangeId, now: Date) {
  const { value: policy } = await setting(db, 'exchange.policy', now);
  return { policy, session: sessionOf(exchange, policy, now) };
}

/** من تغيرت أوامره أو محفظته في هذه الجولة. الأحداث تُرسل مرة واحدة بعد كل القيود. */
export class Round {
  readonly #parties = new Map<string, { party: PartyRef; types: Set<PlayerEventType> }>();
  tell(party: PartyRef, ...types: PlayerEventType[]): void {
    const key = `${party.kind}:${party.id}`;
    const known = this.#parties.get(key) ?? { party, types: new Set<PlayerEventType>() };
    for (const type of types) known.types.add(type);
    this.#parties.set(key, known);
  }
  async flush(trx: Trx, deps: Deps, worldId: string): Promise<void> {
    const parties = [...this.#parties.values()].map(({ party, types }) => ({
      party,
      types: [...types],
    }));
    if (parties.length > 0) await emit(trx, deps, worldId, await eventsFor(trx, parties));
  }
}

export async function addNews(
  trx: Trx,
  deps: Deps,
  stock: Pick<StockRow, 'id' | 'world_id'>,
  kind: StockNewsKind,
  title: string,
  body: string,
): Promise<void> {
  await trx
    .insertInto('stock_news')
    .values({
      id: newId(deps),
      world_id: stock.world_id,
      stock_id: stock.id,
      kind,
      title,
      body,
      created_at: deps.clock.now(),
    })
    .execute();
}

/* ---------- القيمة العادلة ---------- */

export const factsOf = (stock: StockRow, marketSeed: string): StockFacts => ({
  code: stock.code,
  exchange: stock.exchange_id,
  sector: stock.sector,
  seed: stock.seed,
  marketSeed,
  baseMinor: stock.base_minor,
  vol: stock.vol,
  payoutBps: stock.payout_bps,
  totalShares: stock.total_shares,
});

export const marketSeed = async (db: DbOrTrx, stock: Pick<StockRow, 'world_id' | 'exchange_id'>) =>
  (
    await db
      .selectFrom('stock_exchanges')
      .select('market_seed')
      .where('world_id', '=', stock.world_id)
      .where('id', '=', stock.exchange_id)
      .executeTakeFirstOrThrow()
  ).market_seed;

/** قيمة شركة لاعبين من دفاترها: حقوق الملكية وربح آخر سبعة أيام مكتملة. */
export async function companyFair(
  db: DbOrTrx,
  company: Parameters<typeof equityOf>[1],
  now: Date,
): Promise<{ fairMinor: bigint; netMinor: bigint; debtMinor: bigint; dailyMinor: bigint }> {
  const [equity, rows] = await Promise.all([
    equityOf(db, company, now),
    booksOf(db, company.id, recentDays(now, 8).slice(0, 7)),
  ]);
  const dailyMinor = pnl(rows).net / 7n;
  return {
    fairMinor: companyFairMinor({
      netMinor: equity.net,
      dailyProfitMinor: dailyMinor,
      totalShares: company.total_shares,
    }),
    netMinor: equity.net,
    debtMinor: equity.debt,
    dailyMinor,
  };
}

const FAIR_EVERY_MS = 30 * 60_000;

async function fairNow(trx: Trx, stock: StockRow, now: Date): Promise<bigint> {
  if (stock.company_id === null)
    return stockFairMinor(factsOf(stock, await marketSeed(trx, stock)), now);
  if (now.getTime() - stock.fair_at.getTime() < FAIR_EVERY_MS) return stock.fair_minor;
  const company = await trx
    .selectFrom('companies')
    .selectAll()
    .where('id', '=', stock.company_id)
    .executeTakeFirstOrThrow();
  return isLive(company) ? (await companyFair(trx, company, now)).fairMinor : stock.fair_minor;
}

/* ---------- يوم التداول ---------- */

/** أول تداول في جلسة جديدة: إقفال أمس يصير مرجع حدود اليوم. */
function openDay(stock: StockRow, session: Session, policy: ExchangePolicy): StockRow {
  if (stock.day_key === session.dayKey) return stock;
  const first = stock.day_key === '';
  return {
    ...stock,
    prev_close_minor: first ? stock.prev_close_minor : priceOf(stock),
    limit_bps: first ? policy.firstDayBps : policy.dailyLimitBps,
    day_key: session.dayKey,
    open_minor: null,
    high_minor: null,
    low_minor: null,
    volume: 0n,
    system_volume: 0n,
    value_minor: 0n,
  };
}

export const bandOf = (stock: Pick<StockRow, 'prev_close_minor' | 'limit_bps'>) =>
  priceBand(stock.prev_close_minor, stock.limit_bps);

/** حدود اليوم للعرض والأوامر. قبل الافتتاح تُحسب حول آخر إقفال. */
export function bandFor(stock: StockRow, session: Session, policy: ExchangePolicy) {
  if (stock.day_key === session.dayKey && session.open) return bandOf(stock);
  if (stock.day_key === '') return priceBand(stock.prev_close_minor, policy.firstDayBps);
  return priceBand(priceOf(stock), policy.dailyLimitBps);
}

function recordTrade(stock: StockRow, priceMinor: bigint, shares: bigint, system: boolean) {
  const wider = (value: bigint | null, up: boolean) =>
    value === null ? priceMinor : up === priceMinor > value ? priceMinor : value;
  return {
    ...stock,
    last_minor: priceMinor,
    open_minor: stock.open_minor ?? priceMinor,
    high_minor: wider(stock.high_minor, true),
    low_minor: wider(stock.low_minor, false),
    volume: stock.volume + (system ? 0n : shares),
    system_volume: stock.system_volume + (system ? shares : 0n),
    value_minor: stock.value_minor + priceMinor * shares,
  };
}

async function saveStock(trx: Trx, stock: StockRow, now: Date): Promise<void> {
  await trx
    .updateTable('stocks')
    .set({
      last_minor: stock.last_minor,
      fair_minor: stock.fair_minor,
      fair_at: stock.fair_at,
      prev_close_minor: stock.prev_close_minor,
      limit_bps: stock.limit_bps,
      day_key: stock.day_key,
      open_minor: stock.open_minor,
      high_minor: stock.high_minor,
      low_minor: stock.low_minor,
      volume: stock.volume,
      system_volume: stock.system_volume,
      value_minor: stock.value_minor,
      pressure_bps: stock.pressure_bps,
      reported_no: stock.reported_no,
      ticked_at: stock.ticked_at,
      updated_at: now,
    })
    .where('id', '=', stock.id)
    .execute();
  const { open_minor, high_minor, low_minor, last_minor } = stock;
  if (open_minor === null || high_minor === null || low_minor === null || last_minor === null)
    return;
  const day = {
    high_minor,
    low_minor,
    close_minor: last_minor,
    volume: stock.volume,
    system_volume: stock.system_volume,
    value_minor: stock.value_minor,
  };
  await trx
    .insertInto('stock_candles')
    .values({
      world_id: stock.world_id,
      stock_id: stock.id,
      day_key: stock.day_key,
      open_minor,
      ...day,
    })
    .onConflict((oc) => oc.columns(['stock_id', 'day_key']).doUpdateSet(day))
    .execute();
}

/* ---------- المطابقة ---------- */

const best = (trx: DbOrTrx, stockId: string, side: 'buy' | 'sell') =>
  trx
    .selectFrom('stock_orders')
    .selectAll()
    .where('stock_id', '=', stockId)
    .where('side', '=', side)
    .where('status', '=', 'open')
    .orderBy('price_minor', side === 'buy' ? 'desc' : 'asc')
    .orderBy('seq')
    .limit(1)
    .executeTakeFirst();

const leftOf = (order: Pick<OrderRow, 'quantity' | 'filled'>) => order.quantity - order.filled;
const earlier = (a: OrderRow, b: OrderRow) => (a.seq < b.seq ? a : b);

/** طرف الأمر. الحساب الذي حُجز منه هو نفسه الذي يدفع. */
function partyOf(order: OrderRow): PartyRef | null {
  if (order.party_kind === null || order.party_id === null) return null;
  return {
    kind: order.party_kind,
    id: order.party_id,
    ...(order.account_id === null ? {} : { accountId: order.account_id }),
  };
}
const holderOf = (order: OrderRow): Holder => partyOf(order) ?? SYSTEM_HOLDER;

const GTC_YEARS_MS = 400 * 86_400_000;

/** يحجز مقابل ما بقي من أمر شراء: أعلى قيمة ممكنة مع بقية رسومها. */
async function holdRest(
  trx: Trx,
  deps: Deps,
  stock: StockRow,
  order: OrderRow,
  policy: ExchangePolicy,
): Promise<string | null> {
  const party = partyOf(order);
  const left = leftOf(order);
  if (party === null || order.side !== 'buy' || left === 0n) return null;
  const value = left * order.price_minor;
  const fees = orderFees(order.spent_minor + value, policy).totalMinor - order.fee_minor;
  const account = await ledgerOf(trx, stock, party);
  return placeHold(trx, deps, {
    worldId: stock.world_id,
    accountId: account.ledgerId,
    amountMinor: value + (fees > 0n ? fees : 0n),
    reason: 'stock_order',
    sourceKey: `stock-order:${order.id}:${order.filled}`,
    expiresAt: order.expires_at ?? new Date(deps.clock.now().getTime() + GTC_YEARS_MS),
  });
}

/** حساب التداول: لازم يكون بعملة السوق، فالحجز ما يمر من صرف متغير. */
export async function ledgerOf(
  db: DbOrTrx,
  stock: Pick<StockRow, 'exchange_id' | 'world_id'>,
  party: PartyRef,
): Promise<{ ledgerId: string; accountId: string | null; availableMinor: bigint }> {
  const currency = currencyOf(stock);
  if (party.kind === 'company') {
    const own = await accountOf(db, stock.world_id, party, currency);
    return { ledgerId: own.ledgerId, accountId: null, availableMinor: own.availableMinor };
  }
  const own = await wallet(
    db,
    { worldId: stock.world_id, characterId: party.id },
    party.accountId === undefined ? { currency } : { accountId: party.accountId },
  );
  return { ledgerId: own.ledgerId, accountId: own.id, availableMinor: own.availableMinor };
}

export async function closeOrder(
  trx: Trx,
  deps: Deps,
  stock: StockRow,
  order: OrderRow,
  status: 'filled' | 'cancelled' | 'expired',
  reason: string | null,
): Promise<void> {
  if (order.hold_id !== null) await closeHold(trx, deps, order.hold_id, 'released');
  const left = leftOf(order);
  if (order.side === 'sell' && left > 0n) await reserveShares(trx, stock, holderOf(order), -left);
  await trx
    .updateTable('stock_orders')
    .set({
      status,
      close_reason: reason,
      hold_id: null,
      filled: order.filled,
      spent_minor: order.spent_minor,
      fee_minor: order.fee_minor,
      closed_at: deps.clock.now(),
    })
    .where('id', '=', order.id)
    .execute();
}

/** مستويات ملكية تُعلن للسوق عند تجاوزها. */
const OWNER_MARKS = [500n, 1_000n, 2_500n, 5_000n] as const;

async function discloseOwner(
  trx: Trx,
  deps: Deps,
  stock: StockRow,
  party: PartyRef,
  before: bigint,
  after: bigint,
): Promise<void> {
  const mark = OWNER_MARKS.findLast(
    (bps) =>
      before * 10_000n < stock.total_shares * bps && after * 10_000n >= stock.total_shares * bps,
  );
  if (mark === undefined) return;
  const name = await partyName(trx, party);
  const percent = (Number((after * 10_000n) / stock.total_shares) / 100).toFixed(2);
  await addNews(
    trx,
    deps,
    stock,
    'owner',
    `${name} يملك ${percent}% من ${stock.name}`,
    mark === 5_000n
      ? 'صار صاحب الأغلبية في الشركة. عقودها والتزاماتها القائمة ما تتغير.'
      : 'إفصاح تلقائي عند بلوغ حد الملكية المعلن.',
  );
}

/** ينفذ جزءاً واحداً بين أفضل أمرين، ويعيد السهم بعد تحديث يومه. */
async function fill(
  trx: Trx,
  deps: Deps,
  stock: StockRow,
  policy: ExchangePolicy,
  buy: OrderRow,
  sell: OrderRow,
  round: Round,
): Promise<StockRow> {
  const now = deps.clock.now();
  const waiting = earlier(buy, sell);
  // صانع السوق ينفذ بسعره المعلن دائماً، فأمر لاعب نايم من أمس ياخذ السعر الأفضل له.
  const quote = [buy, sell].find((order) => order.source === 'system') ?? waiting;
  const priceMinor = quote.price_minor;
  const shares = leftOf(buy) < leftOf(sell) ? leftOf(buy) : leftOf(sell);
  const amountMinor = priceMinor * shares;
  const [buyer, seller] = [partyOf(buy), partyOf(sell)];
  invariant(buyer !== null || seller !== null, 'the market maker cannot trade with itself');
  // الرسوم على مجموع ما نُفذ من الأمر، فتجزئة التنفيذ ما ترفعها.
  const feeOf = (order: OrderRow, party: PartyRef | null) =>
    party === null
      ? 0n
      : orderFees(order.spent_minor + amountMinor, policy).totalMinor - order.fee_minor;
  const [buyerFee, sellerFee] = [feeOf(buy, buyer), feeOf(sell, seller)];

  if (buy.hold_id !== null) await closeHold(trx, deps, buy.hold_id, 'captured');
  const posted = await settle(trx, deps, {
    worldId: stock.world_id,
    kind: 'stock_trade',
    dedupeKey: `stock-trade:${buy.id}:${buy.filled}:${sell.id}:${sell.filled}`,
    currency: currencyOf(stock),
    from: buyer ?? { system: 'market' },
    to: seller ?? { system: 'market' },
    amountMinor,
    fromKind: 'stock_buy',
    toKind: 'stock_sell',
    subject: stock.name,
    fees: [
      {
        amountMinor: buyerFee,
        payer: 'from',
        to: 'fees',
        entryKind: 'bank_fee',
        subject: 'رسوم تداول',
      },
      {
        amountMinor: sellerFee,
        payer: 'to',
        to: 'fees',
        entryKind: 'bank_fee',
        subject: 'رسوم تداول',
      },
    ],
    metadata: { stockId: stock.id, shares: shares.toString(), priceMinor: priceMinor.toString() },
  });
  const cost = await takeShares(trx, deps, stock, holderOf(sell), shares);
  if (seller !== null) {
    await addResult(trx, deps, stock, seller, {
      realised: amountMinor - sellerFee - cost,
      fees: sellerFee,
    });
  }
  const before = buyer === null ? 0n : (await heldBy(trx, stock, buyer)).shares;
  await giveShares(
    trx,
    deps,
    stock,
    holderOf(buy),
    shares,
    buyer === null ? 0n : amountMinor + buyerFee,
  );
  if (buyer !== null) {
    await addResult(trx, deps, stock, buyer, { fees: buyerFee });
    await discloseOwner(trx, deps, stock, buyer, before, before + shares);
  }

  const after = (order: OrderRow, fee: bigint): OrderRow => ({
    ...order,
    filled: order.filled + shares,
    spent_minor: order.spent_minor + amountMinor,
    fee_minor: order.fee_minor + fee,
    hold_id: null,
  });
  for (const [order, party] of [
    [after(buy, buyerFee), buyer],
    [after(sell, sellerFee), seller],
  ] as const) {
    if (leftOf(order) === 0n) await closeOrder(trx, deps, stock, order, 'filled', null);
    else {
      await trx
        .updateTable('stock_orders')
        .set({
          filled: order.filled,
          spent_minor: order.spent_minor,
          fee_minor: order.fee_minor,
          hold_id: await holdRest(trx, deps, stock, order, policy),
        })
        .where('id', '=', order.id)
        .execute();
    }
    if (party === null) continue;
    round.tell(party, 'stocks', 'balance');
    // صاحب الأمر المنتظر ما كان حاضراً وقت التنفيذ، فيوصله تنبيه عند اكتماله.
    if (order.id === waiting.id && leftOf(order) === 0n && order.placed_by !== null) {
      round.tell({ kind: 'character', id: order.placed_by }, 'notification');
      await notify(trx, deps, {
        worldId: stock.world_id,
        characterId: order.placed_by,
        eventKey: `stock-order:${order.id}`,
        kind: 'trade_filled',
        subject: stock.name,
        amountMinor: order.spent_minor,
        currency: currencyOf(stock),
        link: { type: 'module', id: 'stocks', ref: stock.id },
      });
    }
  }
  await trx
    .insertInto('stock_trades')
    .values({
      id: newId(deps),
      world_id: stock.world_id,
      stock_id: stock.id,
      price_minor: priceMinor,
      shares,
      source: buyer !== null && seller !== null ? 'player' : 'mixed',
      buy_order_id: buy.id,
      sell_order_id: sell.id,
      buyer_kind: buy.party_kind,
      buyer_id: buy.party_id,
      buyer_actor: buy.placed_by,
      seller_kind: sell.party_kind,
      seller_id: sell.party_id,
      seller_actor: sell.placed_by,
      buyer_fee: buyerFee,
      seller_fee: sellerFee,
      transaction_id: posted.transactionId,
      created_at: now,
    })
    .execute();
  const recorded = recordTrade(stock, priceMinor, shares, false);
  if (buyer !== null && seller !== null) return recorded;
  return {
    ...recorded,
    pressure_bps: nextPressure(
      stock.pressure_bps,
      seller === null ? amountMinor : -amountMinor,
      makerDepthMinor(stock.fair_minor, stock.total_shares),
      policy.maker.maxPressureBps,
    ),
  };
}

/** أول أمر حسابه مجمّد أو مغلق. */
async function refusing(
  trx: Trx,
  stock: StockRow,
  orders: readonly OrderRow[],
): Promise<OrderRow | undefined> {
  for (const order of orders) {
    const party = partyOf(order);
    if (party === null) continue;
    try {
      await ledgerOf(trx, stock, party);
    } catch (error) {
      if (error instanceof AppError) return order;
      throw error;
    }
  }
  return undefined;
}

/** يطابق حتى لا يبقى سعر شراء يغطي سعر بيع. */
async function match(
  trx: Trx,
  deps: Deps,
  start: StockRow,
  policy: ExchangePolicy,
  round: Round,
  /** الأمر الداخل الآن: رفض حسابه يرجع لصاحبه بدل إلغاء صامت. */
  incoming?: string,
): Promise<StockRow> {
  let stock = start;
  for (let step = 0; step < 500; step += 1) {
    const [buy, sell] = [await best(trx, stock.id, 'buy'), await best(trx, stock.id, 'sell')];
    if (buy === undefined || sell === undefined || buy.price_minor < sell.price_minor) return stock;
    let problem: unknown;
    const next = await attempt(
      trx,
      () => fill(trx, deps, stock, policy, buy, sell, round),
      (error) => {
        problem = error;
      },
    );
    if (next !== undefined) {
      stock = next;
      continue;
    }
    if (!(problem instanceof AppError)) throw problem;
    // الحساب اللي ما عاد يقبل العملية ينلغي أمره وحده، وتكمل المطابقة لغيره.
    const refused = await refusing(trx, stock, [earlier(buy, sell), buy, sell]);
    if (refused === undefined || refused.id === incoming) throw problem;
    await closeOrder(trx, deps, stock, refused, 'cancelled', 'الحساب ما قبل العملية');
    const party = partyOf(refused);
    if (party !== null) round.tell(party, 'stocks', 'balance');
  }
  return stock;
}

/* ---------- أوامر اللاعبين ---------- */

export interface OrderInput {
  readonly side: 'buy' | 'sell';
  readonly kind: 'limit' | 'market';
  readonly shares: string;
  readonly limitMinor?: string | undefined;
  readonly slippageBps?: number | undefined;
  readonly days?: number | undefined;
  readonly companyId?: string | undefined;
}

export async function tradingParty(
  db: DbOrTrx,
  actor: PlayerActor,
  companyId: string | undefined,
  need: 'view' | 'money' = 'money',
): Promise<PartyRef> {
  if (companyId === undefined) return { kind: 'character', id: actor.characterId };
  const { company } = await access(db, actor, companyId, need);
  if (!isLive(company)) throw new AppError('COMPANY_INACTIVE');
  return { kind: 'company', id: company.id };
}

/** سعر الأمر: الحد المطلوب داخل نطاق اليوم، أو سقف الانزلاق فوق أفضل سعر مقابل. */
export async function orderPrice(
  db: DbOrTrx,
  stock: StockRow,
  terms: { policy: ExchangePolicy; session: Session },
  input: OrderInput,
): Promise<bigint> {
  const { policy, session } = terms;
  const band = bandFor(stock, session, policy);
  if (input.kind === 'limit') {
    if (input.limitMinor === undefined) throw new AppError('VALIDATION', { field: 'limitMinor' });
    const price = BigInt(input.limitMinor);
    if (price < band.low || price > band.high) {
      throw new AppError('PRICE_OUT_OF_RANGE', {
        lowMinor: band.low.toString(),
        highMinor: band.high.toString(),
      });
    }
    return price;
  }
  if (!session.open)
    throw new AppError('MARKET_CLOSED', { opensAt: session.opensAt.toISOString() });
  const facing = await best(db, stock.id, input.side === 'buy' ? 'sell' : 'buy');
  if (facing === undefined) throw new AppError('NO_LIQUIDITY');
  const slippage = input.slippageBps ?? policy.slippageBps;
  if (slippage > policy.maxSlippageBps) throw new AppError('VALIDATION', { field: 'slippageBps' });
  return marketCap(input.side, facing.price_minor, slippage, band);
}

const requireListed = (stock: StockRow) => {
  if (stock.status === 'halted') throw new AppError('STOCK_HALTED');
  if (stock.status !== 'listed') throw new AppError('NOT_FOUND');
};

export async function placeOrder(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  stockId: string,
  input: OrderInput,
): Promise<{ id: string }> {
  await limit(deps, 'stocks.order', actor.characterId);
  return once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'stocks.order',
      key,
      request: { stockId, input },
    },
    async (trx) => {
      await lockFor(trx, 'stock', stockId);
      const now = deps.clock.now();
      let stock = await stockById(trx, actor.worldId, stockId);
      requireListed(stock);
      const banned = await activeRestriction(trx, actor.characterId, 'trade', now);
      if (banned !== undefined) {
        throw new AppError('TRADE_BANNED', { until: banned.ends_at.toISOString() });
      }
      const terms = await marketTerms(trx, stock.exchange_id, now);
      const { policy, session } = terms;
      if (session.open) stock = openDay(stock, session, policy);
      const party = await tradingParty(trx, actor, input.companyId);
      if (party.kind === 'company' && party.id === stock.company_id) {
        throw new AppError('OWNERSHIP_LOOP');
      }
      const quantity = BigInt(input.shares);
      const largest = (stock.total_shares * BigInt(policy.maxOrderBps)) / 10_000n;
      if (quantity > largest) throw new AppError('LIMIT_REACHED', { max: largest.toString() });
      const days = input.days ?? policy.orderDays[1] ?? 7;
      if (!policy.orderDays.includes(days)) throw new AppError('VALIDATION', { field: 'days' });
      const price = await orderPrice(trx, stock, terms, input);

      const mine = await trx
        .selectFrom('stock_orders')
        .select(['id', 'side', 'price_minor', 'stock_id'])
        .where('status', '=', 'open')
        .where('source', '=', 'player')
        .where((eb) =>
          eb.or([
            eb('placed_by', '=', actor.characterId),
            eb.and([eb('party_kind', '=', party.kind), eb('party_id', '=', party.id)]),
          ]),
        )
        .execute();
      if (mine.length >= policy.maxOpenOrders) {
        throw new AppError('LIMIT_REACHED', { max: policy.maxOpenOrders });
      }
      const crosses = mine.some(
        (order) =>
          order.stock_id === stockId &&
          order.side !== input.side &&
          (input.side === 'buy' ? order.price_minor <= price : order.price_minor >= price),
      );
      if (crosses) throw new AppError('SELF_TRADE');

      const account = await ledgerOf(trx, stock, party);
      const id = newId(deps);
      const values = {
        id,
        world_id: actor.worldId,
        stock_id: stockId,
        side: input.side,
        kind: input.kind,
        source: 'player' as const,
        party_kind: party.kind,
        party_id: party.id,
        placed_by: actor.characterId,
        account_id: account.accountId,
        quantity,
        price_minor: price,
        expires_at: input.kind === 'market' ? null : new Date(now.getTime() + days * 86_400_000),
        created_at: now,
      };
      if (input.side === 'sell') {
        const held = await heldBy(trx, stock, party, true);
        const free = held.shares - held.reserved;
        if (free < quantity) throw new AppError('NO_STOCK', { have: free.toString() });
        await reserveShares(trx, stock, party, quantity);
      }
      const order = await trx
        .insertInto('stock_orders')
        .values(values)
        .returningAll()
        .executeTakeFirstOrThrow();
      if (input.side === 'buy') {
        const holdId = await holdRest(trx, deps, stock, order, policy);
        await trx
          .updateTable('stock_orders')
          .set({ hold_id: holdId })
          .where('id', '=', id)
          .execute();
      }
      const round = new Round();
      round.tell(party, 'stocks', 'balance');
      if (session.open) {
        stock = await match(trx, deps, stock, policy, round, id);
        if (input.kind === 'market') {
          const rest = await trx
            .selectFrom('stock_orders')
            .selectAll()
            .where('id', '=', id)
            .executeTakeFirstOrThrow();
          if (rest.status === 'open') {
            await closeOrder(trx, deps, stock, rest, 'cancelled', 'خلصت الكمية ضمن حد الانزلاق');
          }
        }
        await saveStock(trx, stock, now);
      }
      await round.flush(trx, deps, actor.worldId);
      return { id };
    },
  );
}

export async function cancelOrder(deps: Deps, actor: PlayerActor, trx: Trx, id: string) {
  const known = found(
    await trx
      .selectFrom('stock_orders')
      .select(['stock_id', 'party_kind', 'party_id'])
      .where('id', '=', id)
      .where('world_id', '=', actor.worldId)
      .where('source', '=', 'player')
      .executeTakeFirst(),
  );
  if (known.party_kind === 'character' && known.party_id !== actor.characterId) {
    throw new AppError('NOT_FOUND');
  }
  if (known.party_kind === 'company') await access(trx, actor, known.party_id ?? '', 'money');
  await lockFor(trx, 'stock', known.stock_id);
  const order = await trx
    .selectFrom('stock_orders')
    .selectAll()
    .where('id', '=', id)
    .executeTakeFirstOrThrow();
  if (order.status !== 'open') throw new AppError('STAGE_PASSED');
  const stock = await stockById(trx, actor.worldId, order.stock_id);
  await closeOrder(trx, deps, stock, order, 'cancelled', 'ألغيته أنت');
  const party = partyOf(order);
  const round = new Round();
  if (party !== null) round.tell(party, 'stocks', 'balance');
  await round.flush(trx, deps, actor.worldId);
}

/* ---------- صانع السوق والدقيقة ---------- */

/** يسحب أوامر النظام السابقة ويفك أسهمها. */
async function clearQuotes(trx: Trx, deps: Deps, stock: StockRow): Promise<void> {
  await trx
    .deleteFrom('stock_orders')
    .where('stock_id', '=', stock.id)
    .where('source', '=', 'system')
    .where('status', '=', 'open')
    .where('filled', '=', 0n)
    .execute();
  await trx
    .updateTable('stock_orders')
    .set({ status: 'cancelled', closed_at: deps.clock.now() })
    .where('stock_id', '=', stock.id)
    .where('source', '=', 'system')
    .where('status', '=', 'open')
    .execute();
  const pool = await heldBy(trx, stock, SYSTEM_HOLDER, true);
  await reserveShares(trx, stock, SYSTEM_HOLDER, pool.shares === 0n ? 0n : -pool.reserved);
}

/** أوامر جديدة حول القيمة العادلة، بحدود ما يملكه النظام فعلاً. */
async function putQuotes(
  trx: Trx,
  deps: Deps,
  stock: StockRow,
  policy: ExchangePolicy,
  now: Date,
): Promise<void> {
  const pool = await heldBy(trx, stock, SYSTEM_HOLDER, true);
  // شراؤه من نقد السوق، والبايع لازم يملك، فما يحتاج سقفاً إلا في شركات اللاعبين.
  const ceiling = (stock.total_shares * BigInt(policy.maker.maxPoolBps)) / 10_000n;
  const room = ceiling > pool.shares ? ceiling - pool.shares : 0n;
  const quotes = makerQuotes({
    seed: stock.seed,
    at: now,
    fairMinor: stock.fair_minor,
    totalShares: stock.total_shares,
    pressureBps: stock.pressure_bps,
    policy: policy.maker,
    sellable: pool.shares,
    buyable: stock.company_id === null ? stock.total_shares : room,
    ...bandOf(stock),
  });
  if (quotes.length === 0) return;
  await trx
    .insertInto('stock_orders')
    .values(
      quotes.map((quote) => ({
        id: newId(deps),
        world_id: stock.world_id,
        stock_id: stock.id,
        side: quote.side,
        kind: 'limit' as const,
        source: 'system' as const,
        quantity: quote.shares,
        price_minor: quote.priceMinor,
        created_at: now,
      })),
    )
    .execute();
  const selling = quotes.reduce((sum, q) => sum + (q.side === 'sell' ? q.shares : 0n), 0n);
  await reserveShares(trx, stock, SYSTEM_HOLDER, selling);
}

/** تداول مستثمري النظام بينهم: يغيّر السعر ولا يغيّر الملكية، ومسجل بمصدره. */
async function systemActivity(trx: Trx, deps: Deps, stock: StockRow, now: Date): Promise<StockRow> {
  const [bid, ask] = await Promise.all(
    (['buy', 'sell'] as const).map((side) =>
      trx
        .selectFrom('stock_orders')
        .select('price_minor')
        .where('stock_id', '=', stock.id)
        .where('side', '=', side)
        .where('status', '=', 'open')
        .where('source', '=', 'system')
        .orderBy('price_minor', side === 'buy' ? 'desc' : 'asc')
        .limit(1)
        .executeTakeFirst(),
    ),
  );
  if (bid === undefined && ask === undefined) return stock;
  const bidMinor = bid?.price_minor ?? ask?.price_minor ?? stock.fair_minor;
  const trade = systemTrade({
    seed: stock.seed,
    at: now,
    bidMinor,
    askMinor: ask?.price_minor ?? bidMinor,
    depthMinor: makerDepthMinor(stock.fair_minor, stock.total_shares),
  });
  if (trade === null) return stock;
  await trx
    .insertInto('stock_trades')
    .values({
      id: newId(deps),
      world_id: stock.world_id,
      stock_id: stock.id,
      price_minor: trade.priceMinor,
      shares: trade.shares,
      source: 'system',
      created_at: now,
    })
    .execute();
  return recordTrade(stock, trade.priceMinor, trade.shares, true);
}

async function fireAlerts(trx: Trx, deps: Deps, stock: StockRow, round: Round): Promise<void> {
  const last = stock.last_minor;
  if (last === null) return;
  const due = await trx
    .updateTable('stock_alerts')
    .set({ fired_at: deps.clock.now() })
    .where('stock_id', '=', stock.id)
    .where('fired_at', 'is', null)
    .where((eb) =>
      eb.or([
        eb.and([eb('direction', '=', 'above'), eb('price_minor', '<=', last)]),
        eb.and([eb('direction', '=', 'below'), eb('price_minor', '>=', last)]),
      ]),
    )
    .returningAll()
    .execute();
  for (const alert of due) {
    await notify(trx, deps, {
      worldId: stock.world_id,
      characterId: alert.character_id,
      eventKey: `stock-alert:${alert.id}`,
      kind: 'stock_alert',
      subject: stock.name,
      amountMinor: last,
      currency: currencyOf(stock),
      link: { type: 'module', id: 'stocks', ref: stock.id },
    });
    round.tell({ kind: 'character', id: alert.character_id }, 'notification', 'stocks');
  }
}

async function expireOrders(trx: Trx, deps: Deps, stock: StockRow, now: Date, round: Round) {
  const rows = await trx
    .selectFrom('stock_orders')
    .selectAll()
    .where('stock_id', '=', stock.id)
    .where('status', '=', 'open')
    .where('expires_at', '<=', now)
    .execute();
  for (const order of rows) {
    await closeOrder(trx, deps, stock, order, 'expired', 'خلصت مدة الأمر');
    const party = partyOf(order);
    if (party !== null) round.tell(party, 'stocks', 'balance');
  }
}

/** أعمال وحدة التقارير والتوزيعات، وتُسجل من ملفها حتى يبقى المحرك مستقلاً. */
type Chore = (trx: Trx, deps: Deps, stock: StockRow, now: Date, round: Round) => Promise<StockRow>;
const CHORES: Chore[] = [];
export const registerChore = (chore: Chore): void => {
  CHORES.push(chore);
};

export async function tickStock(trx: Trx, deps: Deps, id: string): Promise<void> {
  await lockFor(trx, 'stock', id);
  const now = deps.clock.now();
  const row = await trx.selectFrom('stocks').selectAll().where('id', '=', id).executeTakeFirst();
  if (row === undefined || (row.status !== 'listed' && row.status !== 'halted')) return;
  const { policy, session } = await marketTerms(trx, row.exchange_id, now);
  const round = new Round();
  const fair = await fairNow(trx, row, now);
  let stock: StockRow = {
    ...row,
    pressure_bps: fadePressure(
      row.pressure_bps,
      (now.getTime() - row.ticked_at.getTime()) / 60_000,
    ),
    fair_at: fair === row.fair_minor && row.company_id !== null ? row.fair_at : now,
    fair_minor: fair,
    ticked_at: now,
  };
  await expireOrders(trx, deps, stock, now, round);
  for (const chore of CHORES) stock = await chore(trx, deps, stock, now, round);
  await clearQuotes(trx, deps, stock);
  if (session.open && stock.status === 'listed') {
    stock = openDay(stock, session, policy);
    await putQuotes(trx, deps, stock, policy, now);
    stock = await match(trx, deps, stock, policy, round);
    stock = await systemActivity(trx, deps, stock, now);
    await fireAlerts(trx, deps, stock, round);
  }
  await saveStock(trx, stock, now);
  await round.flush(trx, deps, stock.world_id);
}

const PER_BATCH = 6;

/** عدد قليل من الأسهم في كل معاملة، فما ينتظر أمر لاعب أكثر من جزء من الثانية. */
export async function tickBatch(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now().getTime();
  const minute = new Date(Math.floor(now / 60_000) * 60_000);
  const due = await trx
    .selectFrom('stocks as s')
    .innerJoin('worlds as w', 'w.id', 's.world_id')
    .select('s.id')
    .where('s.status', 'in', ['listed', 'halted'])
    .where((eb) =>
      eb.or([
        eb.and([eb('w.kind', '=', 'play'), eb('s.ticked_at', '<', minute)]),
        // عوالم العرض كثيرة وزائرها واحد، فتكفيها جولة كل عشر دقائق.
        eb.and([eb('w.kind', '=', 'demo'), eb('s.ticked_at', '<', new Date(now - 600_000))]),
      ]),
    )
    .orderBy('s.ticked_at')
    .orderBy('s.id')
    .limit(PER_BATCH + 1)
    .execute();
  for (const { id } of due.slice(0, PER_BATCH)) await tickStock(trx, deps, id);
  return due.length > PER_BATCH;
}

/* ---------- المؤشر ---------- */

/** قيمة المؤشر × 100 من القيمة السوقية الحالية والمقسوم. */
export async function indexNow(
  db: DbOrTrx,
  worldId: string,
  exchange: ExchangeId,
): Promise<number> {
  const { rows } = await sql<{ value: string | null }>`
    select round(sum(coalesce(s.last_minor, s.prev_close_minor)::numeric * s.total_shares) / e.divisor)::text as value
      from stock_exchanges e
      join stocks s on s.world_id = e.world_id and s.exchange_id = e.id and s.status in ('listed', 'halted')
     where e.world_id = ${worldId} and e.id = ${exchange}
     group by e.divisor`.execute(db);
  return Number(rows[0]?.value ?? 0);
}

/** إدراج شركة أو شطبها يغير المقسوم بنفس النسبة، فلا يقفز المؤشر. */
export async function rebaseIndex(
  trx: Trx,
  worldId: string,
  exchange: ExchangeId,
  change: () => Promise<void>,
): Promise<void> {
  const capital = async () => {
    const { rows } = await sql<{ cap: string | null }>`
      select sum(coalesce(last_minor, prev_close_minor)::numeric * total_shares)::text as cap
        from stocks where world_id = ${worldId} and exchange_id = ${exchange} and status in ('listed', 'halted')`.execute(
      trx,
    );
    return rows[0]?.cap ?? '0';
  };
  await lockFor(trx, 'exchange', `${worldId}:${exchange}`);
  const before = await capital();
  await change();
  const after = await capital();
  if (before === '0' || after === '0' || before === after) return;
  await sql`update stock_exchanges set divisor = divisor * ${after}::numeric / ${before}::numeric
             where world_id = ${worldId} and id = ${exchange}`.execute(trx);
}

/** يحفظ قيمة المؤشر لليوم الحالي أثناء الجلسات. */
export async function saveIndexes(trx: Trx, deps: Deps): Promise<void> {
  const now = deps.clock.now();
  const rows = await trx.selectFrom('stock_exchanges').select(['world_id', 'id']).execute();
  for (const row of rows) {
    const { session } = await marketTerms(trx, row.id, now);
    if (!session.open) continue;
    const value = BigInt(await indexNow(trx, row.world_id, row.id));
    await trx
      .insertInto('exchange_days')
      .values({
        world_id: row.world_id,
        exchange_id: row.id,
        day_key: session.dayKey,
        open_index: value,
        close_index: value,
      })
      .onConflict((oc) =>
        oc.columns(['world_id', 'exchange_id', 'day_key']).doUpdateSet({ close_index: value }),
      )
      .execute();
  }
}

export const lastReport = (stock: Pick<StockRow, 'code'>, now: Date) => reportAt(stock.code, now);
