/**
 * Obstacle model shared by the Shadow Engine (polygons) and the Exposure Engine
 * (ray casting). Converts buildings and canopies into local metric geometry with
 * an explicit HEIGHT INTERVAL, so unknown heights stay uncertain instead of being
 * silently replaced by a constant.
 */
import RBush from 'rbush';
import type { Building, Canopy, DataQualityClass, Dataset, GeoFootprint } from '@/types/domain';
import { createLocalProjection, type LocalProjection, type XY } from '@/lib/projections/local';
import { bboxOfMultiPoly, openRing, type MultiPoly, type BBox } from '@/lib/geo/planar';
import { SHADOW } from '@/lib/constants/engine';

export interface ShadowConfig {
  maxShadowLengthMeters: number;
  lowSunUnknownBelowDegrees: number;
  unknownBuildingHeightLowerMeters: number;
  unknownBuildingHeightUpperMeters: number;
  unknownCanopyHeightLowerMeters: number;
  unknownCanopyHeightUpperMeters: number;
  outsideCoverageAssumedMaxHeightMeters: number;
}

export const DEFAULT_SHADOW_CONFIG: ShadowConfig = { ...SHADOW };

export interface Obstacle {
  id: string;
  sourceId: string;
  kind: 'prism' | 'plate';
  poly: MultiPoly;
  bbox: BBox;
  /** prism: bottom of the volume (m). plate: lowest possible plate height. */
  zBottom: number;
  /** prism: top height interval [low, high]; plate: plate height interval. */
  zLow: number;
  zHigh: number;
  /** Quality of the evidence when this obstacle definitely shades a point. */
  quality: DataQualityClass;
  heightKnown: boolean;
}

interface IndexItem extends BBox {
  obstacle: Obstacle;
}

export interface ObstacleIndex {
  projection: LocalProjection;
  obstacles: Obstacle[];
  tree: RBush<IndexItem>;
  maxZHigh: number;
  /** Local bbox of obstacle data coverage; null = unbounded (synthetic world). */
  coverage: BBox | null;
  /** Quality to attach to an OPEN_SKY conclusion. */
  openSkyQuality: DataQualityClass;
  config: ShadowConfig;
  stats: { buildings: number; canopies: number; knownHeight: number; estimatedHeight: number; unknownHeight: number; invalidGeometry: number };
}

export function footprintToLocal(fp: GeoFootprint, proj: LocalProjection): MultiPoly {
  const polys = fp.type === 'Polygon' ? [fp.coordinates] : fp.coordinates;
  return polys
    .map((poly) => poly.map((ring) => openRing(ring.map((c) => proj.toLocal(c) as XY))).filter((r) => r.length >= 3))
    .filter((p) => p.length > 0);
}

function buildingObstacle(b: Building, proj: LocalProjection, cfg: ShadowConfig): Obstacle | null {
  const poly = footprintToLocal(b.footprint, proj);
  if (poly.length === 0) return null;
  const bottom = Math.max(0, b.minHeightMeters || 0);
  let zLow: number;
  let zHigh: number;
  let quality: DataQualityClass;
  let heightKnown: boolean;
  if (b.heightMeters !== null && Number.isFinite(b.heightMeters) && b.heightMeters > 0) {
    zLow = zHigh = Math.max(bottom, b.heightMeters);
    quality = b.heightQuality === 'UNKNOWN' ? 'ESTIMATED' : b.heightQuality;
    heightKnown = b.heightQuality !== 'ESTIMATED';
  } else {
    zLow = Math.max(bottom, cfg.unknownBuildingHeightLowerMeters);
    zHigh = Math.max(zLow, cfg.unknownBuildingHeightUpperMeters);
    // Definite shading from an unknown-height building relies on the 1-storey lower bound.
    quality = 'ESTIMATED';
    heightKnown = false;
  }
  return { id: `b:${b.id}`, sourceId: b.id, kind: 'prism', poly, bbox: bboxOfMultiPoly(poly), zBottom: bottom, zLow, zHigh, quality, heightKnown };
}

function canopyObstacle(c: Canopy, proj: LocalProjection, cfg: ShadowConfig): Obstacle | null {
  const poly = footprintToLocal(c.footprint, proj);
  if (poly.length === 0) return null;
  let zLow: number;
  let zHigh: number;
  let quality: DataQualityClass;
  let heightKnown: boolean;
  if (c.heightMeters !== null && Number.isFinite(c.heightMeters) && c.heightMeters > 0) {
    zLow = zHigh = c.heightMeters;
    quality = c.heightQuality;
    heightKnown = c.heightQuality !== 'ESTIMATED';
  } else {
    zLow = cfg.unknownCanopyHeightLowerMeters;
    zHigh = cfg.unknownCanopyHeightUpperMeters;
    quality = 'ESTIMATED';
    heightKnown = false;
  }
  return { id: `c:${c.id}`, sourceId: c.id, kind: 'plate', poly, bbox: bboxOfMultiPoly(poly), zBottom: zLow, zLow, zHigh, quality, heightKnown };
}

export function buildObstacleIndex(dataset: Dataset, config: ShadowConfig = DEFAULT_SHADOW_CONFIG): ObstacleIndex {
  const proj = createLocalProjection(dataset.metadata.origin);
  const obstacles: Obstacle[] = [];
  let invalid = 0;
  let known = 0;
  let estimated = 0;
  let unknown = 0;
  for (const b of dataset.buildings) {
    const o = buildingObstacle(b, proj, config);
    if (!o) {
      invalid++;
      continue;
    }
    obstacles.push(o);
    if (b.heightMeters === null) unknown++;
    else if (b.heightQuality === 'ESTIMATED') estimated++;
    else known++;
  }
  for (const c of dataset.canopies) {
    const o = canopyObstacle(c, proj, config);
    if (!o) {
      invalid++;
      continue;
    }
    obstacles.push(o);
  }
  const tree = new RBush<IndexItem>();
  tree.load(obstacles.map((o) => ({ ...o.bbox, obstacle: o })));
  let coverage: BBox | null = null;
  if (dataset.metadata.mode === 'real') {
    const [w, s, e, n] = dataset.metadata.shadowBbox;
    const a = proj.toLocal([w, s]);
    const b = proj.toLocal([e, n]);
    const c = proj.toLocal([w, n]);
    const d = proj.toLocal([e, s]);
    coverage = {
      minX: Math.min(a[0], b[0], c[0], d[0]),
      minY: Math.min(a[1], b[1], c[1], d[1]),
      maxX: Math.max(a[0], b[0], c[0], d[0]),
      maxY: Math.max(a[1], b[1], c[1], d[1]),
    };
  }
  return {
    projection: proj,
    obstacles,
    tree,
    maxZHigh: obstacles.reduce((m, o) => Math.max(m, o.zHigh), 0),
    coverage,
    openSkyQuality: dataset.metadata.mode === 'demo' ? 'SIMULATED' : 'SOURCE_REPORTED',
    config,
    stats: { buildings: dataset.buildings.length, canopies: dataset.canopies.length, knownHeight: known, estimatedHeight: estimated, unknownHeight: unknown, invalidGeometry: invalid },
  };
}
