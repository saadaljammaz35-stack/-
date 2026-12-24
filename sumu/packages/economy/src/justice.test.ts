import { describe, expect, it } from 'vitest';
import {
  CLAIM_KINDS,
  CLAIMS,
  conductPenalty,
  COURTS,
  judgeBuildingDelay,
  judgeDebt,
  judgeDoubleTransfer,
  judgeFine,
  judgeHiddenAccident,
  judgeLateFee,
  judgeShipment,
  JUSTICE_POLICY as policy,
  REPORT_CATEGORIES,
} from './justice.ts';

const currency = 'SAR' as const;

describe('قواعد الأحكام (القسم 24)', () => {
  it('كل موضوع له محكمة وطلب وما يحتاجه، والمحاكم الخمس كلها مستعملة', () => {
    const used = new Set(CLAIM_KINDS.map((kind) => CLAIMS[kind].court));
    expect([...used].toSorted()).toEqual(Object.keys(COURTS).toSorted());
    for (const kind of CLAIM_KINDS) expect(CLAIMS[kind].needs.length).toBeGreaterThan(0);
  });

  it('الراتب والإيجار: المتبقي مع 5%، والمسدد ما يُحكم به', () => {
    const due = { policy, currency, dueMinor: 100_000n, what: 'راتب' as const };
    expect(judgeDebt({ ...due, leftMinor: 60_000n })).toMatchObject({
      outcome: 'granted',
      awardMinor: 63_000n,
    });
    expect(judgeDebt({ ...due, leftMinor: 0n })).toMatchObject({
      outcome: 'refused',
      awardMinor: 0n,
    });
  });

  it('الشحنة: السماح، والتأخير بالتناسب، والتلف فوق الطبيعي، والمؤمّن ما يتعوض مرتين', () => {
    const base = {
      policy,
      currency,
      quantity: 100,
      damaged: 0,
      delayMinutes: 0,
      insured: false,
      goodsMinor: 1_000_000n,
      shippingMinor: 39_000n,
    };
    expect(judgeShipment({ ...base, delayMinutes: 90 }).awardMinor).toBe(0n);
    // نصف المدى بين السماح (90) والحد (480) = 285 دقيقة.
    expect(judgeShipment({ ...base, delayMinutes: 285 }).awardMinor).toBe(19_500n);
    expect(judgeShipment({ ...base, delayMinutes: 5_000 }).awardMinor).toBe(39_000n);
    expect(judgeShipment({ ...base, damaged: 10 }).awardMinor).toBe(80_000n);
    expect(judgeShipment({ ...base, damaged: 2 }).awardMinor).toBe(0n);
    expect(judgeShipment({ ...base, damaged: 10, insured: true }).awardMinor).toBe(0n);
  });

  it('الحادث المخفي: ما يُحكم به إلا بدليل وعلم البائع وعدم الإفصاح', () => {
    const base = {
      currency,
      priceMinor: 10_000_000n,
      accidents: [{ damagePct: 12 }, { damagePct: 5 }],
      disclosed: false,
      sellerKnew: true,
    };
    expect(judgeHiddenAccident(base).awardMinor).toBe(1_700_000n);
    expect(judgeHiddenAccident({ ...base, accidents: [] }).awardMinor).toBe(0n);
    expect(judgeHiddenAccident({ ...base, disclosed: true }).awardMinor).toBe(0n);
    expect(judgeHiddenAccident({ ...base, sellerKnew: false }).awardMinor).toBe(0n);
    expect(
      judgeHiddenAccident({ ...base, accidents: [{ damagePct: 70 }, { damagePct: 30 }] })
        .awardMinor,
    ).toBe(4_000_000n);
  });

  it('الحوالة المكررة: قرب الوقت وعدم وجود عملية تفسرها', () => {
    const base = { policy, currency, amountMinor: 50_000n, gapMinutes: 3, deals: 0 };
    expect(judgeDoubleTransfer(base).awardMinor).toBe(50_000n);
    expect(judgeDoubleTransfer({ ...base, deals: 1 }).awardMinor).toBe(50_000n);
    expect(judgeDoubleTransfer({ ...base, deals: 2 }).awardMinor).toBe(0n);
    expect(judgeDoubleTransfer({ ...base, gapMinutes: 16 }).awardMinor).toBe(0n);
    expect(judgeDoubleTransfer({ ...base, gapMinutes: null }).awardMinor).toBe(0n);
  });

  it('غرامة التأخير وتأخير البناء والمخالفة تقرأ السجل نفسه', () => {
    const fee = { currency, feeMinor: 700n, needMinor: 70_000n };
    expect(judgeLateFee({ ...fee, hadMinor: 70_000n }).awardMinor).toBe(700n);
    expect(judgeLateFee({ ...fee, hadMinor: 69_999n }).awardMinor).toBe(0n);
    const delay = { currency, reason: 'نقص عمال', minutes: 40, deductionMinor: 9_000n };
    expect(judgeBuildingDelay({ ...delay, fault: 'contractor' }).awardMinor).toBe(9_000n);
    expect(judgeBuildingDelay({ ...delay, fault: 'weather' }).awardMinor).toBe(0n);
    const fine = { policy, amountMinor: 30_000n, limit: 120, cameraChecked: true };
    expect(judgeFine({ ...fine, speed: 135 }).awardMinor).toBe(30_000n);
    expect(judgeFine({ ...fine, speed: 136 }).awardMinor).toBe(0n);
    expect(judgeFine({ ...fine, speed: 170, cameraChecked: false }).awardMinor).toBe(30_000n);
  });

  it('العقوبة متناسبة ومؤقتة: حد أدنى وأعلى، والتوقيف ما يجي إلا مع التكرار', () => {
    const of = (valueMinor: bigint, priors: number) =>
      conductPenalty({ policy, currency, valueMinor, priors });
    expect(of(100n, 0)).toMatchObject({ fineMinor: 50_000n, tradeBanDays: 3, custodyHours: 0 });
    expect(of(10_000_000n, 1)).toMatchObject({ fineMinor: 500_000n, tradeBanDays: 7 });
    expect(of(10_000_000_000n, 2)).toMatchObject({ fineMinor: 25_000_000n, custodyHours: 12 });
  });

  it('مسار القصة منفصل عن مسار المنصة، والحساس من مسار المنصة فقط', () => {
    const items = Object.values(REPORT_CATEGORIES);
    expect(items.filter((item) => item.track === 'world')).toHaveLength(2);
    expect(items.filter((item) => item.sensitive).every((item) => item.track === 'platform')).toBe(
      true,
    );
  });
});
