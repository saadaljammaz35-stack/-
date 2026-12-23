import { describe, expect, it } from 'vitest';
import {
  appealOf,
  cityDemand,
  forecastBranch,
  managementFactor,
  maxStaff,
  RECIPES,
  referencePriceMinor,
  runYield,
  SECTOR_IDS,
  SECTORS,
  staffNeeded,
  supplyQuote,
  upgradeCost,
} from './business.ts';
import { GOODS, shopPriceMinor, wholesaleMinor } from './goods.ts';
import { DISTRICTS, districtsIn } from './places.ts';
import {
  developmentCostMinor,
  fairRentMinor,
  hqScore,
  instantSaleMinor,
  propertyValueMinor,
  type PropertyFacts,
  tenantWaitHours,
} from './property.ts';
import { sharePpm, sharesForRaise } from './shares.ts';

const at = new Date('2026-07-01T10:00:00Z');
const facts = (more: Partial<PropertyFacts> = {}): PropertyFacts => ({
  type: 'office',
  districtId: 'riyadh_olaya',
  area: 120,
  development: 0,
  conditionPpm: 1_000_000,
  ...more,
});

describe('المقر (القسم 18)', () => {
  it('المضاعف بين ×1 و×5 مهما كانت المساحة، والمساحة وحدها ما تعطي أعلى ربح', () => {
    for (const place of DISTRICTS) {
      for (const type of ['studio', 'office', 'palace', 'tower', 'land'] as const) {
        const { scorePpm } = hqScore(
          facts({ type, districtId: place.id, area: 100_000, development: 5 }),
        );
        expect(scorePpm).toBeGreaterThanOrEqual(0n);
        expect(scorePpm).toBeLessThanOrEqual(1_000_000n);
      }
    }
    const huge = hqScore(facts({ type: 'land', districtId: 'riyadh_sulay', area: 100_000 }));
    const prime = hqScore(facts({ type: 'tower', development: 5, area: 9_000 }));
    expect(huge.scorePpm).toBeLessThan(prime.scorePpm);
  });
});

describe('العقار (القسم 22)', () => {
  it('التطوير يزيد القيمة أقل من تكلفته مع الوقت، والبيع الفوري أقل من القيمة', () => {
    const now = facts();
    const value = propertyValueMinor(now, at);
    const after = propertyValueMinor({ ...now, development: 1 }, at);
    expect(after).toBeGreaterThan(value);
    expect(developmentCostMinor(now, at)).toBeGreaterThan(0n);
    expect(instantSaleMinor(now, at)).toBeLessThan(value);
  });

  it('المستأجر يجي أسرع للإيجار العادل، ولا يجي للمبالغ فيه', () => {
    const fair = fairRentMinor(facts(), at);
    const wait = tenantWaitHours(fair, fair, 'seed');
    expect(wait).not.toBeNull();
    expect(tenantWaitHours(fair * 4n, fair, 'seed')).toBeNull();
  });
});

