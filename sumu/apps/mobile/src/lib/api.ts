import { ApiError, createClient, ERRORS, NetworkError } from '@sumu/contracts';
import { lost, reached } from './connection.ts';
import { server } from './server.ts';
import { createStore } from './store.ts';

/** الرمز في الذاكرة أثناء التشغيل، ونسخته الدائمة في مخزن المفاتيح (session.ts). */
export const token = createStore<string | null>(null);

let onEnded: ((reason: 'expired' | 'suspended') => void) | null = null;
export function whenSessionEnds(handler: (reason: 'expired' | 'suspended') => void): void {
  onEnded = handler;
}

export const api = createClient({
  fetch: async (request) => {
    const response = await fetch(request);
    reached();
    return response;
  },
  onUnreachable: lost,
  baseUrl: server.get,
  token: token.get,
  timeoutMs: 12_000,
  onUnauthenticated: () => onEnded?.('expired'),
  onSuspended: () => onEnded?.('suspended'),
});

/** عبارة مفهومة للاعب. بلا أي تفصيل تقني. */
export function messageOf(error: unknown): string {
  if (error instanceof ApiError) {
    // الوحدة الموقفة: نص الإدارة يقول للاعب وش صاير بالضبط.
    const note = error.code === 'MODULE_PAUSED' ? error.details['note'] : undefined;
    return typeof note === 'string' && note !== '' ? note : error.message;
  }
  if (error instanceof NetworkError) {
    return 'ما وصلنا للخادم. تأكد من اتصالك وجرّب مرة ثانية';
  }
  return ERRORS.INTERNAL.ar;
}

export function isOffline(error: unknown): boolean {
  return error instanceof NetworkError;
}

export function hasCode(error: unknown, ...codes: (keyof typeof ERRORS)[]): error is ApiError {
  return error instanceof ApiError && codes.includes(error.code);
}
