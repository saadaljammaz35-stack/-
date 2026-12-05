/**
 * ZILL Shadow Engine.
 *
 * Model (flat ground, documented in docs/ENGINEERING.md):
 *   - A building is a vertical prism with footprint F from height zBottom to zTop.
 *     A ground point p is shaded iff the ray from p towards the sun passes through
 *     the prism, i.e. iff  p + t·s ∈ F  for some t ∈ [zBottom/tanα, zTop/tanα],
 *     where s is the horizontal unit vector towards the sun and α the altitude.
 *     Hence the ground shadow is the Minkowski sum  F ⊕ [zBottom/tanα, zTop/tanα]·u
 *     with u = −s the shadow direction; for zBottom = 0 its length is
 *     L = H / tan(α)   (the formula in the specification).
 *   - A canopy is a thin horizontal plate at height z: its shadow is F translated by
 *     (z/tanα)·u. Under low sun, the shade is NOT under the canopy.
 *   - Uncertain heights are carried as intervals: "definitely shaded" uses the lower
 *     bound, "possibly shaded" the upper bound; the difference is reported UNKNOWN.
 *
 * Two consumers, one model:
 *   classifyPoint()           exact ray cast — used for routing and exposure.
 *   computeShadowPolygons()   polygon construction — used for map display.
 * tests/unit/shadows.test.ts checks that both agree.
 */
import polygonClipping, { type Geom } from 'polygon-clipping';
import type { DataQualityClass, ExposureReason, ExposureState, LngLat, SolarPosition } from '@/types/domain';
import type { XY } from '@/lib/projections/local';
import {
  pointInMultiPoly,
  rayEnterDistanceMulti,
  ringSignedArea,
  segmentVsMultiPoly,
  type BBox,
  type MultiPoly,
  type Poly,
  type Ring,
} from '@/lib/geo/planar';
import type { Obstacle, ObstacleIndex } from './obstacles';

export interface SunVector {
  altitudeDegrees: number;
  azimuthDegrees: number;
  tanAltitude: number;
  /** Horizontal unit vector (local grid) pointing TOWARDS the sun. */
  towardSun: XY;
  /** Horizontal unit vector (local grid) along which shadows extend. */
  shadowDir: XY;
}

export function sunVector(sun: Pick<SolarPosition, 'altitudeDegrees' | 'azimuthDegrees'>, index: ObstacleIndex): SunVector {
  const towardSun = index.projection.bearingToLocalUnit(sun.azimuthDegrees);
  return {
    altitudeDegrees: sun.altitudeDegrees,
    azimuthDegrees: sun.azimuthDegrees,
    tanAltitude: Math.tan((sun.altitudeDegrees * Math.PI) / 180),
    towardSun,
    shadowDir: [-towardSun[0], -towardSun[1]],
  };
}

/**
 * Shadow length on flat ground: H / tan(α), α in degrees (converted to radians).
 * Returns 0 for H ≤ 0, Infinity at or below the horizon, and never NaN.
 */
export function shadowLengthMeters(heightMeters: number, altitudeDegrees: number): number {
  if (!(heightMeters > 0)) return 0;
  if (!(altitudeDegrees > 0)) return Infinity;
  if (altitudeDegrees >= 90) return 0;
  return heightMeters / Math.tan((altitudeDegrees * Math.PI) / 180);
}

/** Shadow length capped by the configured computational limit. */
export function cappedShadowLength(heightMeters: number, sun: SunVector, maxLen: number): number {
  if (!(heightMeters > 0)) return 0;
  if (!(sun.tanAltitude > 0)) return maxLen;
  return Math.min(maxLen, heightMeters / sun.tanAltitude);
}

export interface PointClassification {
  state: ExposureState;
  reason: ExposureReason;
  quality: DataQualityClass;
  shadingObstacleId: string | null;
}

const QUALITY_RANK: Record<DataQualityClass, number> = { MEASURED: 5, SOURCE_REPORTED: 4, SIMULATED: 3, ESTIMATED: 2, UNKNOWN: 1 };

export function betterQuality(a: DataQualityClass, b: DataQualityClass): DataQualityClass {
  return QUALITY_RANK[a] >= QUALITY_RANK[b] ? a : b;
}

