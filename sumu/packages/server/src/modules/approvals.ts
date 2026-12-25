/**
 * المراجعة الثانية (القسم 34): تعويض فوق حد المشرف الواحد، أو تغيير واسع في قيمة، ينتظر مشرف ثاني
 * عنده نفس الصلاحية. لو ما فيه غير صاحب الطلب ينتظر ساعة تهدئة ثم يعتمده بنفسه، وكله في السجل.
 */
import type { ApprovalDto, RouteOutput } from '@sumu/contracts';
import { formatMinor } from '@sumu/economy';
import type { Selectable } from 'kysely';
import type { DB } from '../db/schema.ts';
import { json, transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId } from '../util/ids.ts';
import {
  type AdminActor,
  applySetting,
  audit,
  payCompensation,
  type Permission,
  requirePermission,
  ROLE_PERMISSIONS,
} from './admin.ts';

type Row = Selectable<DB['admin_approvals']>;

/** تغيير أي رقم في القيمة بأكثر من الربع يعتبر واسع. */
const WIDE_CHANGE = 0.25;
const COOLING_MS = 3_600_000;

const PERMISSION: Readonly<Record<Row['kind'], Permission>> = {
  compensation: 'compensate',
  setting: 'settings.write',
};

const numeric = (value: unknown): number | null =>
  typeof value === 'number'
    ? value
    : typeof value === 'string' && /^\d+$/.test(value)
      ? Number(value)
      : null;

export function isWideChange(from: unknown, to: unknown): boolean {
  const [a, b] = [numeric(from), numeric(to)];
  if (a !== null && b !== null) return a === 0 ? b !== 0 : Math.abs(b - a) / a > WIDE_CHANGE;
  if (from !== null && to !== null && typeof from === 'object' && typeof to === 'object') {
    return Object.keys(from).some((key) =>
      isWideChange((from as Record<string, unknown>)[key], (to as Record<string, unknown>)[key]),
    );
  }
  return false;
}

export async function askApproval(
  trx: Trx,
  deps: Deps,
  input: {
    kind: Row['kind'];
    target: string;
    payload: Record<string, unknown>;
    reason: string;
    adminId: string;
  },
): Promise<string> {
  const id = newId(deps);
  if (input.kind === 'setting') {
    const waiting = await trx
      .selectFrom('admin_approvals')
      .select('id')
      .where('kind', '=', 'setting')
      .where('target', '=', input.target)
      .where('status', '=', 'pending')
      .executeTakeFirst();
    if (waiting !== undefined) throw new AppError('APPROVAL_PENDING');
  }
  await trx
    .insertInto('admin_approvals')
    .values({
      id,
      kind: input.kind,
      target: input.target,
      payload: json(input.payload),
      reason: input.reason,
      requested_by: input.adminId,
      requested_at: deps.clock.now(),
    })
    .execute();
  await audit(trx, deps, {
    adminId: input.adminId,
    action: 'approval.ask',
    target: input.target,
    reason: input.reason,
    details: { kind: input.kind, approvalId: id, ...input.payload },
  });
  return id;
}

/** مشرفون شغالون عندهم الصلاحية غير صاحب الطلب. */
async function hasOther(db: DbOrTrx, permission: Permission, adminId: string): Promise<boolean> {
  const rows = await db
    .selectFrom('admin_users')
    .select('roles')
    .where('status', '=', 'active')
    .where('id', '!=', adminId)
    .execute();
  return rows.some(({ roles }) =>
    roles.some((role) => ROLE_PERMISSIONS[role].includes(permission)),
  );
}

const riyals = (value: unknown) => `${formatMinor(BigInt(String(value)), 'SAR')} ر.س`;

