/**
 * أحداث الشركات المدرجة: النتائج الأسبوعية، والتوزيعات بتاريخ استحقاق، والشطب، والرقابة على التداول.
 * التوزيع يُدفع مرة واحدة لمن كان مالكاً لحظة الاستحقاق المعلنة، حتى لو باع بعدها بدقيقة.
 */
import {
  type ExchangeId,
  EXCHANGE_IDS,
  EXCHANGES,
  LISTED,
  reportTime,
  SECTORS,
  sessionOf,
  stockFairMinor,
  stockReport,
  toRiyals,
} from '@sumu/economy';
import { sql } from 'kysely';
import type { PartyKind } from '../db/economy-tables.ts';
import { lockFor } from '../db/lock.ts';
import { json } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { newId } from '../util/ids.ts';
import { booksOf, dayKey, pnl, recentDays } from './books.ts';
import { registerCompanyEnd } from './company-end.ts';
import { listedStock } from './company-listing.ts';
import { type CompanyRow, controls, equityOf } from './companies.ts';
import { notify } from './events.ts';
import {
  addNews,
  bandFor,
  closeOrder,
  currencyOf,
  factsOf,
  lastReport,
  marketSeed,
  marketTerms,
  priceOf,
  rebaseIndex,
  registerChore,
  Round,
  type StockRow,
} from './exchange.ts';
import { registerWealthSource, tally } from './finance.ts';
import { closeHold } from './ledger.ts';
import { company as firm, partyName, type PartyRef, settle } from './party.ts';
import { setting } from './settings.ts';
import {
  addResult,
  giveShares,
  heldBy,
  realHolders,
  reserveShares,
  SYSTEM_HOLDER,
  takeShares,
} from './stock-register.ts';

/* ---------- افتتاح الأسواق ---------- */

/** يفتح أسواق العالم وشركاتها الأصلية. آمن للتكرار، ويضيف الجديد فقط. */
export async function openExchanges(
  trx: Trx,
  deps: Deps,
  worldId: string,
  exchanges: readonly ExchangeId[] = EXCHANGE_IDS,
): Promise<void> {
  const now = deps.clock.now();
  const { value: policy } = await setting(trx, 'exchange.policy', now);
  const known = await trx
    .selectFrom('stock_exchanges')
    .select('id')
    .where('world_id', '=', worldId)
    .execute();
  for (const id of exchanges) {
    if (known.some((row) => row.id === id)) continue;
    const { currency } = EXCHANGES[id];
    const seed = newId(deps);
    const firms = LISTED.filter((item) => item.exchange === id);
    const session = sessionOf(id, policy, now);
    const rows = firms.map((item) => {
      const totalShares = BigInt(item.millions) * 1_000_000n;
      const facts = {
        code: item.code,
        exchange: id,
        sector: item.sector,
        seed: newId(deps),
        marketSeed: seed,
        baseMinor: item.baseMinor,
        vol: item.vol,
        payoutBps: item.payoutBps,
        totalShares,
      };
      return { item, facts, totalShares, fair: stockFairMinor(facts, now) };
    });
    const cap = rows.reduce((sum, row) => sum + row.fair * row.totalShares, 0n);
    await trx
      .insertInto('stock_exchanges')
      // المؤشر يبدأ من 1,000 نقطة، ومخزن مضروباً في 100.
      .values({
        world_id: worldId,
        id,
        currency,
        divisor: (cap / 100_000n).toString(),
        market_seed: seed,
        created_at: now,
      })
      .execute();
    const stocks = rows.map(({ item, facts, totalShares, fair }) => ({
      id: newId(deps),
      world_id: worldId,
      exchange_id: id,
      code: item.code,
      name: item.name,
      sector: item.sector,
      bio: item.bio,
      seed: facts.seed,
      base_minor: item.baseMinor,
      total_shares: totalShares,
      vol: item.vol,
      payout_bps: item.payoutBps,
      status: 'listed' as const,
      fair_minor: fair,
      fair_at: now,
      prev_close_minor: fair,
      limit_bps: policy.dailyLimitBps,
      day_key: session.dayKey,
      reported_no: lastReport(item, now),
      // أول دقيقة تداول تبدأ من الجولة القادمة.
      ticked_at: new Date(now.getTime() - 60_000),
      listed_at: now,
      created_at: now,
      updated_at: now,
    }));
    await trx.insertInto('stocks').values(stocks).execute();
    await trx
      .insertInto('stock_positions')
      .values(
        stocks.map((row) => ({
          world_id: worldId,
          stock_id: row.id,
          holder_kind: 'system' as const,
          holder_id: SYSTEM_HOLDER.id,
          shares: row.total_shares,
          updated_at: now,
        })),
      )
      .execute();
    // قوائم الأسابيع السابقة للإدراج تعريف بالشركة، وما عليها توزيعات ولا تداول.
    const reports = rows.flatMap(({ facts }, index) =>
      [3, 2, 1, 0].map((back) => {
        const report = stockReport(facts, lastReport(facts, now) - back);
        return {
          world_id: worldId,
          stock_id: stocks[index]?.id ?? '',
          no: report.no,
          from_at: report.from,
          to_at: report.to,
          revenue_minor: report.revenueMinor,
          profit_minor: report.profitMinor,
          published_at: report.to,
        };
      }),
    );
    await trx.insertInto('stock_reports').values(reports).execute();
  }
}

