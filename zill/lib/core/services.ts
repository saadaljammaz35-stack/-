/**
 * Application services: the logic behind every API endpoint. Platform-neutral — the same code
 * runs in the server Route Handlers and in the on-device API of the iOS build. The platform
 * installs its dataset source and control backend (see `lib/server/app-services.ts`,
 * `lib/device/runtime.ts`).
 */
import type { Dataset, LngLat, RouteRestriction, ServicePoint, WeatherSnapshot } from '@/types/domain';
import { planRoutes, type PlanResult } from '@/engines/adaptive';
import { computeShadowPolygons, multiPolyToLngLat, sunVector } from '@/engines/shadows';
import { classifyOnEdge } from '@/engines/exposure';
import { getSolarPosition, getSunTimes, SolarCache, sunCalcConvention, formatRiyadhTime } from '@/engines/solar';
import { noaaSolarPosition } from '@/engines/solar/noaa';
import { assessDataset } from '@/engines/confidence';
import { generateCases, runCase, summarize, toCsv, withClosureCases } from '@/engines/research';
import { getDataset, getPrepared, listDatasetIds, listMetadata } from './datasets';
import { getWeather, weatherEnabled } from '@/services/open-meteo/client';
import { applyServiceOverrides, controlStoreInfo, listRestrictions } from './control-state';
import { ApiError } from './errors';
import type { RoutesRequest } from '@/lib/validation/schemas';
import { RIYADH_TIMEZONE, RIYADH_UTC_OFFSET } from '@/lib/constants/engine';
import type { BBox } from '@/lib/geo/planar';

export const APP_VERSION = '1.0.0';
const startedAt = Date.now();

/** Where the engines run: 'server' (Next.js Route Handlers) or 'device' (inside the iOS app). */
export interface RuntimeInfo {
  platform: 'server' | 'device';
  detail: string;
}
const rt = globalThis as unknown as { __zillRuntime?: RuntimeInfo };
export function setRuntimeInfo(info: RuntimeInfo): void {
  rt.__zillRuntime = info;
}
function runtimeInfo(): RuntimeInfo {
  return rt.__zillRuntime ?? { platform: 'server', detail: typeof process !== 'undefined' && process.version ? `Node ${process.version}` : 'unknown' };
}

type Feature = { type: 'Feature'; id?: string; geometry: unknown; properties: Record<string, unknown> };
export type FeatureCollection = { type: 'FeatureCollection'; features: Feature[] };

function resolvePoint(ds: Dataset, ref: RoutesRequest['origin']): { lngLat: LngLat; placeId: string | null } {
  if ('lngLat' in ref) return { lngLat: ref.lngLat, placeId: null };
  const p = ds.places.find((x) => x.id === ref.placeId);
  if (!p) throw new ApiError('VALIDATION_FAILED', `Unknown place '${ref.placeId}'`, [{ path: 'placeId', message: 'not in dataset' }]);
  return { lngLat: [p.lng, p.lat], placeId: p.id };
}

export function activeServices(datasetId: string): ServicePoint[] {
  return applyServiceOverrides(datasetId, getDataset(datasetId).services);
}

// ---- Routes -----------------------------------------------------------------

export interface RoutesResponse extends PlanResult {
  dataset: { id: string; mode: 'real' | 'demo'; version: string; attribution: string; license: string };
  request: { origin: LngLat; destination: LngLat; originPlaceId: string | null; destinationPlaceId: string | null; departureIso: string; departureLocal: string };
  weather: { available: boolean; source: string; error: string | null } | null;
  appliedRestrictionIds: string[];
}

