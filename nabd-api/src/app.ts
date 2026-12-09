import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';

import { authRoutes } from './auth/routes.js';
import type { AppEnv, Deps } from './context.js';
import { AppError, fromDbError } from './lib/errors.js';
import { customerRoutes } from './routes.js';

export function createApp(deps: Deps) {
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    const started = performance.now();
    await next();
    // API responses hold personal and financial data: never cache them, never sniff them.
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
    console.log(
      JSON.stringify({
        level: 'info',
        method: c.req.method,
        route: c.req.routePath,
        status: c.res.status,
        ms: Math.round(performance.now() - started),
      }),
    );
  });

  if (deps.config.corsOrigins.length > 0) {
    app.use(
      '*',
      cors({
        origin: deps.config.corsOrigins,
        allowHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
        allowMethods: ['GET', 'POST', 'PATCH', 'DELETE'],
        maxAge: 600,
      }),
    );
  }

  app.use(
    '/v1/*',
    bodyLimit({
      maxSize: 16 * 1024,
      onError: () => {
        throw new AppError('VALIDATION', { reason: 'body_too_large' });
      },
    }),
  );

  app.get('/health', async (c) => {
    await deps.db.query('select 1');
    return c.json({ ok: true });
  });

  app.route('/v1/auth', authRoutes(deps));
  app.route('/v1', customerRoutes(deps));

  app.notFound((c) => c.json({ error: { code: 'NOT_FOUND' } }, 404));

  app.onError((error, c) => {
    const known = error instanceof AppError ? error : fromDbError(error);
    if (known) {
      if (known.code === 'RATE_LIMITED' && typeof known.details?.retryAfter === 'number') {
        c.header('Retry-After', String(known.details.retryAfter));
      }
      return c.json(
        { error: { code: known.code, ...(known.details ? { details: known.details } : {}) } },
        known.status as 400,
      );
    }
    console.error(
      JSON.stringify({
        level: 'error',
        msg: 'unhandled',
        route: c.req.routePath,
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
      }),
    );
    return c.json({ error: { code: 'INTERNAL' } }, 500);
  });

  return app;
}