/* ---------- النتائج والتوزيعات ---------- */

const millions = (minor: bigint) => {
  const value = Number(minor) / 100;
  return Math.abs(value) >= 1_000_000
    ? `${(value / 1_000_000).toFixed(1)} مليون`
    : Math.round(value).toLocaleString('en-US');
};

export async function announceDividend(
  trx: Trx,
  deps: Deps,
  stock: StockRow,
  totalMinor: bigint,
  sourceKey: string,
  holdId: string | null,
): Promise<void> {
  const now = deps.clock.now();
  const { value: policy } = await setting(trx, 'exchange.policy', now);
  const recordAt = new Date(now.getTime() + policy.dividendNoticeHours * 3_600_000);
  await trx
    .insertInto('stock_dividends')
    .values({
      id: newId(deps),
      world_id: stock.world_id,
      stock_id: stock.id,
      total_minor: totalMinor,
      record_at: recordAt,
      hold_id: holdId,
      source_key: sourceKey,
      announced_at: now,
    })
    .execute();
  const perShare = (Number((totalMinor * 1_000n) / stock.total_shares) / 100_000).toFixed(3);
  await addNews(
    trx,
    deps,
    stock,
    'dividend',
    `${stock.name} توزّع ${perShare} للسهم`,
    `الاستحقاق لمن يملك السهم بعد ${policy.dividendNoticeHours} ساعة من الإعلان، ويُدفع مرة واحدة.`,
  );
}

async function publishReport(
  trx: Trx,
  deps: Deps,
  stock: StockRow,
  now: Date,
  round: Round,
): Promise<StockRow> {
  const no = lastReport(stock, now);
  if (no <= stock.reported_no) return stock;
  if (stock.company_id === null) {
    const report = stockReport(factsOf(stock, await marketSeed(trx, stock)), no);
    await trx
      .insertInto('stock_reports')
      .values({
        world_id: stock.world_id,
        stock_id: stock.id,
        no,
        from_at: report.from,
        to_at: report.to,
        revenue_minor: report.revenueMinor,
        profit_minor: report.profitMinor,
        dividend_minor: report.dividendMinor,
        published_at: now,
      })
      .execute();
    const tone =
      report.surprise > 0.25
        ? 'أعلى من المعتاد'
        : report.surprise < -0.25
          ? 'أقل من المعتاد'
          : 'قريب من المعتاد';
    await addNews(
      trx,
      deps,
      stock,
      'results',
      `نتائج ${stock.name}: الربح ${tone}`,
      `ربح الأسبوع ${millions(report.profitMinor)} من مبيعات ${millions(report.revenueMinor)}.`,
    );
    if (report.dividendMinor > 0n) {
      await announceDividend(trx, deps, stock, report.dividendMinor, `report:${no}`, null);
    }
  } else {
    const company = await trx
      .selectFrom('companies')
      .selectAll()
      .where('id', '=', stock.company_id)
      .executeTakeFirstOrThrow();
    const [rows, equity] = await Promise.all([
      booksOf(trx, company.id, recentDays(now, 8).slice(0, 7)),
      equityOf(trx, company, now),
    ]);
    const week = pnl(rows);
    await trx
      .insertInto('stock_reports')
      .values({
        world_id: stock.world_id,
        stock_id: stock.id,
        no,
        from_at: reportTime(stock.code, no - 1),
        to_at: reportTime(stock.code, no),
        revenue_minor: week.sales,
        profit_minor: week.net,
        assets_minor: equity.net + equity.debt,
        debt_minor: equity.debt,
        published_at: now,
      })
      .execute();
    await addNews(
      trx,
      deps,
      stock,
      'results',
      `نتائج ${stock.name}`,
      `${week.net >= 0n ? 'ربح' : 'خسارة'} الأسبوع ${millions(week.net < 0n ? -week.net : week.net)}، وحقوق الملاك ${millions(equity.net)}.`,
    );
  }
  const holders = await realHolders(trx, stock);
  for (const holder of holders.slice(0, 200)) round.tell(holder, 'stocks');
  return { ...stock, reported_no: no };
}

