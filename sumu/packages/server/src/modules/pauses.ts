/** قرار الإيقاف المؤقت لوحدة معطلة ورجوعها (القسم 34)، بسبب مسجل ونص يقرأه اللاعب. */
import { PAUSE_AREA_IDS, PAUSE_AREAS, type PauseAreaId, type RouteOutput } from '@sumu/contracts';
import { transact } from '../db/tx.ts';
import type { Deps } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { type AdminActor, audit, requirePermission } from './admin.ts';

export async function adminPauses(
  deps: Deps,
  actor: AdminActor,
): Promise<RouteOutput<'adminPauses'>> {
  requirePermission(actor, 'modules.read');
  const rows = await deps.db
    .selectFrom('module_pauses as p')
    .innerJoin('admin_users as a', 'a.id', 'p.started_by')
    .leftJoin('admin_users as b', 'b.id', 'p.ended_by')
    .select([
      'p.id',
      'p.area',
      'p.note',
      'p.reason',
      'p.started_at',
      'p.ended_at',
      'a.display_name as started_by',
      'b.display_name as ended_by',
    ])
    .orderBy('p.started_at', 'desc')
    .limit(100)
    .execute();
  const items = rows
    .filter(({ area }) => Object.hasOwn(PAUSE_AREAS, area))
    .map((row) => ({
      id: row.id,
      area: row.area,
      name: PAUSE_AREAS[row.area].name,
      note: row.note,
      reason: row.reason,
      startedBy: row.started_by,
      startedAt: row.started_at.toISOString(),
      endedBy: row.ended_by,
      endedAt: row.ended_at?.toISOString() ?? null,
    }));
  return {
    areas: PAUSE_AREA_IDS.map((id) => ({ id, name: PAUSE_AREAS[id].name })),
    active: items.filter(({ endedAt }) => endedAt === null),
    past: items.filter(({ endedAt }) => endedAt !== null),
  };
}

export async function pauseArea(
  deps: Deps,
  actor: AdminActor,
  input: { area: PauseAreaId; note: string; reason: string },
): Promise<void> {
  requirePermission(actor, 'modules.pause');
  await transact(deps, async (trx) => {
    const added = await trx
      .insertInto('module_pauses')
      .values({
        id: newId(deps),
        area: input.area,
        note: input.note,
        reason: input.reason,
        started_by: actor.adminId,
        started_at: deps.clock.now(),
      })
      .onConflict((oc) => oc.column('area').where('ended_at', 'is', null).doNothing())
      .returning('id')
      .executeTakeFirst();
    if (added === undefined) throw new AppError('STAGE_PASSED');
    await audit(trx, deps, {
      adminId: actor.adminId,
      action: 'module.pause',
      target: input.area,
      reason: input.reason,
      details: { note: input.note },
    });
  });
}

export async function resumeArea(
  deps: Deps,
  actor: AdminActor,
  id: string,
  reason: string,
): Promise<void> {
  requirePermission(actor, 'modules.pause');
  await transact(deps, async (trx) => {
    const row = found(
      await trx
        .selectFrom('module_pauses')
        .selectAll()
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst(),
    );
    if (row.ended_at !== null) throw new AppError('STAGE_PASSED');
    const now = deps.clock.now();
    await trx
      .updateTable('module_pauses')
      .set({ ended_at: now, ended_by: actor.adminId })
      .where('id', '=', id)
      .execute();
    await audit(trx, deps, {
      adminId: actor.adminId,
      action: 'module.resume',
      target: row.area,
      reason,
      details: { minutes: Math.round((now.getTime() - row.started_at.getTime()) / 60_000) },
    });
  });
}