describe('الأنشطة الخمسة عشر (القسم 19)', () => {
  it('كل نشاط له منتجات وموقع وتكلفة، والتوقع يغطي نفسه بأيام معقولة', () => {
    expect(SECTOR_IDS).toHaveLength(15);
    for (const id of SECTOR_IDS) {
      const sector = SECTORS[id];
      const districtId = ['warehouse', 'factory', 'farm'].includes(sector.premises)
        ? 'riyadh_sulay'
        : 'riyadh_malaz';
      const view = forecastBranch({ sector, districtId, level: 1, owned: false, at });
      expect(view.revenueMinor, id).toBeGreaterThan(0n);
      expect(view.profitMinor, id).toBeGreaterThan(0n);
      expect(view.weakMinor, id).toBeLessThan(view.profitMinor);
      const days = Number(view.setupMinor) / Number(view.profitMinor);
      expect(days, id).toBeGreaterThan(5);
      expect(days, id).toBeLessThan(60);
    }
  });

  it('السعر الأعلى يقلل الجاذبية، ومنافس أقوى ياخذ من الزبائن', () => {
    const reference = referencePriceMinor('coffee', 'riyadh', at);
    const appeal = (priceMinor: bigint) =>
      appealOf({
        priceMinor,
        referenceMinor: reference,
        elasticity: 1.5,
        districtId: 'riyadh_malaz',
        quality: 60,
        reputation: 60,
        level: 1,
      });
    expect(appeal(reference * 2n)).toBeLessThan(appeal(reference));
    expect(
      cityDemand({ productId: 'coffee', sector: SECTORS.food, cityId: 'riyadh', hourStart: at }),
    ).toBeGreaterThan(0);
  });

  it('الفروع بلا مديرين تنزل كفاءتها، والمدير يرفعها', () => {
    expect(managementFactor(2, 0)).toBe(1);
    expect(managementFactor(8, 0)).toBeLessThan(1);
    expect(managementFactor(8, 2)).toBe(1);
  });

  it('كل مستوى توسعة أغلى من اللي قبله، والفريق يكبر معه', () => {
    const sector = SECTORS.food;
    for (let level = 1; level < 9; level += 1) {
      expect(upgradeCost(sector, level + 1)).toBeGreaterThan(upgradeCost(sector, level));
      expect(staffNeeded(sector, level + 1)).toBeGreaterThanOrEqual(staffNeeded(sector, level));
    }
    expect(maxStaff(sector, 1)).toBeGreaterThan(staffNeeded(sector, 1));
  });
});

describe('التوريد والتصنيع (القسم 20)', () => {
  it('الدولي أرخص للوحدة بالكميات الكبيرة وأبطأ، وإجمالي العرض مجموع بنوده', () => {
    const quote = (source: 'local' | 'international', quantity: number) =>
      supplyQuote({ goodId: 'coffee', quantity, source, cityId: 'riyadh', insured: true, at });
    for (const source of ['local', 'international'] as const) {
      const view = quote(source, 500);
      expect(view.totalMinor).toBe(
        view.goodsMinor + view.shippingMinor + view.dutiesMinor + view.insuranceMinor,
      );
    }
    expect(quote('international', 1_000).minutes).toBeGreaterThan(quote('local', 1_000).minutes);
    expect(quote('international', 1_000).landedMinor).toBeLessThan(
      quote('local', 1_000).landedMinor,
    );
  });

  it('قيمة الإنتاج بالجملة أعلى من موادها وتشغيلها في كل وصفة', () => {
    for (const recipe of RECIPES) {
      const inputs = Object.entries(recipe.inputs).reduce(
        (sum, [goodId, units]) =>
          sum +
          Number(
            wholesaleMinor(
              GOODS.find((item) => item.id === goodId)!,
              'riyadh',
              at,
            ),
          ) *
            units,
        0,
      );
      const output = GOODS.find((item) => item.id === recipe.output)!;
      const made = runYield(recipe, 10, 0, 'seed');
      const total = made.good + made.waste;
      // المزارع إنتاجها يتأثر بالجو، والمصنع ثابت.
      expect(Math.abs(total / (recipe.units * 10) - 1)).toBeLessThanOrEqual(
        recipe.model === 'farm' ? 0.18 : 0,
      );
      const value = Number(wholesaleMinor(output, 'riyadh', at)) * made.good;
      expect(value, recipe.output).toBeGreaterThan((inputs + recipe.running * 100) * 10);
      expect(shopPriceMinor(output, 'riyadh', at)).toBeGreaterThan(
        wholesaleMinor(output, 'riyadh', at),
      );
    }
  });
});

describe('الحصص', () => {
  it('زيادة رأس المال تصدر حصصاً بقيمة الشركة العادلة وما تخسر الملاك القدامى', () => {
    const issued = sharesForRaise(1_000_000n, 1_000_000n, 1_000_000n);
    expect(issued).toBe(1_000_000n);
    expect(sharePpm(1_000_000n, 2_000_000n)).toBe(500_000);
    expect(districtsIn('riyadh').length).toBeGreaterThan(3);
  });
});