/** يدفع التوزيعات التي حل استحقاقها لمن يملك السهم الآن. */
async function payDividends(
  trx: Trx,
  deps: Deps,
  stock: StockRow,
  now: Date,
  round: Round,
): Promise<StockRow> {
  const due = await trx
    .selectFrom('stock_dividends')
    .selectAll()
    .where('stock_id', '=', stock.id)
    .where('status', '=', 'announced')
    .where('record_at', '<=', now)
    .orderBy('record_at')
    .execute();
  for (const dividend of due) {
    const holders = await realHolders(trx, stock);
    if (dividend.hold_id !== null) await closeHold(trx, deps, dividend.hold_id, 'captured');
    const from =
      stock.company_id === null ? ({ system: 'market' } as const) : firm(stock.company_id);
    let rest = dividend.total_minor;
    for (const holder of holders) {
      const amount = (dividend.total_minor * holder.shares) / stock.total_shares;
      if (amount === 0n) continue;
      rest -= amount;
      await trx
        .insertInto('stock_dividend_payments')
        .values({
          world_id: stock.world_id,
          dividend_id: dividend.id,
          holder_kind: holder.kind,
          holder_id: holder.id,
          shares: holder.shares,
          amount_minor: amount,
          paid_at: now,
        })
        .execute();
      const moved = await settle(trx, deps, {
        worldId: stock.world_id,
        kind: 'dividend',
        dedupeKey: `stock-dividend:${dividend.id}:${holder.id}`,
        currency: currencyOf(stock),
        from,
        to: holder,
        amountMinor: amount,
        fromKind: 'dividend',
        toKind: 'dividend',
        subject: stock.name,
      });
      await addResult(trx, deps, stock, holder, { dividends: amount });
      round.tell(holder, 'stocks', 'balance');
      if (holder.kind !== 'character') continue;
      round.tell(holder, 'notification');
      await notify(trx, deps, {
        worldId: stock.world_id,
        characterId: holder.id,
        eventKey: `stock-dividend:${dividend.id}`,
        kind: 'dividend',
        subject: stock.name,
        amountMinor: amount,
        currency: currencyOf(stock),
        link: { type: 'entry', id: moved.toEntry.id },
      });
    }
    // نصيب مستثمري النظام من شركة لاعبين يخرج من خزينتها مثل غيرهم، والكسور تبقى لها.
    const pool = await heldBy(trx, stock, SYSTEM_HOLDER);
    const poolPart = (dividend.total_minor * pool.shares) / stock.total_shares;
    if (stock.company_id !== null && poolPart > 0n && poolPart <= rest) {
      await settle(trx, deps, {
        worldId: stock.world_id,
        kind: 'dividend',
        dedupeKey: `stock-dividend:${dividend.id}:system`,
        currency: currencyOf(stock),
        from: firm(stock.company_id),
        to: { system: 'market' },
        amountMinor: poolPart,
        fromKind: 'dividend',
        toKind: 'dividend',
        subject: stock.name,
      });
    }
    await trx
      .updateTable('stock_dividends')
      .set({ status: 'paid', closed_at: now })
      .where('id', '=', dividend.id)
      .execute();
  }
  return stock;
}