export async function routesService(input: RoutesRequest): Promise<RoutesResponse> {
  const prepared = getPrepared(input.datasetId);
  const ds = prepared.dataset;
  const o = resolvePoint(ds, input.origin);
  const d = resolvePoint(ds, input.destination);
  const departure = new Date(input.departureIso);
  const control: RouteRestriction[] = listRestrictions(ds.metadata.id);
  const whatIf: RouteRestriction[] = input.extraClosedEdgeIds.length
    ? [
        {
          id: 'what-if',
          datasetId: ds.metadata.id,
          edgeIds: input.extraClosedEdgeIds,
          status: 'CLOSED',
          reason: 'What-if (request only)',
          validFromIso: null,
          validToIso: null,
          source: 'ZILL_CONTROL_DEMO',
          createdAtIso: departure.toISOString(),
          updatedAtIso: departure.toISOString(),
        },
      ]
    : [];
  let weather: WeatherSnapshot | null = null;
  if (input.includeWeather && weatherEnabled()) weather = await getWeather(ds.metadata.origin[1], ds.metadata.origin[0], departure, { timeoutMs: 4000 });
  const result = planRoutes({
    prepared,
    origin: o.lngLat,
    destination: d.lngLat,
    departure,
    preferences: input.preferences,
    restrictions: [...control, ...whatIf],
    services: activeServices(ds.metadata.id),
    weather,
  });
  return {
    ...result,
    dataset: { id: ds.metadata.id, mode: ds.metadata.mode, version: ds.metadata.version, attribution: ds.metadata.attribution, license: ds.metadata.license },
    request: {
      origin: o.lngLat,
      destination: d.lngLat,
      originPlaceId: o.placeId,
      destinationPlaceId: d.placeId,
      departureIso: departure.toISOString(),
      departureLocal: formatRiyadhTime(departure.toISOString()),
    },
    weather: weather ? { available: weather.available, source: weather.source, error: weather.error } : null,
    appliedRestrictionIds: control.map((r) => r.id),
  };
}

// ---- Shadows ----------------------------------------------------------------

const g = globalThis as unknown as { __zillShadowCache?: Map<string, unknown> };
const shadowCache = (g.__zillShadowCache ??= new Map<string, unknown>());

export interface ShadowsResponse {
  datasetId: string;
  datasetMode: 'real' | 'demo';
  timeIso: string;
  timeLocal: string;
  sun: ReturnType<typeof getSolarPosition>;
  isNight: boolean;
  shadow: FeatureCollection;
  uncertain: FeatureCollection;
  stats: { obstaclesProcessed: number; failedObstacles: number; computeMs: number; cached: boolean };
  assumptions: string[];
}

export function shadowsService(datasetId: string, timeIso: string, bbox?: [number, number, number, number]): ShadowsResponse {
  const prepared = getPrepared(datasetId);
  const ds = prepared.dataset;
  const t = new Date(Math.round(Date.parse(timeIso) / 60_000) * 60_000); // 1-minute buckets
  const key = `${datasetId}|${ds.metadata.version}|${t.toISOString()}|${bbox?.join(',') ?? ''}`;
  const hit = shadowCache.get(key) as ShadowsResponse | undefined;
  if (hit) return { ...hit, stats: { ...hit.stats, cached: true } };
  const t0 = performance.now();
  const sun = getSolarPosition(ds.metadata.origin[1], ds.metadata.origin[0], t);
  const sv = sunVector(sun, prepared.index);
  const proj = prepared.index.projection;
  const box = bbox ?? ds.metadata.shadowBbox;
  const sw = proj.toLocal([box[0], box[1]]);
  const ne = proj.toLocal([box[2], box[3]]);
  const clip: BBox = { minX: Math.min(sw[0], ne[0]), minY: Math.min(sw[1], ne[1]), maxX: Math.max(sw[0], ne[0]), maxY: Math.max(sw[1], ne[1]) };
  const r = computeShadowPolygons(prepared.index, sv, clip);
  const toFc = (mp: typeof r.shadow, kind: string): FeatureCollection => ({
    type: 'FeatureCollection',
    features: multiPolyToLngLat(mp, proj.toLngLat).map((coords, i) => ({ type: 'Feature', id: `${kind}-${i}`, geometry: { type: 'Polygon', coordinates: coords }, properties: { kind } })),
  });
  const out: ShadowsResponse = {
    datasetId,
    datasetMode: ds.metadata.mode,
    timeIso: t.toISOString(),
    timeLocal: formatRiyadhTime(t.toISOString()),
    sun,
    isNight: !sun.isDaylight,
    shadow: toFc(r.shadow, 'shadow'),
    uncertain: toFc(r.uncertain, 'uncertain'),
    stats: { obstaclesProcessed: r.obstaclesProcessed, failedObstacles: r.failedObstacles, computeMs: Math.round((performance.now() - t0) * 10) / 10, cached: false },
    assumptions: ['FLAT_GROUND', 'PRISM_BUILDINGS', 'UNKNOWN_HEIGHT_INTERVALS', ds.metadata.mode === 'demo' ? 'SIMULATED_DATA' : 'OSM_HEIGHTS'],
  };
  shadowCache.set(key, out);
  if (shadowCache.size > 300) shadowCache.delete(shadowCache.keys().next().value as string);
  return out;
}

