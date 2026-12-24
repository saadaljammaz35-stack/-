import { describe, expect, it } from 'vitest';
import {
  companyFairMinor,
  EXCHANGE_IDS,
  EXCHANGE_POLICY,
  fadePressure,
  LISTED,
  makerQuotes,
  marketCap,
  nextPressure,
  offerShares,
  orderFees,
  priceBand,
  reportAt,
  reportTime,
  sessionOf,
  stockFairMinor,
  type StockFacts,
  stockReport,
  systemDemand,
  walkBook,
} from './exchange.ts';
import { keyNoise, unitOf } from './noise.ts';

const at = (iso: string) => new Date(iso);
const facts = (index = 0): StockFacts => {
  const def = LISTED[index]!;
  return {
    code: def.code,
    exchange: def.exchange,
    sector: def.sector,
    seed: `seed-${index}`,
    marketSeed: 'market',
    baseMinor: def.baseMinor,
    vol: def.vol,
    payoutBps: def.payoutBps,
    totalShares: BigInt(def.millions) * 1_000_000n,
  };
};

describe('أوقات السوق', () => {
  it('الرياض تفتح عشر وتقفل إحدى عشر بتوقيتها، ولندن بتوقيتها الصيفي', () => {
    const riyadh = sessionOf('riyadh', EXCHANGE_POLICY, at('2026-07-01T07:00:00Z'));
    expect(riyadh).toMatchObject({ open: true, dayKey: '2026-07-01' });
    expect(riyadh.closesAt.toISOString()).toBe('2026-07-01T20:00:00.000Z');
    const early = sessionOf('riyadh', EXCHANGE_POLICY, at('2026-07-01T06:59:59Z'));
    // قبل الافتتاح نحن على إقفال أمس.
    expect(early).toMatchObject({ open: false, dayKey: '2026-06-30' });
    expect(early.opensAt.toISOString()).toBe('2026-07-01T07:00:00.000Z');
    const london = sessionOf('london', EXCHANGE_POLICY, at('2026-07-01T07:00:00Z'));
    expect(london.open).toBe(true);
    expect(london.closesAt.toISOString()).toBe('2026-07-01T19:00:00.000Z');
    const winter = sessionOf('london', EXCHANGE_POLICY, at('2026-12-01T07:59:59Z'));
    expect(winter.open).toBe(false);
    const night = sessionOf('dubai', EXCHANGE_POLICY, at('2026-07-01T18:30:00Z'));
    expect(night).toMatchObject({ open: false, dayKey: '2026-07-01' });
    expect(night.opensAt.toISOString()).toBe('2026-07-02T06:00:00.000Z');
  });
});

