import { Errors } from './errors.js';

/**
 * حدّ معدل بسيط في الذاكرة (نافذة ثابتة). مناسب لخادم واحد.
 * عند التوسع لأكثر من خادم: استبدله بـ Redis (موثق في docs/DECISIONS.md).
 */
const buckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): void {
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    if (buckets.size > 50_000) {
      for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
    }
    return;
  }
  b.count++;
  if (b.count > limit) throw Errors.tooMany(Math.ceil((b.resetAt - now) / 1000));
}

export function resetRateLimits(): void {
  buckets.clear();
}
