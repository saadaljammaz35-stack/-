import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildObstacleIndex } from '@/engines/shadows/obstacles';
import {
  cappedShadowLength,
  classifyPoint,
  computeShadowPolygons,
  shadowLengthMeters,
  sunVector,
  sweepPolygon,
} from '@/engines/shadows';
import { getSolarPosition } from '@/engines/solar';
import { multiPolyArea, pointInMultiPoly, type MultiPoly } from '@/lib/geo/planar';
import type { XY } from '@/lib/projections/local';
import type { Dataset } from '@/types/domain';
import { building, canopy, dataset, prng, rect } from '../helpers/synthetic';

const SUN_SOUTH_45 = { altitudeDegrees: 45, azimuthDegrees: 180 };
const SUN_EAST_45 = { altitudeDegrees: 45, azimuthDegrees: 90 };

describe('shadow length formula', () => {
  it('10 m building, sun at 45° → 10 m shadow', () => {
    expect(shadowLengthMeters(10, 45)).toBeCloseTo(10, 10);
  });

  it('length changes with altitude as H / tan(α)', () => {
    expect(shadowLengthMeters(10, 30)).toBeCloseTo(10 / Math.tan(Math.PI / 6), 10);
    expect(shadowLengthMeters(10, 60)).toBeCloseTo(10 / Math.tan(Math.PI / 3), 10);
    let prev = Infinity;
    for (let a = 1; a < 90; a++) {
      const l = shadowLengthMeters(10, a);
      expect(l).toBeLessThan(prev);
      prev = l;
    }
  });

  it('never yields NaN and handles horizon / night / zero height', () => {
    expect(shadowLengthMeters(10, 0)).toBe(Infinity);
    expect(shadowLengthMeters(10, -5)).toBe(Infinity);
    expect(shadowLengthMeters(0, 45)).toBe(0);
    expect(shadowLengthMeters(-3, 45)).toBe(0);
    expect(shadowLengthMeters(10, 90)).toBe(0);
    for (const [h, a] of [
      [Number.NaN, 45],
      [10, Number.NaN],
      [10, 1e-12],
    ] as const)
      expect(Number.isNaN(shadowLengthMeters(h, a))).toBe(false);
  });

  it('capped length is finite near the horizon', () => {
    const ds = dataset({ buildings: [building('b', [rect(-5, -5, 5, 5)], 600)] });
    const idx = buildObstacleIndex(ds);
    const sv = sunVector({ altitudeDegrees: 0.01, azimuthDegrees: 100 }, idx);
    const l = cappedShadowLength(600, sv, idx.config.maxShadowLengthMeters);
    expect(Number.isFinite(l)).toBe(true);
    expect(l).toBe(idx.config.maxShadowLengthMeters);
    const poly = computeShadowPolygons(idx, sv, null);
    for (const c of poly.shadow.flat(2)) expect(Number.isFinite(c[0]) && Number.isFinite(c[1])).toBe(true);
  });
});

