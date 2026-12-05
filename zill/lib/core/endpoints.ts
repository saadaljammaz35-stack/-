/**
 * The ZILL API, defined once and served by two transports:
 *   - server: each `app/api/**\/route.ts` wraps one endpoint with `serve()` (rate limit, HTTP);
 *   - device (iOS build): `lib/device/dispatch.ts` matches the same paths inside the app.
 * Validation, status codes and response bodies are therefore identical on both.
 */
import { z } from 'zod';
import { ApiError, validate } from './errors';
import { activeServices, controlStateService, datasetDetail, datasetsSummary, forecastService, healthService, LAYERS, layerService, researchService, routesService, shadowsService, solarService } from './services';
import { createRestriction, listAudit, removeRestriction, updateRestriction, updateServiceAvailability } from './control-state';
import { getDataset } from './datasets';
import { getWeather } from '@/services/open-meteo/client';
import { datasetId, forecastQuery, researchRunRequest, restrictionCreate, restrictionPatch, routesRequest, servicePatch, servicesQuery, shadowsRequest, solarQuery, weatherQuery } from '@/lib/validation/schemas';

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';
/** Rate-limit family (server only; see `lib/server/rate-limit.ts`). */
export type RateFamily = 'routes' | 'shadows' | 'read' | 'weather' | 'control' | 'research';

export interface EndpointContext {
  query: Record<string, string>;
  params: Record<string, string>;
  /** Parsed JSON body (400 malformed / empty, 413 too large). */
  readBody(): Promise<unknown>;
  /** Throws 401/403 unless this request may change ZILL Control; returns the audit actor. */
  authorizeWrite(): string;
}

export interface EndpointResult {
  status?: number;
  body: unknown;
}

export interface Endpoint {
  method: HttpMethod;
  /** Path pattern, `:name` for a parameter. */
  path: string;
  rate: RateFamily;
  run(ctx: EndpointContext): Promise<EndpointResult>;
}

