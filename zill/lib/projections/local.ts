import proj4 from 'proj4';
import type { LngLat } from '@/types/domain';

/** Local planar coordinates in metres: x = easting offset, y = northing offset. */
export type XY = [number, number];

export interface LocalProjection {
  origin: LngLat;
  definition: string;
  toLocal(p: LngLat): XY;
  toLngLat(p: XY): LngLat;
  /**
   * Unit vector in local (grid) coordinates pointing along a TRUE bearing
   * (clockwise from true north). Accounts for grid convergence via the local
   * Jacobian of the projection at the origin.
   */
  bearingToLocalUnit(trueBearingDegrees: number): XY;
}

const cache = new Map<string, LocalProjection>();

/**
 * Transverse Mercator centred on the study-area origin (scale factor 1).
 * Over a ~1–2 km study area the scale error is < 1e-7 and grid convergence is
 * negligible, but bearings are still converted through the Jacobian for rigour.
 */
export function createLocalProjection(origin: LngLat): LocalProjection {
  const key = `${origin[0].toFixed(7)},${origin[1].toFixed(7)}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const [lon0, lat0] = origin;
  if (!Number.isFinite(lon0) || !Number.isFinite(lat0) || Math.abs(lat0) > 84) {
    throw new Error(`Invalid projection origin ${key}`);
  }
  const definition = `+proj=tmerc +lat_0=${lat0} +lon_0=${lon0} +k=1 +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs`;
  const converter = proj4('EPSG:4326', definition);

  const toLocal = (p: LngLat): XY => {
    const r = converter.forward([p[0], p[1]]) as number[];
    return [r[0] as number, r[1] as number];
  };
  const toLngLat = (p: XY): LngLat => {
    const r = converter.inverse([p[0], p[1]]) as number[];
    return [r[0] as number, r[1] as number];
  };

  // Jacobian columns: grid displacement of a small step east and north.
  const d = 1e-4;
  const o = toLocal(origin);
  const e = toLocal([lon0 + d, lat0]);
  const n = toLocal([lon0, lat0 + d]);
  const east = normalize([e[0] - o[0], e[1] - o[1]]);
  const north = normalize([n[0] - o[0], n[1] - o[1]]);

  const bearingToLocalUnit = (trueBearingDegrees: number): XY => {
    const t = (trueBearingDegrees * Math.PI) / 180;
    const s = Math.sin(t);
    const c = Math.cos(t);
    return normalize([east[0] * s + north[0] * c, east[1] * s + north[1] * c]);
  };

  const proj: LocalProjection = { origin, definition, toLocal, toLngLat, bearingToLocalUnit };
  cache.set(key, proj);
  return proj;
}

function normalize(v: XY): XY {
  const len = Math.hypot(v[0], v[1]);
  if (len === 0) throw new Error('Zero-length vector');
  return [v[0] / len, v[1] / len];
}
