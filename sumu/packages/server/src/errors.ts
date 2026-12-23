import { ERRORS, type ErrorCode } from '@sumu/contracts';

/** رفض مفهوم للاعب. أي خطأ من نوع آخر خلل يُسجَّل ولا تُكشف تفاصيله. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(code: ErrorCode, details: Readonly<Record<string, unknown>> = {}) {
    super(code);
    this.name = 'AppError';
    this.code = code;
    this.details = details;
  }

  get status(): number {
    return ERRORS[this.code].status;
  }
}

/** افتراض برمجي انكسر. يوقف المعاملة ويظهر في السجلات. */
export function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`invariant: ${message}`);
}

export function found<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new AppError('NOT_FOUND');
  return value;
}
