'use client';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { apiTransport } from '@/lib/client/api-transport';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await apiTransport(url, { ...init, headers: { accept: 'application/json', ...(init?.body ? { 'content-type': 'application/json' } : {}), ...init?.headers } });
  const body = (await res.json().catch(() => null)) as (T & { error?: { code: string; message: string } }) | null;
  if (!res.ok) throw new HttpError(res.status, body?.error?.code ?? 'HTTP_ERROR', body?.error?.message ?? res.statusText);
  return body as T;
}

const cache = new Map<string, { at: number; data: unknown }>();

const noopSubscribe = () => () => undefined;

/** false while React hydrates server HTML, true for client-only renders. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
}

/**
 * A browser-only value (clock, sessionStorage…) read once per mount. The server render and the
 * hydration pass see `null`, so markup always matches; the client re-renders with the value.
 */
export function useMountSnapshot<T>(read: () => T): T | null {
  const [store] = useState(() => {
    let cell: { v: T } | null = null;
    return { get: () => (cell ??= { v: read() }).v };
  });
  return useSyncExternalStore(noopSubscribe, store.get, () => null);
}

type Result<T> = { url: string; data: T | null; error: HttpError | Error | null };

/** Minimal GET hook with an in-memory cache (stale-while-revalidate, ttl) — no extra dependency. */
export function useFetch<T>(url: string | null, ttlMs = 60_000) {
  const hydrated = useHydrated();
  const [result, setResult] = useState<Result<T> | null>(null);
  const [reloading, setReloading] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!url) return;
    const hit = cache.get(url);
    if (hit && Date.now() - hit.at < ttlMs) return;
    let alive = true;
    apiFetch<T>(url)
      .then((d) => {
        cache.set(url, { at: Date.now(), data: d });
        if (alive) setResult({ url, data: d, error: null });
      })
      .catch((e: unknown) => {
        if (alive) setResult({ url, data: null, error: e instanceof Error ? e : new Error(String(e)) });
      })
      .finally(() => {
        if (alive) setReloading(false);
      });
    return () => {
      alive = false;
    };
  }, [url, ttlMs, nonce]);

  // Never read the cache while hydrating: the server rendered without it.
  const cached = hydrated && url ? (cache.get(url)?.data as T | undefined) : undefined;
  const own = url && result?.url === url ? result : null;
  const data = url ? (cached ?? own?.data ?? null) : null;
  const error = own?.error ?? null;
  const loading = !!url && (reloading || (!own && cached === undefined));

  const reload = useCallback(() => {
    if (!url) return;
    cache.delete(url);
    setReloading(true);
    setNonce((n) => n + 1);
  }, [url]);
  return { data, error, loading, reload };
}

export function invalidate(prefix: string): void {
  for (const k of cache.keys()) if (k.startsWith(prefix)) cache.delete(k);
}