// ---- Shadow forecast (ZILL Control) ------------------------------------------

export interface ForecastPoint {
  timeIso: string;
  timeLocal: string;
  altitudeDegrees: number;
  shadedRatio: number;
  directSunRatio: number;
  unknownRatio: number;
  nightRatio: number;
}

/** Share of the walkable network length by exposure state, every 30 min of the local day. */
export function forecastService(datasetId: string, localDate: string): { datasetId: string; date: string; points: ForecastPoint[]; networkLengthMeters: number; computeMs: number } {
  const prepared = getPrepared(datasetId);
  const ds = prepared.dataset;
  const t0 = performance.now();
  const solar = new SolarCache(ds.metadata.origin[1], ds.metadata.origin[0], 60);
  const ctx = { index: prepared.index, solar };
  const edges = [...prepared.graph.edges.values()];
  const total = edges.reduce((s, e) => s + e.lengthMeters, 0);
  const points: ForecastPoint[] = [];
  for (let m = 5 * 60; m <= 19 * 60; m += 30) {
    const hh = String(Math.floor(m / 60)).padStart(2, '0');
    const mm = String(m % 60).padStart(2, '0');
    const at = new Date(`${localDate}T${hh}:${mm}:00${RIYADH_UTC_OFFSET}`);
    const sun = solar.at(at);
    let sh = 0;
    let su = 0;
    let un = 0;
    let ni = 0;
    for (const e of edges) {
      for (const s of e.samples) {
        const c = classifyOnEdge(e, s.xy, at, ctx);
        if (c.state === 'SHADED') sh += e.sampleLength;
        else if (c.state === 'DIRECT_SUN') su += e.sampleLength;
        else if (c.state === 'UNKNOWN') un += e.sampleLength;
        else ni += e.sampleLength;
      }
    }
    points.push({
      timeIso: at.toISOString(),
      timeLocal: `${hh}:${mm}`,
      altitudeDegrees: Math.round(sun.altitudeDegrees * 10) / 10,
      shadedRatio: sh / total,
      directSunRatio: su / total,
      unknownRatio: un / total,
      nightRatio: ni / total,
    });
  }
  return { datasetId, date: localDate, points, networkLengthMeters: Math.round(total), computeMs: Math.round(performance.now() - t0) };
}

// ---- Layers -------------------------------------------------------------------

export const LAYERS = ['buildings', 'canopies', 'network', 'services', 'places', 'coverage'] as const;
export type LayerName = (typeof LAYERS)[number];

