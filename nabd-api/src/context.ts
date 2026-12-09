import type { Context, MiddlewareHandler } from 'hono';
import type { z } from 'zod';

import type { SmsSender } from './auth/sms.js';
import type { Config } from './config.js';
import type { Db } from './lib/db.js';
import { AppError } from './lib/errors.js';
import { verifyAccessToken } from './lib/jwt.js';
import type { Secrets } from './secrets.js';

export interface Deps {
  db: Db;
  config: Config;
  sms: SmsSender | null;
  /** Epoch milliseconds; tests move it. */
  clock: () => number;
  secrets: () => Promise<Secrets>;
}

export type AppEnv = {
  Variables: {
    userId: string;
    sessionId: string;
  };
};

export type AppContext = Context<AppEnv>;

export async function parseBody<S extends z.ZodType>(c: AppContext, schema: S): Promise<z.infer<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new AppError('VALIDATION', { reason: 'invalid_json' });
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new AppError('VALIDATION', { fields: [...new Set(result.error.issues.map((i) => i.path.join('.')))] });
  }
  return result.data;
}

/** The caller's address as the platform's proxy reports it. Used for rate limits and the audit log only. */
export function clientIp(c: AppContext): string | null {
  const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || c.req.header('x-real-ip') || null;
}

/**
 * Bearer access token → user and session. The session is checked on every request, so signing out
 * or suspending a customer takes effect immediately rather than when the token expires.
 */
export function requireUser(deps: Deps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const header = c.req.header('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) throw new AppError('UNAUTHORIZED');

    const { accessTokenKey } = await deps.secrets();
    const claims = verifyAccessToken(token, accessTokenKey, deps.clock());
    if (!claims) throw new AppError('UNAUTHORIZED');

    const [session] = await deps.db.query<{ status: string }>(
      `select u.status
         from nabd.sessions s join nabd.users u on u.id = s.user_id
        where s.id = $1 and s.user_id = $2 and s.revoked_at is null and s.expires_at > now()`,
      [claims.sid, claims.sub],
    );
    if (!session) throw new AppError('UNAUTHORIZED');
    if (session.status !== 'active') throw new AppError('ACCOUNT_SUSPENDED');

    c.set('userId', claims.sub);
    c.set('sessionId', claims.sid);
    await next();
  };
}
