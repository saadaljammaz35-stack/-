/** ملاحظات اللاعب الخاصة (القسم 6). ما تظهر لأحد غيره، ولا للإدارة، وتنحذف نهائياً مع حذفها. */
import { MAX_NOTES, type NoteDto } from '@sumu/contracts';
import type { Selectable } from 'kysely';
import { lockFor } from '../db/lock.ts';
import type { DB } from '../db/schema.ts';
import { transact } from '../db/tx.ts';
import type { Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { once } from './idempotency.ts';
import type { PlayerActor } from './players.ts';

const noteDto = (row: Selectable<DB['notes']>): NoteDto => ({
  id: row.id,
  body: row.body,
  pinned: row.pinned,
  updatedAt: row.updated_at.toISOString(),
});

export async function notes(deps: Deps, actor: PlayerActor) {
  const rows = await deps.db
    .selectFrom('notes')
    .selectAll()
    .where('character_id', '=', actor.characterId)
    .orderBy('pinned', 'desc')
    .orderBy('updated_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  return { items: rows.map(noteDto), max: MAX_NOTES };
}

export async function addNote(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: { body: string; pinned: boolean },
): Promise<NoteDto> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'note.add',
      key,
      request: input,
    },
    async (trx) => {
      await lockFor(trx, 'notes', actor.characterId);
      const { count } = await trx
        .selectFrom('notes')
        .select((eb) => eb.fn.countAll<bigint>().as('count'))
        .where('character_id', '=', actor.characterId)
        .executeTakeFirstOrThrow();
      if (Number(count) >= MAX_NOTES) throw new AppError('LIMIT_REACHED', { max: MAX_NOTES });
      const now = deps.clock.now();
      const noteId = newId(deps);
      await trx
        .insertInto('notes')
        .values({
          id: noteId,
          world_id: actor.worldId,
          character_id: actor.characterId,
          body: input.body,
          pinned: input.pinned,
          created_at: now,
          updated_at: now,
        })
        .execute();
      return { id: noteId };
    },
  );
  return noteDto(
    found(await deps.db.selectFrom('notes').selectAll().where('id', '=', id).executeTakeFirst()),
  );
}

export async function editNote(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  change: { body?: string | undefined; pinned?: boolean | undefined },
): Promise<NoteDto> {
  const row = await transact(deps, (trx) =>
    trx
      .updateTable('notes')
      .set({
        ...(change.body === undefined ? {} : { body: change.body, updated_at: deps.clock.now() }),
        ...(change.pinned === undefined ? {} : { pinned: change.pinned }),
        ...(change.body === undefined && change.pinned === undefined
          ? { updated_at: deps.clock.now() }
          : {}),
      })
      .where('id', '=', id)
      .where('character_id', '=', actor.characterId)
      .returningAll()
      .executeTakeFirst(),
  );
  return noteDto(found(row));
}

export async function deleteNote(deps: Deps, actor: PlayerActor, id: string): Promise<void> {
  await transact(deps, async (trx) => {
    found(
      await trx
        .deleteFrom('notes')
        .where('id', '=', id)
        .where('character_id', '=', actor.characterId)
        .returning('id')
        .executeTakeFirst(),
    );
  });
}

export async function dropNotes(trx: Trx, ids: readonly string[]): Promise<void> {
  await trx.deleteFrom('notes').where('character_id', 'in', ids).execute();
}
