import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GET as health } from '@/app/api/health/route';
import { GET as solar } from '@/app/api/solar/route';
import { POST as shadows } from '@/app/api/shadows/route';
import { POST as routes } from '@/app/api/routes/route';
import { GET as weather } from '@/app/api/weather/route';
import { GET as services } from '@/app/api/services/route';
import { GET as datasets } from '@/app/api/datasets/route';
import { GET as dataset } from '@/app/api/datasets/[id]/route';
import { GET as layer } from '@/app/api/datasets/[id]/layers/[layer]/route';
import { GET as controlState } from '@/app/api/control/state/route';
import { POST as createRestriction } from '@/app/api/control/restrictions/route';
import { PATCH as patchRestriction, DELETE as deleteRestriction } from '@/app/api/control/restrictions/[id]/route';
import { PATCH as patchService } from '@/app/api/control/services/[id]/route';
import { GET as forecast } from '@/app/api/control/forecast/route';
import { POST as research } from '@/app/api/research/run/route';
import { resetControlStore } from '@/lib/server/control-store';
import { resetRateLimits, RATE_LIMITS } from '@/lib/server/rate-limit';
import { getWeather, clearWeatherCache } from '@/services/open-meteo/client';

const BASE = 'http://localhost:3000';
const TOKEN = 'test-token-0123456789abcdef';
const get = (path: string) => new Request(`${BASE}${path}`);
const post = (path: string, body: unknown, headers: Record<string, string> = {}, method = 'POST') =>
  new Request(`${BASE}${path}`, { method, body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json', host: 'localhost:3000', ...headers } });
const params = <T,>(p: T) => ({ params: Promise.resolve(p) });

beforeEach(() => {
  resetControlStore();
  resetRateLimits();
  process.env.ZILL_WEATHER_ENABLED = 'false';
  delete process.env.ZILL_CONTROL_TOKEN;
  delete process.env.ZILL_CONTROL_LOCAL_MODE;
});
afterEach(() => {
  delete process.env.ZILL_CONTROL_TOKEN;
});

const routeBody = (over: Record<string, unknown> = {}) => ({
  datasetId: 'demo-district',
  origin: { placeId: 'demo-west-a' },
  destination: { placeId: 'demo-east-gate' },
  departureIso: '2026-06-21T13:00:00+03:00',
  includeWeather: false,
  ...over,
});

describe('GET /api/health', () => {
  it('reports engine self-checks', async () => {
    const r = await health(get('/api/health'));
    const b = await r.json();
    expect(r.status).toBe(200);
    expect(b.status).toBe('ok');
    expect(b.checks.suncalc.ok).toBe(true);
    expect(b.checks.solarCrossCheck.ok).toBe(true);
    expect(b.checks.datasets.detail.map((d: { id: string }) => d.id)).toEqual(expect.arrayContaining(['demo-district', 'makkah-haram-south']));
  });
});

describe('GET /api/solar', () => {
  it('returns position with conventions and local times', async () => {
    const r = await solar(get('/api/solar?lat=21.4225&lng=39.8262&time=2026-12-05T09:00:00Z'));
    const b = await r.json();
    expect(r.status).toBe(200);
    expect(b.local.time).toBe('12:00');
    expect(b.position.azimuthDegrees).toBeGreaterThan(150);
    expect(b.local.timezone).toBe('Asia/Riyadh');
  });

  it('rejects invalid coordinates with 422', async () => {
    const r = await solar(get('/api/solar?lat=123&lng=39'));
    expect(r.status).toBe(422);
    const b = await r.json();
    expect(b.error.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(b)).not.toMatch(/at .*\.ts/); // no stack trace
  });
});

describe('POST /api/shadows', () => {
  it('returns GeoJSON shadows for a daytime instant and caches it', async () => {
    const body = { datasetId: 'demo-district', timeIso: '2026-12-05T09:20:00Z' };
    const r = await shadows(post('/api/shadows', body));
    const b = await r.json();
    expect(r.status).toBe(200);
    expect(b.shadow.type).toBe('FeatureCollection');
    expect(b.shadow.features.length).toBeGreaterThan(0);
    expect(b.uncertain.features.length).toBeGreaterThan(0); // the deliberate unknown-height block
    expect(b.assumptions).toContain('FLAT_GROUND');
    const again = await (await shadows(post('/api/shadows', body))).json();
    expect(again.stats.cached).toBe(true);
  });

  it('returns no shadows at night', async () => {
    const b = await (await shadows(post('/api/shadows', { datasetId: 'demo-district', timeIso: '2026-12-05T20:00:00Z' }))).json();
    expect(b.isNight).toBe(true);
    expect(b.shadow.features).toEqual([]);
  });

  it('400 on malformed JSON, 404 on unknown dataset, 413 on huge body', async () => {
    expect((await shadows(post('/api/shadows', '{nope'))).status).toBe(400);
    expect((await shadows(post('/api/shadows', { datasetId: 'nope', timeIso: '2026-12-05T09:20:00Z' }))).status).toBe(404);
    expect((await shadows(post('/api/shadows', JSON.stringify({ x: 'a'.repeat(40_000) })))).status).toBe(413);
  });
});

describe('POST /api/routes', () => {
  it('plans and compares routes on demo data', async () => {
    const r = await routes(post('/api/routes', routeBody()));
    const b = await r.json();
    expect(r.status).toBe(200);
    expect(b.status).toBe('OK');
    expect(b.dataset.mode).toBe('demo');
    expect(b.routes.length).toBeGreaterThanOrEqual(2);
    expect(b.recommendedRouteId).not.toBe(b.fastestRouteId);
    expect(b.request.departureLocal).toBe('13:00');
  });

  it('plans on the real OSM dataset (study area places)', async () => {
    const meta = await (await dataset(get('/api/datasets/makkah-haram-south'), params({ id: 'makkah-haram-south' }))).json();
    const places = meta.places as { id: string; kind: string }[];
    const o = places.find((p) => p.kind !== 'destination');
    const d = [...places].reverse().find((p) => p.kind !== 'origin' && p.id !== o?.id);
    expect(o && d).toBeTruthy();
    const r = await routes(post('/api/routes', routeBody({ datasetId: 'makkah-haram-south', origin: { placeId: o?.id }, destination: { placeId: d?.id } })));
    const b = await r.json();
    expect(r.status).toBe(200);
    expect(b.status).toBe('OK');
    expect(b.dataset.mode).toBe('real');
    expect(b.dataset.license).toMatch(/ODbL/);
    for (const route of b.routes) {
      expect(route.regulatoryStatus).toBe('UNVERIFIED');
      expect(route.warnings).toContain('REGULATORY_UNVERIFIED');
    }
  });

  it('reports far points as a planning status, not a crash', async () => {
    const b = await (await routes(post('/api/routes', routeBody({ origin: { lngLat: [39.9, 21.5] } })))).json();
    expect(b.status).toBe('ORIGIN_TOO_FAR');
    expect(b.routes).toEqual([]);
  });

  it('validates input (422) and unknown places (422)', async () => {
    expect((await routes(post('/api/routes', { ...routeBody(), departureIso: 'yesterday' }))).status).toBe(422);
    expect((await routes(post('/api/routes', routeBody({ origin: { placeId: 'missing' } })))).status).toBe(422);
    expect((await routes(post('/api/routes', { ...routeBody(), preferences: { walkingSpeedMetersPerSecond: 9 } }))).status).toBe(422);
  });

  it('rate-limits with 429 and Retry-After', async () => {
    let last: Response | null = null;
    for (let i = 0; i <= RATE_LIMITS.routes.limit; i++) last = await routes(post('/api/routes', { bad: true }));
    expect(last?.status).toBe(429);
    expect(last?.headers.get('retry-after')).toBeTruthy();
  });
});

describe('datasets, layers, services', () => {
  it('lists datasets with mode, source and limitations', async () => {
    const b = await (await datasets(get('/api/datasets'))).json();
    const real = b.datasets.find((d: { id: string }) => d.id === 'makkah-haram-south');
    expect(real.mode).toBe('real');
    expect(real.license).toMatch(/ODbL/);
    expect(real.limitations.ar.length).toBeGreaterThan(0);
  });

  it('serves GeoJSON layers and 422 for unknown layers', async () => {
    const b = await (await layer(get('/x'), params({ id: 'demo-district', layer: 'buildings' }))).json();
    expect(b.features.length).toBe(44);
    expect(b.features.some((f: { properties: { heightQuality: string } }) => f.properties.heightQuality === 'UNKNOWN')).toBe(true);
    expect((await layer(get('/x'), params({ id: 'demo-district', layer: 'secrets' }))).status).toBe(422);
  });

  it('services with straight-line distance when a position is given', async () => {
    const b = await (await services(get('/api/services?datasetId=demo-district&type=water&lat=21.4225&lng=39.8262'))).json();
    expect(b.services.length).toBe(4);
    expect(b.services[0].straightLineDistanceMeters).toBeLessThanOrEqual(b.services[1].straightLineDistanceMeters);
  });
});

describe('weather', () => {
  it('is reported unavailable (never invented) when disabled', async () => {
    const b = await (await weather(get('/api/weather?lat=21.42&lng=39.82'))).json();
    expect(b.available).toBe(false);
    expect(b.temperatureC).toBeNull();
    expect(b.error).toBe('DISABLED');
  });

  it('parses the provider response and handles failures', async () => {
    process.env.ZILL_WEATHER_ENABLED = 'true';
    clearWeatherCache();
    const t = Math.floor(Date.parse('2026-12-05T09:00:00Z') / 1000);
    const ok = await getWeather(21.42, 39.82, new Date(), {
      fetchImpl: (async () =>
        new Response(JSON.stringify({ current: { time: t, temperature_2m: 30.5, uv_index: 6, direct_radiation: 610 }, hourly: { time: [t, t + 3600], direct_radiation: [600, 640] } }))) as typeof fetch,
    });
    expect(ok.available).toBe(true);
    expect(ok.temperatureC).toBe(30.5);
    expect(ok.hourlyDirectRadiation).toHaveLength(2);
    clearWeatherCache();
    const bad = await getWeather(21.42, 39.82, new Date(), { fetchImpl: (async () => new Response('limit', { status: 429 })) as typeof fetch });
    expect(bad.available).toBe(false);
    expect(bad.error).toBe('HTTP_429');
    expect(bad.temperatureC).toBeNull();
  });
});

describe('ZILL Control', () => {
  const closure = { datasetId: 'demo-district', edgeIds: ['N1:-80:40'], status: 'CLOSED', reason: 'Test closure for crowd management drill' };

  it('is read-only without a token or local mode', async () => {
    const r = await createRestriction(post('/api/control/restrictions', closure));
    expect(r.status).toBe(403);
    expect((await r.json()).error.code).toBe('CONTROL_READ_ONLY');
  });

  it('requires the bearer token when one is configured', async () => {
    process.env.ZILL_CONTROL_TOKEN = TOKEN;
    expect((await createRestriction(post('/api/control/restrictions', closure))).status).toBe(401);
    expect((await createRestriction(post('/api/control/restrictions', closure, { authorization: 'Bearer wrong-token-xxxxxxxx' }))).status).toBe(401);
    const ok = await createRestriction(post('/api/control/restrictions', closure, { authorization: `Bearer ${TOKEN}` }));
    expect(ok.status).toBe(201);
  });

  it('refuses cross-origin writes', async () => {
    process.env.ZILL_CONTROL_LOCAL_MODE = 'true';
    const r = await createRestriction(post('/api/control/restrictions', closure, { origin: 'https://evil.example' }));
    expect(r.status).toBe(403);
  });

  it('a closure created in Control changes routing; reopening restores it; everything is audited', async () => {
    process.env.ZILL_CONTROL_LOCAL_MODE = 'true';
    const before = await (await routes(post('/api/routes', routeBody()))).json();
    const used: string[] = before.routes.find((r: { id: string }) => r.id === before.recommendedRouteId).edgeIds;
    const target = used[Math.floor(used.length / 2)] as string;

    const created = await createRestriction(post('/api/control/restrictions', { ...closure, edgeIds: [target] }));
    expect(created.status).toBe(201);
    const { restriction } = await created.json();

    const during = await (await routes(post('/api/routes', routeBody()))).json();
    expect(during.status).toBe('OK');
    for (const r of during.routes) expect(r.edgeIds).not.toContain(target);
    expect(during.appliedRestrictionIds).toContain(restriction.id);

    const reopened = await patchRestriction(post(`/api/control/restrictions/${restriction.id}`, { status: 'OPEN' }, {}, 'PATCH'), params({ id: restriction.id }));
    expect(reopened.status).toBe(200);
    const after = await (await routes(post('/api/routes', routeBody()))).json();
    expect(after.recommendedRouteId).toBe(before.recommendedRouteId);

    const del = await deleteRestriction(post(`/api/control/restrictions/${restriction.id}`, '{}', {}, 'DELETE'), params({ id: restriction.id }));
    expect(del.status).toBe(200);
    const state = await (await controlState(get('/api/control/state?datasetId=demo-district'))).json();
    expect(state.audit.map((a: { action: string }) => a.action)).toEqual(['RESTRICTION_REMOVED', 'RESTRICTION_UPDATED', 'RESTRICTION_CREATED']);
  });

  it('rejects unknown edges and invalid windows', async () => {
    process.env.ZILL_CONTROL_LOCAL_MODE = 'true';
    expect((await createRestriction(post('/api/control/restrictions', { ...closure, edgeIds: ['nope'] }))).status).toBe(422);
    expect((await createRestriction(post('/api/control/restrictions', { ...closure, validFromIso: '2026-12-06T00:00:00Z', validToIso: '2026-12-05T00:00:00Z' }))).status).toBe(422);
  });

  it('service availability updates flow into the services API and alerts', async () => {
    process.env.ZILL_CONTROL_LOCAL_MODE = 'true';
    const r = await patchService(post('/api/control/services/w1', { datasetId: 'demo-district', availability: 'UNAVAILABLE', note: 'Maintenance' }, {}, 'PATCH'), params({ id: 'w1' }));
    expect(r.status).toBe(200);
    const s = await (await services(get('/api/services?datasetId=demo-district&type=water'))).json();
    const w1 = s.services.find((x: { id: string }) => x.id === 'w1');
    expect(w1.availability).toBe('UNAVAILABLE');
    expect(w1.availabilitySource).toBe('ZILL_CONTROL');
    const st = await (await controlState(get('/api/control/state?datasetId=demo-district'))).json();
    expect(st.alerts.map((a: { code: string }) => a.code)).toContain('SERVICE_UNAVAILABLE');
  });

  it('shadow forecast is computed by the engines for each half hour', async () => {
    const b = await (await forecast(get('/api/control/forecast?datasetId=demo-district&date=2026-06-21'))).json();
    expect(b.points.length).toBe(29);
    for (const p of b.points) expect(p.shadedRatio + p.directSunRatio + p.unknownRatio + p.nightRatio).toBeCloseTo(1, 6);
    const noon = b.points.find((p: { timeLocal: string }) => p.timeLocal === '12:30');
    const early = b.points.find((p: { timeLocal: string }) => p.timeLocal === '05:00');
    expect(early.nightRatio).toBeGreaterThan(0.99);
    expect(noon.directSunRatio).toBeGreaterThan(0.3);
  });
});

describe('Research Lab', () => {
  it('runs a deterministic batch of ≥30 cases with honest metrics', async () => {
    const r = await research(post('/api/research/run', { datasetId: 'demo-district', date: '2026-06-21', maxCases: 36 }));
    const b = await r.json();
    expect(r.status).toBe(200);
    expect(b.summary.cases).toBeGreaterThanOrEqual(36);
    expect(b.summary.datasetMode).toBe('demo');
    expect(b.summary.closureCases).toBeGreaterThan(0);
    expect(b.summary.closureCasesAvoided).toBe(b.summary.closureCases);
    for (const x of b.results) if (x.status === 'OK' && x.baseline.directSunSeconds === 0) expect(x.sunReductionPct).toBeNull();
    expect(b.csv.split('\n')[0]).toMatch(/^caseId,datasetId,datasetMode/);
  }, 60_000);
});