describe('الأسعار العادلة', () => {
  it('كل سوق له شركات، والرموز فريدة، والأسعار منطقية', () => {
    expect(new Set(LISTED.map((item) => item.code)).size).toBe(LISTED.length);
    for (const id of EXCHANGE_IDS) {
      expect(LISTED.filter((item) => item.exchange === id).length).toBeGreaterThanOrEqual(6);
    }
  });

  it('سنة كاملة: ما فيه صعود مضمون ولا انهيار، والحركة اليومية ضمن حدود اليوم غالباً', () => {
    const changes: number[] = [];
    let jumps = 0;
    let days = 0;
    for (const [index] of LISTED.entries()) {
      const item = facts(index);
      const first = Number(stockFairMinor(item, at('2026-01-01T12:00:00Z')));
      let previous = first;
      for (let day = 1; day <= 360; day += 5) {
        const price = Number(stockFairMinor(item, new Date(Date.UTC(2026, 0, 1 + day, 12))));
        expect(price).toBeGreaterThan(Number(item.baseMinor) * 0.4);
        expect(price).toBeLessThan(Number(item.baseMinor) * 2.5);
        previous = price;
      }
      changes.push(previous / first - 1);
      for (let day = 1; day <= 60; day += 1) {
        const a = Number(stockFairMinor(item, new Date(Date.UTC(2026, 3, day, 12))));
        const b = Number(stockFairMinor(item, new Date(Date.UTC(2026, 3, day + 1, 12))));
        days += 1;
        if (Math.abs(b / a - 1) > 0.1) jumps += 1;
      }
    }
    const rising = changes.filter((change) => change > 0).length;
    expect(rising).toBeGreaterThan(LISTED.length * 0.2);
    expect(rising).toBeLessThan(LISTED.length * 0.8);
    expect(jumps / days).toBeLessThan(0.02);
  });

  it('المفتاح السري يغيّر كل سعر، فالكود المنشور ما يكشف القادم', () => {
    const now = at('2026-07-01T12:00:00Z');
    const plain = stockFairMinor(facts(), now);
    keyNoise((text) => unitLike(`secret:${text}`));
    const keyed = stockFairMinor(facts(), now);
    keyNoise(null);
    expect(keyed).not.toBe(plain);
    expect(stockFairMinor(facts(), now)).toBe(plain);
  });

  it('النتائج أسبوعية، وربحها يعطي توزيعاً بنسبته المعلنة', () => {
    const item = facts();
    const no = reportAt(item.code, at('2026-07-01T12:00:00Z'));
    expect(reportTime(item.code, no).getTime()).toBeLessThanOrEqual(
      at('2026-07-01T12:00:00Z').getTime(),
    );
    expect(reportAt(item.code, reportTime(item.code, no))).toBe(no);
    expect(reportAt(item.code, new Date(reportTime(item.code, no + 1).getTime() - 1))).toBe(no);
    const report = stockReport(item, no);
    expect(report.to.getTime() - report.from.getTime()).toBe(7 * 86_400_000);
    expect(report.dividendMinor).toBe(
      (report.profitMinor * BigInt(item.payoutBps) + 5_000n) / 10_000n,
    );
    expect(report.revenueMinor).toBeGreaterThan(report.profitMinor);
  });

  it('الشراء قبل الاستحقاق والبيع بعده ما يغطي رسومه، فالتوزيع مو ربح مجاني', () => {
    for (const [index] of LISTED.entries()) {
      const item = facts(index);
      const cap = Number(item.baseMinor * item.totalShares);
      const cost = (2 * (EXCHANGE_POLICY.brokerBps + EXCHANGE_POLICY.bankBps) + 30) / 10_000;
      for (let no = 2_950; no < 2_980; no += 1) {
        expect(Number(stockReport(item, no).dividendMinor) / cap).toBeLessThan(cost);
      }
    }
  });

  it('شركة اللاعبين: القيمة من حقوقها وربحها بحدود، والمتعثرة ما تصير سالبة', () => {
    const base = { netMinor: 100_000_000n, totalShares: 1_000_000n };
    expect(companyFairMinor({ ...base, dailyProfitMinor: 0n })).toBe(100n);
    expect(companyFairMinor({ ...base, dailyProfitMinor: 1_000_000n })).toBe(120n);
    expect(companyFairMinor({ ...base, dailyProfitMinor: 900_000_000n })).toBe(300n);
    expect(companyFairMinor({ ...base, dailyProfitMinor: -900_000_000n })).toBe(50n);
    expect(companyFairMinor({ ...base, netMinor: -5n, dailyProfitMinor: 0n })).toBe(1n);
  });
});

const unitLike = (text: string) => {
  let value = 7;
  for (const char of text) value = (value * 31 + char.charCodeAt(0)) % 1_000_003;
  return value / 1_000_003;
};

