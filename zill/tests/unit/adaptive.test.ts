import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { prepareDataset } from '@/engines/adaptive/prepared';
import { planRoutes, scoreOf, weightsFor, type PlanRequest } from '@/engines/adaptive';
import { analyzeContinuousExposure } from '@/engines/exposure/continuous';
import type { Dataset, LngLat, Route, RouteRestriction, UserPreferences } from '@/types/domain';
import { createLocalProjection } from '@/lib/projections/local';
import { PREFS } from '../helpers/synthetic';

const ds = JSON.parse(readFileSync('data/demo/demo-district.json', 'utf8')) as Dataset;
const prepared = prepareDataset(ds);
const proj = createLocalProjection(ds.metadata.origin);
const place = (id: string): LngLat => {
  const p = ds.places.find((q) => q.id === id);
  if (!p) throw new Error(id);
  return [p.lng, p.lat];
};
const JUNE_1300 = new Date('2026-06-21T10:00:00Z'); // 13:00 Asia/Riyadh
const DEC_NOON = new Date('2026-12-05T09:20:00Z');
const NIGHT = new Date('2026-12-05T20:00:00Z');

function plan(over: Partial<PlanRequest> & { prefs?: Partial<UserPreferences> } = {}) {
  const { prefs, ...rest } = over;
  return planRoutes({
    prepared,
    origin: place('demo-west-a'),
    destination: place('demo-east-gate'),
    departure: JUNE_1300,
    preferences: { ...PREFS, ...prefs },
    restrictions: [],
    ...rest,
  });
}
const rec = (r: ReturnType<typeof plan>) => r.routes.find((x) => x.id === r.recommendedRouteId) as Route;
const fast = (r: ReturnType<typeof plan>) => r.routes.find((x) => x.id === r.fastestRouteId) as Route;

