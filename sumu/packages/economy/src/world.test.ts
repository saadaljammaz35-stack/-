import { describe, expect, it } from 'vitest';
import {
  CABIN_IDS,
  CITY_IDS,
  convertMinor,
  costMinor,
  dealerMinor,
  dealerStock,
  departuresAfter,
  distanceKm,
  entryRules,
  fareMinor,
  flightMinutes,
  fxHistory,
  fxRatePpm,
  hasTrain,
  isDomestic,
  premiumMinor,
  refundBps,
  rentalMinor,
  repairMinor,
  roadFate,
  soldIn,
  systemSeats,
  toRiyals,
  upkeepMinor,
  vehicleInstantMinor,
  vehicleValueMinor,
  VEHICLES,
} from './index.ts';

const at = new Date('2026-07-01T10:00:00Z');
const days = (count: number) => new Date(at.getTime() + count * 86_400_000);

describe('الصرف', () => {
  it('الريال وحدة القياس، والدرهم والجنيه قريبة من أساسها طول السنة', () => {
    for (let day = 0; day < 365; day += 1) {
      expect(fxRatePpm('SAR', days(day))).toBe(1_000_000n);
      expect(Number(fxRatePpm('AED', days(day)))).toBeGreaterThan(1_010_000);
      expect(Number(fxRatePpm('AED', days(day)))).toBeLessThan(1_030_000);
      expect(Number(fxRatePpm('GBP', days(day)))).toBeGreaterThan(4_550_000);
      expect(Number(fxRatePpm('GBP', days(day)))).toBeLessThan(4_950_000);
    }
  });

  it('ذهاب وعودة ما يربح أبداً، والتقريب ضد من يستفيد منه', () => {
    for (const amount of [1n, 99n, 101n, 12_345n, 10_000_000n]) {
      const pounds = convertMinor(amount, 'SAR', 'GBP', at, 40);
      expect(convertMinor(pounds, 'GBP', 'SAR', at, 40)).toBeLessThanOrEqual(amount);
      // شراء مبلغ محدد من عملة ثانية يكلف سعره وهامش الصرف، وما ينقص عنهم.
      const cost = costMinor(amount, 'SAR', 'GBP', at, 150);
      expect(convertMinor(cost, 'SAR', 'GBP', at, 0)).toBeGreaterThanOrEqual(amount);
      expect(convertMinor(amount, 'GBP', 'SAR', at, 150)).toBeLessThan(cost);
    }
    expect(toRiyals(100n, 'SAR', at)).toBe(100n);
  });

  it('التاريخ ينتهي بسعر اليوم وما يصنع أياماً قادمة', () => {
    const history = fxHistory('GBP', at, 30);
    expect(history).toHaveLength(30);
    expect(history.at(-1)?.ratePpm).toBe(fxRatePpm('GBP', at));
    expect(history.every((item) => item.at <= at)).toBe(true);
  });
});

describe('السفر', () => {
  it('الرياض–لندن 30 و20 و10 و3 دقائق حقيقية حسب الدرجة', () => {
    const km = distanceKm('riyadh', 'london');
    expect(CABIN_IDS.map((cabin) => flightMinutes(cabin, km))).toEqual([30, 20, 10, 3]);
  });

  it('كل مسار بين المدن معرّف، والأعلى درجة أسرع وأغلى', () => {
    for (const from of CITY_IDS) {
      for (const to of CITY_IDS) {
        if (from === to) continue;
        const km = distanceKm(from, to);
        expect(km).toBeGreaterThan(0);
        expect(distanceKm(to, from)).toBe(km);
        const [economy, business, first, jet] = CABIN_IDS.map((cabin) => flightMinutes(cabin, km));
        expect(economy!).toBeGreaterThan(business!);
        expect(business!).toBeGreaterThan(first!);
        expect(first!).toBeGreaterThan(jet!);
        const fares = (['economy', 'business', 'first'] as const).map((cabin) =>
          fareMinor({ from, to, cabin, departsAt: at, factor: 1 }),
        );
        expect(fares[0]!).toBeLessThan(fares[1]!);
        expect(fares[1]!).toBeLessThan(fares[2]!);
      }
    }
  });

  it('المواعيد بعد اللحظة بالضبط وما ترجع للوراء، والمقاعد ما تتعدى السعة', () => {
    const list = departuresAfter(at, 10, 0, 5);
    expect(list[0]!.getTime()).toBeGreaterThan(at.getTime());
    for (const [index, item] of list.entries()) {
      if (index > 0) expect(item.getTime() - list[index - 1]!.getTime()).toBe(600_000);
      const taken = systemSeats('SM', 'riyadh:dubai', item, 'economy', 120);
      expect(taken).toBeGreaterThanOrEqual(0);
      expect(taken).toBeLessThanOrEqual(120);
    }
  });

  it('شروط الدخول والقطار والإلغاء مثل المعلن', () => {
    expect(entryRules('jeddah', isDomestic('riyadh', 'jeddah'))).toEqual([]);
    expect(entryRules('dubai', false)).toEqual(['passport']);
    expect(entryRules('london', false)).toEqual(['passport', 'visa_gb']);
    expect([hasTrain('riyadh', 'dammam'), hasTrain('jeddah', 'dammam')]).toEqual([true, false]);
    const leaves = new Date(at.getTime() + 60 * 60_000);
    expect(refundBps(leaves, at)).toBe(9_000);
    expect(refundBps(leaves, new Date(at.getTime() + 60_000))).toBe(7_000);
    expect(refundBps(leaves, leaves)).toBe(0);
  });
});