registerChore(payDividends);
registerChore(publishReport);

/* ---------- الخروج من السوق ---------- */

/** يوقف سهماً نهائياً: كل أمر مفتوح يرجع لصاحبه كاملاً، والتوزيع المعلن ينلغي. */
export async function delist(
  trx: Trx,
  deps: Deps,
  stock: StockRow,
  title: string,
  body: string,
): Promise<void> {
  await lockFor(trx, 'stock', stock.id);
  const now = deps.clock.now();
  const round = new Round();
  const orders = await trx
    .selectFrom('stock_orders')
    .selectAll()
    .where('stock_id', '=', stock.id)
    .where('status', '=', 'open')
    .execute();
  for (const order of orders) {
    await closeOrder(trx, deps, stock, order, 'cancelled', 'انشطب السهم من السوق');
    if (order.party_kind !== null && order.party_id !== null) {
      round.tell({ kind: order.party_kind, id: order.party_id }, 'stocks', 'balance');
    }
  }
  const dividends = await trx
    .updateTable('stock_dividends')
    .set({ status: 'cancelled', closed_at: now })
    .where('stock_id', '=', stock.id)
    .where('status', '=', 'announced')
    .returning('hold_id')
    .execute();
  for (const { hold_id } of dividends) {
    if (hold_id !== null) await closeHold(trx, deps, hold_id, 'released');
  }
  await rebaseIndex(trx, stock.world_id, stock.exchange_id, async () => {
    await trx
      .updateTable('stocks')
      .set({ status: 'delisted', updated_at: now })
      .where('id', '=', stock.id)
      .execute();
  });
  await addNews(trx, deps, stock, 'trouble', title, body);
  await round.flush(trx, deps, stock.world_id);
}

/** يلغي أوامر طرف واكتتاباته المفتوحة ويرجع له كل المحجوز. */
export async function withdrawTrading(trx: Trx, deps: Deps, party: PartyRef): Promise<void> {
  const orders = await trx
    .selectFrom('stock_orders as o')
    .innerJoin('stocks as s', 's.id', 'o.stock_id')
    .select(['o.id', 'o.stock_id'])
    .where('o.party_kind', '=', party.kind)
    .where('o.party_id', '=', party.id)
    .where('o.status', '=', 'open')
    .orderBy('o.stock_id')
    .execute();
  for (const { id, stock_id } of orders) {
    await lockFor(trx, 'stock', stock_id);
    const order = await trx
      .selectFrom('stock_orders')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    if (order.status !== 'open') continue;
    const stock = await trx
      .selectFrom('stocks')
      .selectAll()
      .where('id', '=', stock_id)
      .executeTakeFirstOrThrow();
    await closeOrder(trx, deps, stock, order, 'cancelled', 'انسحب صاحب الأمر من السوق');
  }
  const open = await trx
    .updateTable('stock_subscriptions')
    .set({ status: 'cancelled', closed_at: deps.clock.now() })
    .where('party_kind', '=', party.kind)
    .where('party_id', '=', party.id)
    .where('status', '=', 'open')
    .returning('hold_id')
    .execute();
  for (const { hold_id } of open) await closeHold(trx, deps, hold_id, 'released');
}

/** كل أسهم الطرف في السوق، من السجلين. */
async function stocksOf(db: DbOrTrx, party: PartyRef): Promise<StockRow[]> {
  const [own, listed] = await Promise.all([
    db
      .selectFrom('stock_positions as p')
      .innerJoin('stocks as s', 's.id', 'p.stock_id')
      .selectAll('s')
      .where('p.holder_kind', '=', party.kind)
      .where('p.holder_id', '=', party.id)
      .execute(),
    db
      .selectFrom('company_shares as p')
      .innerJoin('stocks as s', 's.company_id', 'p.company_id')
      .selectAll('s')
      .where('p.holder_kind', '=', party.kind)
      .where('p.holder_id', '=', party.id)
      .where('s.status', 'in', ['listed', 'halted'])
      .execute(),
  ]);
  return [...own, ...listed].sort((a, b) => a.id.localeCompare(b.id));
}