describe('ZILL Adaptive Engine', () => {
  it('adaptive mode reduces direct and continuous sun vs the fastest route, within the time limit', () => {
    const r = plan();
    expect(r.status).toBe('OK');
    const a = rec(r);
    const f = fast(r);
    expect(a.id).not.toBe(f.id);
    expect(a.metrics.directSunSeconds).toBeLessThan(f.metrics.directSunSeconds);
    expect(a.metrics.longestContinuousSunSeconds).toBeLessThan(f.metrics.longestContinuousSunSeconds);
    expect(a.metrics.totalWalkingTimeSeconds).toBeLessThanOrEqual(f.metrics.totalWalkingTimeSeconds * 1.2 + 1e-6);
    expect(a.withinTimeLimit).toBe(true);
    expect(r.explanation.map((e) => e.code)).toEqual(expect.arrayContaining(['LESS_DIRECT_SUN', 'SHORTER_CONTINUOUS_SUN', 'EXTRA_WALKING_TIME', 'WITHIN_TIME_LIMIT']));
    expect(r.candidatesEvaluated).toBeGreaterThan(3);
  });

  it('fastest and shortest modes recommend the matching route', () => {
    const f = plan({ prefs: { routeMode: 'fastest' } });
    expect(f.recommendedRouteId).toBe(f.fastestRouteId);
    const s = plan({ prefs: { routeMode: 'shortest' } });
    const minDist = Math.min(...s.routes.map((x) => x.metrics.totalDistanceMeters));
    expect(rec(s).metrics.totalDistanceMeters).toBeCloseTo(minDist, 6);
    expect(rec(s).roles).toContain('shortest');
  });

  it('shade mode never chooses more direct sun than adaptive mode', () => {
    const sh = rec(plan({ prefs: { routeMode: 'shade' } }));
    const ad = rec(plan());
    expect(sh.metrics.directSunSeconds).toBeLessThanOrEqual(ad.metrics.directSunSeconds + 1e-6);
  });

  it('a 0% time limit keeps the recommendation as fast as the fastest route', () => {
    const r = plan({ prefs: { maxTimeIncreasePct: 0 } });
    expect(rec(r).metrics.totalWalkingTimeSeconds).toBeLessThanOrEqual(fast(r).metrics.totalWalkingTimeSeconds + 1e-6);
    expect(r.constraintsApplied.maxTimeIncreasePct).toBe(0);
  });

  it('a closure on the recommended route forces a re-plan that avoids the closed edge', () => {
    const before = rec(plan());
    const f = fast(plan());
    const target = before.edgeIds.find((id) => !f.edgeIds.includes(id)) ?? (before.edgeIds[1] as string);
    const closure: RouteRestriction = {
      id: 'c1',
      datasetId: ds.metadata.id,
      edgeIds: [target],
      status: 'CLOSED',
      reason: 'test',
      validFromIso: null,
      validToIso: null,
      source: 'ZILL_CONTROL_DEMO',
      createdAtIso: '2026-01-01T00:00:00Z',
      updatedAtIso: '2026-01-01T00:00:00Z',
    };
    const after = plan({ restrictions: [closure] });
    expect(after.status).toBe('OK');
    for (const route of after.routes) expect(route.edgeIds).not.toContain(target);
    expect(after.constraintsApplied.closedByRestrictionEdgeIds).toContain(target);
    expect(after.constraintsApplied.excludedEdgeIds).toContain(target);
  });

  it('closing everything yields an explicit status, not a fabricated route', () => {
    const all: RouteRestriction = {
      id: 'all',
      datasetId: ds.metadata.id,
      edgeIds: ds.edges.map((e) => e.id),
      status: 'CLOSED',
      reason: 'test',
      validFromIso: null,
      validToIso: null,
      source: 'ZILL_CONTROL_DEMO',
      createdAtIso: '2026-01-01T00:00:00Z',
      updatedAtIso: '2026-01-01T00:00:00Z',
    };
    const r = plan({ restrictions: [all] });
    expect(r.status).toBe('ORIGIN_TOO_FAR');
    expect(r.routes).toEqual([]);
    expect(r.recommendedRouteId).toBeNull();
  });

  it('wheelchair routing never uses steps; without it the stairs are used when faster', () => {
    const origin = proj.toLngLat([-70, 0]);
    const destination = proj.toLngLat([-70, 100]);
    const normal = plan({ origin, destination, prefs: { routeMode: 'fastest' } });
    expect(rec(normal).edgeIds).toContain('W1:0:100');
    expect(rec(normal).accessibility.stepsCount).toBeGreaterThan(0);
    const wc = plan({ origin, destination, prefs: { routeMode: 'fastest', wheelchair: true } });
    expect(wc.status).toBe('OK');
    for (const route of wc.routes) {
      expect(route.edgeIds).not.toContain('W1:0:100');
      expect(route.accessibility.stepsCount).toBe(0);
    }
    expect(wc.warnings).toContain('WHEELCHAIR_UNVERIFIED');
  });

  it('walking speed changes the walking time (and the exposure evaluation)', () => {
    const slow = rec(plan({ prefs: { routeMode: 'fastest', walkingSpeedPreset: 'slow', walkingSpeedMetersPerSecond: 0.7 } }));
    const quick = rec(plan({ prefs: { routeMode: 'fastest', walkingSpeedPreset: 'fast', walkingSpeedMetersPerSecond: 1.5 } }));
    expect(slow.metrics.totalWalkingTimeSeconds / slow.metrics.totalDistanceMeters).toBeCloseTo(1 / 0.7, 1);
    expect(quick.metrics.totalWalkingTimeSeconds / quick.metrics.totalDistanceMeters).toBeCloseTo(1 / 1.5, 1);
    expect(slow.metrics.directSunSeconds).toBeGreaterThan(quick.metrics.directSunSeconds);
  });

  it('at night the engine does not pretend to optimise shade', () => {
    const r = plan({ departure: NIGHT });
    expect(r.status).toBe('OK');
    expect(r.recommendedRouteId).toBe(r.fastestRouteId);
    expect(r.explanation[0]?.code).toBe('RECOMMENDED_IS_FASTEST');
    expect(rec(r).metrics.directSunSeconds).toBe(0);
    expect(r.warnings).toContain('NIGHT_SEGMENTS');
  });

  it('unknown exposure is reported and penalised, never counted as shade', () => {
    const r = plan({ destination: place('demo-ne-plaza'), departure: DEC_NOON });
    const withUnknown = r.routes.filter((x) => x.metrics.unknownSeconds > 0);
    expect(withUnknown.length).toBeGreaterThan(0);
    for (const route of withUnknown) {
      expect(route.warnings).toContain('UNKNOWN_EXPOSURE_PRESENT');
      expect(route.scoreBreakdown.unknownTerm).toBeGreaterThan(0);
      const m = route.metrics;
      expect(m.shadedSeconds + m.directSunSeconds + m.unknownSeconds + m.nightSeconds).toBeCloseTo(m.totalWalkingTimeSeconds, 6);
    }
  });

  it('rejects far-away and identical points with explicit statuses', () => {
    expect(plan({ origin: proj.toLngLat([0, -2000]) }).status).toBe('ORIGIN_TOO_FAR');
    expect(plan({ destination: proj.toLngLat([3000, 0]) }).status).toBe('DESTINATION_TOO_FAR');
    expect(plan({ destination: place('demo-west-a') }).status).toBe('SAME_POINT');
  });

  it('is deterministic for identical inputs', () => {
    const strip = (r: ReturnType<typeof plan>) => JSON.stringify({ ...r, calculationTimeMs: 0 });
    expect(strip(plan())).toBe(strip(plan()));
  });

  it('demo routes are labelled as simulated and carry the official-instructions warning', () => {
    const r = plan();
    for (const route of r.routes) {
      expect(route.regulatoryStatus).toBe('SIMULATED');
      expect(route.warnings).toContain('SIMULATION_ONLY');
      expect(route.warnings).toContain('OFFICIAL_INSTRUCTIONS_PREVAIL');
    }
  });

  it('can route through a rest point with a dwell stop', () => {
    const r = plan({ prefs: { includeRestStop: true, restDwellMinutes: 3 } });
    expect(r.status).toBe('OK');
    expect(r.candidatesGenerated).toBeGreaterThan(plan().candidatesGenerated);
    for (const route of r.routes.filter((x) => x.restStop)) {
      expect(route.metrics.restDwellSeconds).toBe(180);
      expect(route.steps.some((s) => s.turn === 'rest')).toBe(true);
    }
  });
});

