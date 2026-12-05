/**
 * Platform-neutral API errors and validation, shared by the server Route Handlers and the
 * on-device API of the iOS build. No Node-only APIs here.
 */
import type { z } from 'zod';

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

export const ERROR_STATUS: Record<ApiErrorCode, number> = {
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

/** The JSON error envelope: { error: { code, message, details? } } — never a stack trace. */
export function errorEnvelope(err: ApiError): { error: { code: ApiErrorCode; message: string; details?: unknown } } {
  return { error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) } };
}

export const MAX_BODY_BYTES = 32 * 1024;

/** Parse a JSON request body with the size limit (400 malformed / empty, 413 too large). */
export function parseJsonBody(text: string, maxBytes: number = MAX_BODY_BYTES): unknown {
  if (new TextEncoder().encode(text).length > maxBytes) throw new ApiError('PAYLOAD_TOO_LARGE', `Body exceeds ${maxBytes} bytes`);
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

/** RFC 4122 v4 id; uses crypto.randomUUID where available (Node, secure browser contexts). */
export function newId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  c.getRandomValues(b);
  b[6] = ((b[6] as number) & 0x0f) | 0x40;
  b[8] = ((b[8] as number) & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
