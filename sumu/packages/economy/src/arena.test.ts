import { describe, expect, it } from 'vitest';
import {
  bestDeal,
  CONTEST_CYCLES,
  CONTEST_POLICY,
  CONTEST_PRIZES,
  contestDeals,
  contestEndsAt,
  contestPoints,
  contestRoundAt,
  contestRoundTimes,
  contestScore,
  DEAL_EXAMPLE,
  dealNet,
  nextContestAt,
} from './contests.ts';
import { wealthTitle } from './leaders.ts';
import { distributePrizes } from './prizes.ts';
import { creatorShares, extractTags, privateInfo, reachFor } from './social.ts';

describe('الفعاليات', () => {
  it('مثال الملف: 150 مقابل 240، والأفضل مو الأعلى سعر بيع', () => {
    expect(DEAL_EXAMPLE.map(dealNet)).toEqual([15_000n, 24_000n]);
    expect(bestDeal(DEAL_EXAMPLE).id).toBe('b');
  });

  it('كل دورة تبدأ بيومها وساعتها بتوقيت الرياض', () => {
    const after = new Date('2026-07-01T18:00:00Z');
    const at = (cycle: (typeof CONTEST_CYCLES)[number]) =>
      nextContestAt(CONTEST_POLICY.plans[cycle], after).toISOString();
    // 21:00 بالضبط بدأت، فالتالية بكرة.
    expect(at('daily')).toBe('2026-07-02T18:00:00.000Z');
    expect(at('weekly')).toBe('2026-07-02T18:15:00.000Z');
    expect(at('monthly')).toBe('2026-07-01T18:30:00.000Z');
    expect(at('yearly')).toBe('2026-09-23T18:45:00.000Z');
  });

  it('الجولات ثابتة على ساعة وحدة للجميع', () => {
    const start = new Date('2026-07-01T18:00:00Z');
    const plan = CONTEST_POLICY.plans.daily;
    const second = contestRoundTimes(start, plan, 1);
    expect(second.opensAt.toISOString()).toBe('2026-07-01T18:00:48.000Z');
    expect(second.closesAt.toISOString()).toBe('2026-07-01T18:01:28.000Z');
    expect(contestEndsAt(start, plan).toISOString()).toBe('2026-07-01T18:06:16.000Z');
    const round = (seconds: number) =>
      contestRoundAt(start, plan, new Date(start.getTime() + seconds * 1_000));
    expect([-1, 0, 47, 48, 383, 384].map(round)).toEqual([null, 0, 0, 1, 7, null]);
  });

  it('العروض نفسها لنفس البذرة، كلها بالميزانية، ولكل جولة أفضل واحد بس', () => {
    const budgetMinor = 1_000_000n;
    const plan = CONTEST_POLICY.plans.daily;
    let topSaleWins = 0;
    let cheapestWins = 0;
    const spots = new Map<string, number>();
    const games = 60;
    for (let game = 0; game < games; game += 1) {
      for (let round = 0; round < plan.rounds; round += 1) {
        const options = { offers: plan.offers, budgetMinor };
        const deals = contestDeals(`seed-${game}`, round, options);
        expect(contestDeals(`seed-${game}`, round, options)).toEqual(deals);
        expect(new Set(deals.map(dealNet)).size).toBe(plan.offers);
        expect(deals.every((deal) => deal.buyMinor + deal.shipMinor <= budgetMinor)).toBe(true);
        const best = bestDeal(deals);
        // فيه عروض خاسرة، لكن الأفضل رابح دايم.
        expect(dealNet(best)).toBeGreaterThan(0n);
        spots.set(best.id, (spots.get(best.id) ?? 0) + 1);
        const top = deals.reduce((a, b) => (b.saleMinor > a.saleMinor ? b : a));
        const cheap = deals.reduce((a, b) => (b.buyMinor < a.buyMinor ? b : a));
        if (top === best) topSaleWins += 1;
        if (cheap === best) cheapestWins += 1;
      }
    }
    const rounds = games * plan.rounds;
    // اختيار أعلى سعر بيع أو أرخص شراء بدون حساب ما يضمن الفوز، وموضع العرض ما يدل على شي.
    expect(topSaleWins / rounds).toBeLessThan(0.6);
    expect(cheapestWins / rounds).toBeLessThan(0.6);
    for (const share of spots.values()) expect(share / rounds).toBeGreaterThan(0.15);
  });

  it('النتيجة من الأجوبة: الفائتة بصفر ووقتها كامل، والأسرع من الحد ينحسب بالحد', () => {
    const plan = CONTEST_POLICY.plans.daily;
    const deals = (round: number) =>
      contestDeals('s', round, { offers: plan.offers, budgetMinor: BigInt(plan.budgetMinor) });
    const score = contestScore(
      's',
      plan,
      [
        { round: 0, offerId: bestDeal(deals(0)).id, tookMs: 200 },
        { round: 1, offerId: bestDeal(deals(1)).id, tookMs: 12_000 },
      ],
      CONTEST_POLICY.fastestSeconds,
    );
    expect(score).toEqual({
      netMinor: dealNet(bestDeal(deals(0))) + dealNet(bestDeal(deals(1))),
      tookMs: 3_000 + 12_000 + (plan.rounds - 2) * plan.answerSeconds * 1_000,
      right: 2,
      answered: 2,
    });
  });

  it('مجموع جوائز كل دورة يساوي الصندوق بالهللة، والنقاط تنزل مع المركز', () => {
    for (const cycle of CONTEST_CYCLES) {
      const prize = CONTEST_PRIZES[cycle];
      const shares = distributePrizes({
        poolMinor: BigInt(prize.poolMinor),
        slots: prize.slots,
        firstMinor: BigInt(prize.firstMinor),
      });
      expect(shares).toHaveLength(prize.slots);
      expect(shares.reduce((sum, share) => sum + share, 0n)).toBe(BigInt(prize.poolMinor));
      expect(shares.every((share, i) => i === 0 || share <= shares[i - 1]!)).toBe(true);
      const points = [1, 2, 3, 10, 50, 100, 500].map((place) => contestPoints(place, cycle));
      expect(points.every((value, i) => i === 0 || value < points[i - 1]!)).toBe(true);
    }
  });

  it('لقب الثروة من صافيها، ومعه اللي بعده', () => {
    expect(wealthTitle(-500n).name).toBe('بادي الدرب');
    expect(wealthTitle(99_999_999n)).toMatchObject({
      name: 'ميسور',
      next: { name: 'مليونير', fromMinor: 100_000_000n },
    });
    expect(wealthTitle(100_000_000n).name).toBe('مليونير');
    expect(wealthTitle(10n ** 16n).next).toBeNull();
  });
});

