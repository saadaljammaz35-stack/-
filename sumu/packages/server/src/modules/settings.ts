import { SETTINGS, type SettingKey, type SettingValue } from '@sumu/economy';
import type { DbOrTrx } from '../deps.ts';

export interface EffectiveSetting<K extends SettingKey> {
  readonly value: SettingValue<K>;
  readonly version: number;
}

/** الإصدار الساري من الإعداد عند لحظة معينة. إصدار أحدث يلغي ما جُدول قبله. */
export async function setting<K extends SettingKey>(
  db: DbOrTrx,
  key: K,
  at: Date,
): Promise<EffectiveSetting<K>> {
  const row = await db
    .selectFrom('economy_settings')
    .select(['value', 'version'])
    .where('key', '=', key)
    .where('effective_from', '<=', at)
    .orderBy('version', 'desc')
    .limit(1)
    .executeTakeFirst();
  return row === undefined
    ? { value: SETTINGS[key].value as SettingValue<K>, version: 0 }
    : { value: row.value as SettingValue<K>, version: row.version };
}
