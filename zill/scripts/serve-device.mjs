#!/usr/bin/env node
/**
 * Serves the iOS build (`out/`) the way Capacitor's iOS asset handler does, so the app can be
 * tested in a desktop browser before it is wrapped:
 *   - a path with a file extension is served from `out/` (404 if missing);
 *   - a path without an extension (a client-side route such as `/map`) gets `out/index.html`.
 * No Route Handlers exist here: `/api/…` must be answered on the device (lib/device).
 *
 * Usage: node scripts/serve-device.mjs [port]   (default 3220, binds 127.0.0.1)
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'out');
const port = Number(process.argv[2] ?? process.env.PORT ?? 3220);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

/** Mirrors CapacitorRouter.route(for:) on iOS. */
function route(urlPath) {
  return path.extname(urlPath) === '' ? '/index.html' : urlPath;
}

createServer(async (req, res) => {
  try {
    const urlPath = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    const rel = route(urlPath);
    const file = path.join(root, path.normalize(rel));
    if (!file.startsWith(root)) throw Object.assign(new Error('outside root'), { code: 'ENOENT' });
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(body);
  } catch (e) {
    res.writeHead(e && e.code === 'ENOENT' ? 404 : 500, { 'content-type': 'text/plain' });
    res.end('not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`[zill] iOS build (Capacitor routing) on http://127.0.0.1:${port}`));
