import { randomUUID } from 'node:crypto';
import { EXCHANGE_POLICY, orderFees } from '@sumu/economy';
import { describe, expect, it } from 'vitest';
import { transact } from '../db/tx.ts';
import { once, useBusiness } from '../testing/business.ts';
import { PASSWORD, rejection, type TestPlayer, useWorld } from '../testing/index.ts';
import { giveShares, reserveShares, SYSTEM_HOLDER, takeShares } from './stock-register.ts';
import { tickStock } from './exchange.ts';

const world = useWorld();
const business = useBusiness(world);
const { work } = business;

const code = async (promise: Promise<unknown>) => (await rejection(promise)).code;
const feeOf = (minor: bigint) => orderFees(minor, EXCHANGE_POLICY).totalMinor;
const NEVER = new Date('2100-01-01T00:00:00Z');

const stockRow = (ref: string) =>
  world.db.selectFrom('stocks').selectAll().where('code', '=', ref).executeTakeFirstOrThrow();

/** سهم بإقفال معروف وبلا أوامر نظام، فالنتيجة من أوامر اللاعبين وحدهم. */
async function quiet(ref: string, closeMinor = 5_000n) {
  await world.db
    .updateTable('stocks')
    .set({
      prev_close_minor: closeMinor,
      last_minor: null,
      limit_bps: 1_000,
      ticked_at: NEVER,
      day_key: new Date(world.clock.now().getTime() + 3 * 3_600_000).toISOString().slice(0, 10),
    })
    .where('code', '=', ref)
    .execute();
  return stockRow(ref);
}

/** أسهم من محفظة النظام للاعب بتكلفة معلومة. */
async function give(player: TestPlayer, ref: string, shares: bigint, costMinor: bigint) {
  const stock = await stockRow(ref);
  await transact(world.deps, async (trx) => {
    await reserveShares(trx, stock, SYSTEM_HOLDER, shares);
    await takeShares(trx, world.deps, stock, SYSTEM_HOLDER, shares);
    await giveShares(
      trx,
      world.deps,
      stock,
      { kind: 'character', id: player.characterId },
      shares,
      costMinor,
    );
  });
}

const order = (
  player: TestPlayer,
  id: string,
  side: 'buy' | 'sell',
  shares: number,
  limitMinor?: bigint,
  more: { slippageBps?: number; companyId?: string; days?: number } = {},
) =>
  player.api(
    'placeOrder',
    {
      params: { id },
      body: {
        side,
        kind: limitMinor === undefined ? 'market' : 'limit',
        shares: String(shares),
        ...(limitMinor === undefined ? {} : { limitMinor: limitMinor.toString() }),
        ...more,
      },
    },
    once(),
  );

const issued = async (stockId: string) => {
  const rows = await world.db
    .selectFrom('stock_positions')
    .select('shares')
    .where('stock_id', '=', stockId)
    .execute();
  return rows.reduce((sum, row) => sum + row.shares, 0n);
};
const position = async (player: TestPlayer, id: string) =>
  (await player.api('stock', { params: { id } })).position;