describe('المجتمع', () => {
  it('الوسوم بترتيبها وبدون تكرار، وما تنحسب داخل كلمة', () => {
    expect(extractTags('#سوق_الرياض ثم #عقار و#سوق_الرياض، مو a#b ولا # فاضي', 5)).toEqual([
      'سوق_الرياض',
      'عقار',
    ]);
    expect(extractTags('#Sumu #SUMU #sumu', 5)).toEqual(['Sumu']);
    expect(extractTags('#aa #bb #cc', 2)).toEqual(['aa', 'bb']);
  });

  it('يمسك أرقام الاتصال والبريد والموقع بأي كتابة، ويترك أرقام اللعبة', () => {
    for (const text of [
      '0551234567',
      '05 5123 4567',
      '٠٥٥١٢٣٤٥٦٧',
      '+44 20 7946 0958',
      '966551234567',
    ]) {
      expect(privateInfo(`تواصل ${text}`), text).toBe('phone');
    }
    expect(privateInfo('a.b@mail.example.com')).toBe('email');
    expect(privateInfo('24.713552, 46.675297')).toBe('place');
    expect(privateInfo('https://maps.app.goo.gl/xyz')).toBe('place');
    for (const text of [
      'حسابي SU12345678901234',
      'رقمي 1234567',
      'الصفقة 1,250,000,000 ريال',
      'ربحت 0.55 من كل ريال',
      'سعر السهم 24.71 وأمس 24.65',
      'المرجع 2026070118001',
    ]) {
      expect(privateInfo(text), text).toBeNull();
    }
  });

  it('أرباح المحتوى بعدد الناس، ومن كرر تفاعله ما يزيد نصيب أحد', () => {
    const shares = creatorShares([
      ...Array.from({ length: 50 }, () => ({ creator: 'a', engager: 'x' })),
      { creator: 'b', engager: 'x' },
      { creator: 'b', engager: 'y' },
      { creator: 'c', engager: 'z' },
    ]);
    expect([...shares.values()].reduce((sum, share) => sum + share.ppm, 0)).toBe(1_000_000);
    expect(shares.get('a')).toEqual({ ppm: 166_667, engaged: 1 });
    expect(shares.get('b')).toEqual({ ppm: 500_000, engaged: 2 });
    expect(shares.get('c')).toEqual({ ppm: 333_333, engaged: 1 });
    expect(creatorShares([]).size).toBe(0);
    expect(reachFor(20_199n, 200n)).toBe(100);
  });
});