const QUICK_SALE_BPS = 9_700n;

/** مستثمرو النظام يستلمون أسهم طرف خارج من السوق، بمقابل للشركة وبلا مقابل للحساب المحذوف. */
export async function surrenderStocks(
  trx: Trx,
  deps: Deps,
  party: PartyRef,
  paid: boolean,
): Promise<void> {
  await withdrawTrading(trx, deps, party);
  const now = deps.clock.now();
  for (const { id } of await stocksOf(trx, party)) {
    await lockFor(trx, 'stock', id);
    const stock = await trx
      .selectFrom('stocks')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    const held = await heldBy(trx, stock, party, true);
    const free = held.shares - held.reserved;
    if (free <= 0n) continue;
    await reserveShares(trx, stock, party, free);
    await takeShares(trx, deps, stock, party, free);
    await giveShares(trx, deps, stock, SYSTEM_HOLDER, free, 0n);
    const value = (priceOf(stock) * free * QUICK_SALE_BPS) / 10_000n;
    if (!paid || value === 0n) continue;
    await settle(trx, deps, {
      worldId: stock.world_id,
      kind: 'stock_trade',
      dedupeKey: `stock-exit:${stock.id}:${party.id}:${now.toISOString()}`,
      currency: currencyOf(stock),
      from: { system: 'market' },
      to: party,
      amountMinor: value,
      fromKind: 'stock_sell',
      toKind: 'stock_sell',
      subject: stock.name,
    });
  }
}

async function leaveMarket(trx: Trx, deps: Deps, company: CompanyRow): Promise<void> {
  const stock = await listedStock(trx, company.id);
  if (stock === undefined || stock.status === 'offering') return;
  await delist(
    trx,
    deps,
    stock,
    `شطب ${stock.name} من السوق`,
    'الشركة دخلت التصفية. كل الأوامر المفتوحة رجعت لأصحابها، والباقي بعد الديون يتوزع على الملاك بقدر أسهمهم.',
  );
}

registerCompanyEnd({
  seize: leaveMarket,
  settle: leaveMarket,
  sell: (trx, deps, company) => surrenderStocks(trx, deps, firm(company.id), true),
  merge: async (trx, deps, company, into) => {
    await leaveMarket(trx, deps, company);
    await withdrawTrading(trx, deps, firm(company.id));
    await sql`
      insert into stock_positions as held (world_id, stock_id, holder_kind, holder_id, shares, cost_minor, updated_at)
      select world_id, stock_id, 'company', ${into.id}, shares, cost_minor, ${deps.clock.now()}
        from stock_positions where holder_kind = 'company' and holder_id = ${company.id}
      on conflict (stock_id, holder_kind, holder_id) do update
        set shares = held.shares + excluded.shares, cost_minor = held.cost_minor + excluded.cost_minor`.execute(
      trx,
    );
    await trx
      .deleteFrom('stock_positions')
      .where('holder_kind', '=', 'company')
      .where('holder_id', '=', company.id)
      .execute();
  },
});

/** أسهم السوق بآخر سعر. حصص الشركات المدرجة تبقى بقيمتها الدفترية في مصدرها، فلا تنفخها صفقة صغيرة. */
registerWealthSource(async (db, owners, now) => {
  const rows = await db
    .selectFrom('stock_positions as p')
    .innerJoin('stocks as s', 's.id', 'p.stock_id')
    .select(['p.holder_id', 'p.shares', 's.last_minor', 's.prev_close_minor', 's.exchange_id'])
    .where('p.holder_kind', '=', 'character')
    .where('p.holder_id', 'in', owners)
    .execute();
  return {
    kind: 'stocks',
    assets: tally(
      rows,
      (row) => row.holder_id,
      (row) => toRiyals(priceOf(row) * row.shares, currencyOf(row), now),
    ),
  };
});

/* ---------- الرقابة ---------- */

