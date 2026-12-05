/**
 * Small HTTP helpers shared by every Route Handler.
 * - Uniform error envelope: { error: { code, message, details? } } — never a stack trace.
 * - Request body size limit enforced before parsing.
 * - Zod validation → 400 (malformed JSON) / 422 (well-formed but invalid).
 */
import type { z } from 'zod';
import { checkRateLimit, clientKey, type RateLimitRule } from './rate-limit';

export type ApiErrorCode =
  | 'BAD_REQUEST'
  | 'VALIDATION_FAILED'
  | 'NOT_FOUND'
  | 'PAYLOAD_TOO_LARGE'
  | 'RATE_LIMITED'
  | 'UNAUTHORIZED'
  | 'CONTROL_READ_ONLY'
  | 'UNPROCESSABLE'
  | 'INTERNAL_ERROR'
  | 'UPSTREAM_UNAVAILABLE';

const STATUS: Record<ApiErrorCode, number> = {
  BAD_REQUEST: 400,
  VALIDATION_FAILED: 422,
  NOT_FOUND: 404,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  UNAUTHORIZED: 401,
  CONTROL_READ_ONLY: 403,
  UNPROCESSABLE: 422,
  INTERNAL_ERROR: 500,
  UPSTREAM_UNAVAILABLE: 503,
};

export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
    readonly details?: unknown,
    readonly headers?: Record<string, string>,
  ) {
    super(message);
  }
}

const BASE_HEADERS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

export function json(data: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return Response.json(data, { status: init.status ?? 200, headers: { ...BASE_HEADERS, ...init.headers } });
}

export function errorResponse(err: unknown): Response {
  if (err instanceof ApiError) {
    return json({ error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) } }, { status: STATUS[err.code], headers: err.headers });
  }
  // Log server-side only; the client never sees internals.
  console.error('[zill] unhandled API error', err instanceof Error ? `${err.name}: ${err.message}` : err);
  return json({ error: { code: 'INTERNAL_ERROR', message: 'Internal error' } }, { status: 500 });
}

export const MAX_BODY_BYTES = 32 * 1024;

export async function readJsonBody(req: Request, maxBytes: number = MAX_BODY_BYTES): Promise<unknown> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > maxBytes) throw new ApiError('PAYLOAD_TOO_LARGE', `Body exceeds ${maxBytes} bytes`);
  const text = await req.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new ApiError('PAYLOAD_TOO_LARGE', `Body exceeds ${maxBytes} bytes`);
  if (!text.trim()) throw new ApiError('BAD_REQUEST', 'Empty request body');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiError('BAD_REQUEST', 'Malformed JSON');
  }
}

export function validate<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const r = schema.safeParse(value);
  if (!r.success) {
    throw new ApiError(
      'VALIDATION_FAILED',
      'Request validation failed',
      r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return r.data;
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
