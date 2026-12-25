/**
 * أثر الإيقاف المؤقت على اللاعبين (القسم 34).
 *
 * يمنع عمليات جديدة على الوحدة الموقفة. اللي ما يتأثر: القراءة والإيصالات، والاعتراض والإلغاء
 * وسداد المستحق، والمهام المجدولة، وإعادة طلب اكتمل قبل الإيقاف وضاع رده.
 */
import { type HomeDto, PAUSE_AREAS, type PauseAreaId } from '@sumu/contracts';
import type { DbOrTrx, Deps } from '../deps.ts';
import { AppError } from '../errors.ts';

export async function pausedAreas(db: DbOrTrx): Promise<HomeDto['paused']> {
  const rows = await db
    .selectFrom('module_pauses')
    .select(['area', 'note', 'started_at'])
    .where('ended_at', 'is', null)
    .orderBy('started_at')
    .execute();
  return rows
    .filter(({ area }) => Object.hasOwn(PAUSE_AREAS, area))
    .map(({ area, note, started_at: since }) => ({
      area,
      name: PAUSE_AREAS[area].name,
      modules: [...PAUSE_AREAS[area].modules],
      note,
      since: since.toISOString(),
    }));
}

/** يرفض عملية جديدة على وحدة موقفة. الطلب المكتمل سابقاً بنفس المفتاح يمر ليرجع نتيجته. */
export async function requireOpen(
  deps: Deps,
  area: PauseAreaId,
  actorId: string,
  key: string | null,
): Promise<void> {
  const pause = await deps.db
    .selectFrom('module_pauses')
    .select('note')
    .where('area', '=', area)
    .where('ended_at', 'is', null)
    .executeTakeFirst();
  if (pause === undefined) return;
  if (key !== null) {
    const done = await deps.db
      .selectFrom('idempotency_keys')
      .select('key')
      .where('actor_id', '=', actorId)
      .where('key', '=', key)
      .executeTakeFirst();
    if (done !== undefined) return;
  }
  throw new AppError('MODULE_PAUSED', {
    area,
    name: PAUSE_AREAS[area].name,
    note: pause.note,
  });
}