describe('الأوامر والرسوم', () => {
  it('مثال الملف: عشرة أسهم بخمسين والمعروض ستة بثمانية وأربعين', () => {
    const book = [{ priceMinor: 4_800n, shares: 6n }];
    expect(walkBook(book, 'buy', 10n, 5_000n)).toEqual({
      filled: 6n,
      valueMinor: 28_800n,
      worstMinor: 4_800n,
    });
  });

  it('المشي في العمق يوقف عند سعر الحد من الجهتين', () => {
    const asks = [
      { priceMinor: 5_000n, shares: 10n },
      { priceMinor: 5_050n, shares: 10n },
      { priceMinor: 5_200n, shares: 10n },
    ];
    expect(walkBook(asks, 'buy', 25n, 5_100n)).toMatchObject({ filled: 20n, worstMinor: 5_050n });
    const bids = [
      { priceMinor: 5_000n, shares: 5n },
      { priceMinor: 4_800n, shares: 5n },
    ];
    expect(walkBook(bids, 'sell', 10n, 4_900n)).toMatchObject({ filled: 5n, valueMinor: 25_000n });
  });

  it('سقف أمر السوق من أفضل سعر وداخل حدود اليوم', () => {
    const band = priceBand(5_000n, 1_000);
    expect(band).toEqual({ low: 4_500n, high: 5_500n });
    expect(marketCap('buy', 5_000n, 200, band)).toBe(5_100n);
    expect(marketCap('sell', 5_000n, 200, band)).toBe(4_900n);
    expect(marketCap('buy', 5_450n, 1_000, band)).toBe(5_500n);
  });

  it('الوسيط والبنك رسمين منفصلين', () => {
    expect(orderFees(10_000_000n, EXCHANGE_POLICY)).toEqual({
      brokerMinor: 12_000n,
      bankMinor: 3_000n,
      totalMinor: 15_000n,
    });
  });
});

describe('صانع السوق', () => {
  const input = {
    seed: 's',
    at: at('2026-07-01T12:00:00Z'),
    fairMinor: 5_000n,
    totalShares: 1_000_000n,
    pressureBps: 0,
    policy: EXCHANGE_POLICY.maker,
    sellable: 1_000_000n,
    buyable: 1_000_000n,
    low: 4_500n,
    high: 5_500n,
  };

  it('شراؤه أقل من بيعه دائماً، وكميته ما تتعدى ما يملك', () => {
    const quotes = makerQuotes(input);
    const bids = quotes.filter((quote) => quote.side === 'buy');
    const asks = quotes.filter((quote) => quote.side === 'sell');
    expect(bids).toHaveLength(5);
    expect(asks).toHaveLength(5);
    expect(bids[0]!.priceMinor).toBeLessThan(asks[0]!.priceMinor);
    const few = makerQuotes({ ...input, sellable: 3n, buyable: 0n });
    expect(few.every((quote) => quote.side === 'sell')).toBe(true);
    expect(few.reduce((sum, quote) => sum + quote.shares, 0n)).toBeLessThanOrEqual(3n);
  });

  it('سهم رخيص جداً: مستويات مختلفة وما فيه سعر صفر', () => {
    const quotes = makerQuotes({ ...input, fairMinor: 2n, low: 1n, high: 9n });
    expect(quotes.every((quote) => quote.priceMinor >= 1n)).toBe(true);
    const asks = quotes.filter((quote) => quote.side === 'sell').map((quote) => quote.priceMinor);
    expect(new Set(asks).size).toBe(asks.length);
  });

  it('الشراء يرفع الضغط والبيع ينزله، وله سقف ويتلاشى', () => {
    const up = nextPressure(0, 1_000_000n, 100_000n, 900);
    expect(up).toBeCloseTo(500);
    expect(nextPressure(up, -1_000_000n, 100_000n, 900)).toBeCloseTo(0);
    expect(nextPressure(0, 90_000_000n, 100_000n, 900)).toBe(900);
    expect(fadePressure(500, 60)).toBeLessThan(210);
    expect(fadePressure(0.5, 1)).toBe(0);
  });
});

describe('الطرح', () => {
  it('النسبة المطروحة من الشركة بعد الطرح', () => {
    const fresh = offerShares(1_000_000n, 2_000);
    expect(fresh).toBe(250_000n);
    expect((fresh * 10_000n) / (1_000_000n + fresh)).toBe(2_000n);
  });

  it('مستثمرو النظام يقلون كل ما زاد السعر عن قيمته', () => {
    expect(systemDemand(1_000n, 100n, 100n, 4_000)).toBe(400n);
    expect(systemDemand(1_000n, 108n, 100n, 4_000)).toBe(280n);
    expect(systemDemand(1_000n, 120n, 100n, 4_000)).toBe(120n);
    expect(systemDemand(1_000n, 130n, 100n, 4_000)).toBe(0n);
  });
});

it('الأرقام بلا مفتاح ثابتة للاختبارات', () => {
  expect(unitOf('ثابت')).toBe(unitOf('ثابت'));
});
