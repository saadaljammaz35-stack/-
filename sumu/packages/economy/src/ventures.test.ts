import { describe, expect, it } from 'vitest';
import {
  AIRLINE_POLICY,
  carrierAppeal,
  flightPassengers,
  forecastRoute,
  layoutSeats,
  legCost,
  planeLeaseMinor,
  planeRangeKm,
  referenceFareMinor,
  returnOffset,
  rotationDepartures,
  SEAT_CLASSES,
  SEAT_LAYOUT_IDS,
  type SeatClass,
  shortestCycle,
} from './airline.ts';
import {
  BUILD_ANCHORS,
  BUILD_KINDS,
  BUILD_PLAN_IDS,
  BUILD_STAGES,
  buildCostMinor,
  buildHours,
  BUILDINGS,
  buildOffers,
  buildProblem,
  buildTerms,
  builtFacts,
  CONSTRUCTION_POLICY,
  contractorOf,
  delayDeductionMinor,
  stageDelay,
  terminationMinor,
} from './construction.ts';
import { DISTRICTS } from './places.ts';
import { PROPERTY_TYPES, type PropertyFacts, propertyValueMinor } from './property.ts';
import { distanceKm } from './travel.ts';
import { vehicleModel, VEHICLES } from './vehicles.ts';

const NOW = new Date('2026-07-01T10:00:00Z');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const regional = vehicleModel('ufuq_70')!;
const none: Record<SeatClass, number> = { economy: 0, business: 0, first: 0 };
const fares = (factor = 1): Record<SeatClass, bigint> => {
  const at = (cabin: SeatClass) =>
    (referenceFareMinor('riyadh', 'jeddah', cabin, NOW) * BigInt(Math.round(factor * 100))) / 100n;
  return { economy: at('economy'), business: at('business'), first: at('first') };
};
const forecast = (rest: Partial<Parameters<typeof forecastRoute>[0]> = {}) =>
  forecastRoute({
    item: regional,
    layout: 'mixed',
    from: 'riyadh',
    to: 'jeddah',
    everyMinutes: 180,
    fares: fares(),
    rivals: none,
    reputation: 60,
    leaseMinor: 0n,
    at: NOW,
    seed: 'plane',
    policy: AIRLINE_POLICY,
    ...rest,
  });

