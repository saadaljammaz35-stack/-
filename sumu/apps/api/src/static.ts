import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import type { Hono } from 'hono';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

/** كل شي من نفس الخادم: لا نصوص برمجية خارجية، ولا تضمين داخل موقع آخر. */
export const HEADERS = {
  'content-security-policy': [
    "default-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' ws: wss:",
    "media-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
};

/** يقدّم نسخة مبنية من واجهة (نسخة الويب من الجوال أو لوحة الإدارة) تحت مسار، مع رجوع لصفحتها الرئيسية. */
export function serveBuild(app: Hono, prefix: string, dir: string): void {
  app.get(`${prefix}/*`, async (c, next) => {
    const path = decodeURIComponent(new URL(c.req.url).pathname);
    if (path.startsWith('/v1/') || path.startsWith('/admin/v1/')) return next();
    const relative = normalize(path.slice(prefix.length)).replace(/^[/\\]+/, '');
    if (relative.split(sep).includes('..')) return next();
    const asset = extname(relative) !== '';
    const file = join(dir, asset ? relative : 'index.html');
    try {
      const body = await readFile(file);
      const hashed = /[.-][0-9a-f]{16,}\.|\/assets\//.test(file);
      return c.body(new Uint8Array(body), 200, {
        ...HEADERS,
        'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
        'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
    } catch {
      return next();
    }
  });
}