export function layerService(datasetId: string, layer: LayerName): FeatureCollection {
  const ds = getDataset(datasetId);
  switch (layer) {
    case 'buildings':
      return {
        type: 'FeatureCollection',
        features: ds.buildings.map((b) => ({
          type: 'Feature',
          id: b.id,
          geometry: b.footprint,
          properties: {
            id: b.id,
            height: b.heightMeters,
            heightForDisplay: b.heightMeters ?? 3,
            minHeight: b.minHeightMeters,
            heightQuality: b.heightMeters === null ? 'UNKNOWN' : b.heightQuality,
            heightSource: b.heightSource,
            levels: b.levels,
            name: b.name ?? null,
          },
        })),
      };
    case 'canopies':
      return {
        type: 'FeatureCollection',
        features: ds.canopies.map((c) => ({
          type: 'Feature',
          id: c.id,
          geometry: c.footprint,
          properties: { id: c.id, kind: c.kind, height: c.heightMeters, heightQuality: c.heightMeters === null ? 'UNKNOWN' : c.heightQuality },
        })),
      };
    case 'network': {
      const restr = listRestrictions(datasetId);
      const status = new Map<string, string>();
      for (const r of restr) for (const id of r.edgeIds) status.set(id, r.status);
      return {
        type: 'FeatureCollection',
        features: ds.edges.map((e) => ({
          type: 'Feature',
          id: e.id,
          geometry: { type: 'LineString', coordinates: e.geometry },
          properties: {
            id: e.id,
            name: e.name ?? null,
            nameAr: e.nameAr ?? null,
            covered: e.coveredStatus,
            steps: e.isSteps,
            wheelchair: e.wheelchairStatus,
            access: e.accessStatus,
            restriction: status.get(e.id) ?? null,
            layer: e.layer,
            lengthMeters: Math.round(e.distanceMeters),
            quality: e.dataQuality,
          },
        })),
      };
    }
    case 'services':
      return {
        type: 'FeatureCollection',
        features: activeServices(datasetId).map((s) => ({ type: 'Feature', id: s.id, geometry: { type: 'Point', coordinates: [s.lng, s.lat] }, properties: { ...s } })),
      };
    case 'places':
      return {
        type: 'FeatureCollection',
        features: ds.places.map((p) => ({ type: 'Feature', id: p.id, geometry: { type: 'Point', coordinates: [p.lng, p.lat] }, properties: { id: p.id, nameAr: p.name.ar, nameEn: p.name.en, kind: p.kind } })),
      };
    case 'coverage': {
      const box = (b: [number, number, number, number]) => [
        [
          [b[0], b[1]],
          [b[2], b[1]],
          [b[2], b[3]],
          [b[0], b[3]],
          [b[0], b[1]],
        ],
      ];
      return {
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', id: 'routing', geometry: { type: 'Polygon', coordinates: box(ds.metadata.bbox) }, properties: { kind: 'routing' } },
          { type: 'Feature', id: 'shadow', geometry: { type: 'Polygon', coordinates: box(ds.metadata.shadowBbox) }, properties: { kind: 'shadow' } },
        ],
      };
    }
  }
}

export function datasetDetail(datasetId: string) {
  const ds = getDataset(datasetId);
  const q = assessDataset(ds);
  return {
    metadata: ds.metadata,
    quality: { histogram: q.qualityHistogram, issues: q.issues },
    places: ds.places,
    restrictionsActive: listRestrictions(datasetId).length,
  };
}

export function datasetsSummary() {
  return listMetadata().map((m) => ({
    id: m.id,
    mode: m.mode,
    name: m.name,
    description: m.description,
    source: m.source,
    license: m.license,
    attribution: m.attribution,
    importedAtIso: m.importedAtIso,
    sourceTimestampIso: m.sourceTimestampIso,
    bbox: m.bbox,
    origin: m.origin,
    counts: { buildings: m.buildingCount, canopies: m.canopyCount, paths: m.pathCount, nodes: m.nodeCount, services: m.serviceCount },
    heights: { known: m.knownHeightsCount, estimated: m.estimatedHeightsCount, unknown: m.unknownHeightsCount },
    coverage: m.coverage,
    limitations: m.limitations,
    version: m.version,
  }));
}

// ---- Solar -------------------------------------------------------------------

export function solarService(lat: number, lng: number, timeIso?: string) {
  const at = timeIso ? new Date(timeIso) : new Date();
  const position = getSolarPosition(lat, lng, at);
  const times = getSunTimes(lat, lng, at);
  return {
    position,
    sunTimes: times,
    local: {
      timezone: RIYADH_TIMEZONE,
      time: formatRiyadhTime(position.timestampIso),
      sunrise: times.sunriseIso ? formatRiyadhTime(times.sunriseIso) : null,
      sunset: times.sunsetIso ? formatRiyadhTime(times.sunsetIso) : null,
      solarNoon: formatRiyadhTime(times.solarNoonIso),
    },
    conventions: { azimuth: 'degrees clockwise from true north', shadowBearing: 'azimuth + 180', library: `suncalc (${sunCalcConvention()})` },
  };
}

// ---- Health -------------------------------------------------------------------

