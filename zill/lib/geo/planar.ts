/**
 * Planar computational-geometry primitives in local metric coordinates.
 * Pure functions, no dependencies — unit tested in tests/unit/geo.test.ts.
 */
import type { XY } from '@/lib/projections/local';

export type Ring = XY[];
/** Outer ring followed by holes. Rings may be open or closed. */
export type Poly = Ring[];
export type MultiPoly = Poly[];
export type BBox = { minX: number; minY: number; maxX: number; maxY: number };

const EPS = 1e-9;

export function ringSignedArea(ring: Ring): number {
  let a = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const p = ring[i] as XY;
    const q = ring[(i + 1) % n] as XY;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

export function polyArea(poly: Poly): number {
  if (poly.length === 0) return 0;
  let a = Math.abs(ringSignedArea(poly[0] as Ring));
  for (let i = 1; i < poly.length; i++) a -= Math.abs(ringSignedArea(poly[i] as Ring));
  return Math.max(0, a);
}

export function multiPolyArea(mp: MultiPoly): number {
  return mp.reduce((s, p) => s + polyArea(p), 0);
}

export function bboxOfRings(rings: Ring[]): BBox {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const r of rings)
    for (const [x, y] of r) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  return { minX, minY, maxX, maxY };
}

export function bboxOfMultiPoly(mp: MultiPoly): BBox {
  return bboxOfRings(mp.flat());
}

/** Even-odd point-in-ring test. */
export function pointInRing(p: XY, ring: Ring): boolean {
  let inside = false;
  const [x, y] = p;
  const n = ring.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, yi] = ring[i] as XY;
    const [xj, yj] = ring[j] as XY;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function pointInPoly(p: XY, poly: Poly): boolean {
  if (poly.length === 0 || !pointInRing(p, poly[0] as Ring)) return false;
  for (let i = 1; i < poly.length; i++) if (pointInRing(p, poly[i] as Ring)) return false;
  return true;
}

export function pointInMultiPoly(p: XY, mp: MultiPoly): boolean {
  for (const poly of mp) if (pointInPoly(p, poly)) return true;
  return false;
}

/**
 * Distance t ≥ 0 along the ray p + t·dir (dir unit) at which it crosses segment a–b,
 * or null. Parallel/collinear overlaps return the nearest overlapping endpoint.
 */
export function raySegment(p: XY, dir: XY, a: XY, b: XY): number | null {
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const denom = dir[0] * ey - dir[1] * ex;
  const apx = a[0] - p[0];
  const apy = a[1] - p[1];
  if (Math.abs(denom) < EPS) {
    // Parallel. Collinear only if (a - p) × dir == 0.
    if (Math.abs(apx * dir[1] - apy * dir[0]) > 1e-7) return null;
    const ta = apx * dir[0] + apy * dir[1];
    const tb = (b[0] - p[0]) * dir[0] + (b[1] - p[1]) * dir[1];
    const lo = Math.min(ta, tb);
    const hi = Math.max(ta, tb);
    if (hi < 0) return null;
    return Math.max(0, lo);
  }
  const t = (apx * ey - apy * ex) / denom;
  const s = (apx * dir[1] - apy * dir[0]) / denom;
  if (t < -EPS || s < -EPS || s > 1 + EPS) return null;
  return Math.max(0, t);
}

/**
 * Distance along the ray p + t·dir at which it first enters the polygon area.
 * 0 when p is inside; Infinity when it never does.
 */
export function rayEnterDistance(p: XY, dir: XY, poly: Poly): number {
  if (pointInPoly(p, poly)) return 0;
  let best = Infinity;
  for (const ring of poly) {
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const a = ring[i] as XY;
      const b = ring[(i + 1) % n] as XY;
      const t = raySegment(p, dir, a, b);
      if (t !== null && t < best) best = t;
    }
  }
  return best;
}

export function rayEnterDistanceMulti(p: XY, dir: XY, mp: MultiPoly): number {
  let best = Infinity;
  for (const poly of mp) {
    const t = rayEnterDistance(p, dir, poly);
    if (t < best) best = t;
    if (best === 0) break;
  }
  return best;
}