describe('شركات الطيران (القسم 23)', () => {
  it('توزيع المقاعد ما يزيد عن سعة الطيارة في أي ترتيب', () => {
    for (const item of VEHICLES.filter((model) => model.kind === 'plane')) {
      for (const layout of SEAT_LAYOUT_IDS) {
        const seats = layoutSeats(item, layout);
        expect(seats.economy + seats.business * 2 + seats.first * 4).toBe(item.seats);
        expect(Math.min(...SEAT_CLASSES.map((cabin) => seats[cabin]))).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('الجدول: كل إقلاع ينحسب مرة وحدة مهما تقطعت الفترات، والإياب بعد الوصول والتجهيز', () => {
    const km = distanceKm('riyadh', 'jeddah');
    const rotation = {
      startsAt: NOW,
      everyMinutes: shortestCycle(km, AIRLINE_POLICY),
      returnMinutes: returnOffset(km, AIRLINE_POLICY),
    };
    const whole = rotationDepartures(rotation, 'out', later(-1), later(1_440));
    const parts = [0, 1, 2, 3].flatMap((part) =>
      rotationDepartures(rotation, 'out', later(part * 360 - 1), later((part + 1) * 360 - 1)),
    );
    expect(parts.filter((at) => at <= later(1_439))).toEqual(
      whole.filter((at) => at <= later(1_439)),
    );
    const back = rotationDepartures(rotation, 'back', later(-1), later(1_440));
    expect(back[0]!.getTime() - whole[0]!.getTime()).toBe(rotation.returnMinutes * 60_000);
    // الدورة الأقصر تكفي الطيارة ترجع وتتجهز قبل إقلاعها الثاني.
    expect(whole[1]!.getTime()).toBeGreaterThanOrEqual(
      back[0]!.getTime() + (rotation.returnMinutes - 0) * 60_000,
    );
  });

  it('السعر الأعلى والمنافس يقللون الركاب، وما فيه مسار يمتلي فوق مقاعده', () => {
    const people = (factor: number, rival = 0) =>
      forecast({
        everyMinutes: 60,
        fares: fares(factor),
        rivals: { economy: rival, business: rival, first: rival },
      }).passengers;
    expect(people(1.6)).toBeLessThan(people(1));
    expect(people(0.7)).toBeGreaterThan(people(1));
    expect(people(1, 3)).toBeLessThan(people(1));
    const day = forecast();
    expect(day.passengers).toBeLessThanOrEqual(day.seats);
    expect(day.netMinor).toBe(
      day.revenueMinor - day.fuelMinor - day.crewMinor - day.airportMinor - day.leaseMinor,
    );
    const seats = layoutSeats(regional, 'economy');
    const flight = flightPassengers({
      from: 'riyadh',
      to: 'jeddah',
      departsAt: NOW,
      everyMinutes: 720,
      seats,
      appeal: { economy: 1e9, business: 1e9, first: 1e9 },
      rivals: none,
      seed: 'x',
    });
    expect(flight).toEqual({ economy: seats.economy, business: 0, first: 0 });
  });

  it('الإقليمية المستأجرة تربح بسعر مدروس، والرخص الشديد يخسر، والكبيرة على مسار قصير تخسر', () => {
    const lease = planeLeaseMinor(BigInt(regional.riyals) * 100n, AIRLINE_POLICY);
    const invested = lease * BigInt(AIRLINE_POLICY.depositDays);
    const day = forecast({ leaseMinor: lease, everyMinutes: 120, fares: fares(1.6) });
    const daily = Number(day.netMinor) / Number(invested);
    expect(daily).toBeGreaterThan(0);
    expect(daily).toBeLessThan(0.2);
    expect(forecast({ leaseMinor: lease, fares: fares(0.4) }).netMinor).toBeLessThan(0n);
    const wide = vehicleModel('ufuq_300')!;
    expect(
      forecast({
        item: wide,
        leaseMinor: planeLeaseMinor(BigInt(wide.riyals) * 100n, AIRLINE_POLICY),
      }).netMinor,
    ).toBeLessThan(0n);
  });

  it('المدى يمنع الإقليمية عن لندن، والتكلفة تزيد مع المسافة والركاب', () => {
    expect(distanceKm('riyadh', 'london')).toBeGreaterThan(planeRangeKm(regional));
    expect(distanceKm('riyadh', 'london')).toBeLessThan(planeRangeKm(vehicleModel('ufuq_300')!));
    expect(legCost(regional, 1_000, 60, NOW).totalMinor).toBeGreaterThan(
      legCost(regional, 400, 60, NOW).totalMinor,
    );
    expect(legCost(regional, 400, 60, NOW).totalMinor).toBeGreaterThan(
      legCost(regional, 400, 10, NOW).totalMinor,
    );
    expect(carrierAppeal(0n, 100n, 100)).toBe(0);
  });
});

const landOf = (districtId: string, area: number): PropertyFacts => ({
  type: 'land',
  districtId,
  area,
  development: 0,
  conditionPpm: 1_000_000,
});
const district = (industrial: boolean) =>
  DISTRICTS.find((item) => (item.industrial === true) === industrial)!.id;
const suitable = (kind: (typeof BUILD_KINDS)[number]) => {
  const [low, high] = BUILDINGS[kind].land;
  return landOf(district(PROPERTY_TYPES[kind].zone === 'industrial'), Math.round((low + high) / 2));
};

describe('البناء (القسم 22)', () => {
  it('المدد المعتمدة: 6 ساعات للمحل و30 يوماً للحي، والوسطى بينهم وبترتيبها', () => {
    const hours = BUILD_KINDS.map((kind) => buildHours(kind, CONSTRUCTION_POLICY, BUILD_ANCHORS));
    expect(hours[0]).toBe(6);
    expect(hours.at(-1)).toBe(30 * 24);
    expect(hours).toEqual(hours.toSorted((a, b) => a - b));
  });

  it('كل مبنى له أرض مناسبة، والحي الصناعي ما يقبل فيلا، والأرض الصغيرة ما تقبل حي', () => {
    for (const kind of BUILD_KINDS) expect(buildProblem(kind, suitable(kind))).toBeNull();
    expect(buildProblem('villa', landOf(district(true), 500))).toBe('zone');
    expect(buildProblem('quarter', landOf(district(false), 500))).toBe('small');
    expect(buildProblem('shop', landOf(district(false), 5_000))).toBe('big');
  });

  it('المشروع يكسب إذا انباع بقيمته، وكسبه معقول مع مدته، في كل مخطط', () => {
    for (const kind of BUILD_KINDS) {
      const land = suitable(kind);
      for (const plan of BUILD_PLAN_IDS) {
        const cost = buildCostMinor(kind, plan, land, NOW);
        const value = propertyValueMinor(builtFacts(kind, plan, land), NOW);
        const invested = cost + propertyValueMinor(land, NOW);
        const gain = Number(value - invested) / Number(invested);
        expect(gain, `${kind} ${plan}`).toBeLessThan(0.6);
        expect(cost, `${kind} ${plan}`).toBeGreaterThan(0n);
      }
    }
  });

  it('ثلاثة عروض مختلفة وثابتة للمشروع نفسه، والدفعات تجمع سعر العقد بالضبط', () => {
    const offers = buildOffers('project', 100_000_000n, 24);
    expect(offers).toEqual(buildOffers('project', 100_000_000n, 24));
    expect(new Set(offers.map((offer) => offer.contractorId)).size).toBe(3);
    for (const offer of offers) {
      for (const supply of ['local', 'import'] as const) {
        const terms = buildTerms(offer, supply);
        expect(terms.stages).toHaveLength(BUILD_STAGES.length);
        expect(terms.stages.reduce((sum, stage) => sum + stage.amountMinor, 0n)).toBe(
          terms.priceMinor,
        );
        const minutes = terms.stages.reduce((sum, stage) => sum + stage.minutes, 0);
        expect(Math.abs(minutes - offer.hours * 60)).toBeLessThanOrEqual(3);
      }
      expect(buildTerms(offer, 'import').priceMinor).toBeLessThan(
        buildTerms(offer, 'local').priceMinor,
      );
    }
  });

  it('التأخير له سبب ومسؤول، والمقاول الأوثق يتأخر أقل، والاستيراد على المالك', () => {
    const rate = (id: string, supply: 'local' | 'import' = 'local') => {
      const contractor = contractorOf(id)!;
      let delays = 0;
      for (let seed = 0; seed < 600; seed += 1) {
        for (let stage = 0; stage < BUILD_STAGES.length; stage += 1) {
          const delay = stageDelay({ seed: `s${seed}`, stage, minutes: 600, contractor, supply });
          if (delay === null) continue;
          delays += 1;
          expect(delay.reason.length).toBeGreaterThan(5);
          expect(delay.minutes).toBeGreaterThan(0);
          if (stage === 0) expect(delay.fault).toBe(supply === 'import' ? 'owner' : 'contractor');
        }
      }
      return delays / (600 * BUILD_STAGES.length);
    };
    expect(rate('sawaed')).toBeGreaterThan(rate('itqan'));
    expect(rate('itqan', 'import')).toBeGreaterThan(rate('itqan'));
    expect(rate('bunyan')).toBeLessThan(0.3);
  });

  it('الخصم له سقف، والإنهاء يدفع المنجز وجزءاً من الباقي فقط', () => {
    const stage = 10_000_000n;
    expect(delayDeductionMinor(stage, 60, 600, CONSTRUCTION_POLICY)).toBe(500_000n);
    expect(delayDeductionMinor(stage, 6_000, 600, CONSTRUCTION_POLICY)).toBe(2_000_000n);
    const half = terminationMinor({
      stageMinor: stage,
      donePpm: 500_000,
      laterMinor: 20_000_000n,
      policy: CONSTRUCTION_POLICY,
    });
    expect(half).toBeGreaterThan(stage / 2n);
    expect(half).toBeLessThan(stage + 20_000_000n);
  });
});