describe('المركبات', () => {
  it('قيمة المستعمل تنقص مع الحالة والممشى والعمر، والبيع الفوري أقل من السوق', () => {
    for (const model of VEHICLES) {
      const facts = {
        model,
        cityId: 'riyadh',
        ageDays: 0,
        mileageKm: 0,
        conditionPpm: 1_000_000,
      } as const;
      const fresh = vehicleValueMinor(facts, at);
      expect(vehicleValueMinor({ ...facts, conditionPpm: 500_000 }, at)).toBeLessThan(fresh);
      expect(vehicleValueMinor({ ...facts, mileageKm: 90_000 }, at)).toBeLessThan(fresh);
      expect(vehicleInstantMinor(fresh)).toBeLessThan(fresh);
      // شراء ثم بيع فوري ما يربح أبداً.
      expect(vehicleInstantMinor(fresh)).toBeLessThan(dealerMinor(model, 'riyadh', at));
      expect(repairMinor(fresh, 1_000_000)).toBe(0n);
      expect(repairMinor(fresh, 600_000)).toBeGreaterThan(0n);
      expect(premiumMinor(fresh)).toBeGreaterThan(0n);
    }
  });

  it('التأجير يربح فوق تشغيله، وما يرجع ثمنها قبل ٢٥٠ يوم، والمحدود أبطأ من التجاري', () => {
    const payback = (id: string) => {
      const model = VEHICLES.find((item) => item.id === id)!;
      const value = dealerMinor(model, 'riyadh', at);
      return Number(value / (rentalMinor(value, model) - upkeepMinor(value, model)));
    };
    for (const model of VEHICLES) {
      if (model.rentBps === 0) continue;
      expect(payback(model.id)).toBeGreaterThan(250);
      expect(payback(model.id)).toBeLessThan(1_400);
    }
    expect(payback('diriyah')).toBeGreaterThan(payback('jabbar'));
  });

  it('النادر له مخزون يومي محدود، ومصير الطريق ثابت لكل رحلة', () => {
    const rare = VEHICLES.filter((model) => model.rarity !== 'common' && soldIn(model, 'riyadh'));
    expect(rare.length).toBeGreaterThan(0);
    for (const model of rare) {
      const stock = dealerStock(model, 'riyadh', at);
      expect(stock).not.toBeNull();
      expect(stock!).toBeGreaterThanOrEqual(0);
    }
    expect(roadFate('trip-1')).toEqual(roadFate('trip-1'));
    const fates = Array.from({ length: 2_000 }, (_, index) => roadFate(`trip-${index}`));
    const accidents = fates.filter((fate) => fate.accidentPpm > 0).length / fates.length;
    const fines = fates.filter((fate) => fate.fine !== null).length / fates.length;
    expect(accidents).toBeGreaterThan(0.02);
    expect(accidents).toBeLessThan(0.09);
    expect(fines).toBeGreaterThan(0.1);
    expect(fines).toBeLessThan(0.22);
  });
});
