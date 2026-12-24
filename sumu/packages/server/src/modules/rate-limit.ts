import type { Deps } from '../deps.ts';
import { AppError } from '../errors.ts';
import { sha256Bytes, toHex } from '../util/crypto.ts';

/** سقف لكل نافذة زمنية ثابتة. العدّ يُعتمد وحده، فلا يلغيه فشل الطلب نفسه. */
export const LIMITS = {
  'register.ip': { max: 10, windowSec: 3_600 },
  'login.ip': { max: 60, windowSec: 900 },
  'login.user': { max: 10, windowSec: 900 },
  'recover.user': { max: 5, windowSec: 3_600 },
  'demo.ip': { max: 20, windowSec: 3_600 },
  'search.player': { max: 60, windowSec: 60 },
  'quote.player': { max: 60, windowSec: 60 },
  'fx.quote': { max: 60, windowSec: 60 },
  'stocks.order': { max: 60, windowSec: 60 },
  'report.player': { max: 20, windowSec: 86_400 },
  'post.player': { max: 40, windowSec: 3_600 },
  'media.player': { max: 80, windowSec: 3_600 },
  'message.player': { max: 40, windowSec: 60 },
  'group.player': { max: 10, windowSec: 3_600 },
  'social.tap': { max: 120, windowSec: 60 },
  'admin.login': { max: 10, windowSec: 900 },
} as const;

export async function limit(deps: Deps, name: keyof typeof LIMITS, subject: string): Promise<void> {
  const { max, windowSec } = LIMITS[name];
  const now = deps.clock.now().getTime();
  const windowStart = new Date(Math.floor(now / (windowSec * 1000)) * windowSec * 1000);
  // عناوين الشبكة وأسماء الدخول لا تُخزَّن نصاً.
  const bucket = `${name}:${toHex(sha256Bytes(subject)).slice(0, 32)}`;
  const { hits } = await deps.db
    .insertInto('rate_limits')
    .values({ bucket, window_start: windowStart, hits: 1 })
    .onConflict((oc) =>
      oc
        .columns(['bucket', 'window_start'])
        .doUpdateSet((eb) => ({ hits: eb('rate_limits.hits', '+', 1) })),
    )
    .returning('hits')
    .executeTakeFirstOrThrow();
  if (hits > max * deps.config.rateLimitFactor) {
    throw new AppError('RATE_LIMITED', {
      retryAfterSeconds: Math.ceil((windowStart.getTime() + windowSec * 1000 - now) / 1000),
    });
  }
}