describe('ray-cast classification', () => {
  const ds = dataset({ buildings: [building('b', [rect(-5, -5, 5, 5)], 10)] });
  const idx = buildObstacleIndex(ds);

  it('sun from the south at 45°: 10 m shadow towards the north', () => {
    const sv = sunVector(SUN_SOUTH_45, idx);
    expect(classifyPoint([0, 12], sv, idx).state).toBe('SHADED'); // 7 m north of the wall
    expect(classifyPoint([0, 14.9], sv, idx).state).toBe('SHADED');
    expect(classifyPoint([0, 15.2], sv, idx).state).toBe('DIRECT_SUN');
    expect(classifyPoint([0, -7], sv, idx).state).toBe('DIRECT_SUN'); // sunny side
    expect(classifyPoint([8, 0], sv, idx).state).toBe('DIRECT_SUN');
    expect(classifyPoint([0, 0], sv, idx).reason).toBe('INSIDE_FOOTPRINT');
  });

  it('sun from the east: shadow points west', () => {
    const sv = sunVector(SUN_EAST_45, idx);
    expect(classifyPoint([-12, 0], sv, idx).state).toBe('SHADED');
    expect(classifyPoint([12, 0], sv, idx).state).toBe('DIRECT_SUN');
  });

  it('night → no direct sun', () => {
    const sv = sunVector({ altitudeDegrees: -10, azimuthDegrees: 300 }, idx);
    expect(classifyPoint([50, 50], sv, idx).state).toBe('NO_DIRECT_SUN_AT_NIGHT');
  });

  it('building without height: definite only within the 1-storey lower bound, then UNKNOWN, then sun', () => {
    const d2 = dataset({ buildings: [building('u', [rect(-5, -5, 5, 5)], null)] });
    const i2 = buildObstacleIndex(d2);
    const sv = sunVector(SUN_SOUTH_45, i2);
    const near = classifyPoint([0, 7], sv, i2);
    expect(near.state).toBe('SHADED');
    expect(near.quality).toBe('ESTIMATED');
    expect(classifyPoint([0, 20], sv, i2).state).toBe('UNKNOWN');
    expect(classifyPoint([0, 20], sv, i2).reason).toBe('UNKNOWN_HEIGHT_OBSTACLE');
    expect(classifyPoint([0, 70], sv, i2).state).toBe('DIRECT_SUN');
  });

  it('canopy plate: the shade moves away from under the canopy as the sun lowers', () => {
    const d3 = dataset({ canopies: [canopy('c', rect(-8, -8, 8, 8), 9)] });
    const i3 = buildObstacleIndex(d3);
    const low = sunVector(SUN_SOUTH_45, i3); // offset 9 m north
    expect(classifyPoint([0, 0], low, i3).state).toBe('DIRECT_SUN');
    expect(classifyPoint([0, 9], low, i3).state).toBe('SHADED');
    expect(classifyPoint([0, 9], low, i3).reason).toBe('CANOPY_SHADOW');
    const high = sunVector({ altitudeDegrees: 89, azimuthDegrees: 180 }, i3);
    expect(classifyPoint([0, 0], high, i3).state).toBe('SHADED');
  });

  it('real-data coverage edge: points whose sun ray leaves the imported area are UNKNOWN', () => {
    const d4 = dataset({}, 'real', 100);
    const i4 = buildObstacleIndex(d4);
    const low = sunVector({ altitudeDegrees: 10, azimuthDegrees: 180 }, i4);
    expect(classifyPoint([0, 0], low, i4).reason).toBe('OUTSIDE_DATA_COVERAGE');
    const high = sunVector({ altitudeDegrees: 80, azimuthDegrees: 180 }, i4);
    expect(classifyPoint([0, 0], high, i4).state).toBe('DIRECT_SUN');
  });

  it('very low sun without a definite shadow is UNKNOWN (terrain not modelled)', () => {
    const sv = sunVector({ altitudeDegrees: 1.5, azimuthDegrees: 250 }, idx);
    expect(classifyPoint([0, 300], sv, idx).reason).toBe('LOW_SUN_TERRAIN_NOT_MODELED');
  });
});

