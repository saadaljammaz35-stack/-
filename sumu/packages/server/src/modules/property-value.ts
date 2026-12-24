/** تقييم صف عقار من قاعدة البيانات، مع تهالكه إلى هذه اللحظة. */
import {
  convertMinor,
  type CurrencyCode,
  type PropertyFacts,
  propertyValueMinor,
  type PropertyType,
  WEAR_PPM_PER_DAY,
} from '@sumu/economy';
import type { Selectable } from 'kysely';
import type { DB } from '../db/schema.ts';
import type { DbOrTrx } from '../deps.ts';
import type { PartyRef } from './party.ts';

export type PropertyRow = Selectable<DB['properties']>;

/** الحالة تنقص مع الوقت لما له مالك، والأرض ما تتهالك. */
export function conditionNow(row: PropertyRow, now: Date): number {
  if (row.type === 'land' || row.owner_kind === 'system') return row.condition_ppm;
  const days = Math.max(0, now.getTime() - row.condition_at.getTime()) / 86_400_000;
  return Math.max(200_000, Math.round(row.condition_ppm - days * WEAR_PPM_PER_DAY));
}

export const factsOf = (row: PropertyRow, now: Date): PropertyFacts => ({
  type: row.type as PropertyType,
  districtId: row.district_id,
  area: row.area,
  development: row.development,
  conditionPpm: conditionNow(row, now),
});

export const marketValueOf = (row: PropertyRow, now: Date): bigint =>
  propertyValueMinor(factsOf(row, now), now);

/** ما اندفع على مشاريع بناء شغّالة. يُحسب من الأصول حتى التسليم، وبعده تظهر قيمة المبنى نفسه. */
export async function buildingSpend(
  db: DbOrTrx,
  owner: PartyRef,
  currency: CurrencyCode,
  now: Date,
): Promise<bigint> {
  const rows = await db
    .selectFrom('construction_projects')
    .select(['currency', 'paid_minor'])
    .where('owner_kind', '=', owner.kind)
    .where('owner_id', '=', owner.id)
    .where('status', 'in', ['building', 'payment'])
    .execute();
  return rows.reduce(
    (sum, row) => sum + convertMinor(row.paid_minor, row.currency, currency, now),
    0n,
  );
}