describe('score function', () => {
  it('prefers distributed exposure over one long continuous stretch of equal total', () => {
    const w = weightsFor('adaptive');
    const A = analyzeContinuousExposure([
      { state: 'DIRECT_SUN', durationSeconds: 360 },
      { state: 'SHADED', durationSeconds: 60 },
    ]);
    const B = analyzeContinuousExposure([
      { state: 'DIRECT_SUN', durationSeconds: 120 },
      { state: 'SHADED', durationSeconds: 20 },
      { state: 'DIRECT_SUN', durationSeconds: 120 },
      { state: 'SHADED', durationSeconds: 20 },
      { state: 'DIRECT_SUN', durationSeconds: 120 },
      { state: 'SHADED', durationSeconds: 20 },
    ]);
    const metrics = (longest: number) =>
      ({ totalWalkingTimeSeconds: 420, directSunSeconds: 360, longestContinuousSunSeconds: longest, unknownSeconds: 0 }) as Parameters<typeof scoreOf>[0];
    expect(scoreOf(metrics(B.longestSeconds), w, 0).score).toBeLessThan(scoreOf(metrics(A.longestSeconds), w, 0).score);
  });

  it('fastest/shortest weights are pure walking time', () => {
    expect(weightsFor('fastest')).toEqual({ directSun: 0, longestContinuousSun: 0, unknownExposure: 0 });
    expect(weightsFor('shade', { directSun: 9, longestContinuousSun: 0, unknownExposure: 0 }).directSun).toBe(9);
  });
});
