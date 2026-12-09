/** Stable error codes. The app translates each one; never rename a code once shipped. */
export const ERROR_STATUS = {
  VALIDATION: 400,
  INVALID_OTP: 400,
  OTP_EXPIRED: 400,
  UNAUTHORIZED: 401,
  ACCOUNT_SUSPENDED: 403,
  NOT_FOUND: 404,
  DUPLICATE_BENEFICIARY: 409,
  IDEMPOTENCY_CONFLICT: 409,
  INSUFFICIENT_FUNDS: 422,
  LIMIT_EXCEEDED: 422,
  ACCOUNT_FROZEN: 422,
  OTP_LOCKED: 429,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  SMS_UNAVAILABLE: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, details?: Record<string, unknown>) {
    super(code);
    this.name = 'AppError';
    this.code = code;
    this.details = details;
  }

  get status(): number {
    return ERROR_STATUS[this.code];
  }
}

interface PgErrorShape {
  code?: string;
  message?: string;
  constraint?: string;
}

/** Maps the codes raised by the SQL functions and the constraints that guard money to AppErrors. */
export function fromDbError(error: unknown): AppError | null {
  if (typeof error !== 'object' || error === null) return null;
  const { code, message, constraint } = error as PgErrorShape;
  if (code === 'P0001' && message && message in ERROR_STATUS) {
    return new AppError(message as ErrorCode);
  }
  if (code === '23514' && constraint === 'customer_no_overdraft') return new AppError('INSUFFICIENT_FUNDS');
  if (code === '23505' && constraint === 'beneficiaries_unique_iban') return new AppError('DUPLICATE_BENEFICIARY');
  if (code === '23505' && constraint === 'transfers_user_id_idempotency_key_key') {
    return new AppError('IDEMPOTENCY_CONFLICT');
  }
  return null;
}
