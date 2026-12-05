/**
 * Performance benchmark of the engines on this machine (no network).
 *
 * Usage:  npm run bench -- [datasetId]   (default: every dataset)
 * Writes docs/results/benchmark_<date>.json and prints a table. Numbers depend on the machine;
 * the JSON records CPU model, Node version and iteration counts so runs can be compared.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import type { Dataset } from '../types/domain';
import { prepareDataset } from '../engines/adaptive/prepared';
import { planRoutes } from '../engines/adaptive';
import { computeShadowPolygons, sunVector } from '../engines/shadows';
import { getSolarPosition } from '../engines/solar';
import { DEFAULT_RESEARCH_PREFS, generateCases } from '../engines/research';

function stats(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))] as number;
  const r = (v: number) => Math.round(v * 100) / 100;
  return { n: s.length, min: r(s[0] ?? 0), median: r(q(0.5)), p95: r(q(0.95)), max: r(s[s.length - 1] ?? 0), mean: r(s.reduce((a, b) => a + b, 0) / Math.max(1, s.length)) };
}

const only = process.argv[2];
const files: string[] = [];
for (const dir of ['demo', 'real'])
  for (const f of readdirSync(join(process.cwd(), 'data', dir))) if (f.endsWith('.json') && !f.includes('.import-report') && (!only || f === `${only}.json`)) files.push(join(process.cwd(), 'data', dir, f));

const out: Record<string, unknown>[] = [];
for (const file of files) {
  const ds = JSON.parse(readFileSync(file, 'utf8')) as Dataset;
  const t0 = performance.now();
  const prepared = prepareDataset(ds);
  const prepMs = performance.now() - t0;

  // Shadows: every 30 min of a summer day, uncached.
  const shadowTimes: number[] = [];
  let polys = 0;
  for (let h = 6; h <= 18; h += 0.5) {
    const at = new Date(Date.UTC(2026, 5, 21, Math.floor(h) - 3, (h % 1) * 60));
    const sun = getSolarPosition(ds.metadata.origin[1], ds.metadata.origin[0], at);
    const t = performance.now();
    const r = computeShadowPolygons(prepared.index, sunVector(sun, prepared.index), null);
    shadowTimes.push(performance.now() - t);
    polys += r.shadow.length;
  }

  // Routing: deterministic research cases.
  const cases = generateCases(prepared, '2026-06-21', 40);
  const placeById = new Map(ds.places.map((p) => [p.id, p]));
  const routeTimes: number[] = [];
  const candidates: number[] = [];
  for (const c of cases) {
    const o = placeById.get(c.originPlaceId);
    const d = placeById.get(c.destinationPlaceId);
    if (!o || !d) continue;
    const t = performance.now();
    const res = planRoutes({
      prepared,
      origin: [o.lng, o.lat],
      destination: [d.lng, d.lat],
      departure: new Date(c.departureIso),
      preferences: { ...DEFAULT_RESEARCH_PREFS, walkingSpeedMetersPerSecond: c.walkingSpeedMetersPerSecond },
      restrictions: [],
      services: ds.services,
      weather: null,
    });
    routeTimes.push(performance.now() - t);
    candidates.push(res.candidatesEvaluated);
  }
  const row = {
    datasetId: ds.metadata.id,
    mode: ds.metadata.mode,
    version: ds.metadata.version,
    buildings: ds.buildings.length,
    edges: ds.edges.length,
    preparationMs: Math.round(prepMs * 100) / 100,
    shadowsMs: stats(shadowTimes),
    shadowPolygonsTotal: polys,
    planRoutesMs: stats(routeTimes),
    candidatesEvaluated: stats(candidates),
  };
  out.push(row);
  console.log(`\n${row.datasetId} (${row.mode}) — ${row.buildings} buildings, ${row.edges} edges`);
  console.log(`  prepare            ${row.preparationMs} ms`);
  console.log(`  shadows (n=${row.shadowsMs.n})     median ${row.shadowsMs.median} ms · p95 ${row.shadowsMs.p95} ms · max ${row.shadowsMs.max} ms`);
  console.log(`  planRoutes (n=${row.planRoutesMs.n})  median ${row.planRoutesMs.median} ms · p95 ${row.planRoutesMs.p95} ms · max ${row.planRoutesMs.max} ms`);
}

const dir = join(process.cwd(), 'docs', 'results');
mkdirSync(dir, { recursive: true });
const file = join(dir, `benchmark_${new Date().toISOString().slice(0, 10)}.json`);
writeFileSync(file, JSON.stringify({ generatedAtIso: new Date().toISOString(), node: process.version, cpu: cpus()[0]?.model ?? 'unknown', cpuCount: cpus().length, results: out }, null, 2));
console.log(`\nwritten ${file}`);
