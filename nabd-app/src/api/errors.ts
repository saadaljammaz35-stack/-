export type ApiErrorCode =
  | 'INSUFFICIENT_FUNDS'
  | 'LIMIT_EXCEEDED'
  | 'INVALID_OTP'
  | 'OTP_EXPIRED'
  | 'OTP_LOCKED'
  | 'RATE_LIMITED'
  | 'UNAUTHORIZED'
  | 'NOT_FOUND'
  | 'VALIDATION'
  | 'DUPLICATE_BENEFICIARY'
  | 'CARD_FROZEN'
  | 'ACCOUNT_FROZEN'
  | 'ACCOUNT_SUSPENDED'
  | 'IDEMPOTENCY_CONFLICT'
  | 'SMS_UNAVAILABLE'
  | 'NETWORK'
  | 'UNKNOWN';

const KNOWN: ReadonlySet<string> = new Set<ApiErrorCode>([
  'INSUFFICIENT_FUNDS',
  'LIMIT_EXCEEDED',
  'INVALID_OTP',
  'OTP_EXPIRED',
  'OTP_LOCKED',
  'RATE_LIMITED',
  'UNAUTHORIZED',
  'NOT_FOUND',
  'VALIDATION',
  'DUPLICATE_BENEFICIARY',
  'CARD_FROZEN',
  'ACCOUNT_FROZEN',
  'ACCOUNT_SUSPENDED',
  'IDEMPOTENCY_CONFLICT',
  'SMS_UNAVAILABLE',
  'NETWORK',
  'UNKNOWN',
]);

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: ApiErrorCode, status: number, message?: string, details?: Record<string, unknown>) {
    super(message ?? code);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }

  /** Safe to retry automatically: the request may not have reached the server. */
  get isTransient(): boolean {
    return this.code === 'NETWORK' || this.status >= 500;
  }
}

export function toErrorCode(value: unknown): ApiErrorCode {
  return typeof value === 'string' && KNOWN.has(value) ? (value as ApiErrorCode) : 'UNKNOWN';
}

export function errorCodeOf(error: unknown): ApiErrorCode {
  return error instanceof ApiError ? error.code : 'UNKNOWN';
}