export function healthService() {
  const checks: Record<string, { ok: boolean; detail: unknown }> = {};
  try {
    const c = sunCalcConvention();
    checks.suncalc = { ok: c === 'DEGREES_FROM_NORTH' || c === 'RADIANS_FROM_SOUTH', detail: { convention: c } };
  } catch (e) {
    checks.suncalc = { ok: false, detail: e instanceof Error ? e.message : 'error' };
  }
  try {
    // Cross-check the SunCalc adapter against the independent NOAA implementation.
    let maxAlt = 0;
    let maxAz = 0;
    for (const h of [5, 7, 9, 11, 13]) {
      const d = new Date(Date.UTC(2026, 2, 20, h));
      const a = getSolarPosition(21.4225, 39.8262, d);
      const b = noaaSolarPosition(d, 21.4225, 39.8262);
      maxAlt = Math.max(maxAlt, Math.abs(a.altitudeDegrees - b.apparentElevationDegrees));
      maxAz = Math.max(maxAz, Math.abs(((a.azimuthDegrees - b.azimuthDegrees + 540) % 360) - 180));
    }
    checks.solarCrossCheck = { ok: maxAlt < 0.3 && maxAz < 0.5, detail: { maxAltitudeDiffDeg: Math.round(maxAlt * 1000) / 1000, maxAzimuthDiffDeg: Math.round(maxAz * 1000) / 1000 } };
  } catch (e) {
    checks.solarCrossCheck = { ok: false, detail: e instanceof Error ? e.message : 'error' };
  }
  const datasets = listDatasetIds().map(({ id, mode }) => {
    try {
      const m = getDataset(id).metadata;
      return { id, mode, ok: true, version: m.version, edges: m.pathCount, buildings: m.buildingCount };
    } catch (e) {
      return { id, mode, ok: false, error: e instanceof Error ? e.message : 'error' };
    }
  });
  checks.datasets = { ok: datasets.length > 0 && datasets.every((d) => d.ok), detail: datasets };
  const control = controlStoreInfo();
  checks.control = { ok: control.warnings.length === 0, detail: control };
  checks.weather = { ok: true, detail: { enabled: weatherEnabled(), provider: 'Open-Meteo', optional: true } };
  const ok = Object.values(checks).every((c) => c.ok);
  return {
    status: ok ? 'ok' : 'degraded',
    app: 'ZILL',
    version: APP_VERSION,
    timeIso: new Date().toISOString(),
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
    runtime: runtimeInfo(),
    checks,
  };
}

// ---- Research ------------------------------------------------------------------

export function researchService(datasetId: string, localDate: string, maxCases: number, prefs: Parameters<typeof runCase>[2]) {
  const prepared = getPrepared(datasetId);
  const t0 = performance.now();
  const base = generateCases(prepared, localDate, maxCases);
  const cases = withClosureCases(prepared, base, prefs);
  const restrictions = listRestrictions(datasetId);
  const results = cases.map((c) => runCase(prepared, c, prefs, restrictions));
  return {
    datasetId,
    datasetMode: prepared.dataset.metadata.mode,
    datasetVersion: prepared.dataset.metadata.version,
    localDate,
    generatedAtIso: new Date().toISOString(),
    totalMs: Math.round(performance.now() - t0),
    summary: summarize(results),
    results,
    csv: toCsv(results),
  };
}

// ---- Control dashboard -----------------------------------------------------------

export interface ControlAlert {
  code: 'ACTIVE_CLOSURES' | 'RESTRICTED_SEGMENTS' | 'UNVERIFIED_SEGMENTS' | 'SERVICE_UNAVAILABLE' | 'SERVICE_STATUS_UNKNOWN' | 'HIGH_DIRECT_SUN_NOW' | 'HEIGHT_DATA_GAPS' | 'DEMO_DATA';
  severity: 'danger' | 'warning' | 'info';
  values: Record<string, number | string>;
}