function obstacleShading(p: XY, o: Obstacle, sun: SunVector, maxLen: number): { definite: boolean; possible: boolean } {
  const s = sun.towardSun;
  const a = cappedShadowLength(o.zBottom, sun, maxLen);
  const bLow = cappedShadowLength(o.zLow, sun, maxLen);
  const bHigh = cappedShadowLength(o.zHigh, sun, maxLen);
  const at = (t: number): XY => [p[0] + s[0] * t, p[1] + s[1] * t];

  if (o.kind === 'prism') {
    if (a === 0) {
      const tEnter = rayEnterDistanceMulti(p, s, o.poly);
      return { definite: tEnter <= bLow, possible: tEnter <= bHigh };
    }
    const definite = bLow > a ? segmentVsMultiPoly(at(a), at(bLow), o.poly) !== 'outside' : false;
    const possible = definite || (bHigh > a && segmentVsMultiPoly(at(a), at(bHigh), o.poly) !== 'outside');
    return { definite, possible };
  }
  // Plate: shaded for height z iff p + (z/tanα)·s ∈ F.
  if (bLow === bHigh) {
    const inside = pointInMultiPoly(at(bLow), o.poly);
    return { definite: inside, possible: inside };
  }
  const rel = segmentVsMultiPoly(at(bLow), at(bHigh), o.poly);
  return { definite: rel === 'inside', possible: rel !== 'outside' };
}

/** Distance along a ray from p (direction d) to the boundary of a bbox p is inside of. */
function distanceToBoxExit(p: XY, d: XY, box: BBox): number {
  if (p[0] < box.minX || p[0] > box.maxX || p[1] < box.minY || p[1] > box.maxY) return 0;
  const tx = d[0] > 0 ? (box.maxX - p[0]) / d[0] : d[0] < 0 ? (box.minX - p[0]) / d[0] : Infinity;
  const ty = d[1] > 0 ? (box.maxY - p[1]) / d[1] : d[1] < 0 ? (box.minY - p[1]) / d[1] : Infinity;
  return Math.min(tx, ty);
}

/**
 * Exact exposure classification of a ground point for a given sun position.
 * `index` holds all shadow casters; covered paths are handled by the caller.
 */
export function classifyPoint(p: XY, sun: SunVector, index: ObstacleIndex): PointClassification {
  const cfg = index.config;
  if (!(sun.altitudeDegrees > 0)) return { state: 'NO_DIRECT_SUN_AT_NIGHT', reason: 'NIGHT', quality: index.openSkyQuality, shadingObstacleId: null };

  const maxLen = cfg.maxShadowLengthMeters;
  const reach = cappedShadowLength(index.maxZHigh, sun, maxLen);
  const s = sun.towardSun;
  const q: XY = [p[0] + s[0] * reach, p[1] + s[1] * reach];
  const candidates = index.tree.search({
    minX: Math.min(p[0], q[0]),
    minY: Math.min(p[1], q[1]),
    maxX: Math.max(p[0], q[0]),
    maxY: Math.max(p[1], q[1]),
  });

  let definite: { quality: DataQualityClass; obstacle: Obstacle } | null = null;
  let possible = false;
  for (const item of candidates) {
    const o = item.obstacle;
    const r = obstacleShading(p, o, sun, maxLen);
    if (r.definite) {
      if (!definite || QUALITY_RANK[o.quality] > QUALITY_RANK[definite.quality]) definite = { quality: o.quality, obstacle: o };
    } else if (r.possible) possible = true;
  }
  if (definite) {
    const o = definite.obstacle;
    const inside = o.kind === 'prism' && o.zBottom === 0 && pointInMultiPoly(p, o.poly);
    return {
      state: 'SHADED',
      reason: inside ? 'INSIDE_FOOTPRINT' : o.kind === 'plate' ? 'CANOPY_SHADOW' : 'BUILDING_SHADOW',
      quality: definite.quality,
      shadingObstacleId: o.sourceId,
    };
  }
  if (possible) return { state: 'UNKNOWN', reason: 'UNKNOWN_HEIGHT_OBSTACLE', quality: 'UNKNOWN', shadingObstacleId: null };

  if (index.coverage) {
    const need = cappedShadowLength(cfg.outsideCoverageAssumedMaxHeightMeters, sun, maxLen);
    if (distanceToBoxExit(p, s, index.coverage) < need)
      return { state: 'UNKNOWN', reason: 'OUTSIDE_DATA_COVERAGE', quality: 'UNKNOWN', shadingObstacleId: null };
  }
  if (sun.altitudeDegrees < cfg.lowSunUnknownBelowDegrees)
    return { state: 'UNKNOWN', reason: 'LOW_SUN_TERRAIN_NOT_MODELED', quality: 'UNKNOWN', shadingObstacleId: null };

  return { state: 'DIRECT_SUN', reason: 'OPEN_SKY', quality: index.openSkyQuality, shadingObstacleId: null };
}

