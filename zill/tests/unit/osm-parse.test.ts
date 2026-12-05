import { describe, expect, it } from 'vitest';
import {
  assembleRings,
  coveredOf,
  exclusionReason,
  parseInclinePercent,
  parseLengthMeters,
  parseLevels,
  parseOverpass,
  wheelchairOf,
} from '@/services/osm/parse';
import type { OverpassElement, OverpassResponse } from '@/services/overpass/client';

describe('OSM tag parsing', () => {
  it('parses heights with units and rejects garbage', () => {
    expect(parseLengthMeters('12')).toBe(12);
    expect(parseLengthMeters('12.5 m')).toBe(12.5);
    expect(parseLengthMeters('12,5')).toBe(12.5);
    expect(parseLengthMeters('40 ft')).toBeCloseTo(12.192, 6);
    expect(parseLengthMeters('tall')).toBeNull();
    expect(parseLengthMeters('-3')).toBeNull();
    expect(parseLengthMeters(undefined)).toBeNull();
  });

  it('parses levels and incline', () => {
    expect(parseLevels('8')).toBe(8);
    expect(parseLevels('0')).toBeNull();
    expect(parseInclinePercent('8%')).toBe(8);
    expect(parseInclinePercent('-5%')).toBe(-5);
    expect(parseInclinePercent('45°')).toBeCloseTo(100, 6);
    expect(parseInclinePercent('up')).toBeNull();
  });

  it('maps wheelchair and covered tags without guessing', () => {
    expect(wheelchairOf({ wheelchair: 'yes' })).toBe('YES');
    expect(wheelchairOf({ wheelchair: 'limited' })).toBe('LIMITED');
    expect(wheelchairOf({})).toBe('UNKNOWN');
    expect(coveredOf({ covered: 'yes' })).toBe('COVERED');
    expect(coveredOf({ tunnel: 'building_passage' })).toBe('COVERED');
    expect(coveredOf({ covered: 'no' })).toBe('OPEN_AIR');
    expect(coveredOf({})).toBe('UNKNOWN');
  });

  it('excludes non-walkable ways', () => {
    expect(exclusionReason({ highway: 'footway' })).toBeNull();
    expect(exclusionReason({ highway: 'motorway' })).toBe('highway=motorway');
    expect(exclusionReason({ highway: 'footway', foot: 'no' })).toBe('foot=no');
    expect(exclusionReason({ highway: 'service', access: 'private' })).toBe('access=private');
    expect(exclusionReason({ highway: 'cycleway' })).toBe('cycleway');
    expect(exclusionReason({ highway: 'cycleway', foot: 'designated' })).toBeNull();
  });

  it('assembles multipolygon rings from member ways', () => {
    expect(assembleRings([
      [1, 2, 3],
      [3, 4, 1],
    ])).toEqual([[1, 2, 3, 4, 1]]);
    expect(assembleRings([
      [1, 2, 3],
      [1, 4, 3],
    ])).toEqual([[1, 2, 3, 4, 1]]); // second way reversed
    expect(assembleRings([[1, 2, 3]])).toBeNull(); // open ring
  });
});

describe('parseOverpass', () => {
  // Small synthetic extract near Makkah (coordinates only — not real features).
  const lng0 = 39.826;
  const lat0 = 21.42;
  const d = 0.0005;
  const n = (id: number, x: number, y: number, tags?: Record<string, string>): OverpassElement => ({ type: 'node', id, lat: lat0 + y * d, lon: lng0 + x * d, tags });
  const way = (id: number, nodes: number[], tags: Record<string, string>): OverpassElement => ({ type: 'way', id, nodes, tags });
  const elements: OverpassElement[] = [
    n(1, 0, 0),
    n(2, 1, 0),
    n(3, 2, 0),
    n(4, 1, -1),
    n(5, 1, 1),
    n(6, 5, 5),
    n(7, 6, 5),
    // building footprint
    n(10, 0.2, 0.2),
    n(11, 0.8, 0.2),
    n(12, 0.8, 0.8),
    n(13, 0.2, 0.8),
    n(20, 1.2, 0.2),
    n(21, 1.8, 0.2),
    n(22, 1.8, 0.8),
    n(23, 1.2, 0.8),
    n(30, 2, 1, { amenity: 'drinking_water' }),
    way(100, [1, 2, 3], { highway: 'footway', covered: 'yes', name: 'Test walk' }),
    // bridge crossing node 2 position WITHOUT sharing node 2
    way(101, [4, 5], { highway: 'footway', bridge: 'yes', layer: '1' }),
    way(102, [6, 7], { highway: 'footway' }), // disconnected island
    way(103, [1, 4], { highway: 'motorway' }),
    way(200, [10, 11, 12, 13, 10], { building: 'yes', height: '20' }),
    way(201, [20, 21, 22, 23, 20], { building: 'yes', 'building:levels': '5' }),
    way(202, [13, 12, 11, 10, 13], { building: 'yes' }),
  ];
  const parsed = parseOverpass({ version: 0.6, generator: "test", osm3s: { timestamp_osm_base: "2026-01-01T00:00:00Z", copyright: "test" }, elements } as unknown as OverpassResponse, { metersPerLevel: 3, routingBbox: [lng0 - 0.01, lat0 - 0.01, lng0 + 0.01, lat0 + 0.01], edgeMarginMeters: 50 });

  it('keeps height provenance: reported, estimated from levels, unknown', () => {
    const byId = new Map(parsed.buildings.map((b) => [b.id, b]));
    expect(byId.get('way/200')?.heightMeters).toBe(20);
    expect(byId.get('way/200')?.heightQuality).toBe('SOURCE_REPORTED');
    expect(byId.get('way/201')?.heightMeters).toBe(15);
    expect(byId.get('way/201')?.heightQuality).toBe('ESTIMATED');
    expect(byId.get('way/202')?.heightMeters).toBeNull();
    expect(byId.get('way/202')?.heightQuality).toBe('UNKNOWN');
  });

  it('splits ways at shared nodes and never connects crossing bridges', () => {
    const ids = parsed.edges.map((e) => e.id).sort();
    // way 100 is split at node 2? Node 2 is used by one way only → no split.
    expect(ids.some((id) => id.startsWith('w100'))).toBe(true);
    expect(ids.some((id) => id.startsWith('w103'))).toBe(false); // motorway excluded
    const nodeIds = new Set(parsed.edges.flatMap((e) => [e.fromNodeId, e.toNodeId]));
    // The bridge (4–5) has no shared node with the footway: it forms its own component and is dropped
    // in favour of the largest one, rather than being connected through a non-existent junction.
    expect(nodeIds.has('n2') && nodeIds.has('n4')).toBe(false);
    expect(parsed.stats.disconnectedComponents).toBeGreaterThanOrEqual(2);
  });

  it('reads covered status and services', () => {
    const e = parsed.edges.find((x) => x.id.startsWith('w100'));
    expect(e?.coveredStatus).toBe('COVERED');
    expect(parsed.services.some((s) => s.type === 'water')).toBe(true);
    for (const s of parsed.services) expect(s.quality).toBe('SOURCE_REPORTED');
  });
});
