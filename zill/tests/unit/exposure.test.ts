import { describe, expect, it } from 'vitest';
import { prepareDataset } from '@/engines/adaptive/prepared';
import { evaluateRoute } from '@/engines/exposure';
import { analyzeContinuousExposure } from '@/engines/exposure/continuous';
import { classifyPoint, sunVector } from '@/engines/shadows';
import { getSolarPosition, SolarCache } from '@/engines/solar';
import type { Traversal } from '@/engines/routing/graph';
import { building, dataset, graph, rect, TEST_ORIGIN } from '../helpers/synthetic';

const solar = () => new SolarCache(TEST_ORIGIN[1], TEST_ORIGIN[0], 10);
const ctx = (p: ReturnType<typeof prepareDataset>, departure: string, speed = 1.2) => ({
  graph: p.graph,
  index: p.index,
  solar: solar(),
  departure: new Date(departure),
  walkingSpeedMetersPerSecond: speed,
});
const all: Traversal[] = [{ edgeId: 'e', reversed: false }];
const NOON_DEC = '2026-12-05T09:20:00Z'; // ≈ solar noon, sun south, ~46°

describe('Exposure Engine', () => {
  it('fully covered path → 100% shaded', () => {
    const g = graph({ a: [0, 0], b: [100, 0] }, [{ id: 'e', from: 'a', to: 'b', covered: true }]);
    const r = evaluateRoute(all, ctx(prepareDataset(dataset(g)), NOON_DEC));
    expect(r.metrics.shadedSeconds).toBeCloseTo(100 / 1.2, 6);
    expect(r.metrics.directSunSeconds).toBe(0);
    expect(r.metrics.longestContinuousSunSeconds).toBe(0);
    expect(r.segments.every((s) => s.reason === 'COVERED_PATH')).toBe(true);
  });

  it('fully exposed path → all direct sun, one continuous run', () => {
    const g = graph({ a: [0, 0], b: [100, 0] }, [{ id: 'e', from: 'a', to: 'b' }]);
    const r = evaluateRoute(all, ctx(prepareDataset(dataset(g)), NOON_DEC));
    expect(r.metrics.directSunSeconds).toBeCloseTo(100 / 1.2, 6);
    expect(r.metrics.longestContinuousSunSeconds).toBeCloseTo(100 / 1.2, 6);
    expect(r.metrics.shadedShareOfEvaluatedRatio).toBe(0);
  });

  it('mixed path: the part north of a tall building is shaded at noon', () => {
    // Path runs E-W 5 m north of a 40 m wide, 20 m tall building spanning x∈[20,60].
    const g = graph({ a: [0, 15], b: [100, 15] }, [{ id: 'e', from: 'a', to: 'b' }]);
    const b = building('b', [rect(20, 0, 60, 10)], 20);
    const r = evaluateRoute(all, ctx(prepareDataset(dataset({ ...g, buildings: [b] })), NOON_DEC));
    expect(r.metrics.shadedDistanceMeters).toBeGreaterThan(30);
    expect(r.metrics.shadedDistanceMeters).toBeLessThan(50);
    expect(r.metrics.directSunDistanceMeters).toBeGreaterThan(50);
    expect(r.segments.map((s) => s.state)).toEqual(['DIRECT_SUN', 'SHADED', 'DIRECT_SUN']);
  });

  it('state durations always sum to the walking time', () => {
    const g = graph({ a: [0, 15], b: [100, 15] }, [{ id: 'e', from: 'a', to: 'b' }]);
    const b = building('b', [rect(20, 0, 60, 10)], null);
    for (const t of [NOON_DEC, '2026-12-05T20:00:00Z', '2026-06-21T05:00:00Z']) {
      const m = evaluateRoute(all, ctx(prepareDataset(dataset({ ...g, buildings: [b] })), t)).metrics;
      expect(m.shadedSeconds + m.directSunSeconds + m.unknownSeconds + m.nightSeconds).toBeCloseTo(m.totalWalkingTimeSeconds, 6);
    }
  });

  it('unknown heights are never counted as shade and produce an exposure range', () => {
    const g = graph({ a: [0, 30], b: [100, 30] }, [{ id: 'e', from: 'a', to: 'b' }]);
    const b = building('b', [rect(20, 0, 60, 10)], null);
    const m = evaluateRoute(all, ctx(prepareDataset(dataset({ ...g, buildings: [b] })), NOON_DEC)).metrics;
    expect(m.unknownSeconds).toBeGreaterThan(0);
    expect(m.shadedSeconds).toBe(0);
    expect(m.directSunSecondsRange[0]).toBe(m.directSunSeconds);
    expect(m.directSunSecondsRange[1]).toBeCloseTo(m.directSunSeconds + m.unknownSeconds, 6);
    expect(m.dataCoverageRatio).toBeLessThan(1);
    // Conservative continuous value treats unknown as sun → spans the whole path.
    expect(m.longestContinuousSunSeconds).toBeCloseTo(m.totalWalkingTimeSeconds, 6);
    expect(m.longestContinuousSunSecondsLowerBound).toBeLessThan(m.longestContinuousSunSeconds);
  });

  it('night trip → no direct sun at all', () => {
    const g = graph({ a: [0, 0], b: [100, 0] }, [{ id: 'e', from: 'a', to: 'b' }]);
    const m = evaluateRoute(all, ctx(prepareDataset(dataset(g)), '2026-12-05T20:00:00Z')).metrics;
    expect(m.nightSeconds).toBeCloseTo(m.totalWalkingTimeSeconds, 6);
    expect(m.directSunSeconds).toBe(0);
  });

  it('walking speed scales exposure time', () => {
    const g = graph({ a: [0, 0], b: [120, 0] }, [{ id: 'e', from: 'a', to: 'b' }]);
    const p = prepareDataset(dataset(g));
    const slow = evaluateRoute(all, ctx(p, NOON_DEC, 0.7)).metrics;
    const fast = evaluateRoute(all, ctx(p, NOON_DEC, 1.5)).metrics;
    expect(slow.directSunSeconds).toBeCloseTo(120 / 0.7, 4);
    expect(fast.directSunSeconds).toBeCloseTo(120 / 1.5, 4);
  });

  it('steps slow the walker down (speed factor)', () => {
    const g = graph({ a: [0, 0], b: [30, 0] }, [{ id: 'e', from: 'a', to: 'b', steps: true }]);
    const m = evaluateRoute(all, ctx(prepareDataset(dataset(g)), NOON_DEC)).metrics;
    expect(m.totalWalkingTimeSeconds).toBeCloseTo(30 / (1.2 * 0.6), 4);
  });

  it('shadows are re-evaluated along the trip, not frozen at departure', () => {
    // Long building west of a N–S path; in the afternoon its shadow grows east and
    // reaches the path (x = 30) at some instant t*. Departing 150 s before t* on a
    // 300 s walk, the first half must be sunny and the second half shaded.
    const b = building('wall', [rect(-20, -500, 0, 100)], 20);
    const g = graph({ a: [30, -300], b: [30, 0] }, [{ id: 'e', from: 'a', to: 'b' }]);
    const p = prepareDataset(dataset({ ...g, buildings: [b] }));
    let tStar = 0;
    for (let t = Date.parse('2026-12-05T11:00:00Z'); t < Date.parse('2026-12-05T14:30:00Z'); t += 10_000) {
      const sv = sunVector(getSolarPosition(TEST_ORIGIN[1], TEST_ORIGIN[0], new Date(t)), p.index);
      if (classifyPoint([30, -150], sv, p.index).state === 'SHADED') {
        tStar = t;
        break;
      }
    }
    expect(tStar).toBeGreaterThan(0);
    const m = evaluateRoute(all, { ...ctx(p, new Date(tStar - 150_000).toISOString(), 1.0) }).metrics;
    expect(m.directSunSeconds).toBeGreaterThan(110);
    expect(m.shadedSeconds).toBeGreaterThan(110);
    // A frozen-at-departure model would report everything in the sun:
    const sv0 = sunVector(getSolarPosition(TEST_ORIGIN[1], TEST_ORIGIN[0], new Date(tStar - 150_000)), p.index);
    expect(classifyPoint([30, -10], sv0, p.index).state).toBe('DIRECT_SUN');
  });

  it('rest stop dwell under cover breaks the continuous-sun run', () => {
    const g = graph({ a: [0, 0], m: [100, 0], b: [200, 0] }, [
      { id: 'e1', from: 'a', to: 'm' },
      { id: 'e2', from: 'm', to: 'b' },
    ]);
    const p = prepareDataset(dataset(g));
    const tr: Traversal[] = [
      { edgeId: 'e1', reversed: false },
      { edgeId: 'e2', reversed: false },
    ];
    const without = evaluateRoute(tr, ctx(p, NOON_DEC)).metrics;
    const service = { id: 's', type: 'rest' as const, name: 'rest', lng: 0, lat: 0, source: 't', quality: 'SIMULATED' as const, availability: 'AVAILABLE' as const, lastVerifiedIso: null, covered: true };
    const withRest = evaluateRoute(tr, ctx(p, NOON_DEC), { afterTraversalCount: 1, service, dwellSeconds: 180 }).metrics;
    expect(without.longestContinuousSunSeconds).toBeCloseTo(200 / 1.2, 4);
    expect(withRest.longestContinuousSunSeconds).toBeCloseTo(100 / 1.2, 4);
    expect(withRest.restDwellSeconds).toBe(180);
    expect(withRest.totalWalkingTimeSeconds).toBeCloseTo(without.totalWalkingTimeSeconds, 6);
  });
});