const R = 6371008.8;
function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toR = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * toR) / 2) ** 2 + Math.cos(lat1 * toR) * Math.cos(lat2 * toR) * Math.sin(((lng2 - lng1) * toR) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

const uuid = z.string().uuid();

const ep = (e: Endpoint): Endpoint => e;

export const ENDPOINTS = {
  health: ep({
    method: 'GET',
    path: '/api/health',
    rate: 'read',
    async run() {
      const h = healthService();
      return { status: h.status === 'ok' ? 200 : 503, body: h };
    },
  }),

  /** GET /api/solar?lat=21.42&lng=39.82&time=2026-12-05T09:00:00Z */
  solar: ep({
    method: 'GET',
    path: '/api/solar',
    rate: 'read',
    async run({ query }) {
      const q = validate(solarQuery, query);
      return { body: solarService(q.lat, q.lng, q.time) };
    },
  }),

  /** POST /api/shadows { datasetId, timeIso, bbox? } → GeoJSON shadow + uncertain polygons. */
  shadows: ep({
    method: 'POST',
    path: '/api/shadows',
    rate: 'shadows',
    async run({ readBody }) {
      const body = validate(shadowsRequest, await readBody());
      return { body: shadowsService(body.datasetId, body.timeIso, body.bbox) };
    },
  }),

  /**
   * POST /api/routes — plan and compare routes.
   * 200 with status OK | NO_ROUTE | ORIGIN_TOO_FAR | DESTINATION_TOO_FAR | SAME_POINT
   * (planning outcomes are data, not transport errors).
   */
  routes: ep({
    method: 'POST',
    path: '/api/routes',
    rate: 'routes',
    async run({ readBody }) {
      const body = validate(routesRequest, await readBody());
      return { body: await routesService(body) };
    },
  }),

  /** GET /api/weather?lat&lng[&date] — always 200; `available:false` + `error` when the provider fails. */
  weather: ep({
    method: 'GET',
    path: '/api/weather',
    rate: 'weather',
    async run({ query }) {
      const q = validate(weatherQuery, query);
      return { body: await getWeather(q.lat, q.lng, q.date ? new Date(q.date) : new Date()) };
    },
  }),

  /** GET /api/services?datasetId=…[&type=water][&lat&lng] — straight-line distance only when a position is given. */
  services: ep({
    method: 'GET',
    path: '/api/services',
    rate: 'read',
    async run({ query }) {
      const q = validate(servicesQuery, query);
      const ds = getDataset(q.datasetId);
      const list = activeServices(q.datasetId).filter((s) => !q.type || s.type === q.type);
      const withDist = list.map((s) => ({ ...s, straightLineDistanceMeters: q.lat !== undefined && q.lng !== undefined ? Math.round(haversine(q.lat, q.lng, s.lat, s.lng)) : null }));
      if (q.lat !== undefined) withDist.sort((a, b) => (a.straightLineDistanceMeters ?? 0) - (b.straightLineDistanceMeters ?? 0));
      return { body: { datasetId: q.datasetId, datasetMode: ds.metadata.mode, services: withDist, source: ds.metadata.source, attribution: ds.metadata.attribution } };
    },
  }),

  datasets: ep({
    method: 'GET',
    path: '/api/datasets',
    rate: 'read',
    async run() {
      return { body: { datasets: datasetsSummary() } };
    },
  }),

  dataset: ep({
    method: 'GET',
    path: '/api/datasets/:id',
    rate: 'read',
    async run({ params }) {
      const id = validate(datasetId, params.id);
      return { body: datasetDetail(id) };
    },
  }),

  /** GET /api/datasets/:id/layers/:layer → GeoJSON FeatureCollection. */
  layer: ep({
    method: 'GET',
    path: '/api/datasets/:id/layers/:layer',
    rate: 'read',
    async run({ params }) {
      const id = validate(datasetId, params.id);
      const layer = validate(z.enum(LAYERS), params.layer);
      return { body: layerService(id, layer) };
    },
  }),

  /** GET /api/control/state?datasetId=… — read access is public (no personal data is held). */
  controlState: ep({
    method: 'GET',
    path: '/api/control/state',
    rate: 'read',
    async run({ query }) {
      const q = validate(z.object({ datasetId }), query);
      return { body: { ...controlStateService(q.datasetId), audit: listAudit(q.datasetId, 100) } };
    },
  }),

  /** GET /api/control/forecast?datasetId&date=YYYY-MM-DD — modelled network shade by half-hour (local time). */
  forecast: ep({
    method: 'GET',
    path: '/api/control/forecast',
    rate: 'shadows',
    async run({ query }) {
      const q = validate(forecastQuery, query);
      return { body: forecastService(q.datasetId, q.date) };
    },
  }),

  /** POST /api/control/restrictions — create a closure / restriction (authorised writes only). */
  createRestriction: ep({
    method: 'POST',
    path: '/api/control/restrictions',
    rate: 'control',
    async run({ readBody, authorizeWrite }) {
      const actor = authorizeWrite();
      const body = validate(restrictionCreate, await readBody());
      const ds = getDataset(body.datasetId);
      const known = new Set(ds.edges.map((e) => e.id));
      const unknown = body.edgeIds.filter((id) => !known.has(id));
      if (unknown.length) throw new ApiError('VALIDATION_FAILED', 'Unknown edge ids', unknown.map((id) => ({ path: 'edgeIds', message: id })));
      return { status: 201, body: { restriction: createRestriction(body, actor) } };
    },
  }),

  patchRestriction: ep({
    method: 'PATCH',
    path: '/api/control/restrictions/:id',
    rate: 'control',
    async run({ params, readBody, authorizeWrite }) {
      const actor = authorizeWrite();
      const id = validate(uuid, params.id);
      const patch = validate(restrictionPatch, await readBody());
      return { body: { restriction: updateRestriction(id, patch, actor) } };
    },
  }),

  deleteRestriction: ep({
    method: 'DELETE',
    path: '/api/control/restrictions/:id',
    rate: 'control',
    async run({ params, authorizeWrite }) {
      const actor = authorizeWrite();
      const id = validate(uuid, params.id);
      removeRestriction(id, actor);
      return { body: { removed: id } };
    },
  }),

  /** PATCH /api/control/services/:id { datasetId, availability, note } */
  patchService: ep({
    method: 'PATCH',
    path: '/api/control/services/:id',
    rate: 'control',
    async run({ params, readBody, authorizeWrite }) {
      const actor = authorizeWrite();
      const id = validate(z.string().min(1).max(120), params.id);
      const body = validate(servicePatch, await readBody());
      const svc = getDataset(body.datasetId).services.find((s) => s.id === id);
      if (!svc) throw new ApiError('NOT_FOUND', `Unknown service '${id}'`);
      return { body: { service: updateServiceAvailability(body.datasetId, svc, body.availability, body.note, actor) } };
    },
  }),

  /** POST /api/research/run { datasetId, date, maxCases?, preferences? } — deterministic batch comparison. */
  research: ep({
    method: 'POST',
    path: '/api/research/run',
    rate: 'research',
    async run({ readBody }) {
      const body = validate(researchRunRequest, await readBody());
      return { body: researchService(body.datasetId, body.date, body.maxCases, body.preferences) };
    },
  }),
} as const;

/** Match a pathname against the endpoint table. Unknown path → null; known path, other method → 'METHOD'. */
export function matchEndpoint(method: string, pathname: string): { endpoint: Endpoint; params: Record<string, string> } | 'METHOD' | null {
  const parts = pathname.replace(/\/+$/, '').split('/');
  let pathMatched = false;
  for (const e of Object.values(ENDPOINTS) as Endpoint[]) {
    const pat = e.path.split('/');
    if (pat.length !== parts.length) continue;
    const params: Record<string, string> = {};
    let ok = true;
    for (let i = 0; i < pat.length; i++) {
      const p = pat[i] as string;
      const v = parts[i] as string;
      if (p.startsWith(':')) {
        if (!v) {
          ok = false;
          break;
        }
        try {
          params[p.slice(1)] = decodeURIComponent(v);
        } catch {
          ok = false;
          break;
        }
      } else if (p !== v) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    pathMatched = true;
    if (e.method === method.toUpperCase()) return { endpoint: e, params };
  }
  return pathMatched ? 'METHOD' : null;
}
