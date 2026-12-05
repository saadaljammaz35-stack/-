// Copies third-party browser assets that must be served from /public (no CDN at runtime).
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const targets = [
  // MapLibre GL 6 loads its tile worker from a URL resolved at runtime, which bundlers
  // cannot follow; the self-contained worker module is served from /public instead.
  {
    from: 'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs',
    to: 'public/vendor/maplibre/maplibre-gl-worker.mjs',
  },
];

for (const { from, to } of targets) {
  const src = join(root, from);
  const dst = join(root, to);
  if (!existsSync(src)) {
    console.warn(`[vendor] skipped (not installed): ${from}`);
    continue;
  }
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
  console.log(`[vendor] ${from} -> ${to}`);
}
