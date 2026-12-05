/**
 * The on-device API (iOS build) must answer exactly like the server: same endpoint table, same
 * validation, same engines. This runs one scripted session against the server Route Handlers,
 * then the same session against the device runtime, and compares every response (volatile
 * fields such as ids, clocks and timings removed).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { serve } from '@/lib/server/serve';
import { ENDPOINTS, matchEndpoint, type Endpoint } from '@/lib/core/endpoints';
import { resetControlStore } from '@/lib/server/control-store';
import { resetRateLimits } from '@/lib/server/rate-limit';
import { scanDatasetFiles } from '@/services/datasets/registry';
import { BUNDLED_DATASETS } from '@/lib/device/datasets';
import { DEVICE_ACTOR, handleDeviceRequest, initDeviceRuntime } from '@/lib/device/runtime';
import type { ControlState } from '@/lib/core/control-state';

type Step = { method: string; url: string; body?: unknown; raw?: string; idFrom?: number };
type Answer = { status: number; body: unknown };

const ROUTE = {
  datasetId: 'demo-district',
  origin: { placeId: 'demo-west-a' },
  destination: { placeId: 'demo-east-gate' },
  departureIso: '2026-06-21T10:30:00+03:00',
  includeWeather: false,
};

/** Restriction id placeholder `{id}` is filled from the response of step `idFrom`. */
const SESSION: Step[] = [
  { method: 'GET', url: '/api/health' },
  { method: 'GET', url: '/api/datasets' },
  { method: 'GET', url: '/api/datasets/demo-district' },
  { method: 'GET', url: '/api/datasets/makkah-haram-south' },
  { method: 'GET', url: '/api/datasets/demo-district/layers/network' },
  { method: 'GET', url: '/api/datasets/makkah-haram-south/layers/buildings' },
  { method: 'GET', url: '/api/solar?lat=21.4225&lng=39.8262&time=2026-06-21T09:00:00Z' },
  { method: 'POST', url: '/api/shadows', body: { datasetId: 'demo-district', timeIso: '2026-06-21T10:30:00+03:00' } },
  { method: 'POST', url: '/api/shadows', body: { datasetId: 'makkah-haram-south', timeIso: '2026-06-21T09:30:00+03:00' } },
  { method: 'POST', url: '/api/routes', body: ROUTE },
  { method: 'GET', url: '/api/services?datasetId=demo-district&type=water&lat=21.4225&lng=39.8262' },
  { method: 'GET', url: '/api/control/forecast?datasetId=demo-district&date=2026-06-21' },
  { method: 'POST', url: '/api/control/restrictions', body: { datasetId: 'demo-district', edgeIds: ['N1:40:100'], status: 'CLOSED', reason: 'Maintenance (parity test)' } },
  { method: 'GET', url: '/api/control/state?datasetId=demo-district' },
  { method: 'POST', url: '/api/routes', body: ROUTE },
  { method: 'PATCH', url: '/api/control/restrictions/{id}', body: { status: 'OPEN' }, idFrom: 12 },
  { method: 'PATCH', url: '/api/control/services/w1', body: { datasetId: 'demo-district', availability: 'UNAVAILABLE', note: 'Parity' } },
  { method: 'GET', url: '/api/services?datasetId=demo-district' },
  { method: 'DELETE', url: '/api/control/restrictions/{id}', idFrom: 12 },
  { method: 'POST', url: '/api/research/run', body: { datasetId: 'demo-district', date: '2026-06-21', maxCases: 8 } },
  // errors
  { method: 'POST', url: '/api/routes', raw: '{not json' },
  { method: 'POST', url: '/api/routes', body: { ...ROUTE, datasetId: 'NOPE!' } },
  { method: 'GET', url: '/api/datasets/unknown-dataset' },
  { method: 'GET', url: '/api/solar?lat=999&lng=0' },
  { method: 'POST', url: '/api/routes', raw: JSON.stringify({ ...ROUTE, pad: 'x'.repeat(40_000) }) },
  { method: 'PATCH', url: '/api/control/restrictions/not-a-uuid', body: { status: 'OPEN' } },
  { method: 'DELETE', url: '/api/control/restrictions/00000000-0000-4000-8000-000000000000' },
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VOLATILE = new Set(['id', 'targetId', 'removed', 'createdAtIso', 'updatedAtIso', 'atIso', 'timeIso', 'nowIso', 'generatedAtIso', 'computeMs', 'totalMs', 'uptimeSeconds', 'runtime', 'auth', 'exposureNow', 'lastVerifiedIso', 'cached', 'actor', 'control', 'calculationTimeMs', 'calculationTimeMaxMs', 'calculationTimeMeanMs', 'csv']);

function normalize(v: unknown): unknown {
  return JSON.parse(
    JSON.stringify(v, (k, x: unknown) => {
      if (VOLATILE.has(k)) return undefined;
      if (typeof x === 'string' && UUID.test(x)) return '<uuid>';
      if (k === 'alerts' && Array.isArray(x)) return x.filter((a: { code?: string }) => a.code !== 'HIGH_DIRECT_SUN_NOW');
      return x;
    }),
  );
}

const fill = (s: Step, answers: Answer[]) => (s.idFrom === undefined ? s.url : s.url.replace('{id}', ((answers[s.idFrom]?.body as { restriction: { id: string } }).restriction.id) ?? ''));
const bodyOf = (s: Step) => (s.raw !== undefined ? s.raw : s.body === undefined ? null : JSON.stringify(s.body));

async function onServer(): Promise<Answer[]> {
  resetControlStore();
  resetRateLimits();
  const out: Answer[] = [];
  for (const s of SESSION) {
    const url = fill(s, out);
    const m = matchEndpoint(s.method, url.split('?')[0] as string);
    if (!m || m === 'METHOD') throw new Error(`no endpoint for ${s.method} ${url}`);
    const body = bodyOf(s);
    const req = new Request(`http://localhost:3000${url}`, { method: s.method, body, headers: { host: 'localhost:3000', ...(body !== null ? { 'content-type': 'application/json' } : {}) } });
    const res = await serve(m.endpoint as Endpoint)(req, { params: Promise.resolve(m.params) });
    out.push({ status: res.status, body: await res.json() });
  }
  return out;
}

async function onDevice(stored: ControlState[]): Promise<Answer[]> {
  await initDeviceRuntime({ controlState: null, onControlChange: (s) => stored.push(s) });
  const out: Answer[] = [];
  for (const s of SESSION) {
    const res = await handleDeviceRequest({ method: s.method, url: fill(s, out), body: bodyOf(s) });
    out.push({ status: res.status, body: res.body });
  }
  return out;
}

describe('on-device API (iOS build)', () => {
  let server: Answer[] = [];
  let device: Answer[] = [];
  const stored: ControlState[] = [];

  beforeAll(async () => {
    process.env.ZILL_WEATHER_ENABLED = 'false';
    process.env.ZILL_CONTROL_LOCAL_MODE = 'true';
    process.env.ZILL_DISABLE_RATE_LIMIT = 'true';
    server = await onServer();
    device = await onDevice(stored);
    delete process.env.ZILL_CONTROL_LOCAL_MODE;
    delete process.env.ZILL_DISABLE_RATE_LIMIT;
  }, 120_000);

  it('bundles exactly the datasets the server reads from data/', () => {
    expect(BUNDLED_DATASETS.map(({ id, mode }) => ({ id, mode }))).toEqual(scanDatasetFiles().map(({ id, mode }) => ({ id, mode })));
  });

  it('answers every request of a scripted session with the server’s status codes', () => {
    expect(device.map((a) => a.status)).toEqual(server.map((a) => a.status));
    expect(server.map((a) => a.status)).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 201, 200, 200, 200, 200, 200, 200, 200, 400, 422, 404, 422, 413, 422, 404]);
  });

  it.each(SESSION.map((s, i) => [i, `${s.method} ${s.url}`] as const))('step %i (%s) returns the same body', (i) => {
    expect(normalize(device[i]?.body)).toEqual(normalize(server[i]?.body));
  });

  it('applies a closure created on the device to route planning, like the server', () => {
    const before = device[9]?.body as { recommendedRouteId: string; routes: { id: string; edgeIds: string[] }[] };
    const after = device[14]?.body as { recommendedRouteId: string; routes: { id: string; edgeIds: string[] }[]; appliedRestrictionIds: string[] };
    expect(before.routes.find((r) => r.id === before.recommendedRouteId)?.edgeIds.some((e) => e.startsWith('N1:40:100'))).toBe(true);
    expect(after.appliedRestrictionIds).toHaveLength(1);
    expect(after.routes.find((r) => r.id === after.recommendedRouteId)?.edgeIds.some((e) => e.startsWith('N1:40:100'))).toBe(false);
  });

  it('records the device actor and hands every Control change to the host for storage', () => {
    const state = device[13]?.body as { audit: { actor: string }[]; auth: { authMode: string; mode: string } };
    expect(state.auth).toEqual({ mode: 'device', authMode: 'device', warnings: [] });
    expect(state.audit[0]?.actor).toBe(DEVICE_ACTOR);
    expect(stored).toHaveLength(4); // create, reopen, service update, delete
    expect(stored.at(-1)?.restrictions).toHaveLength(0);
    expect(stored.at(-1)?.audit.map((a) => a.action)).toEqual(['RESTRICTION_CREATED', 'RESTRICTION_UPDATED', 'SERVICE_UPDATED', 'RESTRICTION_REMOVED']);
  });

  it('reports that the engines run on the device', () => {
    expect((device[0]?.body as { runtime: { platform: string } }).runtime.platform).toBe('device');
    expect((server[0]?.body as { runtime: { platform: string } }).runtime.platform).toBe('server');
  });

  it('refuses unknown paths and wrong methods', async () => {
    expect((await handleDeviceRequest({ method: 'GET', url: '/api/nope', body: null })).status).toBe(404);
    expect((await handleDeviceRequest({ method: 'DELETE', url: '/api/routes', body: null })).status).toBe(405);
    expect(Object.keys(ENDPOINTS)).toHaveLength(16);
  });
});
