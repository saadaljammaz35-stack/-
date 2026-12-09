import { randomUUID } from 'node:crypto';

import { Hono } from 'hono';
import { z } from 'zod';

import { clientIp, parseBody, requireUser, type AppEnv, type Deps } from '../context.js';
import { hmacSha256, otpCode, randomToken, safeEqual, sha256 } from '../lib/crypto.js';
import type { Queryable } from '../lib/db.js';
import { toIso } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { signAccessToken } from '../lib/jwt.js';
import { normalizeSaudiMobile } from '../lib/validation.js';
import { toUser, type UserRow } from '../mappers.js';
import { otpMessage } from './sms.js';

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  /** Epoch milliseconds when the access token expires. */
  expiresAt: number;
}

const otpRequestSchema = z.object({ phone: z.string().min(9).max(20) });
const otpVerifySchema = z.object({
  challengeId: z.string().uuid(),
  code: z.string().regex(/^[0-9]{6}$/),
});
const refreshSchema = z.object({ refreshToken: z.string().min(20).max(200) });

export function authRoutes(deps: Deps) {
  const app = new Hono<AppEnv>();
  const { config, db } = deps;

  async function signTokens(userId: string, sessionId: string, refreshToken: string): Promise<Tokens> {
    const { accessTokenKey } = await deps.secrets();
    const now = deps.clock();
    return {
      accessToken: signAccessToken({ sub: userId, sid: sessionId }, accessTokenKey, config.accessTokenTtlSeconds, now),
      refreshToken,
      expiresAt: now + config.accessTokenTtlSeconds * 1000,
    };
  }

  async function newRefreshToken(q: Queryable, sessionId: string): Promise<string> {
    const token = randomToken(32);
    await q.query('insert into nabd.refresh_tokens (session_id, token_hash) values ($1, $2)', [sessionId, sha256(token)]);
    return token;
  }

  // Step 1: send a code. The answer is the same whether or not the number has an account.
  app.post('/otp', async (c) => {
    const { phone: rawPhone } = await parseBody(c, otpRequestSchema);
    const phone = normalizeSaudiMobile(rawPhone);
    if (!phone) throw new AppError('VALIDATION', { fields: ['phone'] });
    const ip = clientIp(c);
    const { otpPepper } = await deps.secrets();

    const challenge = await db.tx(async (q) => {
      // One request at a time per number, so the limits below cannot be raced.
      await q.query('select pg_advisory_xact_lock(hashtext($1))', [`otp:${phone}`]);

      const [usage] = await q.query<{ since_last: number | null; phone_hour: string; ip_hour: string }>(
        `select extract(epoch from now() - (select max(created_at) from nabd.otp_challenges where phone = $1))::float8 as since_last,
                (select count(*) from nabd.otp_challenges where phone = $1 and created_at > now() - interval '1 hour') as phone_hour,
                (select count(*) from nabd.otp_challenges where ip = $2 and created_at > now() - interval '1 hour') as ip_hour`,
        [phone, ip],
      );
      const sinceLast = usage?.since_last ?? null;
      if (sinceLast !== null && sinceLast < config.otp.resendAfterSeconds) {
        throw new AppError('RATE_LIMITED', { retryAfter: Math.ceil(config.otp.resendAfterSeconds - sinceLast) });
      }
      if (Number(usage?.phone_hour ?? 0) >= config.otp.perPhonePerHour) throw new AppError('RATE_LIMITED');
      if (ip && Number(usage?.ip_hour ?? 0) >= config.otp.perIpPerHour) throw new AppError('RATE_LIMITED');

      const [testNumber] = await q.query<{ code: string }>(
        'select code from nabd.test_phone_numbers where phone = $1 and valid_until > now()',
        [phone],
      );
      if (!testNumber && !deps.sms) throw new AppError('SMS_UNAVAILABLE');

      const id = randomUUID();
      const code = testNumber?.code ?? otpCode();
      const [row] = await q.query<{ expires_at: Date }>(
        `insert into nabd.otp_challenges (id, phone, code_hash, max_attempts, expires_at, ip)
         values ($1, $2, $3, $4, now() + make_interval(secs => $5), $6)
         returning expires_at`,
        [id, phone, hmacSha256(otpPepper, `${id}:${code}`), config.otp.maxAttempts, config.otp.ttlSeconds, ip],
      );

      if (!testNumber && deps.sms) {
        try {
          await deps.sms.send(phone, otpMessage(code));
        } catch (error) {
          console.error(
            JSON.stringify({ level: 'error', msg: 'sms delivery failed', provider: deps.sms.provider, error: String(error) }),
          );
          throw new AppError('SMS_UNAVAILABLE'); // rolls the challenge back
        }
      }
      return { id, expiresAt: row?.expires_at };
    });

    return c.json({
      challengeId: challenge.id,
      phone,
      expiresAt: toIso(challenge.expiresAt),
      resendAfter: config.otp.resendAfterSeconds,
    });
  });

  // Step 2: check the code, then create the customer on first sign-in and open a session.
  app.post('/otp/verify', async (c) => {
    const { challengeId, code } = await parseBody(c, otpVerifySchema);
    const { otpPepper } = await deps.secrets();
    const ip = clientIp(c);
    const userAgent = c.req.header('user-agent')?.slice(0, 200) ?? null;

    type Outcome =
      | { kind: 'expired' }
      | { kind: 'locked' }
      | { kind: 'wrong'; remaining: number }
      | { kind: 'suspended' }
      | { kind: 'ok'; user: UserRow; sessionId: string; refreshToken: string };

    // Failed attempts must be saved, so the transaction commits and the error is thrown afterwards.
    const outcome = await db.tx<Outcome>(async (q) => {
      const [challenge] = await q.query<{
        phone: string;
        code_hash: string;
        attempts: number;
        max_attempts: number;
        usable: boolean;
      }>(
        `select phone, code_hash, attempts, max_attempts,
                (consumed_at is null and expires_at > now()) as usable
           from nabd.otp_challenges where id = $1 for update`,
        [challengeId],
      );
      if (!challenge || !challenge.usable) return { kind: 'expired' };
      if (challenge.attempts >= challenge.max_attempts) return { kind: 'locked' };

      if (!safeEqual(hmacSha256(otpPepper, `${challengeId}:${code}`), challenge.code_hash)) {
        const attempts = challenge.attempts + 1;
        await q.query('update nabd.otp_challenges set attempts = $2 where id = $1', [challengeId, attempts]);
        const remaining = challenge.max_attempts - attempts;
        return remaining > 0 ? { kind: 'wrong', remaining } : { kind: 'locked' };
      }

      await q.query('update nabd.otp_challenges set consumed_at = now() where id = $1', [challengeId]);
      const [user] = await q.query<UserRow>(
        `insert into nabd.users (phone) values ($1)
         on conflict (phone) do update set updated_at = nabd.users.updated_at
         returning id, phone, full_name, tier, status`,
        [challenge.phone],
      );
      if (!user) throw new Error('user upsert returned nothing');
      if (user.status !== 'active') return { kind: 'suspended' };

      const [session] = await q.query<{ id: string }>(
        `insert into nabd.sessions (user_id, expires_at, user_agent, ip)
         values ($1, now() + make_interval(days => $2), $3, $4) returning id`,
        [user.id, config.sessionTtlDays, userAgent, ip],
      );
      if (!session) throw new Error('session insert returned nothing');
      const refreshToken = await newRefreshToken(q, session.id);
      await q.query(
        `insert into nabd.audit_log (user_id, actor, action, ip, details) values ($1, 'customer', 'session.created', $2, $3)`,
        [user.id, ip, JSON.stringify({ session_id: session.id })],
      );
      return { kind: 'ok', user, sessionId: session.id, refreshToken };
    });

    switch (outcome.kind) {
      case 'expired':
        throw new AppError('OTP_EXPIRED');
      case 'locked':
        throw new AppError('OTP_LOCKED');
      case 'wrong':
        throw new AppError('INVALID_OTP', { remaining: outcome.remaining });
      case 'suspended':
        throw new AppError('ACCOUNT_SUSPENDED');
      case 'ok':
        return c.json({
          tokens: await signTokens(outcome.user.id, outcome.sessionId, outcome.refreshToken),
          user: toUser(outcome.user),
        });
    }
  });

  // Exchanges a refresh token for a new pair. Each refresh token works once; a second use revokes the session.
  app.post('/refresh', async (c) => {
    const { refreshToken } = await parseBody(c, refreshSchema);

    type Outcome = { kind: 'denied' } | { kind: 'ok'; userId: string; sessionId: string; refreshToken: string };
    const outcome = await db.tx<Outcome>(async (q) => {
      const [row] = await q.query<{
        token_id: string;
        used_at: Date | null;
        session_id: string;
        user_id: string;
        session_ok: boolean;
        user_status: string;
      }>(
        `select rt.id as token_id, rt.used_at, s.id as session_id, s.user_id,
                (s.revoked_at is null and s.expires_at > now()) as session_ok, u.status as user_status
           from nabd.refresh_tokens rt
           join nabd.sessions s on s.id = rt.session_id
           join nabd.users u on u.id = s.user_id
          where rt.token_hash = $1
          for update of rt, s`,
        [sha256(refreshToken)],
      );
      if (!row || !row.session_ok || row.user_status !== 'active') return { kind: 'denied' };

      if (row.used_at) {
        await q.query(
          `update nabd.sessions set revoked_at = now(), revoke_reason = 'refresh_token_reuse' where id = $1`,
          [row.session_id],
        );
        await q.query(
          `insert into nabd.audit_log (user_id, actor, action, details) values ($1, 'system', 'session.revoked', $2)`,
          [row.user_id, JSON.stringify({ session_id: row.session_id, reason: 'refresh_token_reuse' })],
        );
        return { kind: 'denied' };
      }

      await q.query('update nabd.refresh_tokens set used_at = now() where id = $1', [row.token_id]);
      await q.query('update nabd.sessions set last_seen_at = now() where id = $1', [row.session_id]);
      const next = await newRefreshToken(q, row.session_id);
      return { kind: 'ok', userId: row.user_id, sessionId: row.session_id, refreshToken: next };
    });

    if (outcome.kind === 'denied') throw new AppError('UNAUTHORIZED');
    return c.json(await signTokens(outcome.userId, outcome.sessionId, outcome.refreshToken));
  });

  app.post('/logout', requireUser(deps), async (c) => {
    await db.query(
      `update nabd.sessions set revoked_at = now(), revoke_reason = 'logout' where id = $1 and revoked_at is null`,
      [c.get('sessionId')],
    );
    return c.body(null, 204);
  });

  return app;
}
