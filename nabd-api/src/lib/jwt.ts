import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Minimal HS256 access tokens. Only what NABD needs, so every check is visible here:
 * fixed algorithm (no `alg` negotiation), issuer, audience, type and expiry.
 */

const ISSUER = 'nabd-api';
const AUDIENCE = 'nabd-app';
const HEADER = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');

export interface AccessClaims {
  /** User id. */
  sub: string;
  /** Session id: revoking the session invalidates the token at once. */
  sid: string;
}

function sign(input: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(input).digest();
}

export function signAccessToken(claims: AccessClaims, secret: string, ttlSeconds: number, nowMs: number): string {
  const iat = Math.floor(nowMs / 1000);
  const payload = Buffer.from(
    JSON.stringify({ ...claims, iss: ISSUER, aud: AUDIENCE, typ: 'access', iat, exp: iat + ttlSeconds }),
  ).toString('base64url');
  const body = `${HEADER}.${payload}`;
  return `${body}.${sign(body, secret).toString('base64url')}`;
}

export function verifyAccessToken(token: string, secret: string, nowMs: number): AccessClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts as [string, string, string];
  if (header !== HEADER) return null;

  const expected = sign(`${header}.${payload}`, secret);
  let given: Buffer;
  try {
    given = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  let claims: Record<string, unknown>;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (claims.iss !== ISSUER || claims.aud !== AUDIENCE || claims.typ !== 'access') return null;
  if (typeof claims.exp !== 'number' || claims.exp * 1000 <= nowMs) return null;
  if (typeof claims.sub !== 'string' || typeof claims.sid !== 'string') return null;
  return { sub: claims.sub, sid: claims.sid };
}
