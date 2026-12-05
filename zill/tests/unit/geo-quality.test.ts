import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createLocalProjection } from '@/lib/projections/local';
import { closestOnPolyline, pointAlong, polylineLength, ringSignedArea, segmentVsMultiPoly, slicePolyline } from '@/lib/geo/planar';
import { assessDataset } from '@/engines/confidence';
import { datasetVersion } from '@/engines/confidence/metadata';
import type { Dataset } from '@/types/domain';
import { building, dataset, rect } from '../helpers/synthetic';

describe('local metric projection', () => {
  const proj = createLocalProjection([39.8262, 21.4225]);

  it('round-trips coordinates to sub-millimetre precision', () => {
    for (const c of [
      [39.8262, 21.4225],
      [39.83, 21.43],
      [39.81, 21.41],
    ] as const) {
      const back = proj.toLngLat(proj.toLocal([c[0], c[1]]));
      expect(back[0]).toBeCloseTo(c[0], 9);
      expect(back[1]).toBeCloseTo(c[1], 9);
    }
  });

  it('measures metric distances (1 arc-minute of latitude ≈ 1843 m at 21°N)', () => {
    const a = proj.toLocal([39.8262, 21.4225]);
    const b = proj.toLocal([39.8262, 21.4225 + 1 / 60]);
    expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeGreaterThan(1840);
    expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeLessThan(1846);
  });

  it('true north maps to +y near the origin', () => {
    const u = proj.bearingToLocalUnit(0);
    expect(u[0]).toBeCloseTo(0, 6);
    expect(u[1]).toBeCloseTo(1, 6);
    const e = proj.bearingToLocalUnit(90);
    expect(e[0]).toBeCloseTo(1, 6);
  });
});

describe('planar helpers', () => {
  const line = [
    [0, 0],
    [10, 0],
    [10, 10],
  ] as [number, number][];

  it('polyline length, interpolation and slicing', () => {
    expect(polylineLength(line)).toBe(20);
    expect(pointAlong(line, 15)).toEqual([10, 5]);
    expect(polylineLength(slicePolyline(line, 5, 15))).toBeCloseTo(10, 9);
  });

  it('closest point on a polyline', () => {
    const c = closestOnPolyline([12, 4], line);
    expect(c.distance).toBeCloseTo(2, 9);
    expect(c.along).toBeCloseTo(14, 9);
  });

  it('segment vs polygon: inside / partial / outside', () => {
    const mp = [[rect(0, 0, 10, 10)]];
    expect(segmentVsMultiPoly([2, 2], [8, 8], mp)).toBe('inside');
    expect(segmentVsMultiPoly([5, 5], [15, 5], mp)).toBe('partial');
    expect(segmentVsMultiPoly([20, 20], [30, 30], mp)).toBe('outside');
    expect(ringSignedArea(rect(0, 0, 10, 10))).toBe(100);
  });
});

describe('Data Quality Engine', () => {
  it('counts height provenance without inventing confidence percentages', () => {
    const q = assessDataset(
      dataset({
        buildings: [
          building('a', [rect(0, 0, 10, 10)], 10),
          building('b', [rect(20, 0, 30, 10)], null),
          building('c', [rect(40, 0, 50, 10)], 9, { heightQuality: 'ESTIMATED', levels: 3 }),
        ],
      }),
    );
    expect(q.buildingCount).toBe(3);
    expect(q.unknownHeightsCount).toBe(1);
    expect(q.estimatedHeightsCount).toBe(1);
    expect(q.coverage.buildingHeightUnknownRatio).toBeCloseTo(1 / 3, 9);
    expect(q.coverage.buildingHeightEstimatedRatio).toBeCloseTo(1 / 3, 9);
    expect(JSON.stringify(q)).not.toMatch(/confidence/i);
  });

  it('dataset version is a stable content hash', () => {
    const ds = JSON.parse(readFileSync('data/demo/demo-district.json', 'utf8')) as Dataset;
    expect(datasetVersion(ds)).toBe(ds.metadata.version);
    expect(datasetVersion(ds)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('demo and real datasets declare their mode and limitations', () => {
    const demo = JSON.parse(readFileSync('data/demo/demo-district.json', 'utf8')) as Dataset;
    const real = JSON.parse(readFileSync('data/real/makkah-haram-south.json', 'utf8')) as Dataset;
    expect(demo.metadata.mode).toBe('demo');
    expect(real.metadata.mode).toBe('real');
    expect(real.metadata.license).toMatch(/ODbL/);
    expect(real.metadata.limitations.ar.length).toBeGreaterThan(0);
    expect(real.metadata.limitations.en.length).toBe(real.metadata.limitations.ar.length);
    for (const s of demo.services) expect(s.quality).toBe('SIMULATED');
  });
});
