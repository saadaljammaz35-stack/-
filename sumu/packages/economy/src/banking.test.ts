import { describe, expect, it } from 'vitest';
import { bankDay, estateRatioPpm, insuredPart } from './banking.ts';
import {
  CREDIT_POLICY,
  type CreditEventKind,
  type CreditFacts,
  creditStanding,
  debtRatioBps,
} from './credit.ts';
import { LOAN_PRODUCTS, loanProfitMinor, loanSchedule, payoffOf } from './lending.ts';

const DAY = 86_400_000;
const NOW = new Date('2026-07-01T10:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

const facts = (
  events: readonly [CreditEventKind, number][] = [],
  rest: Partial<CreditFacts> = {},
): CreditFacts => ({
  events: events.map(([kind, days]) => ({
    kind,
    points: CREDIT_POLICY.points[kind],
    at: ago(days),
  })),
  since: ago(10),
  debtMinor: 0n,
  netMinor: 1_000_000n,
  late: 0,
  defaulted: 0,
  ...rest,
});
const grade = (value: CreditFacts) => creditStanding(value, CREDIT_POLICY, NOW).grade;
const paid = (count: number): [CreditEventKind, number][] =>
  Array.from({ length: count }, (_, index) => ['instalment_paid', index / 2] as const).map(
    ([kind, days]) => [kind, days],
  );

describe('السجل الائتماني (القسم 11)', () => {
  it('السجل الجديد غير المتعثر، والمتعثر ما يغطيه عدد السداد', () => {
    expect(grade(facts())).toBe('new');
    expect(grade(facts(paid(60), { defaulted: 1 }))).toBe('troubled');
  });

  it('«ممتاز» يحتاج تمويلين مقفلين وعشرين قسطاً بوقتها ونظافة أسبوعين، وليس الدرجة وحدها', () => {
    const strong = [...paid(40), ['loan_closed', 1], ['loan_closed', 3]] as [
      CreditEventKind,
      number,
    ][];
    expect(grade(facts(strong, { since: ago(60) }))).toBe('excellent');
    expect(grade(facts([...paid(40), ['loan_closed', 1]], { since: ago(60) }))).not.toBe(
      'excellent',
    );
    // تأخير قريب يوقفها حتى لو الدرجة فوق حدها، ونفس السجل بعد المهلة يرجع ممتاز.
    const late = (days: number) =>
      creditStanding(
        facts([...strong, ['loan_closed', 5], ['instalment_late', days]], { since: ago(60) }),
        CREDIT_POLICY,
        NOW,
      );
    expect(late(2).score).toBeGreaterThanOrEqual(CREDIT_POLICY.grades.excellent);
    expect(late(2).grade).toBe('very_good');
    expect(late(20).grade).toBe('excellent');
  });

  it('أثر التأخير ينقص مع الأيام إلى الصفر، والدين العالي ينزل الدرجة', () => {
    const score = (days: number) =>
      creditStanding(facts([...paid(5), ['loan_default', days]]), CREDIT_POLICY, NOW).score;
    expect(score(0)).toBeLessThan(score(30));
    expect(score(30)).toBeLessThan(score(60));
    expect(score(60)).toBe(score(90));
    expect(debtRatioBps(300n, 700n)).toBe(3_000);
    expect(debtRatioBps(500n, -500n)).toBe(10_000);
    const light = creditStanding(facts(paid(5), { debtMinor: 100_000n }), CREDIT_POLICY, NOW);
    const heavy = creditStanding(facts(paid(5), { debtMinor: 9_000_000n }), CREDIT_POLICY, NOW);
    expect(heavy.score).toBeLessThan(light.score);
  });
});

describe('التمويل (القسم 11)', () => {
  it('الجدول يطابق الأصل والربح بالضبط لكل مدة ومبلغ', () => {
    for (const product of Object.values(LOAN_PRODUCTS)) {
      for (const days of product.days) {
        for (const principal of [50_001n, 333_337n, 987_654_321n]) {
          const profit = loanProfitMinor(principal, product.dailyPpm + 150, days);
          const rows = loanSchedule(principal, profit, days);
          expect(rows).toHaveLength(days);
          expect(rows.reduce((sum, row) => sum + row.principalMinor, 0n)).toBe(principal);
          expect(rows.reduce((sum, row) => sum + row.profitMinor, 0n)).toBe(profit);
          const sizes = rows.map((row) => row.principalMinor + row.profitMinor);
          const spread =
            sizes.reduce((a, b) => (b > a ? b : a)) - sizes.reduce((a, b) => (b < a ? b : a));
          expect(spread).toBeLessThanOrEqual(2n);
        }
      }
    }
  });

  it('السداد المبكر: كل الأصل، وربح ما حل ويومين بعده فقط', () => {
    const rows = Array.from({ length: 10 }, (_, index) => ({
      principalMinor: 100n,
      profitMinor: 7n,
      due: index < 3,
    }));
    expect(payoffOf(rows, 2)).toEqual({
      principalMinor: 1_000n,
      profitMinor: 35n,
      waivedMinor: 35n,
    });
  });
});

describe('البنوك (القسم 12)', () => {
  it('مثال الضمان: 400 ألف و300 ألف في بنك، و200 ألف في بنك ثاني', () => {
    const coverage = 50_000_000n;
    expect(insuredPart(70_000_000n, coverage)).toEqual({
      insuredMinor: 50_000_000n,
      claimMinor: 20_000_000n,
    });
    expect(insuredPart(20_000_000n, coverage)).toEqual({
      insuredMinor: 20_000_000n,
      claimMinor: 0n,
    });
    expect(estateRatioPpm(35n, 70n)).toBe(500_000);
    expect(estateRatioPpm(80n, 70n)).toBe(1_000_000);
    expect(estateRatioPpm(-5n, 70n)).toBe(0);
  });

  const TERMS = {
    transferFlatMinor: 0n,
    transferBps: 0,
    cardFeeBps: 10_000,
    depositExtraBps: 0,
    loanMarginPpm: 300,
  };
  const day = (change: Partial<typeof TERMS>, branches = 1, tellers = 10) => {
    // متوسط شهر يلغي أثر مزاج اليوم.
    let total = 0n;
    for (let index = 0; index < 30; index += 1) {
      total += bankDay(
        {
          ownMinor: 10_000_000_000n,
          branches,
          tellers,
          reputationPpm: 700_000,
          terms: { ...TERMS, ...change },
        },
        20_000 + index,
        'bank',
      ).netMinor;
    }
    return total / 30n;
  };

  it('السعر المبالغ فيه يخسر العملاء، فأفضل هامش في النص وليس في الطرف', () => {
    const middle = day({ loanMarginPpm: 450 });
    expect(middle).toBeGreaterThan(day({ loanMarginPpm: 0 }));
    expect(middle).toBeGreaterThan(day({ loanMarginPpm: 900 }));
    expect(day({})).toBeGreaterThan(day({ depositExtraBps: 150 }));
    expect(day({}, 1, 1)).toBeLessThan(day({}, 1, 10));
  });

  it('عائد البنك معقول: أقل من واحد بالمية يومياً حتى مع أكبر توسع', () => {
    for (const branches of [1, 3, 5]) {
      const daily = Number(day({}, branches, 10 * branches)) / 10_000_000_000;
      expect(daily).toBeGreaterThan(0.0005);
      expect(daily).toBeLessThan(0.01);
    }
  });
});