describe('shadow polygons', () => {
  it('10×10×10 m building, sun 45° south: shadow area = footprint ⊕ 10 m segment = 200 m²', () => {
    const ds = dataset({ buildings: [building('b', [rect(-5, -5, 5, 5)], 10)] });
    const idx = buildObstacleIndex(ds);
    const r = computeShadowPolygons(idx, sunVector(SUN_SOUTH_45, idx), null);
    expect(multiPolyArea(r.shadow as MultiPoly)).toBeCloseTo(200, 0);
  });

  it('overlapping shadows are dissolved (no double counting)', () => {
    const ds = dataset({ buildings: [building('a', [rect(-5, -5, 5, 5)], 10), building('b', [rect(0, -5, 10, 5)], 10)] });
    const idx = buildObstacleIndex(ds);
    const r = computeShadowPolygons(idx, sunVector(SUN_SOUTH_45, idx), null);
    // Union footprint 15×10 swept 10 m north → 15 × 20 = 300 m².
    expect(multiPolyArea(r.shadow as MultiPoly)).toBeCloseTo(300, 0);
    expect(r.shadow.length).toBe(1);
  });

  it('concave footprints are not filled by a convex hull', () => {
    const L: XY[] = [
      [0, 0],
      [30, 0],
      [30, 10],
      [10, 10],
      [10, 30],
      [0, 30],
      [0, 0],
    ];
    const swept = sweepPolygon([L], [0, 1], 0, 2); // tiny 2 m sweep north
    // A point in the notch, 8 m from both arms, must stay outside.
    expect(pointInMultiPoly([20, 20], swept as MultiPoly)).toBe(false);
    expect(pointInMultiPoly([20, 11], swept as MultiPoly)).toBe(true);
  });

  it('courtyard (polygon with hole) keeps the unshaded part of the hole', () => {
    const outer = rect(0, 0, 60, 60);
    const hole = rect(10, 10, 50, 50).reverse();
    const swept = sweepPolygon([outer, hole], [0, 1], 0, 10);
    expect(pointInMultiPoly([30, 15], swept as MultiPoly)).toBe(true); // just north of the south wall
    expect(pointInMultiPoly([30, 30], swept as MultiPoly)).toBe(false); // centre of the courtyard
  });

  it('invalid (self-intersecting) footprints do not crash the engine', () => {
    const bow: XY[] = [
      [0, 0],
      [10, 10],
      [10, 0],
      [0, 10],
      [0, 0],
    ];
    const ds = dataset({ buildings: [building('bow', [bow], 10), building('ok', [rect(40, 40, 50, 50)], 10)] });
    const idx = buildObstacleIndex(ds);
    const r = computeShadowPolygons(idx, sunVector(SUN_SOUTH_45, idx), null);
    expect(r.obstaclesProcessed + r.failedObstacles).toBe(2);
    expect(r.shadow.length).toBeGreaterThan(0);
  });

  it('returns nothing at night', () => {
    const ds = dataset({ buildings: [building('b', [rect(-5, -5, 5, 5)], 10)] });
    const idx = buildObstacleIndex(ds);
    expect(computeShadowPolygons(idx, sunVector({ altitudeDegrees: -3, azimuthDegrees: 260 }, idx), null).shadow).toEqual([]);
  });

  it('polygon display layer agrees with the exact ray cast (demo district, several times)', () => {
    const ds = JSON.parse(readFileSync('data/demo/demo-district.json', 'utf8')) as Dataset;
    const idx = buildObstacleIndex(ds);
    const rnd = prng(42);
    let checked = 0;
    let disagree = 0;
    for (const iso of ['2026-12-05T06:30:00Z', '2026-12-05T09:20:00Z', '2026-06-21T09:30:00Z', '2026-03-20T13:00:00Z']) {
      const sun = getSolarPosition(ds.metadata.origin[1], ds.metadata.origin[0], new Date(iso));
      const sv = sunVector(sun, idx);
      const poly = computeShadowPolygons(idx, sv, null);
      for (let i = 0; i < 1500; i++) {
        const p: XY = [-330 + rnd() * 660, -220 + rnd() * 440];
        const c = classifyPoint(p, sv, idx);
        if (c.state === 'UNKNOWN') continue;
        const inPoly = pointInMultiPoly(p, poly.shadow as MultiPoly);
        checked++;
        if (inPoly !== (c.state === 'SHADED')) disagree++;
      }
    }
    expect(checked).toBeGreaterThan(4000);
    // Only points within floating-point distance of a boundary may disagree.
    expect(disagree / checked).toBeLessThan(0.002);
  });

  it('real OSM dataset: polygons are finite and agree with the exact ray cast', () => {
    // Regression for the robust union (1 cm snapping + divide-and-conquer) on ~1000 footprints.
    const ds = JSON.parse(readFileSync('data/real/makkah-haram-south.json', 'utf8')) as Dataset;
    const idx = buildObstacleIndex(ds);
    const [w, s, e, n] = ds.metadata.shadowBbox;
    const a = idx.projection.toLocal([w, s]);
    const b = idx.projection.toLocal([e, n]);
    const rnd = prng(7);
    let checked = 0;
    let disagree = 0;
    for (const iso of ['2026-06-21T05:00:00Z', '2026-12-05T11:00:00Z']) {
      const sv = sunVector(getSolarPosition(ds.metadata.origin[1], ds.metadata.origin[0], new Date(iso)), idx);
      const poly = computeShadowPolygons(idx, sv, null);
      expect(poly.shadow.length).toBeGreaterThan(0);
      for (const p of poly.shadow) for (const r of p) for (const v of r) expect(Number.isFinite(v[0]) && Number.isFinite(v[1])).toBe(true);
      for (let i = 0; i < 1500; i++) {
        const p: XY = [a[0] + rnd() * (b[0] - a[0]), a[1] + rnd() * (b[1] - a[1])];
        const c = classifyPoint(p, sv, idx);
        if (c.state === 'UNKNOWN') continue;
        checked++;
        if (pointInMultiPoly(p, poly.shadow as MultiPoly) !== (c.state === 'SHADED')) disagree++;
      }
    }
    expect(checked).toBeGreaterThan(1000);
    expect(disagree / checked).toBeLessThan(0.005);
  }, 30_000);
});
