import type { Server } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { createApp, prepare } from '@sumu/server';
import { createDeps, createPool, loadConfig } from '@sumu/server/node';
import { Hono } from 'hono';
import manifest from '../package.json' with { type: 'json' };
import { servePages } from './pages.ts';
import { startRealtime } from './realtime.ts';
import { serveBuild } from './static.ts';

const config = loadConfig(manifest.version);
const pool = createPool(config.databaseUrl, config.poolSize);
const deps = createDeps(pool, config);
pool.on('error', (error) => deps.log.error('db.idle_client_failed', { message: error.message }));

await prepare(deps);

const api = createApp(deps, {
  clientIp: (c) => {
    const direct = getConnInfo(c).remote.address ?? 'unknown';
    if (config.trustedProxies === 0) return direct;
    const chain = (c.req.header('x-forwarded-for') ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    return chain.at(-config.trustedProxies) ?? direct;
  },
});

const app = new Hono();
const {
  ADMIN_PANEL_DIR: panel,
  WEB_APP_DIR: web,
  SUPPORT_EMAIL: support,
  SERVER_EXTENSION: extension,
} = process.env;
if (!support && config.env === 'production') deps.log.warn('pages.no_support_email', {});
servePages(app, support || undefined);
// ملحق خاص بصاحب النشر، ملفه خارج المستودع. بدونه الخادم يشتغل عادي.
if (extension) {
  const { extend } = (await import(pathToFileURL(resolve(extension)).href)) as {
    extend: (target: Hono, services: typeof deps) => Promise<unknown>;
  };
  await extend(app, deps);
}
if (panel) serveBuild(app, '/panel', panel);
if (web) serveBuild(app, '', web);
app.route('/', api);

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, ({ port }) => {
  deps.log.info('api.started', { port, env: config.env, version: config.version });
}) as Server;
const realtime = startRealtime(server, deps, config.databaseUrl);

let stopping = false;
async function stop(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  deps.log.info('api.stopping', { signal });
  await realtime.close();
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    // الطلبات الجارية تكمل، والاتصالات الخاملة تُغلق.
    server.closeIdleConnections();
    setTimeout(resolve, 10_000).unref();
  });
  await deps.db.destroy();
  process.exit(0);
}
process.on('SIGTERM', () => void stop('SIGTERM'));
process.on('SIGINT', () => void stop('SIGINT'));
