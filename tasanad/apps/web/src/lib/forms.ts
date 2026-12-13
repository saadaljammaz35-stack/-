'use client';

import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { ApiError } from './api';

/** يوزع أخطاء التحقق القادمة من الخادم على حقول النموذج، ويرجع رسالة عامة إن وُجدت. */
export function applyServerErrors<T extends FieldValues>(e: unknown, setError: UseFormSetError<T>, locale: 'ar' | 'en', fields: readonly string[]): string | null {
  if (!(e instanceof ApiError)) return locale === 'ar' ? 'صار خطأ غير متوقع' : 'Unexpected error';
  if (e.code === 'VALIDATION_FAILED' && Array.isArray(e.details)) {
    let matched = false;
    for (const d of e.details as { path?: string; message?: string }[]) {
      const root = (d.path ?? '').split('.')[0] ?? '';
      if (fields.includes(root)) {
        setError(root as Path<T>, { type: 'server', message: locale === 'ar' ? 'القيمة غير صحيحة' : d.message ?? 'Invalid value' });
        matched = true;
      }
    }
    if (matched) return null;
  }
  return e.text(locale);
}
