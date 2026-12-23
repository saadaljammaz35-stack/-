import type { NotificationDto, PlayerEventDto } from '@sumu/contracts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps } from '../deps.ts';
import { AppError } from '../errors.ts';
import { emit } from './events.ts';
import type { PlayerActor } from './players.ts';

async function unreadCount(db: DbOrTrx, characterId: string): Promise<number> {
  const { count } = await db
    .selectFrom('notifications')
    .select((eb) => eb.fn.countAll<bigint>().as('count'))
    .where('character_id', '=', characterId)
    .where('read_at', 'is', null)
    .executeTakeFirstOrThrow();
  return Number(count);
}

export async function listNotifications(
  deps: Deps,
  actor: PlayerActor,
  { cursor, limit }: { cursor?: string | undefined; limit: number },
): Promise<{ items: NotificationDto[]; nextCursor: string | null; unread: number }> {
  if (cursor !== undefined && !/^[0-9a-f-]{36}$/.test(cursor))
    throw new AppError('VALIDATION', { field: 'cursor' });
  let query = deps.db
    .selectFrom('notifications')
    .selectAll()
    .where('character_id', '=', actor.characterId);
  if (cursor !== undefined) query = query.where('id', '<', cursor);
  const rows = await query
    .orderBy('id', 'desc')
    .limit(limit + 1)
    .execute();
  const page = rows.slice(0, limit);
  return {
    items: page.map((row) => ({
      id: row.id,
      kind: row.kind,
      subject: row.subject,
      amountMinor: row.amount_minor?.toString() ?? null,
      currency: row.currency,
      link: row.link as NotificationDto['link'],
      readAt: row.read_at?.toISOString() ?? null,
      createdAt: row.created_at.toISOString(),
    })),
    nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
    unread: await unreadCount(deps.db, actor.characterId),
  };
}

export async function markRead(
  deps: Deps,
  actor: PlayerActor,
  ids: readonly string[] | undefined,
): Promise<number> {
  return transact(deps, async (trx) => {
    let query = trx
      .updateTable('notifications')
      .set({ read_at: deps.clock.now() })
      .where('character_id', '=', actor.characterId)
      .where('read_at', 'is', null);
    if (ids !== undefined)
      query = query.where('id', 'in', ids.length === 0 ? [actor.characterId] : [...ids]);
    const { numUpdatedRows } = await query.executeTakeFirst();
    if (numUpdatedRows > 0n) {
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['notification'] },
      ]);
    }
    return unreadCount(trx, actor.characterId);
  });
}

const MAX_REPLAY = 200;

/** يسترجع ما فات بعد آخر رقم معروف. فجوة كبيرة أو قديمة = العميل يطلب لقطة جديدة. */
export async function eventsAfter(
  deps: Deps,
  actor: PlayerActor,
  after: number,
): Promise<{ events: PlayerEventDto[]; lastSeq: number; resync: boolean }> {
  const { event_seq: last } = await deps.db
    .selectFrom('characters')
    .select('event_seq')
    .where('id', '=', actor.characterId)
    .executeTakeFirstOrThrow();
  const lastSeq = Number(last);
  if (after === lastSeq) return { events: [], lastSeq, resync: false };
  if (after > lastSeq || lastSeq - after > MAX_REPLAY) return { events: [], lastSeq, resync: true };
  const rows = await deps.db
    .selectFrom('player_events')
    .select(['seq', 'type', 'created_at'])
    .where('character_id', '=', actor.characterId)
    .where('seq', '>', BigInt(after))
    .orderBy('seq')
    .execute();
  // الأحداث القديمة تُحذف دورياً. إن نقص أولها فاللقطة أصدق من بقية ناقصة.
  if (rows.length !== lastSeq - after) return { events: [], lastSeq, resync: true };
  return {
    events: rows.map((row) => ({
      seq: Number(row.seq),
      type: row.type,
      at: row.created_at.toISOString(),
    })),
    lastSeq,
    resync: false,
  };
}
