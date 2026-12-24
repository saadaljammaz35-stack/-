/** وين اللاعب الحين: في مدينته، أو بالطريق. تقييد السفر يمس الحضور فقط، والخدمات الرقمية تكمل. */
import { CITIES, isCityId } from '@sumu/economy';
import type { DbOrTrx } from '../deps.ts';
import { AppError } from '../errors.ts';

export const onTheRoad = (db: DbOrTrx, characterId: string, now: Date) =>
  db
    .selectFrom('trips')
    .selectAll()
    .where('character_id', '=', characterId)
    .where('status', '=', 'booked')
    .where('departs_at', '<=', now)
    .where('arrives_at', '>', now)
    .executeTakeFirst();

/** يتأكد من الحضور في مدينة بعينها، أو من الوصول فقط إن لم تُحدد مدينة. */
export async function requirePresence(
  db: DbOrTrx,
  characterId: string,
  now: Date,
  cityId?: string,
): Promise<void> {
  const trip = await onTheRoad(db, characterId, now);
  if (trip !== undefined) {
    throw new AppError('IN_FLIGHT', { arrivesAt: trip.arrives_at.toISOString() });
  }
  if (cityId === undefined) return;
  const row = await db
    .selectFrom('characters')
    .select('city_id')
    .where('id', '=', characterId)
    .executeTakeFirstOrThrow();
  if (row.city_id !== cityId) throw new AppError('WRONG_CITY', { cityId });
}

export const activeRestriction = (
  db: DbOrTrx,
  characterId: string,
  kind: 'travel' | 'trade',
  now: Date,
) =>
  db
    .selectFrom('restrictions')
    .selectAll()
    .where('character_id', '=', characterId)
    .where('kind', 'in', [kind, 'custody'])
    .where('lifted_at', 'is', null)
    .where('starts_at', '<=', now)
    .where('ends_at', '>', now)
    .orderBy('ends_at', 'desc')
    .limit(1)
    .executeTakeFirst();

export const openTrips = (db: DbOrTrx, characterId: string) =>
  db
    .selectFrom('trips')
    .selectAll()
    .where('character_id', '=', characterId)
    .where('status', '=', 'booked')
    .orderBy('arrives_at')
    .execute();

/** أقرب رحلة مفتوحة للعد التنازلي في الرئيسية. */
export async function nextTrip(db: DbOrTrx, characterId: string) {
  const [row] = await openTrips(db, characterId);
  return row === undefined
    ? null
    : {
        id: row.id,
        to: isCityId(row.to_city) ? CITIES[row.to_city].name : row.to_city,
        mode: row.mode,
        departsAt: row.departs_at.toISOString(),
        arrivesAt: row.arrives_at.toISOString(),
      };
}
