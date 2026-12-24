/** مفتاح الأسعار: عشوائي لكل قاعدة ومحفوظ فيها، فالكود المنشور ما يكفي لحساب سعر قادم. */
import { createHmac } from 'node:crypto';
import { keyNoise } from '@sumu/economy';
import type { Deps } from '../deps.ts';
import { toHex } from './crypto.ts';

const KEY = 'noise_key';
/** نفس اليوم والساعة ينقرآن آلاف المرات، فتكفي ذاكرة صغيرة عن إعادة حسابهما. */
const CACHED = 60_000;

export async function loadNoiseKey(deps: Deps): Promise<void> {
  await deps.db
    .insertInto('server_state')
    .values({ key: KEY, value: toHex(deps.random.bytes(32)), created_at: deps.clock.now() })
    .onConflict((oc) => oc.column('key').doNothing())
    .execute();
  const { value } = await deps.db
    .selectFrom('server_state')
    .select('value')
    .where('key', '=', KEY)
    .executeTakeFirstOrThrow();
  const known = new Map<string, number>();
  keyNoise((text) => {
    const cached = known.get(text);
    if (cached !== undefined) return cached;
    const unit = createHmac('sha256', value).update(text).digest().readUInt32BE(0) / 0xffffffff;
    if (known.size >= CACHED) known.clear();
    known.set(text, unit);
    return unit;
  });
}
