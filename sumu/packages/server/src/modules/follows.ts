/** علاقات المتابعة والحظر والكتم وعدّاداتها، بملف خفيف تستعمله كل وحدات المجتمع. */
import { type RawBuilder, sql } from 'kysely';
import type { DbOrTrx, Trx } from '../deps.ts';

/** بينهم حظر من أي طرف. */
export const blockedBetween = (me: string, other: RawBuilder<unknown>) => sql<boolean>`exists (
  select 1 from player_blocks pb
   where (pb.blocker_id = ${me} and pb.blocked_id = ${other}) or (pb.blocker_id = ${other} and pb.blocked_id = ${me}))`;

export const mutedBy = (me: string, other: RawBuilder<unknown>) => sql<boolean>`exists (
  select 1 from player_mutes pm where pm.muter_id = ${me} and pm.muted_id = ${other})`;

export const followsTarget = async (
  db: DbOrTrx,
  followerId: string,
  targetId: string,
): Promise<boolean> =>
  (await db
    .selectFrom('follows')
    .select('target_id')
    .where('follower_id', '=', followerId)
    .where('target_id', '=', targetId)
    .executeTakeFirst()) !== undefined;

/** يزيد أو ينقص عداد الطرفين بترتيب ثابت للأقفال. */
export async function countFollow(
  trx: Trx,
  followerId: string,
  target: { readonly kind: 'character' | 'company'; readonly id: string },
  by: 1 | -1,
): Promise<void> {
  const steps = [
    { id: followerId, column: 'following', table: 'characters' },
    {
      id: target.id,
      column: 'followers',
      table: target.kind === 'character' ? 'characters' : 'companies',
    },
  ].sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const { id, column, table } of steps) {
    await sql`update ${sql.table(table)} set ${sql.ref(column)} = greatest(0, ${sql.ref(column)} + ${by}) where id = ${id}`.execute(
      trx,
    );
  }
}

/** يفك متابعات لاعب مع لاعب ثاني بالاتجاهين (عند الحظر). */
export async function dropFollows(trx: Trx, a: string, b: string): Promise<void> {
  const rows = await trx
    .deleteFrom('follows')
    .where((eb) =>
      eb.or([
        eb.and([eb('follower_id', '=', a), eb('target_id', '=', b)]),
        eb.and([eb('follower_id', '=', b), eb('target_id', '=', a)]),
      ]),
    )
    .returning(['follower_id', 'target_id', 'target_kind'])
    .execute();
  for (const row of rows) {
    await countFollow(trx, row.follower_id, { kind: row.target_kind, id: row.target_id }, -1);
  }
}