// ---------------------------------------------------------------------------
// Polygon construction (display layer)
// ---------------------------------------------------------------------------

type PcRing = [number, number][];
type PcPoly = PcRing[];
type PcMulti = PcPoly[];

function closed(r: Ring): PcRing {
  const out = r.map((p) => [p[0], p[1]] as [number, number]);
  const f = out[0];
  const l = out[out.length - 1];
  if (f && l && (f[0] !== l[0] || f[1] !== l[1])) out.push([f[0], f[1]]);
  return out;
}

function translatePoly(poly: Poly, d: XY): PcPoly {
  return poly.map((r) => closed(r.map(([x, y]) => [x + d[0], y + d[1]] as XY)));
}

function cross(o: XY, a: XY, b: XY): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function isConvexRing(r: Ring): boolean {
  let sign = 0;
  const n = r.length;
  for (let i = 0; i < n; i++) {
    const c = cross(r[i] as XY, r[(i + 1) % n] as XY, r[(i + 2) % n] as XY);
    if (Math.abs(c) < 1e-9) continue;
    const s = Math.sign(c);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

function convexHull(points: XY[]): Ring {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const lower: XY[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2] as XY, lower[lower.length - 1] as XY, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: XY[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i] as XY;
    while (upper.length >= 2 && cross(upper[upper.length - 2] as XY, upper[upper.length - 1] as XY, p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

/**
 * Minkowski sum of a polygon with the segment [a·u, b·u] (0 ≤ a ≤ b).
 * Exact: union of the two translated copies and every edge's swept parallelogram.
 * Convex holeless footprints use the (equivalent, faster) convex hull.
 */
export function sweepPolygon(poly: Poly, u: XY, a: number, b: number): PcMulti {
  const da: XY = [u[0] * a, u[1] * a];
  const db: XY = [u[0] * b, u[1] * b];
  const outer = poly[0];
  if (!outer || outer.length < 3) return [];
  if (b - a < 1e-6) return [translatePoly(poly, da)];
  if (poly.length === 1 && isConvexRing(outer)) {
    const pts: XY[] = [];
    for (const p of outer) {
      pts.push([p[0] + da[0], p[1] + da[1]], [p[0] + db[0], p[1] + db[1]]);
    }
    return [[closed(convexHull(pts))]];
  }
  const parts: PcPoly[] = [translatePoly(poly, da), translatePoly(poly, db)];
  poly.forEach((ring, ri) => {
    const n = ring.length;
    // Outward normal of the POLYGON (outer ring vs hole, any winding).
    const ccw = ringSignedArea(ring) > 0;
    const rightIsOutward = ri === 0 ? ccw : !ccw;
    for (let i = 0; i < n; i++) {
      const p = ring[i] as XY;
      const q = ring[(i + 1) % n] as XY;
      const ex = q[0] - p[0];
      const ey = q[1] - p[1];
      const nx = rightIsOutward ? ey : -ey;
      const ny = rightIsOutward ? -ex : ex;
      // Only edges facing the sweep direction contribute (the swept region of a
      // back-facing edge is covered by the polygon, its translate, and front edges).
      if (nx * u[0] + ny * u[1] < -1e-9) continue;
      parts.push([
        closed([
          [p[0] + da[0], p[1] + da[1]],
          [q[0] + da[0], q[1] + da[1]],
          [q[0] + db[0], q[1] + db[1]],
          [p[0] + db[0], p[1] + db[1]],
        ]),
      ]);
    }
  });
  const [first, ...rest] = parts as [PcPoly, ...PcPoly[]];
  return safeUnion([first, ...rest]) ?? [];
}

function safeUnion(geoms: Geom[]): PcMulti | null {
  if (geoms.length === 0) return [];
  try {
    const [g, ...r] = geoms as [Geom, ...Geom[]];
    return polygonClipping.union(g, ...r) as PcMulti;
  } catch {
    // Fallback: union incrementally, skipping geometries that cannot be processed.
    let acc: PcMulti = [];
    for (const g of geoms) {
      try {
        acc = acc.length ? (polygonClipping.union(acc as Geom, g) as PcMulti) : (polygonClipping.union(g) as PcMulti);
      } catch {
        /* invalid geometry skipped; counted by caller */
      }
    }
    return acc;
  }
}

export interface ShadowPolygonsResult {
  /** Definitely shaded area (lower-bound heights), dissolved. */
  shadow: PcMulti;
  /** Area that is shaded only if unknown heights are at their upper bound. */
  uncertain: PcMulti;
  obstaclesProcessed: number;
  failedObstacles: number;
}

export function obstacleShadowParts(o: Obstacle, sun: SunVector, maxLen: number): { definite: PcMulti; possible: PcMulti } {
  const u = sun.shadowDir;
  const a = cappedShadowLength(o.zBottom, sun, maxLen);
  const bLow = cappedShadowLength(o.zLow, sun, maxLen);
  const bHigh = cappedShadowLength(o.zHigh, sun, maxLen);
  const definite: PcMulti = [];
  const possible: PcMulti = [];
  for (const poly of o.poly) {
    if (o.kind === 'prism') {
      if (bLow > a || a === 0) definite.push(...sweepPolygon(poly, u, a, Math.max(a, bLow)));
      if (bHigh > bLow) possible.push(...sweepPolygon(poly, u, a, bHigh));
    } else if (bLow === bHigh) {
      definite.push(translatePoly(poly, [u[0] * bLow, u[1] * bLow]));
    } else {
      // Plate with uncertain height: shaded for all heights ⊇ intersection of the
      // extreme translations (exact for convex plates, documented approximation otherwise).
      try {
        const inter = polygonClipping.intersection(translatePoly(poly, [u[0] * bLow, u[1] * bLow]), translatePoly(poly, [u[0] * bHigh, u[1] * bHigh])) as PcMulti;
        definite.push(...inter);
      } catch {
        /* skip */
      }
      possible.push(...sweepPolygon(poly, u, bLow, bHigh));
    }
  }
  return { definite, possible };
}

export function computeShadowPolygons(index: ObstacleIndex, sun: SunVector, clip: BBox | null): ShadowPolygonsResult {
  if (!(sun.altitudeDegrees > 0)) return { shadow: [], uncertain: [], obstaclesProcessed: 0, failedObstacles: 0 };
  const maxLen = index.config.maxShadowLengthMeters;
  const definiteParts: Geom[] = [];
  const possibleParts: Geom[] = [];
  let failed = 0;
  let processed = 0;
  for (const o of index.obstacles) {
    try {
      const r = obstacleShadowParts(o, sun, maxLen);
      if (r.definite.length) definiteParts.push(r.definite);
      if (r.possible.length) possibleParts.push(r.possible);
      processed++;
    } catch {
      failed++;
    }
  }
  let shadow = safeUnion(definiteParts) ?? [];
  let possibleAll = safeUnion(possibleParts) ?? [];
  let uncertain: PcMulti = possibleAll;
  try {
    if (possibleAll.length && shadow.length) uncertain = polygonClipping.difference(possibleAll as Geom, shadow as Geom) as PcMulti;
  } catch {
    /* keep raw possible area */
  }
  if (clip) {
    const box: PcPoly = [
      [
        [clip.minX, clip.minY],
        [clip.maxX, clip.minY],
        [clip.maxX, clip.maxY],
        [clip.minX, clip.maxY],
        [clip.minX, clip.minY],
      ],
    ];
    try {
      shadow = shadow.length ? (polygonClipping.intersection(shadow as Geom, box) as PcMulti) : [];
      uncertain = uncertain.length ? (polygonClipping.intersection(uncertain as Geom, box) as PcMulti) : [];
    } catch {
      /* unclipped */
    }
  }
  possibleAll = [];
  return { shadow, uncertain, obstaclesProcessed: processed, failedObstacles: failed };
}

export function multiPolyToLngLat(mp: PcMulti, toLngLat: (p: XY) => LngLat): LngLat[][][] {
  return mp.map((poly) => poly.map((ring) => ring.map((p) => roundLngLat(toLngLat(p as XY)))));
}

function roundLngLat(c: LngLat): LngLat {
  return [Math.round(c[0] * 1e7) / 1e7, Math.round(c[1] * 1e7) / 1e7];
}

export type { MultiPoly };
