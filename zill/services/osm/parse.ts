/**
 * Converts an Overpass JSON extract into ZILL dataset layers.
 *
 * - Buildings: ways and multipolygon relations (outer/inner rings assembled from
 *   member ways), plus building:part volumes (with min_height).
 * - Height: `height` → SOURCE_REPORTED; else `building:levels` × metersPerLevel →
 *   ESTIMATED; else UNKNOWN (height left null — never a constant default).
 * - Canopies: building=roof, man_made=canopy, amenity=shelter areas.
 * - Pedestrian graph: walkable highways only, split at nodes shared by ≥2 ways or
 *   at way ends. Connections exist ONLY through shared OSM node ids, so bridges
 *   and tunnels never connect to the roads they cross.
 */
import type {
  AccessStatus,
  Building,
  Canopy,
  CoveredStatus,
  GeoFootprint,
  GraphEdge,
  GraphNode,
  LngLat,
  Place,
  ServicePoint,
  WheelchairStatus,
} from '@/types/domain';
import type { OverpassElement, OverpassResponse } from '@/services/overpass/client';
import { REFERENCE_WALKING_SPEED_MPS } from '@/lib/constants/engine';

type Tags = Record<string, string>;

export interface ParseOptions {
  metersPerLevel: number;
  /** Routing area [w,s,e,n]; edges are kept only if they touch it (with margin). */
  routingBbox: [number, number, number, number];
  edgeMarginMeters: number;
}

export interface ParseStats {
  waysTotal: number;
  buildingsFromWays: number;
  buildingsFromRelations: number;
  buildingParts: number;
  invalidBuildingGeometries: number;
  unassembledRelations: number;
  walkableWays: number;
  excludedWays: Record<string, number>;
  edgesBeforeComponentFilter: number;
  edgesDroppedOutsideArea: number;
  edgesDroppedDisconnected: number;
  disconnectedComponents: number;
}

export interface ParsedLayers {
  buildings: Building[];
  canopies: Canopy[];
  nodes: GraphNode[];
  edges: GraphEdge[];
  services: ServicePoint[];
  places: Place[];
  stats: ParseStats;
}

