/**
 * In-memory sliding-window rate limiter (per process). Suitable for a single-node
 * deployment; a multi-instance deployment needs a shared store (documented).
 */
export interface RateLimitRule {
  name: string;
  limit: number;
  windowMs: number;
}

export const RATE_LIMITS = {
  routes: { name: 'routes', limit: 40, windowMs: 60_000 },
  shadows: { name: 'shadows', limit: 60, windowMs: 60_000 },
  read: { name: 'read', limit: 240, windowMs: 60_000 },
  weather: { name: 'weather', limit: 30, windowMs: 60_000 },
  control: { name: 'control', limit: 60, windowMs: 60_000 },
  research: { name: 'research', limit: 6, windowMs: 60_000 },
} as const satisfies Record<string, RateLimitRule>;

const g = globalThis as unknown as { __zillRate?: Map<string, number[]> };
const hits: Map<string, number[]> = (g.__zillRate ??= new Map());

export function clientKey(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for');
  const ip = fwd?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'local';
  return ip.slice(0, 64);
}

export function checkRateLimit(key: string, rule: RateLimitRule, now: number = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
  if (process.env.ZILL_DISABLE_RATE_LIMIT === 'true') return { allowed: true, retryAfterSeconds: 0 };
  const from = now - rule.windowMs;
  const list = (hits.get(key) ?? []).filter((t) => t > from);
  if (list.length >= rule.limit) {
    hits.set(key, list);
    const oldest = list[0] ?? now;
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((oldest + rule.windowMs - now) / 1000)) };
  }
  list.push(now);
  hits.set(key, list);
  if (hits.size > 10_000) {
    for (const [k, v] of hits) if ((v[v.length - 1] ?? 0) < from) hits.delete(k);
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

export function resetRateLimits(): void {
  hits.clear();
}
