/** ما تحتاجه الرئيسية من الفعاليات، بملف خفيف ما يجر وراه بقية الوحدات. */
import type { HomeDto } from '@sumu/contracts';
import { contestRoundTimes } from '@sumu/economy';
import type { Selectable } from 'kysely';
import type { DB } from '../db/schema.ts';
import type { DbOrTrx } from '../deps.ts';

export type ContestRow = Selectable<DB['contests']>;

/** آخر وقت للتسجيل. */
export const closesAt = (row: ContestRow): Date =>
  contestRoundTimes(row.starts_at, row.plan, row.plan.lateRounds - 1).closesAt;

/** أقرب فعالية للرئيسية: شغّالة الحين، أو تبدأ خلال يوم. */
export async function nextContest(
  db: DbOrTrx,
  actor: { readonly worldId: string; readonly characterId: string },
  now: Date,
): Promise<HomeDto['contest']> {
  const row = await db
    .selectFrom('contests')
    .selectAll()
    .where('world_id', '=', actor.worldId)
    .where('cycle', '<>', 'practice')
    .where('status', '=', 'open')
    .where('opens_at', '<=', now)
    .where('ends_at', '>', now)
    .where('starts_at', '<', new Date(now.getTime() + 86_400_000))
    .orderBy('starts_at')
    .limit(1)
    .executeTakeFirst();
  if (row === undefined) return null;
  const joined = await entryOf(db, row.id, actor.characterId);
  // الباب تقفل وما سجّل: ما نعرض له شي ما يقدر يدخله.
  if (joined === undefined && now >= closesAt(row)) return null;
  return {
    id: row.id,
    name: row.name,
    startsAt: row.starts_at.toISOString(),
    closesAt: closesAt(row).toISOString(),
    endsAt: row.ends_at.toISOString(),
    poolMinor: row.pool_minor.toString(),
    currency: 'SAR',
    joined: joined !== undefined,
  };
}

export const entryOf = (db: DbOrTrx, contestId: string, characterId: string) =>
  db
    .selectFrom('contest_entries')
    .selectAll()
    .where('contest_id', '=', contestId)
    .where('character_id', '=', characterId)
    .executeTakeFirst();
