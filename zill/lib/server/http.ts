/**
 * Small HTTP helpers for the server Route Handlers.
 * - Uniform error envelope: { error: { code, message, details? } } — never a stack trace.
 * - Request body size limit enforced before parsing.
 * - Zod validation → 400 (malformed JSON) / 422 (well-formed but invalid).
 * Errors and validation live in `lib/core/errors.ts` so the on-device API shares them.
 */
import { ApiError, ERROR_STATUS, MAX_BODY_BYTES, errorEnvelope, parseJsonBody } from '@/lib/core/errors';
import { checkRateLimit, clientKey, type RateLimitRule } from './rate-limit';

export { ApiError, MAX_BODY_BYTES, validate, type ApiErrorCode } from '@/lib/core/errors';

const BASE_HEADERS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

export function json(data: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return Response.json(data, { status: init.status ?? 200, headers: { ...BASE_HEADERS, ...init.headers } });
}

export function errorResponse(err: unknown): Response {
  if (err instanceof ApiError) return json(errorEnvelope(err), { status: ERROR_STATUS[err.code], headers: err.headers });
  // Log server-side only; the client never sees internals.
  console.error('[zill] unhandled API error', err instanceof Error ? `${err.name}: ${err.message}` : err);
  return json({ error: { code: 'INTERNAL_ERROR', message: 'Internal error' } }, { status: 500 });
}

export async function readJsonBody(req: Request, maxBytes: number = MAX_BODY_BYTES): Promise<unknown> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > maxBytes) throw new ApiError('PAYLOAD_TOO_LARGE', `Body exceeds ${maxBytes} bytes`);
  return parseJsonBody(await req.text(), maxBytes);
}

export function queryObject(req: Request): Record<string, string> {
  return Object.fromEntries(new URL(req.url).searchParams.entries());
}

export function enforceRateLimit(req: Request, rule: RateLimitRule): void {
  const r = checkRateLimit(`${rule.name}:${clientKey(req)}`, rule);
  if (!r.allowed) throw new ApiError('RATE_LIMITED', 'Too many requests', undefined, { 'retry-after': String(r.retryAfterSeconds) });
}

/** Wrap a handler with uniform error handling. */
export function handler<A extends unknown[]>(fn: (...args: A) => Promise<Response>): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    try {
      return await fn(...args);
    } catch (e) {
      return errorResponse(e);
    }
  };
}
