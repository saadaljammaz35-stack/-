/** صور اللاعبين: تنرفع مضغوطة، تنظف، وتنخدم بعنوان عشوائي بعد ما تنرفق بمحتوى منشور. */
import type { PictureDto } from '@sumu/contracts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError } from '../errors.ts';
import { toHex } from '../util/crypto.ts';
import { newId } from '../util/ids.ts';
import { cleanImage } from '../util/images.ts';
import type { PlayerActor } from './players.ts';
import { limit } from './rate-limit.ts';

export const pictureDto = (row: { key: string; width: number; height: number }): PictureDto => ({
  path: `/media/${row.key}`,
  width: row.width,
  height: row.height,
});

export async function uploadMedia(
  deps: Deps,
  actor: PlayerActor,
  data: string,
): Promise<PictureDto & { id: string }> {
  await limit(deps, 'media.player', actor.characterId);
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
  } catch {
    throw new AppError('MEDIA_INVALID');
  }
  const image = cleanImage(bytes);
  if (image === null) throw new AppError('MEDIA_INVALID');
  const row = {
    id: newId(deps),
    key: toHex(deps.random.bytes(16)),
    width: image.width,
    height: image.height,
  };
  await deps.db
    .insertInto('media')
    .values({
      ...row,
      world_id: actor.worldId,
      owner_id: actor.characterId,
      mime: image.mime,
      bytes: image.bytes,
      created_at: deps.clock.now(),
    })
    .execute();
  return { id: row.id, ...pictureDto(row) };
}

/** يربط صور اللاعب بمحتوى جديد. الصورة تنستعمل مرة وحدة ومن صاحبها. */
export async function useMedia(
  trx: Trx,
  actor: PlayerActor,
  ids: readonly string[],
  now: Date,
): Promise<void> {
  if (ids.length === 0) return;
  const rows = await trx
    .updateTable('media')
    .set({ used_at: now })
    .where('id', 'in', [...new Set(ids)])
    .where('owner_id', '=', actor.characterId)
    .where('used_at', 'is', null)
    .where('removed_at', 'is', null)
    .returning('id')
    .execute();
  if (rows.length !== ids.length) throw new AppError('MEDIA_INVALID');
}

/** يوقف عرض صور محتوى انشال، أو يرجعها إذا انقبل الاعتراض. */
export async function hideMedia(trx: Trx, ids: readonly string[], at: Date | null): Promise<void> {
  if (ids.length === 0) return;
  await trx
    .updateTable('media')
    .set({ removed_at: at })
    .where('id', 'in', [...ids])
    .execute();
}

export const mediaFile = (db: DbOrTrx, key: string) =>
  db
    .selectFrom('media')
    .select(['mime', 'bytes'])
    .where('key', '=', key)
    .where('used_at', 'is not', null)
    .where('removed_at', 'is', null)
    .executeTakeFirst();

/** صور انرفعت وما انرفقت بشي. */
export async function trimMedia(trx: Trx, before: Date): Promise<void> {
  await trx
    .deleteFrom('media')
    .where('used_at', 'is', null)
    .where('created_at', '<', before)
    .execute();
}