describe('الأوامر (القسم 21)', () => {
  it('مثال الملف: 10 بخمسين وما فيه إلا 6 بثمانية وأربعين', async () => {
    const stock = await quiet('SNBL');
    const seller = await world.player('بايع', 0n);
    const buyer = await world.player('مشتري', 1_000_000n);
    await give(seller, 'SNBL', 6n, 24_000n);
    const asked = await order(seller, stock.id, 'sell', 6, 4_800n);
    expect(asked).toMatchObject({ status: 'open', filled: '0' });

    const placed = await order(buyer, stock.id, 'buy', 10, 5_000n);
    expect(placed).toMatchObject({
      status: 'open',
      filled: '6',
      averageMinor: '4800',
      spentMinor: '28800',
    });
    const fee = feeOf(28_800n);
    const restFee = feeOf(48_800n) - fee;
    // الباقي أربعة تحجز 200 ورسومها، وفرق الستة 12 رجع.
    expect(placed.heldMinor).toBe((20_000n + restFee).toString());
    expect(await world.balance(buyer)).toBe(1_000_000n - 28_800n - fee - 20_000n - restFee);
    expect(await world.balance(seller)).toBe(28_800n - fee);
    expect(await position(seller, stock.id)).toMatchObject({
      shares: '0',
      realisedMinor: (28_800n - fee - 24_000n).toString(),
    });
    expect(await position(buyer, stock.id)).toMatchObject({
      shares: '6',
      averageMinor: ((28_800n + fee) / 6n).toString(),
    });
    expect(await issued(stock.id)).toBe(stock.total_shares);

    const cancelled = await buyer.api('cancelOrder', { params: { id: placed.id } });
    expect(cancelled).toMatchObject({ status: 'cancelled', filled: '6', heldMinor: '0' });
    expect(await world.balance(buyer)).toBe(1_000_000n - 28_800n - fee);
    expect(await code(buyer.api('cancelOrder', { params: { id: placed.id } }))).toBe(
      'STAGE_PASSED',
    );
    // صاحب الأمر المنتظر وصله تنبيه مرة وحدة.
    const inbox = await seller.api('notifications', { query: {} });
    expect(inbox.items.filter((item) => item.kind === 'trade_filled')).toHaveLength(1);
  });

  it('السعر الأفضل أول، ثم الأسبق وصولاً', async () => {
    const stock = await quiet('WHAJ');
    const [early, late, cheap] = [
      await world.player('الأول'),
      await world.player('الثاني'),
      await world.player('الأرخص'),
    ];
    const buyer = await world.player('مشتري', 5_000_000n);
    for (const player of [early, late, cheap]) await give(player, 'WHAJ', 10n, 1n);
    await order(early, stock.id, 'sell', 10, 5_000n);
    await order(late, stock.id, 'sell', 10, 5_000n);
    await order(cheap, stock.id, 'sell', 10, 4_900n);
    const bought = await order(buyer, stock.id, 'buy', 15, 5_000n);
    expect(bought).toMatchObject({ status: 'filled', spentMinor: '74000' });
    expect((await position(cheap, stock.id))!.shares).toBe('0');
    expect((await position(early, stock.id))!.shares).toBe('5');
    expect((await position(late, stock.id))!.shares).toBe('10');
  });

  it('ما ينباع سهم غير مملوك ولا محجوز، وما فيه كسور، ولا تداول مع النفس', async () => {
    const stock = await quiet('BRJM');
    const player = await world.player('حريص', 1_000_000n);
    expect(await code(order(player, stock.id, 'sell', 1, 5_000n))).toBe('NO_STOCK');
    await give(player, 'BRJM', 10n, 1n);
    const resting = await order(player, stock.id, 'sell', 8, 5_200n);
    expect(await code(order(player, stock.id, 'sell', 3, 5_300n))).toBe('NO_STOCK');
    expect(await code(order(player, stock.id, 'buy', 1, 5_200n))).toBe('SELF_TRADE');
    // سعر ما يتقاطع مع أمره مسموح.
    await order(player, stock.id, 'buy', 1, 5_100n);
    const raw = await world.fetch(`/v1/stocks/${stock.id}/orders`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${player.token}`,
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify({ side: 'buy', kind: 'limit', shares: '1.5', limitMinor: '5000' }),
    });
    expect(raw.status).toBe(400);
    await player.api('cancelOrder', { params: { id: resting.id } });
    expect((await position(player, stock.id))!.reserved).toBe('0');
  });

  it('حدود اليوم وأكبر أمر وعملة السوق', async () => {
    const stock = await quiet('MOJT');
    const player = await world.player('متابع', 90_000_000n);
    const outside = await rejection(order(player, stock.id, 'buy', 1, 5_501n));
    expect(outside).toMatchObject({
      code: 'PRICE_OUT_OF_RANGE',
      details: { lowMinor: '4500', highMinor: '5500' },
    });
    expect(await code(order(player, stock.id, 'buy', 3_500_001, 4_500n))).toBe('LIMIT_REACHED');
    expect(await code(order(player, stock.id, 'buy', 1_000_000, 5_000n))).toBe(
      'INSUFFICIENT_FUNDS',
    );
    const abroad = await quiet('BHAR');
    expect(await code(order(player, abroad.id, 'buy', 1, 5_000n))).toBe('CURRENCY_MISMATCH');
    await player.api('openAccount', { body: { name: 'درهم', currency: 'AED' } }, once());
    expect(await code(order(player, abroad.id, 'buy', 1, 5_000n))).toBe('INSUFFICIENT_FUNDS');
  });

  it('أمر السوق: ينفذ ضمن حد الانزلاق ويلغي الباقي، وبدون مقابل ينرفض', async () => {
    const stock = await quiet('QFLH');
    const seller = await world.player('بايع');
    const buyer = await world.player('مستعجل', 5_000_000n);
    expect(await code(order(buyer, stock.id, 'buy', 5))).toBe('NO_LIQUIDITY');
    await give(seller, 'QFLH', 30n, 1n);
    await order(seller, stock.id, 'sell', 10, 5_000n);
    await order(seller, stock.id, 'sell', 10, 5_050n);
    await order(seller, stock.id, 'sell', 10, 5_200n);
    const preview = await buyer.api('previewOrder', {
      params: { id: stock.id },
      body: { side: 'buy', kind: 'market', shares: '30' },
    });
    expect(preview).toMatchObject({
      capMinor: '5100',
      expected: { shares: '20', valueMinor: '100500' },
      problem: null,
      marketOpen: true,
    });
    expect(preview.cashMinor).toBe((153_000n + feeOf(153_000n)).toString());
    expect(preview.warnings).toHaveLength(2);
    const done = await order(buyer, stock.id, 'buy', 30);
    expect(done).toMatchObject({ status: 'cancelled', filled: '20', spentMinor: '100500' });
    expect(done.reason).toContain('الانزلاق');
    expect(await world.balance(buyer)).toBe(5_000_000n - 100_500n - feeOf(100_500n));
  });

  it('السوق مقفل: أمر السوق ينرفض، والمحدد ينتظر ويتنفذ مع الافتتاح', async () => {
    const stock = await quiet('DRAA');
    const seller = await world.player('بايع');
    const buyer = await world.player('ساهر', 1_000_000n);
    await give(seller, 'DRAA', 5n, 1n);
    world.clock.set('2026-07-01T21:00:00Z');
    expect(await code(order(buyer, stock.id, 'buy', 5))).toBe('MARKET_CLOSED');
    await order(seller, stock.id, 'sell', 5, 4_900n);
    const waiting = await order(buyer, stock.id, 'buy', 5, 5_000n);
    expect(waiting).toMatchObject({ status: 'open', filled: '0' });
    const { session } = await buyer.api('stock', { params: { id: stock.id } });
    expect(session).toMatchObject({ open: false, opensAt: '2026-07-02T07:00:00.000Z' });
    world.clock.set('2026-07-02T07:01:00Z');
    await transact(world.deps, (trx) => tickStock(trx, world.deps, stock.id));
    const { orders, position: own } = await buyer.api('stock', { params: { id: stock.id } });
    expect(orders).toEqual([]);
    expect(own!.shares).toBe('5');
    const { history } = await buyer.api('portfolio', { query: {} });
    // سعر الأسبق وصولاً: البايع حط أمره أول.
    expect(history[0]).toMatchObject({ status: 'filled', averageMinor: '4900' });
  });

  it('آخر سهم معروض ينباع لواحد فقط', async () => {
    const stock = await quiet('RFUF');
    const seller = await world.player('بايع');
    const buyers = await Promise.all(
      ['أول', 'ثاني', 'ثالث'].map((name) => world.player(`مشتري ${name}`, 100_000n)),
    );
    await give(seller, 'RFUF', 1n, 1n);
    await order(seller, stock.id, 'sell', 1, 5_000n);
    const results = await Promise.allSettled(
      buyers.map((buyer) => order(buyer, stock.id, 'buy', 1)),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const held = await Promise.all(buyers.map((buyer) => position(buyer, stock.id)));
    expect(held.filter((item) => item?.shares === '1')).toHaveLength(1);
    expect(await issued(stock.id)).toBe(stock.total_shares);
  });

  it('نفس المفتاح مرتين أمر واحد، وانتهاء المدة يفك الحجز', async () => {
    const stock = await quiet('LOHA');
    const player = await world.player('صابر', 100_000n);
    const key = once();
    const input = {
      params: { id: stock.id },
      body: { side: 'buy', kind: 'limit', shares: '2', limitMinor: '4600', days: 1 } as const,
    };
    const [first, second] = [
      await player.api('placeOrder', input, key),
      await player.api('placeOrder', input, key),
    ];
    expect(second.id).toBe(first.id);
    expect(await world.balance(player)).toBeLessThan(100_000n);
    world.clock.advance({ hours: 25 });
    await world.db
      .updateTable('stocks')
      .set({ status: 'halted' })
      .where('id', '=', stock.id)
      .execute();
    await transact(world.deps, (trx) => tickStock(trx, world.deps, stock.id));
    expect(await world.balance(player)).toBe(100_000n);
    const { history } = await player.api('portfolio', { query: {} });
    expect(history[0]).toMatchObject({ status: 'expired', reason: 'خلصت مدة الأمر' });
    expect(await code(order(player, stock.id, 'buy', 1, 4_600n))).toBe('STOCK_HALTED');
  });

  it('حساب مجمّد لصاحب أمر منتظر يلغي أمره وحده', async () => {
    const stock = await quiet('AFYA');
    const [frozen, active] = [await world.player('مجمد'), await world.player('نشيط')];
    const buyer = await world.player('مشتري', 1_000_000n);
    for (const player of [frozen, active]) await give(player, 'AFYA', 5n, 1n);
    const stuck = await order(frozen, stock.id, 'sell', 5, 4_900n);
    await order(active, stock.id, 'sell', 5, 5_000n);
    await world.db
      .updateTable('bank_accounts')
      .set({ status: 'frozen' })
      .where('id', '=', frozen.accountId)
      .execute();
    const bought = await order(buyer, stock.id, 'buy', 5, 5_000n);
    expect(bought).toMatchObject({ status: 'filled', averageMinor: '5000' });
    const { status } = await world.db
      .selectFrom('stock_orders')
      .select('status')
      .where('id', '=', stuck.id)
      .executeTakeFirstOrThrow();
    expect(status).toBe('cancelled');
    expect((await position(frozen, stock.id))!.reserved).toBe('0');
  });
});

describe('صانع السوق والأسعار', () => {
  const tick = (id: string) => transact(world.deps, (trx) => tickStock(trx, world.deps, id));

  it('أوامره من أسهم يملكها، والشراء منه ينقص مخزونه ويرفع السعر، وتداوله مفصول', async () => {
    const stock = await stockRow('GHAF');
    const player = await world.player('مستثمر', 5_000_000_000n);
    await tick(stock.id);
    const before = await player.api('stock', { params: { id: stock.id } });
    expect(before.book.bids).toHaveLength(5);
    expect(before.book.asks).toHaveLength(5);
    expect(BigInt(before.book.bids[0]!.priceMinor)).toBeLessThan(
      BigInt(before.book.asks[0]!.priceMinor),
    );
    expect(before.stock.liquidity).toBe('high');
    const best = before.book.asks[0]!;
    const bought = await order(
      player,
      stock.id,
      'buy',
      Number(best.shares),
      BigInt(best.priceMinor),
    );
    expect(bought).toMatchObject({ status: 'filled', averageMinor: best.priceMinor });
    const row = await stockRow('GHAF');
    expect(row.pressure_bps).toBeGreaterThan(0);
    expect(row.volume).toBe(BigInt(best.shares));
    expect(row.last_minor).toBe(BigInt(best.priceMinor));
    expect(await issued(stock.id)).toBe(stock.total_shares);
    for (let minute = 0; minute < 12; minute += 1) {
      world.clock.advance({ minutes: 1 });
      await tick(stock.id);
    }
    const after = await player.api('stock', { params: { id: stock.id } });
    expect(BigInt(after.day.systemVolume)).toBeGreaterThan(0n);
    expect(after.day.playerVolume).toBe(best.shares);
    expect(after.trades.some((trade) => trade.source === 'system')).toBe(true);
    expect(after.trades.some((trade) => trade.source === 'mixed')).toBe(true);
    // تداول النظام ما ينقل ملكية ولا مال.
    expect(await issued(stock.id)).toBe(stock.total_shares);
    const chart = await player.api('stockChart', {
      params: { id: stock.id },
      query: { range: 'day' },
    });
    expect(chart.enough).toBe(true);
    const month = await player.api('stockChart', {
      params: { id: stock.id },
      query: { range: 'month' },
    });
    // يوم واحد ما يكفي لرسم شهر، والشاشة تقولها بدل منحنى مصنوع.
    expect(month).toMatchObject({ enough: false });
    world.clock.set('2026-07-04T21:00:00Z');
    await tick(stock.id);
    expect((await player.api('stock', { params: { id: stock.id } })).book).toEqual({
      bids: [],
      asks: [],
    });
    world.clock.set('2026-07-05T08:00:00Z');
    await tick(stock.id);
    const next = await stockRow('GHAF');
    expect(next.prev_close_minor).toBe(BigInt(after.stock.lastMinor));
    expect(next.day_key).toBe('2026-07-05');
  });

  it('تنبيه السعر يشتغل مرة وحدة، والمفضلة والبحث والترتيب', async () => {
    const stock = await quiet('MJLS');
    const player = await world.player('مراقب', 1_000_000n);
    const seller = await world.player('بايع');
    await give(seller, 'MJLS', 2n, 1n);
    await player.api('addStockAlert', {
      params: { id: stock.id },
      body: { direction: 'above', priceMinor: '5050' },
    });
    await player.api('watch', { body: { kind: 'stock', ref: stock.id, on: true } });
    await order(seller, stock.id, 'sell', 2, 5_100n);
    await order(player, stock.id, 'buy', 1, 5_100n);
    await world.db
      .updateTable('stocks')
      .set({ fair_minor: 5_100n })
      .where('id', '=', stock.id)
      .execute();
    await tick(stock.id);
    await tick(stock.id);
    const inbox = await player.api('notifications', { query: {} });
    expect(inbox.items.filter((item) => item.kind === 'stock_alert').length).toBeLessThanOrEqual(1);
    const { alerts } = await player.api('stock', { params: { id: stock.id } });
    expect(alerts).toHaveLength(1);
    const watched = await player.api('stocks', { query: { watched: '1' } });
    expect(watched.items.map((item) => item.code)).toEqual(['MJLS']);
    const found = await player.api('stocks', { query: { q: 'الحكاية' } });
    expect(found.items.map((item) => item.code)).toEqual(['MJLS']);
    const byName = await player.api('stocks', { query: { sort: 'name' } });
    expect(byName.items.length).toBe(14);
    const { items } = await player.api('exchanges', {});
    expect(items.map((item) => item.id)).toEqual(['riyadh', 'dubai', 'london']);
    expect(items[0]!.index.value).toBeGreaterThan(50_000);
  });
});

describe('النتائج والتوزيعات', () => {
  it('التقرير يطلع بوقته، والتوزيع لمن يملك وقت الاستحقاق ومرة وحدة', async () => {
    const stock = await stockRow('KFFA');
    const [holder, seller] = [await world.player('ثابت', 0n), await world.player('مستعجل', 0n)];
    await give(holder, 'KFFA', 1_000_000n, 1n);
    await give(seller, 'KFFA', 500_000n, 1n);
    const { reported_no: before } = stock;
    const { nextReportAt } = await reportDay('KFFA', before + 1);
    world.clock.set(nextReportAt.toISOString());
    await transact(world.deps, (trx) => tickStock(trx, world.deps, stock.id));
    const page = await holder.api('stock', { params: { id: stock.id } });
    expect(page.reports[0]!.no).toBe(before + 1);
    expect(page.news.map((item) => item.kind)).toEqual(
      expect.arrayContaining(['results', 'dividend']),
    );
    const [dividend] = page.dividends;
    expect(dividend).toMatchObject({ status: 'announced' });
    expect(BigInt(dividend!.myMinor)).toBeGreaterThan(0n);
    // المستعجل يبيع كل أسهمه قبل الاستحقاق.
    await world.db
      .updateTable('stock_positions')
      .set({ reserved: 0n })
      .where('stock_id', '=', stock.id)
      .where('holder_kind', '=', 'system')
      .execute();
    await transact(world.deps, async (trx) => {
      const party = { kind: 'character', id: seller.characterId } as const;
      await reserveShares(trx, stock, party, 500_000n);
      await takeShares(trx, world.deps, stock, party, 500_000n);
      await giveShares(trx, world.deps, stock, SYSTEM_HOLDER, 500_000n, 0n);
      await trx
        .deleteFrom('stock_orders')
        .where('stock_id', '=', stock.id)
        .where('source', '=', 'system')
        .where('status', '=', 'open')
        .execute();
    });
    world.clock.set(dividend!.recordAt);
    await Promise.all(
      ['w1', 'w2'].map(() => transact(world.deps, (trx) => tickStock(trx, world.deps, stock.id))),
    );
    await transact(world.deps, (trx) => tickStock(trx, world.deps, stock.id));
    expect(await world.balance(holder)).toBe(BigInt(dividend!.myMinor));
    expect(await world.balance(seller)).toBe(0n);
    const paid = await holder.api('stock', { params: { id: stock.id } });
    expect(paid.dividends[0]).toMatchObject({ status: 'paid', myMinor: dividend!.myMinor });
    expect(paid.position!.dividendsMinor).toBe(dividend!.myMinor);
  });
});

async function reportDay(ref: string, no: number) {
  const { reportTime } = await import('@sumu/economy');
  return { nextReportAt: reportTime(ref, no) };
}

describe('الطرح العام (القسم 19)', () => {
  /** شركة فردية بقيمة صافية معلومة وعمر كافي. */
  async function ready(owner: TestPlayer, cashMinor = 150_000_000n) {
    const company = await business.found(owner, 'tech', 20_000_000n, 'منصة');
    await business.setCash(company.id, cashMinor);
    await world.db
      .updateTable('companies')
      .set({ activated_at: new Date(world.clock.now().getTime() - 5 * 86_400_000) })
      .where('id', '=', company.id)
      .execute();
    return company;
  }
  const goPublic = async (owner: TestPlayer, companyId: string, offerBps = 2_000) => {
    const preview = await owner.api('previewOffer', {
      params: { id: companyId },
      body: { offerBps },
    });
    const proposal = await owner.api(
      'propose',
      {
        params: { id: companyId },
        body: { kind: 'ipo', offerBps, priceMinor: preview.priceMinor },
      },
      once(),
    );
    return { preview, proposal };
  };
  const offerOf = async (player: TestPlayer, companyId: string) =>
    (await player.api('stockOffers', {})).items.find((item) => item.companyId === companyId)!;
  const subscribe = (player: TestPlayer, id: string, shares: bigint) =>
    player.api('subscribeOffer', { params: { id }, body: { shares: shares.toString() } }, once());

  it('شركة صغيرة تعرف وش ينقصها', async () => {
    const owner = await world.player('مبتدئ', 30_000_000n);
    const company = await business.found(owner, 'tech', 20_000_000n, 'صغيرة');
    const preview = await owner.api('previewOffer', {
      params: { id: company.id },
      body: { offerBps: 5_000 },
    });
    expect(preview.eligible).toBe(false);
    expect(preview.checks.filter((check) => !check.met).map((check) => check.id)).toEqual([
      'age',
      'equity',
      'size',
    ]);
    const refused = await rejection(
      owner.api(
        'propose',
        { params: { id: company.id }, body: { kind: 'ipo', offerBps: 2_000, priceMinor: '100' } },
        once(),
      ),
    );
    expect(refused.code).toBe('NOT_ELIGIBLE');
  });

  it('اكتتاب زايد: تخصيص بالنسبة، والزايد يرجع، ثم تداول وزيادة رأس مال وتوزيع مؤجل', async () => {
    const owner = await world.player('مؤسس', 60_000_000n);
    const [big, small] = [
      await world.player('مكتتب كبير', 200_000_000n),
      await world.player('مكتتب صغير', 200_000_000n),
    ];
    const company = await ready(owner);
    const { preview, proposal } = await goPublic(owner, company.id);
    expect(preview).toMatchObject({ eligible: true, shares: '250000' });
    expect(preview.holders).toEqual([
      expect.objectContaining({ beforePpm: 1_000_000, afterPpm: 800_000, control: 'keeps' }),
    ]);
    expect(proposal.status).toBe('done');
    const price = BigInt(preview.priceMinor);
    const offer = await offerOf(big, company.id);
    expect(offer).toMatchObject({ status: 'open', shares: '250000', coveragePpm: 0 });
    // أثناء الاكتتاب ما تتغير شروط الشركة.
    expect(
      await code(
        owner.api(
          'propose',
          { params: { id: company.id }, body: { kind: 'dividend', amountMinor: '1000' } },
          once(),
        ),
      ),
    ).toBe('OFFER_OPEN');
    await subscribe(big, offer.id, 100_000n);
    // الطلب الجديد يحل محل القديم وما يحجز مرتين.
    const asked = await subscribe(big, offer.id, 250_000n);
    expect(asked.mine).toMatchObject({
      shares: '250000',
      heldMinor: (250_000n * price).toString(),
    });
    await subscribe(small, offer.id, 125_000n);
    expect(await world.balance(big)).toBe(200_000_000n - 250_000n * price);
    const before = await cashOf(company.id);

    world.clock.set(offer.closesAt);
    await work('w1');
    const allotted = [166_667n, 83_333n];
    for (const [index, player] of [big, small].entries()) {
      const result = await offerOf(player, company.id);
      expect(result).toMatchObject({
        status: 'done',
        mine: { allotted: allotted[index]!.toString(), status: 'allotted', heldMinor: '0' },
      });
      expect(await world.balance(player)).toBe(200_000_000n - allotted[index]! * price);
      const inbox = await player.api('notifications', { query: {} });
      expect(inbox.items.some((item) => item.kind === 'shares_allotted')).toBe(true);
    }
    expect((await cashOf(company.id)) - before).toBe(250_000n * price);

    const page = await owner.api('stock', { params: { id: offer.stockId } });
    expect(page.stock).toMatchObject({ status: 'listed', playerOwned: true, traded: false });
    expect(page.totalShares).toBe('1250000');
    expect(page.owners.map((item) => item.ppm)).toEqual([800_000, 133_333, 66_666]);
    // الأسهم المدرجة ما تنعرض في السوق العادي.
    expect(
      await code(
        big.api(
          'createListing',
          {
            body: {
              kind: 'shares',
              assetId: company.id,
              quantity: 1,
              unitMinor: '100',
              negotiable: false,
            },
          },
          once(),
        ),
      ),
    ).toBe('LISTED_COMPANY');

    // تداول بين لاعبين في سجل الشركة نفسه.
    world.clock.set('2026-07-20T08:00:00Z');
    await world.db
      .updateTable('stocks')
      .set({ ticked_at: NEVER })
      .where('id', '=', offer.stockId)
      .execute();
    await order(big, offer.stockId, 'sell', 1_000, price);
    const bought = await order(small, offer.stockId, 'buy', 1_000, price);
    expect(bought.status).toBe('filled');
    expect((await position(small, offer.stockId))!.shares).toBe('84333');

    // زيادة رأس المال بسعر السوق، وتزيد الأسهم المصدرة في السوق.
    const raise = await owner.api(
      'propose',
      {
        params: { id: company.id },
        body: { kind: 'raise', amountMinor: (price * 10_000n).toString() },
      },
      once(),
    );
    expect(raise.status).toBe('done');
    const raised = await owner.api('stock', { params: { id: offer.stockId } });
    expect(raised.totalShares).toBe('1260000');

    // التوزيع معلن بموعد، ونقده محجوز من خزينة الشركة، ثم يندفع لمن يملك.
    const amount = 1_260_000n;
    await owner.api(
      'propose',
      { params: { id: company.id }, body: { kind: 'dividend', amountMinor: amount.toString() } },
      once(),
    );
    const announced = await small.api('stock', { params: { id: offer.stockId } });
    expect(announced.dividends[0]).toMatchObject({ status: 'announced', myMinor: '84333' });
    const balance = await world.balance(small);
    world.clock.set(announced.dividends[0]!.recordAt);
    await transact(world.deps, (trx) => tickStock(trx, world.deps, offer.stockId));
    expect((await world.balance(small)) - balance).toBe(84_333n);

    // الإقفال: كل أمر يرجع، والسهم ينشطب، والباقي يتوزع على كل الملاك.
    const resting = await order(small, offer.stockId, 'buy', 10, price);
    const close = await owner.api(
      'propose',
      { params: { id: company.id }, body: { kind: 'close' } },
      once(),
    );
    expect(close.status).toBe('done');
    const { status } = await world.db
      .selectFrom('stock_orders')
      .select('status')
      .where('id', '=', resting.id)
      .executeTakeFirstOrThrow();
    expect(status).toBe('cancelled');
    expect((await stockById(offer.stockId)).status).toBe('delisted');
    expect((await world.balance(small)) - balance).toBeGreaterThan(84_333n);
  });

  it('مستثمرو السوق يكملون جزء، والتغطية الناقصة تلغي الطرح وترجع كل مبلغ', async () => {
    const owner = await world.player('مؤسس ثاني', 60_000_000n);
    const player = await world.player('مكتتب', 200_000_000n);
    const company = await ready(owner);
    await goPublic(owner, company.id);
    const offer = await offerOf(player, company.id);
    await subscribe(player, offer.id, 20_000n);
    const second = await subscribe(player, offer.id, 30_000n);
    await player.api('cancelSubscription', { params: { id: second.mine!.id } });
    expect(await world.balance(player)).toBe(200_000_000n);
    await subscribe(player, offer.id, 20_000n);
    world.clock.set(offer.closesAt);
    await work();
    // 20,000 + 40% نظام = 48% وأقل من النصف.
    expect(await offerOf(player, company.id)).toMatchObject({
      status: 'cancelled',
      mine: { allotted: '0', status: 'refunded' },
    });
    expect(await world.balance(player)).toBe(200_000_000n);

    await goPublic(owner, company.id);
    const again = (await player.api('stockOffers', {})).items.find(
      (item) => item.companyId === company.id && item.status === 'open',
    )!;
    await subscribe(player, again.id, 50_000n);
    world.clock.set(again.closesAt);
    await work();
    const page = await player.api('stock', { params: { id: again.stockId } });
    expect(page.totalShares).toBe('1150000');
    expect(page.owners.map((item) => item.name)).toContain('مستثمرو السوق');
    const details = await owner.api('company', { params: { id: company.id } });
    expect(details.holders.find((holder) => holder.kind === 'system')).toMatchObject({
      name: 'مستثمرو السوق',
    });
    // صانع السوق يبيع مما اشتراه في الطرح فقط.
    world.clock.set('2026-08-01T09:00:00Z');
    await transact(world.deps, (trx) => tickStock(trx, world.deps, again.stockId));
    const open = await player.api('stock', { params: { id: again.stockId } });
    expect(open.book.asks.length).toBeGreaterThan(0);
    expect(open.book.bids.length).toBeGreaterThan(0);
  });
});

const cashOf = async (companyId: string) =>
  (
    await world.db
      .selectFrom('companies as c')
      .innerJoin('ledger_accounts as l', 'l.id', 'c.ledger_account_id')
      .select('l.balance_minor')
      .where('c.id', '=', companyId)
      .executeTakeFirstOrThrow()
  ).balance_minor;
const stockById = (id: string) =>
  world.db.selectFrom('stocks').selectAll().where('id', '=', id).executeTakeFirstOrThrow();

describe('الرقابة والخروج', () => {
  it('تداول دائري بين اثنين يطلع بلاغ للمراجعة بلا عقوبة', async () => {
    const stock = await quiet('DALH');
    const [a, b] = [
      await world.player('طرف أول', 9_000_000n),
      await world.player('طرف ثاني', 9_000_000n),
    ];
    await give(a, 'DALH', 100n, 1n);
    for (let round = 0; round < 2; round += 1) {
      await order(a, stock.id, 'sell', 100, 5_000n);
      await order(b, stock.id, 'buy', 100, 5_000n);
      await order(b, stock.id, 'sell', 100, 5_000n);
      await order(a, stock.id, 'buy', 100, 5_000n);
    }
    await work();
    await work();
    const flags = await world.db
      .selectFrom('stock_flags')
      .selectAll()
      .where('stock_id', '=', stock.id)
      .execute();
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ kind: 'circular', status: 'open', trades: 4 });
    // البلاغ ما يوقف أحد.
    await order(a, stock.id, 'sell', 1, 5_400n);
  });

  it('شركة تشتري أسهم، وقيمتها تدخل حقوقها، وعند الإقفال تنباع لخزينتها', async () => {
    const stock = await quiet('SBRA');
    const owner = await world.player('مالك', 60_000_000n);
    const seller = await world.player('بايع');
    const company = await business.found(owner, 'tech', 20_000_000n, 'استثمار');
    await give(seller, 'SBRA', 100n, 1n);
    await order(seller, stock.id, 'sell', 100, 5_000n);
    const bought = await order(owner, stock.id, 'buy', 100, 5_000n, { companyId: company.id });
    expect(bought).toMatchObject({ status: 'filled', company: company.name });
    const own = await owner.api('portfolio', { query: { companyId: company.id } });
    expect(own.items[0]!.position.valueMinor).toBe('500000');
    expect(await code(seller.api('portfolio', { query: { companyId: company.id } }))).toBe(
      'NOT_FOUND',
    );
    const before = await world.balance(owner);
    await owner.api('propose', { params: { id: company.id }, body: { kind: 'close' } }, once());
    expect(await world.balance(owner)).toBeGreaterThan(before + 485_000n);
    expect(await issued(stock.id)).toBe(stock.total_shares);
  });

  it('حذف الحساب يلغي أوامره ويرجع أسهمه لمستثمري السوق', async () => {
    const stock = await quiet('KNZL');
    const player = await world.player('راحل', 1_000_000n);
    const riyadh = await quiet('SNBL');
    await give(player, 'KNZL', 50n, 1n);
    await give(player, 'SNBL', 50n, 1n);
    await order(player, riyadh.id, 'sell', 20, 5_200n);
    await player.api('deleteAccount', {
      body: { password: PASSWORD, confirm: 'احذف حسابي' },
    });
    const left = await world.db
      .selectFrom('stock_positions')
      .selectAll()
      .where('holder_id', '=', player.characterId)
      .execute();
    expect(left).toEqual([]);
    expect(await issued(stock.id)).toBe(stock.total_shares);
    expect(await issued(riyadh.id)).toBe(riyadh.total_shares);
  });
});
