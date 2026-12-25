import {
  ERRORS,
  type ErrorCode,
  pauseAreaOf,
  type RouteDef,
  type RouteName,
  routes,
} from '@sumu/contracts';
import { type Context as HonoContext, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import type { Deps } from '../deps.ts';
import { AppError } from '../errors.ts';
import { authenticateAdmin } from '../modules/admin.ts';
import { authenticate } from '../modules/auth.ts';
import { mediaFile } from '../modules/media.ts';
import { requireOpen } from '../modules/paused.ts';
import { toHex } from '../util/crypto.ts';
import { type Context, createHandlers } from './handlers.ts';

export interface AppOptions {
  /** عنوان الشبكة كما يراه المضيف. لا يُقرأ من ترويسة إلا إذا أعلن المضيف وجود وسيط موثوق. */
  readonly clientIp?: (c: HonoContext) => string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** تطبيق HTTP كامل من جدول المسارات. لا يعتمد على Node، فيستضيفه أي محرك يدعم Fetch. */
export function createApp(deps: Deps, options: AppOptions = {}): Hono {
  const app = new Hono();
  const handlers = createHandlers(deps);
  const { log, config } = deps;

  app.use(
    '*',
    cors({
      origin: config.corsOrigins === '*' ? '*' : [...config.corsOrigins],
      allowHeaders: ['authorization', 'content-type', 'idempotency-key'],
      allowMethods: ['GET', 'POST', 'PATCH', 'DELETE'],
      maxAge: 600,
    }),
  );
  app.use('*', async (c, next) => {
    await next();
    if (c.res.headers.get('cache-control') === null) c.header('cache-control', 'no-store');
    c.header('x-content-type-options', 'nosniff');
    c.header('referrer-policy', 'no-referrer');
  });
  const limited = (maxSize: number) =>
    bodyLimit({ maxSize, onError: (c) => failure(c, 'VALIDATION', newRequestId(deps), {}) });
  const [small, picture] = [limited(64 * 1024), limited(600 * 1024)];
  app.use('*', (c, next) => (c.req.path === routes.uploadMedia.path ? picture : small)(c, next));

  // الصورة عنوانها عشوائي وما ينعرض إلا إذا انرفقت بمحتوى منشور. مشغل الصور في الجوال ما يرسل رمزاً.
  app.get('/media/:key', async (c) => {
    const key = c.req.param('key');
    const file = /^[0-9a-f]{32}$/.test(key) ? await mediaFile(deps.db, key) : undefined;
    if (file === undefined) return failure(c, 'NOT_FOUND', newRequestId(deps), {});
    return c.body(new Uint8Array(file.bytes), 200, {
      'content-type': file.mime,
      'content-disposition': 'inline',
      'content-security-policy': "default-src 'none'",
      'cross-origin-resource-policy': 'cross-origin',
      'cache-control': 'private, max-age=3600',
    });
  });

  for (const [name, definition] of Object.entries(routes) as [RouteName, RouteDef][]) {
    const handler = handlers[name] as unknown as (
      input: unknown,
      context: Context<unknown>,
    ) => Promise<unknown>;
    const area =
      definition.auth === 'player' && definition.method !== 'GET'
        ? pauseAreaOf(name, definition.path)
        : null;
    app.on(definition.method, definition.path.replace(/\{(\w+)\}/g, ':$1'), async (c) => {
      const requestId = newRequestId(deps);
      const started = performance.now();
      let status = 200;
      try {
        const actor = await resolveActor(deps, definition, c.req.header('authorization'));
        const input = await parseInput(c, definition);
        const key = c.req.header('idempotency-key') ?? '';
        if (definition.idempotent && !UUID.test(key))
          throw new AppError('IDEMPOTENCY_KEY_REQUIRED');
        if (area !== null && 'characterId' in (actor as object)) {
          const { characterId } = actor as { characterId: string };
          await requireOpen(deps, area, characterId, definition.idempotent ? key : null);
        }
        const output = await handler(input, {
          actor: actor as never,
          ip: options.clientIp?.(c) ?? 'local',
          key: key.toLowerCase(),
        });
        if (config.env !== 'production') {
          // يكشف ابتعاد التنفيذ عن العقد في التطوير والاختبار قبل أن يصل للعميل.
          const checked = definition.response.safeParse(output);
          if (!checked.success)
            throw new Error(`response of ${name} breaks its contract: ${checked.error.message}`);
        }
        return c.json(output as object);
      } catch (error) {
        if (error instanceof AppError) {
          status = error.status;
          return failure(c, error.code, requestId, error.details);
        }
        status = 500;
        log.error('request.failed', {
          requestId,
          route: name,
          message: error instanceof Error ? (error.stack ?? error.message) : String(error),
        });
        return failure(c, 'INTERNAL', requestId, {});
      } finally {
        // لا أجسام ولا رموز ولا عناوين شبكة في السجل.
        log.info('request', {
          requestId,
          route: name,
          status,
          ms: Math.round(performance.now() - started),
        });
      }
    });
  }

  app.notFound((c) => failure(c, 'NOT_FOUND', newRequestId(deps), {}));
  return app;
}

function newRequestId(deps: Deps): string {
  return toHex(deps.random.bytes(8));
}

function failure(
  c: HonoContext,
  code: ErrorCode,
  requestId: string,
  details: Readonly<Record<string, unknown>>,
) {
  const { status, ar } = ERRORS[code];
  if (code === 'RATE_LIMITED' && typeof details['retryAfterSeconds'] === 'number') {
    c.header('retry-after', String(details['retryAfterSeconds']));
  }
  return c.json(
    {
      error: {
        code,
        message: ar,
        requestId,
        ...(Object.keys(details).length > 0 ? { details } : {}),
      },
    },
    status,
  );
}

async function resolveActor(
  deps: Deps,
  { auth }: RouteDef,
  header: string | undefined,
): Promise<unknown> {
  if (auth === 'none') return null;
  const token = /^Bearer ([\w-]{20,200})$/.exec(header ?? '')?.[1];
  if (token === undefined) throw new AppError('UNAUTHENTICATED');
  if (auth === 'admin') {
    const admin = await authenticateAdmin(deps, token);
    if (admin === null) throw new AppError('UNAUTHENTICATED');
    return admin;
  }
  const actor = await authenticate(deps, token);
  if (actor === null) throw new AppError('UNAUTHENTICATED');
  if (auth === 'player' && actor.characterId === null) throw new AppError('CHARACTER_REQUIRED');
  return actor;
}

async function parseInput(c: HonoContext, { params, query, body }: RouteDef): Promise<unknown> {
  const input: Record<string, unknown> = {};
  const issues: string[] = [];
  const check = (where: string, schema: RouteDef['body'], value: unknown) => {
    if (schema === undefined) return;
    const result = schema.safeParse(value);
    if (result.success) input[where] = result.data;
    else issues.push(...result.error.issues.map((issue) => [where, ...issue.path].join('.')));
  };
  check('params', params, c.req.param());
  check('query', query, c.req.query());
  if (body !== undefined) {
    let value: unknown = {};
    const text = await c.req.text();
    try {
      if (text !== '') value = JSON.parse(text);
    } catch {
      throw new AppError('VALIDATION', { fields: ['body'] });
    }
    check('body', body, value);
  }
  if (issues.length > 0) throw new AppError('VALIDATION', { fields: [...new Set(issues)] });
  return input;
}
