/** Builders for small, fully controlled synthetic datasets used by unit tests. */
import type { Building, Canopy, Dataset, GraphEdge, GraphNode, LngLat, ServicePoint } from '@/types/domain';
import { createLocalProjection, type XY } from '@/lib/projections/local';
import { withComputedMetadata } from '@/engines/confidence/metadata';

export const TEST_ORIGIN: LngLat = [39.8262, 21.4225];
const proj = createLocalProjection(TEST_ORIGIN);
export const ll = (p: XY): LngLat => proj.toLngLat(p);
export const local = (c: LngLat): XY => proj.toLocal(c);

export function rect(x0: number, y0: number, x1: number, y1: number): XY[] {
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
    [x0, y0],
  ];
}

export function building(id: string, rings: XY[][], height: number | null, extra: Partial<Building> = {}): Building {
  return {
    id,
    footprint: { type: 'Polygon', coordinates: rings.map((r) => r.map(ll)) },
    heightMeters: height,
    heightQuality: height === null ? 'UNKNOWN' : 'SIMULATED',
    heightSource: 'test',
    levels: null,
    minHeightMeters: 0,
    ...extra,
  };
}

export function canopy(id: string, ring: XY[], height: number | null): Canopy {
  return {
    id,
    kind: 'umbrella',
    footprint: { type: 'Polygon', coordinates: [ring.map(ll)] },
    heightMeters: height,
    heightQuality: height === null ? 'UNKNOWN' : 'SIMULATED',
    heightSource: 'test',
  };
}

export interface EdgeSpec {
  id: string;
  from: string;
  to: string;
  via?: XY[];
  steps?: boolean;
  covered?: boolean;
  oneway?: boolean;
  wheelchair?: GraphEdge['wheelchairStatus'];
  slope?: number | null;
  name?: string;
}

export function graph(nodes: Record<string, XY>, specs: EdgeSpec[]): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const gn: GraphNode[] = Object.entries(nodes).map(([id, p]) => {
    const [lng, lat] = ll(p);
    return { id, lng, lat };
  });
  const edges: GraphEdge[] = specs.map((s) => {
    const pts: XY[] = [nodes[s.from] as XY, ...(s.via ?? []), nodes[s.to] as XY];
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot((pts[i] as XY)[0] - (pts[i - 1] as XY)[0], (pts[i] as XY)[1] - (pts[i - 1] as XY)[1]);
    return {
      id: s.id,
      fromNodeId: s.from,
      toNodeId: s.to,
      geometry: pts.map(ll),
      distanceMeters: len,
      accessStatus: 'OPEN',
      wheelchairStatus: s.wheelchair ?? 'YES',
      surface: null,
      slopePercent: s.slope ?? null,
      coveredStatus: s.covered ? 'COVERED' : 'OPEN_AIR',
      isSteps: !!s.steps,
      highway: s.steps ? 'steps' : 'footway',
      name: s.name ?? s.id,
      layer: 0,
      onewayForPedestrians: !!s.oneway,
      estimatedWalkingTimeSeconds: len / 1.2,
      dataSource: 'test',
      dataQuality: 'SIMULATED',
    };
  });
  return { nodes: gn, edges };
}

export function dataset(parts: Partial<Omit<Dataset, 'metadata'>>, mode: 'demo' | 'real' = 'demo', shadowHalfMeters = 2000): Dataset {
  const layers: Omit<Dataset, 'metadata'> = {
    buildings: parts.buildings ?? [],
    canopies: parts.canopies ?? [],
    nodes: parts.nodes ?? [],
    edges: parts.edges ?? [],
    services: parts.services ?? ([] as ServicePoint[]),
    places: parts.places ?? [],
  };
  const sw = ll([-shadowHalfMeters, -shadowHalfMeters]);
  const ne = ll([shadowHalfMeters, shadowHalfMeters]);
  const metadata = withComputedMetadata(
    {
      id: `test-${mode}`,
      mode,
      name: { ar: 'اختبار', en: 'test' },
      description: { ar: '', en: '' },
      source: 'test',
      sourceUrl: null,
      license: 'test',
      attribution: 'test',
      importedAtIso: '2026-01-01T00:00:00Z',
      sourceTimestampIso: null,
      bbox: [sw[0], sw[1], ne[0], ne[1]],
      shadowBbox: [sw[0], sw[1], ne[0], ne[1]],
      origin: TEST_ORIGIN,
      metersPerLevel: 3,
      limitations: { ar: [], en: [] },
    },
    layers,
  );
  return { metadata, ...layers };
}

/** Deterministic PRNG (mulberry32) for property tests. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const PREFS = {
  walkingSpeedPreset: 'normal' as const,
  walkingSpeedMetersPerSecond: 1.2,
  routeMode: 'adaptive' as const,
  maxTimeIncreasePct: 20,
  wheelchair: false,
  avoidSteps: false,
  avoidSteepSlopes: false,
  includeRestStop: false,
  restDwellMinutes: 3,
};