/** Proper or touching intersection test between segments p1–p2 and q1–q2. */
export function segmentsIntersect(p1: XY, p2: XY, q1: XY, q2: XY): boolean {
  const o = (a: XY, b: XY, c: XY) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d1 = o(q1, q2, p1);
  const d2 = o(q1, q2, p2);
  const d3 = o(p1, p2, q1);
  const d4 = o(p1, p2, q2);
  if (((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))) return true;
  const onSeg = (a: XY, b: XY, c: XY) =>
    Math.min(a[0], b[0]) - EPS <= c[0] && c[0] <= Math.max(a[0], b[0]) + EPS && Math.min(a[1], b[1]) - EPS <= c[1] && c[1] <= Math.max(a[1], b[1]) + EPS;
  if (Math.abs(d1) <= EPS && onSeg(q1, q2, p1)) return true;
  if (Math.abs(d2) <= EPS && onSeg(q1, q2, p2)) return true;
  if (Math.abs(d3) <= EPS && onSeg(p1, p2, q1)) return true;
  if (Math.abs(d4) <= EPS && onSeg(p1, p2, q2)) return true;
  return false;
}

/**
 * Relationship of segment a–b with a multipolygon:
 *  'inside'  — the whole segment lies in the area,
 *  'partial' — it touches or crosses the area,
 *  'outside' — no contact.
 */
export function segmentVsMultiPoly(a: XY, b: XY, mp: MultiPoly): 'inside' | 'partial' | 'outside' {
  const ina = pointInMultiPoly(a, mp);
  const inb = pointInMultiPoly(b, mp);
  let crosses = false;
  outer: for (const poly of mp)
    for (const ring of poly) {
      const n = ring.length;
      for (let i = 0; i < n; i++) {
        if (segmentsIntersect(a, b, ring[i] as XY, ring[(i + 1) % n] as XY)) {
          crosses = true;
          break outer;
        }
      }
    }
  if (ina && inb && !crosses) return 'inside';
  if (ina || inb || crosses) return 'partial';
  return 'outside';
}

export function dist(a: XY, b: XY): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

export function polylineLength(line: XY[]): number {
  let s = 0;
  for (let i = 1; i < line.length; i++) s += dist(line[i - 1] as XY, line[i] as XY);
  return s;
}

/** Point at distance d along a polyline (clamped). */
export function pointAlong(line: XY[], d: number): XY {
  if (line.length === 0) throw new Error('empty polyline');
  if (d <= 0) return line[0] as XY;
  let acc = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1] as XY;
    const b = line[i] as XY;
    const seg = dist(a, b);
    if (acc + seg >= d) {
      const t = seg === 0 ? 0 : (d - acc) / seg;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    acc += seg;
  }
  return line[line.length - 1] as XY;
}

/** Sub-polyline between distances d0 < d1 along a polyline. */
export function slicePolyline(line: XY[], d0: number, d1: number): XY[] {
  const out: XY[] = [pointAlong(line, d0)];
  let acc = 0;
  for (let i = 1; i < line.length; i++) {
    acc += dist(line[i - 1] as XY, line[i] as XY);
    if (acc > d0 && acc < d1) out.push(line[i] as XY);
  }
  out.push(pointAlong(line, d1));
  return out;
}

/** Closest point on segment a–b to p, with its parameter along the segment. */
export function closestOnSegment(p: XY, a: XY, b: XY): { point: XY; t: number; distance: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const point: XY = [a[0] + dx * t, a[1] + dy * t];
  return { point, t, distance: dist(p, point) };
}

/** Closest point on a polyline, with the along-line distance of that point. */
export function closestOnPolyline(p: XY, line: XY[]): { point: XY; along: number; distance: number } {
  let best = { point: line[0] as XY, along: 0, distance: Infinity };
  let acc = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1] as XY;
    const b = line[i] as XY;
    const c = closestOnSegment(p, a, b);
    const segLen = dist(a, b);
    if (c.distance < best.distance) best = { point: c.point, along: acc + c.t * segLen, distance: c.distance };
    acc += segLen;
  }
  return best;
}

/** Initial bearing (degrees clockwise from local +y) of the vector a→b. */
export function planarBearing(a: XY, b: XY): number {
  const deg = (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI;
  return (deg + 360) % 360;
}

export function closeRing(r: Ring): Ring {
  if (r.length === 0) return r;
  const f = r[0] as XY;
  const l = r[r.length - 1] as XY;
  return f[0] === l[0] && f[1] === l[1] ? r : [...r, f];
}

export function openRing(r: Ring): Ring {
  if (r.length > 1) {
    const f = r[0] as XY;
    const l = r[r.length - 1] as XY;
    if (f[0] === l[0] && f[1] === l[1]) return r.slice(0, -1);
  }
  return r;
}

export function translateMulti(mp: MultiPoly, dx: number, dy: number): MultiPoly {
  return mp.map((poly) => poly.map((ring) => ring.map(([x, y]) => [x + dx, y + dy] as XY)));
}
