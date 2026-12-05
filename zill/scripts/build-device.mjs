#!/usr/bin/env node
/**
 * Builds the iOS app's web assets in `out/`:
 *   1. a static export of the app with NEXT_PUBLIC_ZILL_TARGET=device (no Route Handlers);
 *   2. the on-device API worker (`out/device/zill-api-worker.js`): engines + both datasets,
 *      bundled with esbuild as a classic Web Worker;
 * then checks the result. Next step: `npx cap sync ios` (or `npm run ios:sync`).
 *
 * Note: this reuses `.next/` as Next's build directory. Run `npm run build` again before
 * `npm start` for the web/server build.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'out');
const nextBin = createRequire(import.meta.url).resolve('next/dist/bin/next');

const r = spawnSync(process.execPath, [nextBin, 'build'], { cwd: root, stdio: 'inherit', env: { ...process.env, ZILL_TARGET: 'device' } });
if (r.status !== 0) process.exit(r.status ?? 1);

// MapLibre's worker is an ES module named `.mjs`; the iOS shell types files by extension and may
// not know `.mjs`, so the app loads a `.js` copy (served as JavaScript).
const mlWorker = path.join(out, 'vendor', 'maplibre', 'maplibre-gl-worker.mjs');
if (existsSync(mlWorker)) copyFileSync(mlWorker, mlWorker.replace(/\.mjs$/, '.js'));

const workerFile = path.join(out, 'device', 'zill-api-worker.js');
await build({
  entryPoints: [path.join(root, 'lib', 'device', 'api.worker.ts')],
  outfile: workerFile,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2020', 'safari15'],
  minify: true,
  tsconfig: path.join(root, 'tsconfig.json'),
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning',
});

const fail = (msg) => {
  console.error(`[zill] device build check failed: ${msg}`);
  process.exit(1);
};
const index = path.join(out, 'index.html');
if (!existsSync(index)) fail('out/index.html missing');
const html = readFileSync(index, 'utf8');
if (!html.includes('Content-Security-Policy')) fail('CSP meta tag missing');
if (!existsSync(path.join(out, 'vendor', 'maplibre', 'maplibre-gl-worker.js'))) fail('MapLibre worker (.js copy) missing');
if (existsSync(path.join(out, 'api'))) fail('out/api exists — Route Handlers must not be exported');
for (const page of ['map', 'routes', 'navigate', 'services', 'settings', 'control', 'research', 'status', 'about', 'welcome']) {
  if (!existsSync(path.join(out, `${page}.html`))) fail(`out/${page}.html missing`);
}
const worker = readFileSync(workerFile, 'utf8');
for (const id of ['demo-district', 'makkah-haram-south']) if (!worker.includes(`"${id}"`)) fail(`dataset ${id} not bundled in the API worker`);
if (/require\("node:|from"node:/.test(worker)) fail('API worker references a Node.js module');
let bytes = 0;
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = path.join(d, f);
    const s = statSync(p);
    if (s.isDirectory()) walk(p);
    else bytes += s.size;
  }
};
walk(out);
console.log(`[zill] device build OK: out/ ${(bytes / 1024 / 1024).toFixed(1)} MB; API worker ${(statSync(workerFile).size / 1024 / 1024).toFixed(1)} MB with both datasets; no Route Handlers.`);