describe('Continuous Exposure Analyzer', () => {
  it('computes the longest run from the ORDER of pieces', () => {
    const A = [
      { state: 'DIRECT_SUN' as const, durationSeconds: 360 },
      { state: 'SHADED' as const, durationSeconds: 60 },
    ];
    const B = [
      { state: 'DIRECT_SUN' as const, durationSeconds: 120 },
      { state: 'SHADED' as const, durationSeconds: 20 },
      { state: 'DIRECT_SUN' as const, durationSeconds: 120 },
      { state: 'SHADED' as const, durationSeconds: 20 },
      { state: 'DIRECT_SUN' as const, durationSeconds: 120 },
    ];
    expect(analyzeContinuousExposure(A).longestSeconds).toBe(360);
    expect(analyzeContinuousExposure(B).longestSeconds).toBe(120);
  });

  it('unknown is not a confirmed shaded break; night breaks a run', () => {
    const p = [
      { state: 'DIRECT_SUN' as const, durationSeconds: 100 },
      { state: 'UNKNOWN' as const, durationSeconds: 50 },
      { state: 'DIRECT_SUN' as const, durationSeconds: 100 },
      { state: 'NO_DIRECT_SUN_AT_NIGHT' as const, durationSeconds: 10 },
      { state: 'DIRECT_SUN' as const, durationSeconds: 30 },
    ];
    const r = analyzeContinuousExposure(p);
    expect(r.longestSeconds).toBe(250);
    expect(r.longestLowerBoundSeconds).toBe(100);
  });
});