async function dto(db: DbOrTrx, deps: Deps, actor: AdminActor, row: Row): Promise<ApprovalDto> {
  const names = new Map(
    (
      await db
        .selectFrom('admin_users')
        .select(['id', 'display_name'])
        .where('id', 'in', [row.requested_by, row.decided_by ?? row.requested_by])
        .execute()
    ).map((item) => [item.id, item.display_name]),
  );
  const permission = PERMISSION[row.kind];
  const mine = row.requested_by === actor.adminId;
  const allowed = row.status === 'pending' && actor.permissions.has(permission);
  const alone = allowed && mine && !(await hasOther(db, permission, actor.adminId));
  const selfFrom = alone ? new Date(row.requested_at.getTime() + COOLING_MS) : null;
  const { payload } = row;
  return {
    id: row.id,
    kind: row.kind,
    target: row.target,
    summary:
      row.kind === 'compensation'
        ? `تعويض اللاعب ${row.target} بمبلغ ${riyals(payload['amountMinor'])}، بلاغ ${String(payload['ticket'])}`
        : `تغيير واسع في ${row.target}`,
    from: payload['from'] ?? null,
    to: payload['to'] ?? null,
    reason: row.reason,
    requestedBy: names.get(row.requested_by) ?? '',
    requestedAt: row.requested_at.toISOString(),
    status: row.status,
    decidedBy: row.decided_by === null ? null : (names.get(row.decided_by) ?? ''),
    decidedAt: row.decided_at?.toISOString() ?? null,
    decisionNote: row.decision_note,
    mine,
    canApprove: allowed && (mine ? selfFrom !== null && deps.clock.now() >= selfFrom : true),
    selfFrom: selfFrom?.toISOString() ?? null,
  };
}

export async function approvals(
  deps: Deps,
  actor: AdminActor,
): Promise<RouteOutput<'adminApprovals'>> {
  const kinds = (['compensation', 'setting'] as const).filter(
    (kind) => actor.permissions.has(PERMISSION[kind]) || actor.permissions.has('audit.read'),
  );
  if (kinds.length === 0) throw new AppError('FORBIDDEN');
  const rows = await deps.db
    .selectFrom('admin_approvals')
    .selectAll()
    .where('kind', 'in', kinds)
    .orderBy((eb) => eb.case().when('status', '=', 'pending').then(0).else(1).end())
    .orderBy('requested_at', 'desc')
    .limit(60)
    .execute();
  return { items: await Promise.all(rows.map((row) => dto(deps.db, deps, actor, row))) };
}

export async function decideApproval(
  deps: Deps,
  actor: AdminActor,
  id: string,
  input: { approve: boolean; note: string },
): Promise<ApprovalDto> {
  await transact(deps, async (trx) => {
    const row = found(
      await trx
        .selectFrom('admin_approvals')
        .selectAll()
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst(),
    );
    requirePermission(actor, PERMISSION[row.kind]);
    if (row.status !== 'pending') throw new AppError('STAGE_PASSED');
    if (input.approve && !(await dto(trx, deps, actor, row)).canApprove) {
      throw new AppError('FORBIDDEN', { reason: 'second_person' });
    }
    const now = deps.clock.now();
    await trx
      .updateTable('admin_approvals')
      .set({
        status: input.approve ? 'approved' : 'rejected',
        decided_by: actor.adminId,
        decided_at: now,
        decision_note: input.note,
      })
      .where('id', '=', id)
      .execute();
    await audit(trx, deps, {
      adminId: actor.adminId,
      action: input.approve ? 'approval.approve' : 'approval.reject',
      target: row.target,
      reason: input.note,
      details: { kind: row.kind, approvalId: id },
    });
    if (!input.approve) return;
    const { payload } = row;
    if (row.kind === 'compensation') {
      await payCompensation(trx, deps, {
        // صاحب القرار الأول يبقى صاحبه، ومن اعتمده في سجل الاعتماد.
        adminId: row.requested_by,
        dedupeKey: `compensation:approval:${id}`,
        publicNo: row.target,
        amountMinor: BigInt(String(payload['amountMinor'])),
        ticket: String(payload['ticket']),
        reason: row.reason,
      });
      return;
    }
    const at = payload['effectiveFrom'];
    await applySetting(trx, deps, {
      adminId: row.requested_by,
      key: row.target,
      value: payload['to'],
      expectedVersion: Number(payload['version']),
      // موعد فات وهو ينتظر المراجعة يسري من لحظة الاعتماد.
      effectiveFrom: typeof at === 'string' && new Date(at) > now ? new Date(at) : now,
      reason: row.reason,
    });
  });
  return dto(
    deps.db,
    deps,
    actor,
    await deps.db
      .selectFrom('admin_approvals')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow(),
  );
}