/** Parse an OSM length value in metres ("12", "12 m", "12.5m", "40 ft", "12,5"). */
export function parseLengthMeters(v: string | undefined): number | null {
  if (!v) return null;
  const s = v.trim().toLowerCase().replace(',', '.');
  const m = /^(-?\d+(?:\.\d+)?)\s*(m|meters?|metres?|ft|feet|')?$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n < 0 || n > 1000) return null;
  const unit = m[2];
  return unit === 'ft' || unit === 'feet' || unit === "'" ? n * 0.3048 : n;
}

export function parseLevels(v: string | undefined): number | null {
  if (!v) return null;
  const n = Number(v.trim().replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0 || n > 200) return null;
  return n;
}

/** OSM incline → percent. Directional words ("up") carry no magnitude → null. */
export function parseInclinePercent(v: string | undefined): number | null {
  if (!v) return null;
  const s = v.trim().toLowerCase().replace(',', '.');
  let m = /^(-?\d+(?:\.\d+)?)\s*%$/.exec(s);
  if (m) return Number(m[1]);
  m = /^(-?\d+(?:\.\d+)?)\s*°$/.exec(s);
  if (m) return Math.tan((Number(m[1]) * Math.PI) / 180) * 100;
  m = /^(-?\d+(?:\.\d+)?)$/.exec(s);
  if (m) return Number(m[1]);
  return null;
}

export function wheelchairOf(t: Tags): WheelchairStatus {
  const w = t.wheelchair;
  if (w === 'yes' || w === 'designated') return 'YES';
  if (w === 'limited') return 'LIMITED';
  if (w === 'no') return 'NO';
  return 'UNKNOWN';
}

export function coveredOf(t: Tags): CoveredStatus {
  if (t.highway === 'corridor') return 'COVERED';
  if (t.tunnel && t.tunnel !== 'no') return 'COVERED';
  if (t.indoor === 'yes' || t.indoor === 'corridor') return 'COVERED';
  if (t.covered && ['yes', 'arcade', 'colonnade', 'roof', 'booth'].includes(t.covered)) return 'COVERED';
  if (t.covered === 'no') return 'OPEN_AIR';
  return 'UNKNOWN';
}

const WALKABLE = new Set([
  'footway',
  'pedestrian',
  'path',
  'steps',
  'living_street',
  'residential',
  'service',
  'unclassified',
  'tertiary',
  'tertiary_link',
  'secondary',
  'secondary_link',
  'primary',
  'primary_link',
  'track',
  'corridor',
  'road',
]);
const FOOT_ALLOWED = new Set(['yes', 'designated', 'permissive']);

/** Why a highway way is not walkable, or null if it is. */
export function exclusionReason(t: Tags): string | null {
  const hw = t.highway;
  if (!hw) return 'not-highway';
  const footOk = FOOT_ALLOWED.has(t.foot ?? '');
  if (t.foot === 'no' || t.foot === 'private') return 'foot=no';
  if ((t.access === 'no' || t.access === 'private') && !footOk) return `access=${t.access}`;
  if (hw === 'cycleway') return footOk ? null : 'cycleway';
  if (hw === 'motorway' || hw === 'motorway_link' || hw === 'trunk' || hw === 'trunk_link') return footOk ? null : `highway=${hw}`;
  if (!WALKABLE.has(hw)) return `highway=${hw}`;
  if (t.area === 'yes' && hw !== 'pedestrian' && hw !== 'footway') return 'area';
  return null;
}

function isArabic(s: string | undefined): boolean {
  return !!s && /[؀-ۿ]/.test(s);
}

function namesOf(t: Tags): { name?: string; nameAr?: string } {
  const ar = t['name:ar'] ?? (isArabic(t.name) ? t.name : undefined);
  const en = t['name:en'] ?? (!isArabic(t.name) ? t.name : undefined);
  return { name: en ?? ar, nameAr: ar ?? en };
}

function haversine(a: LngLat, b: LngLat): number {
  const R = 6371008.8;
  const toR = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toR;
  const dLng = (b[0] - a[0]) * toR;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * toR) * Math.cos(b[1] * toR) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Join member ways (as node-id lists) into closed rings. Returns null if any ring stays open. */
export function assembleRings(parts: number[][]): number[][] | null {
  const pool = parts.filter((p) => p.length >= 2).map((p) => [...p]);
  const rings: number[][] = [];
  while (pool.length) {
    const ring = pool.shift() as number[];
    let guard = 0;
    while (ring[0] !== ring[ring.length - 1] && guard++ < 10_000) {
      const end = ring[ring.length - 1];
      const idx = pool.findIndex((p) => p[0] === end || p[p.length - 1] === end);
      if (idx < 0) return null;
      const next = pool.splice(idx, 1)[0] as number[];
      if (next[0] === end) ring.push(...next.slice(1));
      else ring.push(...next.reverse().slice(1));
    }
    if (ring.length < 4) return null;
    rings.push(ring);
  }
  return rings;
}

export function parseOverpass(resp: OverpassResponse, opts: ParseOptions): ParsedLayers {
  const nodes = new Map<number, { lng: number; lat: number; tags?: Tags }>();
  const ways = new Map<number, { nodes: number[]; tags: Tags }>();
  const relations: Extract<OverpassElement, { type: 'relation' }>[] = [];
  for (const el of resp.elements) {
    if (el.type === 'node') {
      const prev = nodes.get(el.id);
      nodes.set(el.id, { lng: el.lon, lat: el.lat, tags: el.tags ?? prev?.tags });
    } else if (el.type === 'way') {
      const prev = ways.get(el.id);
      ways.set(el.id, { nodes: el.nodes, tags: el.tags ?? prev?.tags ?? {} });
    } else relations.push(el);
  }
  const coord = (id: number): LngLat | null => {
    const n = nodes.get(id);
    return n ? [n.lng, n.lat] : null;
  };
  const ringCoords = (ids: number[]): LngLat[] | null => {
    const out: LngLat[] = [];
    for (const id of ids) {
      const c = coord(id);
      if (!c) return null;
      out.push(c);
    }
    return out.length >= 4 && out[0]?.[0] === out[out.length - 1]?.[0] && out[0]?.[1] === out[out.length - 1]?.[1] ? out : null;
  };

  const stats: ParseStats = {
    waysTotal: ways.size,
    buildingsFromWays: 0,
    buildingsFromRelations: 0,
    buildingParts: 0,
    invalidBuildingGeometries: 0,
    unassembledRelations: 0,
    walkableWays: 0,
    excludedWays: {},
    edgesBeforeComponentFilter: 0,
    edgesDroppedOutsideArea: 0,
    edgesDroppedDisconnected: 0,
    disconnectedComponents: 0,
  };

  const heightOf = (t: Tags) => {
    const h = parseLengthMeters(t.height);
    const levels = parseLevels(t['building:levels']);
    const minH = parseLengthMeters(t.min_height) ?? (parseLevels(t['building:min_level']) ?? 0) * opts.metersPerLevel;
    if (h !== null && h > 0) return { heightMeters: h, heightQuality: 'SOURCE_REPORTED' as const, heightSource: 'osm:height', levels, minHeightMeters: minH };
    if (levels !== null) {
      const roof = parseLevels(t['roof:levels']) ?? 0;
      return {
        heightMeters: Math.round((levels + roof) * opts.metersPerLevel * 10) / 10,
        heightQuality: 'ESTIMATED' as const,
        heightSource: `osm:building:levels×${opts.metersPerLevel}m`,
        levels,
        minHeightMeters: minH,
      };
    }
    return { heightMeters: null, heightQuality: 'UNKNOWN' as const, heightSource: 'none', levels: null, minHeightMeters: minH };
  };

  const buildings: Building[] = [];
  const canopies: Canopy[] = [];
  const isCanopyTags = (t: Tags) => t.building === 'roof' || t.man_made === 'canopy' || t.amenity === 'shelter';

  const addFootprint = (fp: GeoFootprint, t: Tags, osmId: string, part: boolean) => {
    const names = namesOf(t);
    if (isCanopyTags(t)) {
      const h = parseLengthMeters(t.height) ?? parseLengthMeters(t.min_height);
      canopies.push({
        id: osmId,
        osmId,
        name: names.nameAr ?? names.name,
        kind: t.amenity === 'shelter' ? 'shade-structure' : 'roof',
        footprint: fp,
        heightMeters: h,
        heightQuality: h !== null ? 'SOURCE_REPORTED' : 'UNKNOWN',
        heightSource: h !== null ? (t.height ? 'osm:height' : 'osm:min_height') : 'none',
      });
      return;
    }
    const h = heightOf(t);
    buildings.push({ id: osmId, osmId, name: names.nameAr ?? names.name, footprint: fp, ...h });
    if (part) stats.buildingParts++;
  };

  for (const [id, w] of ways) {
    const t = w.tags;
    const isBuilding = (t.building && t.building !== 'no') || t['building:part'] || t.man_made === 'canopy' || t.amenity === 'shelter';
    if (!isBuilding) continue;
    const ring = ringCoords(w.nodes);
    if (!ring) {
      if (t.building || t['building:part']) stats.invalidBuildingGeometries++;
      continue;
    }
    addFootprint({ type: 'Polygon', coordinates: [ring] }, t, `way/${id}`, !!t['building:part'] && !t.building);
    if (t.building) stats.buildingsFromWays++;
  }
  for (const r of relations) {
    const t = r.tags ?? {};
    if (!(t.building || t['building:part']) || t.type !== 'multipolygon') continue;
    const outer = r.members.filter((m) => m.type === 'way' && (m.role === 'outer' || m.role === '')).map((m) => ways.get(m.ref)?.nodes ?? []);
    const inner = r.members.filter((m) => m.type === 'way' && m.role === 'inner').map((m) => ways.get(m.ref)?.nodes ?? []);
    const outerRings = assembleRings(outer);
    const innerRings = assembleRings(inner) ?? [];
    if (!outerRings || outerRings.length === 0) {
      stats.unassembledRelations++;
      continue;
    }
    const polys: LngLat[][][] = [];
    const innerCoords = innerRings.map(ringCoords).filter((x): x is LngLat[] => !!x);
    for (const o of outerRings) {
      const oc = ringCoords(o);
      if (!oc) continue;
      // Assign each hole to the outer ring that contains its first vertex.
      const holes = innerCoords.filter((h) => pointInRingLL(h[0] as LngLat, oc));
      polys.push([oc, ...holes]);
    }
    if (polys.length === 0) {
      stats.unassembledRelations++;
      continue;
    }
    const fp: GeoFootprint = polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] as LngLat[][] } : { type: 'MultiPolygon', coordinates: polys };
    addFootprint(fp, t, `relation/${r.id}`, !!t['building:part'] && !t.building);
    stats.buildingsFromRelations++;
  }

  // ---- Pedestrian graph ------------------------------------------------------
  const [bw, bs, be, bn] = opts.routingBbox;
  const midLat = (bs + bn) / 2;
  const mLat = opts.edgeMarginMeters / 111_320;
  const mLng = opts.edgeMarginMeters / (111_320 * Math.cos((midLat * Math.PI) / 180));
  const inArea = (c: LngLat) => c[0] >= bw - mLng && c[0] <= be + mLng && c[1] >= bs - mLat && c[1] <= bn + mLat;

  const walkWays: [number, { nodes: number[]; tags: Tags }][] = [];
  for (const [id, w] of ways) {
    if (!w.tags.highway) continue;
    const reason = exclusionReason(w.tags);
    if (reason) {
      stats.excludedWays[reason] = (stats.excludedWays[reason] ?? 0) + 1;
      continue;
    }
    if (w.nodes.some((n) => !nodes.has(n))) {
      stats.excludedWays['missing-nodes'] = (stats.excludedWays['missing-nodes'] ?? 0) + 1;
      continue;
    }
    walkWays.push([id, w]);
  }
  stats.walkableWays = walkWays.length;
  const usage = new Map<number, number>();
  for (const [, w] of walkWays) {
    w.nodes.forEach((n, i) => {
      const inc = i === 0 || i === w.nodes.length - 1 ? 2 : 1;
      usage.set(n, (usage.get(n) ?? 0) + inc);
    });
  }
  let edges: GraphEdge[] = [];
  for (const [id, w] of walkWays) {
    const t = w.tags;
    const names = namesOf(t);
    const access: AccessStatus = 'OPEN';
    const layer = Number.parseInt(t.layer ?? '0', 10);
    let start = 0;
    let seg = 0;
    for (let i = 1; i < w.nodes.length; i++) {
      const nid = w.nodes[i] as number;
      if (i === w.nodes.length - 1 || (usage.get(nid) ?? 0) >= 2) {
        const ids = w.nodes.slice(start, i + 1);
        const geom = ids.map((n) => coord(n) as LngLat);
        let len = 0;
        for (let k = 1; k < geom.length; k++) len += haversine(geom[k - 1] as LngLat, geom[k] as LngLat);
        if (len > 0.05) {
          const isSteps = t.highway === 'steps';
          edges.push({
            id: `w${id}-${seg}`,
            fromNodeId: `n${ids[0]}`,
            toNodeId: `n${ids[ids.length - 1]}`,
            geometry: geom,
            distanceMeters: Math.round(len * 100) / 100,
            accessStatus: access,
            wheelchairStatus: wheelchairOf(t),
            surface: t.surface ?? null,
            slopePercent: parseInclinePercent(t.incline),
            coveredStatus: coveredOf(t),
            isSteps,
            highway: t.highway as string,
            name: names.name,
            nameAr: names.nameAr,
            layer: Number.isFinite(layer) ? layer : 0,
            onewayForPedestrians: t['oneway:foot'] === 'yes',
            estimatedWalkingTimeSeconds: Math.round((len / REFERENCE_WALKING_SPEED_MPS) * 10) / 10,
            dataSource: `OpenStreetMap way/${id}`,
            dataQuality: 'SOURCE_REPORTED',
          });
          seg++;
        }
        start = i;
      }
    }
  }
  stats.edgesBeforeComponentFilter = edges.length;
  const before = edges.length;
  edges = edges.filter((e) => e.geometry.some(inArea));
  stats.edgesDroppedOutsideArea = before - edges.length;

  // Keep the largest connected component (others cannot be reached anyway).
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    (adj.get(e.fromNodeId) ?? adj.set(e.fromNodeId, []).get(e.fromNodeId))?.push(e.toNodeId);
    (adj.get(e.toNodeId) ?? adj.set(e.toNodeId, []).get(e.toNodeId))?.push(e.fromNodeId);
  }
  const comp = new Map<string, number>();
  const sizes: number[] = [];
  for (const start of adj.keys()) {
    if (comp.has(start)) continue;
    const c = sizes.length;
    let size = 0;
    const stack = [start];
    comp.set(start, c);
    while (stack.length) {
      const u = stack.pop() as string;
      size++;
      for (const v of adj.get(u) ?? []) {
        if (comp.has(v)) continue;
        comp.set(v, c);
        stack.push(v);
      }
    }
    sizes.push(size);
  }
  const largest = sizes.indexOf(Math.max(...sizes));
  stats.disconnectedComponents = Math.max(0, sizes.length - 1);
  const keep = edges.filter((e) => comp.get(e.fromNodeId) === largest);
  stats.edgesDroppedDisconnected = edges.length - keep.length;
  edges = keep;
  const usedNodes = new Set(edges.flatMap((e) => [e.fromNodeId, e.toNodeId]));
  const graphNodes: GraphNode[] = [...usedNodes].sort().map((id) => {
    const n = nodes.get(Number(id.slice(1))) as { lng: number; lat: number };
    return { id, lng: n.lng, lat: n.lat, osmNodeId: id.slice(1) };
  });

  // ---- Services ---------------------------------------------------------------
  const services: ServicePoint[] = [];
  const serviceType = (t: Tags): ServicePoint['type'] | null => {
    if (t.amenity === 'drinking_water' || t.amenity === 'water_point') return 'water';
    if (t.amenity === 'toilets') return 'toilets';
    if (t.amenity === 'shelter') return 'shade';
    if (t.amenity === 'bench') return 'rest';
    if (['clinic', 'hospital', 'doctors', 'first_aid'].includes(t.amenity ?? '') || t.emergency === 'first_aid' || t.emergency === 'first_aid_kit') return 'medical';
    return null;
  };
  const inStudy = (c: LngLat) => c[0] >= bw && c[0] <= be && c[1] >= bs && c[1] <= bn;
  const pushService = (osmId: string, t: Tags, c: LngLat) => {
    const type = serviceType(t);
    if (!type || !inStudy(c)) return;
    const names = namesOf(t);
    services.push({
      id: osmId,
      osmId,
      type,
      name: names.name ?? `${type} (${osmId})`,
      nameAr: names.nameAr,
      lng: c[0],
      lat: c[1],
      source: `OpenStreetMap ${osmId}`,
      quality: 'SOURCE_REPORTED',
      availability: 'UNKNOWN',
      lastVerifiedIso: null,
      covered: t.indoor === 'yes' || t.covered === 'yes' || t.location === 'indoor' ? true : t.covered === 'no' ? false : null,
    });
  };
  for (const [id, n] of nodes) if (n.tags) pushService(`node/${id}`, n.tags, [n.lng, n.lat]);
  for (const [id, w] of ways) {
    if (!w.tags.amenity) continue;
    const cs = w.nodes.map(coord).filter((c): c is LngLat => !!c);
    if (cs.length === 0) continue;
    const c: LngLat = [cs.reduce((s, p) => s + p[0], 0) / cs.length, cs.reduce((s, p) => s + p[1], 0) / cs.length];
    pushService(`way/${id}`, w.tags, c);
  }

  // ---- Places (named gates and hotels, for convenient origin/destination) ----
  const places: Place[] = [];
  const addPlace = (osmId: string, t: Tags, c: LngLat, kind: Place['kind']) => {
    if (!inStudy(c)) return;
    const n = namesOf(t);
    if (!n.name && !n.nameAr) return;
    // Indoor entries (food courts, upper floors) are not walking destinations.
    if (/floor|level|طابق|دور/i.test(`${n.name ?? ''} ${n.nameAr ?? ''}`) || (t.level && t.level !== '0')) return;
    places.push({ id: `osm-${osmId.replace('/', '-')}`, name: { ar: n.nameAr ?? (n.name as string), en: n.name ?? (n.nameAr as string) }, lng: c[0], lat: c[1], kind, source: `OpenStreetMap ${osmId}` });
  };
  for (const [id, n] of nodes) {
    if (!n.tags) continue;
    if (n.tags.entrance && n.tags.name) addPlace(`node/${id}`, n.tags, [n.lng, n.lat], 'both');
    else if (n.tags.tourism === 'hotel') addPlace(`node/${id}`, n.tags, [n.lng, n.lat], 'origin');
  }
  for (const [id, w] of ways) {
    if (w.tags.tourism !== 'hotel' || !w.tags.name) continue;
    const cs = w.nodes.map(coord).filter((c): c is LngLat => !!c);
    if (!cs.length) continue;
    addPlace(`way/${id}`, w.tags, [cs.reduce((s, p) => s + p[0], 0) / cs.length, cs.reduce((s, p) => s + p[1], 0) / cs.length], 'origin');
  }

  return { buildings, canopies, nodes: graphNodes, edges, services, places, stats };
}

function pointInRingLL(p: LngLat, ring: LngLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as LngLat;
    const [xj, yj] = ring[j] as LngLat;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
