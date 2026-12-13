/**
 * أخطاء التطبيق الموحدة: كود ثابت + رسالة عربية (نجدية مهذبة) + إنجليزية.
 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly messageAr: string,
    public readonly messageEn: string,
    public readonly details?: unknown,
  ) {
    super(`${code}: ${messageEn}`);
    this.name = 'AppError';
  }
}

export const Errors = {
  validation: (details: unknown) =>
    new AppError(400, 'VALIDATION_FAILED', 'فيه بيانات ناقصة أو غير صحيحة، راجعها وحاول مرة ثانية', 'Some fields are missing or invalid', details),
  unauthenticated: () => new AppError(401, 'UNAUTHENTICATED', 'سجّل دخولك أول', 'Please sign in first'),
  forbidden: (perm?: string) =>
    new AppError(403, 'FORBIDDEN', 'ما عندك صلاحية لهذي العملية', 'You do not have permission for this action', perm ? { permission: perm } : undefined),
  notFound: (what = 'resource') => new AppError(404, 'NOT_FOUND', 'ما لقينا اللي تدور عليه', `Not found: ${what}`),
  conflict: (code: string, ar: string, en: string, details?: unknown) => new AppError(409, code, ar, en, details),
  tooMany: (retryAfterSec: number) =>
    new AppError(429, 'RATE_LIMITED', `محاولات كثيرة، جرّب بعد ${retryAfterSec} ثانية`, `Too many attempts, retry in ${retryAfterSec}s`, { retryAfterSec }),
  badRequest: (code: string, ar: string, en: string, details?: unknown) => new AppError(400, code, ar, en, details),
  tenantInactive: (status: string) =>
    new AppError(403, 'TENANT_NOT_ACTIVE', 'الخدمة غير مفعلة لهذي المنشأة حاليًا', 'Services are not active for this business', { status }),
};