interface Pair {
  stock_id: string;
  world_id: string;
  name: string;
  a_kind: PartyKind;
  a_id: string;
  b_kind: PartyKind;
  b_id: string;
  shares: bigint;
  value_minor: bigint;
  trades: number;
  both: boolean;
  same_actor: boolean;
}

/** يبحث عن تداول دائري أو بين حسابات مترابطة خلال يوم. النتيجة بلاغ يراجعه شخص، بلا عقوبة. */
export async function watchTrading(trx: Trx, deps: Deps): Promise<void> {
  const now = deps.clock.now();
  const { rows } = await sql<Pair>`
    with t as (
      select stock_id, world_id, shares, price_minor * shares as value,
             buyer_kind, buyer_id, seller_kind, seller_id,
             buyer_actor = seller_actor as same_actor,
             buyer_id::text < seller_id::text as forward
        from stock_trades
       where source = 'player' and created_at > ${new Date(now.getTime() - 86_400_000)}
    )
    select t.stock_id, t.world_id, s.name,
           case when forward then buyer_kind else seller_kind end as a_kind,
           case when forward then buyer_id else seller_id end as a_id,
           case when forward then seller_kind else buyer_kind end as b_kind,
           case when forward then seller_id else buyer_id end as b_id,
           sum(t.shares)::bigint as shares, sum(t.value)::bigint as value_minor, count(*)::int as trades,
           (bool_or(forward) and bool_or(not forward)
             and least(sum(t.shares) filter (where forward), sum(t.shares) filter (where not forward)) * 4
                 >= greatest(sum(t.shares) filter (where forward), sum(t.shares) filter (where not forward))) as both,
           bool_or(same_actor) as same_actor
      from t join stocks s on s.id = t.stock_id
     group by 1, 2, 3, 4, 5, 6, 7
    having count(*) >= 4 or bool_or(same_actor)`.execute(trx);
  for (const row of rows) {
    const linked = row.same_actor || (await related(trx, row));
    const circular = row.both && row.trades >= 4;
    if (!linked && !circular) continue;
    const names = await Promise.all([
      partyName(trx, { kind: row.a_kind, id: row.a_id }),
      partyName(trx, { kind: row.b_kind, id: row.b_id }),
    ]);
    const facts = {
      shares: row.shares,
      value_minor: row.value_minor,
      trades: row.trades,
    };
    await trx
      .insertInto('stock_flags')
      .values({
        id: newId(deps),
        world_id: row.world_id,
        stock_id: row.stock_id,
        kind: linked ? 'linked' : 'circular',
        pair_key: `${row.a_id}:${row.b_id}`,
        day_key: dayKey(now),
        parties: json([
          { kind: row.a_kind, id: row.a_id, name: names[0] },
          { kind: row.b_kind, id: row.b_id, name: names[1] },
        ]),
        ...facts,
        created_at: now,
      })
      .onConflict((oc) =>
        oc.columns(['stock_id', 'kind', 'pair_key', 'day_key']).doUpdateSet(facts),
      )
      .execute();
  }
}

/** لاعب وشركة يسيطر عليها طرف واحد في الحقيقة. */
async function related(db: DbOrTrx, row: Pair): Promise<boolean> {
  if (row.a_kind === 'character' && row.b_kind === 'company')
    return controls(db, row.a_id, row.b_id);
  if (row.b_kind === 'character' && row.a_kind === 'company')
    return controls(db, row.b_id, row.a_id);
  return false;
}

/** تداول النظام الدقيق يُحفظ ثمانية أيام للرسم القصير، والشموع اليومية تبقى. */
export async function trimTrades(trx: Trx, before: Date): Promise<void> {
  await trx
    .deleteFrom('stock_trades')
    .where('source', '=', 'system')
    .where('created_at', '<', before)
    .execute();
  await trx
    .deleteFrom('stock_orders')
    .where('source', '=', 'system')
    .where('status', '<>', 'open')
    .where('created_at', '<', before)
    .execute();
}

export const sectorName = (stock: Pick<StockRow, 'sector'>) => SECTORS[stock.sector].name;
export { bandFor, marketTerms };