/** Network exposure at one instant (same method as the forecast). */
export function exposureNow(datasetId: string, at: Date) {
  const prepared = getPrepared(datasetId);
  const solar = new SolarCache(prepared.dataset.metadata.origin[1], prepared.dataset.metadata.origin[0], 60);
  const sun = solar.at(at);
  const ctx = { index: prepared.index, solar };
  let sh = 0;
  let su = 0;
  let un = 0;
  let total = 0;
  for (const e of prepared.graph.edges.values()) {
    for (const s of e.samples) {
      total += e.sampleLength;
      const c = classifyOnEdge(e, s.xy, at, ctx);
      if (c.state === 'SHADED') sh += e.sampleLength;
      else if (c.state === 'DIRECT_SUN') su += e.sampleLength;
      else if (c.state === 'UNKNOWN') un += e.sampleLength;
    }
  }
  return { timeIso: at.toISOString(), isDaylight: sun.isDaylight, altitudeDegrees: sun.altitudeDegrees, shadedRatio: sh / total, directSunRatio: su / total, unknownRatio: un / total };
}

export function controlStateService(datasetId: string, now: Date = new Date()) {
  const ds = getDataset(datasetId);
  const restrictions = listRestrictions(datasetId);
  const active = restrictions.filter((r) => {
    const from = r.validFromIso ? Date.parse(r.validFromIso) : -Infinity;
    const to = r.validToIso ? Date.parse(r.validToIso) : Infinity;
    return from <= now.getTime() && to >= now.getTime();
  });
  const services = activeServices(datasetId);
  const exp = exposureNow(datasetId, now);
  const alerts: ControlAlert[] = [];
  const closedEdges = new Set(active.filter((r) => r.status === 'CLOSED').flatMap((r) => r.edgeIds));
  if (closedEdges.size) alerts.push({ code: 'ACTIVE_CLOSURES', severity: 'danger', values: { restrictions: active.filter((r) => r.status === 'CLOSED').length, segments: closedEdges.size } });
  const restricted = active.filter((r) => r.status === 'RESTRICTED').length;
  if (restricted) alerts.push({ code: 'RESTRICTED_SEGMENTS', severity: 'warning', values: { restrictions: restricted } });
  const unverified = active.filter((r) => r.status === 'UNVERIFIED').length;
  if (unverified) alerts.push({ code: 'UNVERIFIED_SEGMENTS', severity: 'info', values: { restrictions: unverified } });
  const unavailable = services.filter((s) => s.availability === 'UNAVAILABLE');
  if (unavailable.length) alerts.push({ code: 'SERVICE_UNAVAILABLE', severity: 'warning', values: { count: unavailable.length, names: unavailable.map((s) => s.nameAr ?? s.name).join('، ') } });
  const unknownSvc = services.filter((s) => s.availability === 'UNKNOWN').length;
  if (unknownSvc) alerts.push({ code: 'SERVICE_STATUS_UNKNOWN', severity: 'info', values: { count: unknownSvc } });
  if (exp.isDaylight && exp.directSunRatio >= 0.5) alerts.push({ code: 'HIGH_DIRECT_SUN_NOW', severity: 'warning', values: { pct: Math.round(exp.directSunRatio * 100) } });
  if (ds.metadata.unknownHeightsCount > 0) alerts.push({ code: 'HEIGHT_DATA_GAPS', severity: 'info', values: { count: ds.metadata.unknownHeightsCount, total: ds.metadata.buildingCount } });
  if (ds.metadata.mode === 'demo') alerts.push({ code: 'DEMO_DATA', severity: 'info', values: {} });
  const byType: Record<string, number> = {};
  for (const s of services) byType[s.type] = (byType[s.type] ?? 0) + 1;
  return {
    datasetId,
    datasetMode: ds.metadata.mode,
    datasetName: ds.metadata.name,
    nowIso: now.toISOString(),
    auth: controlStoreInfo(),
    counts: {
      edges: ds.metadata.pathCount,
      networkLengthMeters: ds.metadata.coverage.networkLengthMeters,
      buildings: ds.metadata.buildingCount,
      canopies: ds.metadata.canopyCount,
      services: services.length,
      servicesByType: byType,
      servicesAvailable: services.filter((s) => s.availability === 'AVAILABLE').length,
      restrictionsTotal: restrictions.length,
      restrictionsActiveNow: active.length,
      closedSegmentsNow: closedEdges.size,
    },
    exposureNow: exp,
    alerts,
    restrictions,
    services,
  };
}
