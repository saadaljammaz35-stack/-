import type { AdminMeDto } from '@sumu/contracts';
import { ApiError, createClient } from '@sumu/contracts';
import { useSyncExternalStore } from 'react';

/** الرمز يعيش في تبويب المتصفح فقط، ويروح بإغلاقه. */
const TOKEN = 'sumu.admin.token';
const listeners = new Set<() => void>();
let token = sessionStorage.getItem(TOKEN);

export const auth = {
  set(value: string | null) {
    token = value;
    if (value === null) sessionStorage.removeItem(TOKEN);
    else sessionStorage.setItem(TOKEN, value);
    for (const listener of listeners) listener();
  },
};

export function useToken(): string | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => token,
  );
}

export const api = createClient({
  fetch: (request) => fetch(request),
  baseUrl: () => location.origin,
  token: () => token,
  onUnauthenticated: () => auth.set(null),
});

export function messageOf(error: unknown): string {
  if (error instanceof ApiError) {
    const field = error.details['field'];
    return typeof field === 'string' ? `${error.message} (${field})` : error.message;
  }
  return 'ما قدرنا نوصل للخادم. تأكد أنه شغّال وجرّب مرة ثانية.';
}

export const can = (me: AdminMeDto, permission: string) => me.permissions.includes(permission);
