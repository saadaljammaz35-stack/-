import { ensureReferenceData } from './db/reference-data.ts';
import type { Deps } from './deps.ts';
import { loadNoiseKey } from './util/noise-key.ts';

/** ما يلزم أي عملية قبل أول طلب: مفتاح الأسعار أولاً، فالأسواق تفتح بأسعار محسوبة به. */
export async function prepare(deps: Deps): Promise<void> {
  await loadNoiseKey(deps);
  await ensureReferenceData(deps);
}
