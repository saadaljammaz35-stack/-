/**
 * التحويل المؤجل والدوري (القسم 9).
 *
 * كل موعد له هوية وحدة هي الجدولة ووقتها، ونتيجته تُحفظ معها، فما يتنفذ مرتين. الإلغاء ممكن إلى
 * لحظة التنفيذ، والقفل على الجدولة نفسها يحسم من سبق: الإلغاء أو العامل.
 */
import type { TransferScheduleDto } from '@sumu/contracts';
import { type CurrencyCode, repeatAfter, RIYADH, transferCost } from '@sumu/economy';
import type { Selectable } from 'kysely';
import { attempt } from '../db/lock.ts';
import type { ScheduleEvery } from '../db/payment-tables.ts';
import type { DB } from '../db/schema.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { emit, notify } from './events.ts';
import { once } from './idempotency.ts';
import type { PlayerActor } from './players.ts';
import { setting } from './settings.ts';
import {
  feeOf,
  party,
  partyDto,
  runStandingOrder,
  type StandingOrder,
  standingParties,
} from './transfers.ts';

type ScheduleRow = Selectable<DB['transfer_schedules']>;

const MAX_ACTIVE = 20;
const MAX_AHEAD_MS = 370 * 86_400_000;
/** ثلاث مرات متتالية ما تنفذت: نوقفها بدل ما نزعج صاحبها كل يوم. */
const MAX_MISSES = 3;

const orderOf = (row: ScheduleRow): StandingOrder => ({
  worldId: row.world_id,
  ownerId: row.owner_id,
  fromAccountId: row.from_account_id,
  beneficiaryId: row.beneficiary_id,
  amountMinor: row.amount_minor,
  maxFeeMinor: row.max_fee_minor,
});

async function dto(db: DbOrTrx, row: ScheduleRow): Promise<TransferScheduleDto> {
  const [from, target, last] = await Promise.all([
    party(db, row.world_id, row.from_account_id),
    db
      .selectFrom('bank_accounts')
      .select('id')
      .where('character_id', '=', row.receiver_id)
      .where('is_primary', '=', true)
      .executeTakeFirst(),
    db
      .selectFrom('transfer_schedule_runs')
      .selectAll()
      .where('schedule_id', '=', row.id)
      .orderBy('due_at', 'desc')
      .limit(1)
      .executeTakeFirst(),
  ]);
  return {
    id: row.id,
    from: partyDto(from),
    to: partyDto(await party(db, row.world_id, found(target).id)),
    currency: row.currency,
    amountMinor: row.amount_minor.toString(),
    maxFeeMinor: row.max_fee_minor.toString(),
    every: row.every,
    firstAt: row.first_at.toISOString(),
    nextAt: row.next_at?.toISOString() ?? null,
    timesLeft: row.times_left,
    timesDone: row.times_done,
    status: row.status,
    last:
      last === undefined
        ? null
        : {
            dueAt: last.due_at.toISOString(),
            transferId: last.transfer_id,
            rejectionCode: last.rejection_code,
          },
    createdAt: row.created_at.toISOString(),
  };
}

const own = (db: DbOrTrx, actor: PlayerActor) =>
  db
    .selectFrom('transfer_schedules')
    .selectAll()
    .where('world_id', '=', actor.worldId)
    .where('owner_id', '=', actor.characterId);

/** الشغّالة أول بأقرب موعد، وبعدها اللي خلصت من الأحدث. */
export async function schedules(deps: Deps, actor: PlayerActor): Promise<TransferScheduleDto[]> {
  const rows = await own(deps.db, actor)
    .orderBy('next_at', (order) => order.asc().nullsLast())
    .orderBy('updated_at', 'desc')
    .limit(60)
    .execute();
  return Promise.all(rows.map((row) => dto(deps.db, row)));
}

const byId = async (db: DbOrTrx, actor: PlayerActor, id: string) =>
  found(await own(db, actor).where('id', '=', id).executeTakeFirst());

export async function scheduleTransfer(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: {
    fromAccountId: string;
    beneficiaryId: string;
    amountMinor: string;
    currency: CurrencyCode;
    every: ScheduleEvery;
    firstAt: string;
    times: number | null;
    maxFeeMinor: string;
  },
): Promise<TransferScheduleDto> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'transfer.schedule',
      key,
      request: input,
    },
    async (trx) => {
      const now = deps.clock.now();
      const firstAt = new Date(input.firstAt);
      const ahead = firstAt.getTime() - now.getTime();
      if (ahead < 60_000 || ahead > MAX_AHEAD_MS) {
        throw new AppError('VALIDATION', { field: 'firstAt' });
      }
      const order: StandingOrder = {
        worldId: actor.worldId,
        ownerId: actor.characterId,
        fromAccountId: input.fromAccountId,
        beneficiaryId: input.beneficiaryId,
        amountMinor: BigInt(input.amountMinor),
        maxFeeMinor: BigInt(input.maxFeeMinor),
      };
      const { from, to } = await standingParties(trx, order);
      if (from.currency !== input.currency || from.currency !== to.currency) {
        throw new AppError('CURRENCY_MISMATCH');
      }
      const [{ value: limits }, fee, { active }] = await Promise.all([
        setting(trx, 'transfer.limits', now),
        feeOf(trx, { from, to }, now),
        trx
          .selectFrom('transfer_schedules')
          .select((eb) => eb.fn.countAll<number>().as('active'))
          .where('owner_id', '=', actor.characterId)
          .where('status', '=', 'active')
          .executeTakeFirstOrThrow(),
      ]);
      if (Number(active) >= MAX_ACTIVE) throw new AppError('LIMIT_REACHED', { max: MAX_ACTIVE });
      if (order.amountMinor > BigInt(limits.perTransferMinor)) {
        throw new AppError('LIMIT_PER_TRANSFER', { limitMinor: limits.perTransferMinor });
      }
      const { feeMinor } = transferCost(order.amountMinor, fee.value);
      if (feeMinor > order.maxFeeMinor) {
        throw new AppError('QUOTE_CHANGED', { feeMinor: feeMinor.toString() });
      }
      const scheduleId = newId(deps);
      await trx
        .insertInto('transfer_schedules')
        .values({
          id: scheduleId,
          world_id: actor.worldId,
          owner_id: actor.characterId,
          from_account_id: input.fromAccountId,
          beneficiary_id: input.beneficiaryId,
          receiver_id: to.characterId,
          currency: from.currency,
          amount_minor: order.amountMinor,
          max_fee_minor: order.maxFeeMinor,
          every: input.every,
          first_at: firstAt,
          next_at: firstAt,
          times_left: input.every === 'once' ? 1 : input.times,
          created_at: now,
          updated_at: now,
        })
        .execute();
      return { id: scheduleId };
    },
  );
  return dto(deps.db, await byId(deps.db, actor, id));
}

export async function cancelSchedule(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<TransferScheduleDto> {
  await transact(deps, async (trx) => {
    const row = found(await own(trx, actor).where('id', '=', id).forUpdate().executeTakeFirst());
    if (row.status !== 'active') throw new AppError('STAGE_PASSED');
    await trx
      .updateTable('transfer_schedules')
      .set({ status: 'cancelled', next_at: null, updated_at: deps.clock.now() })
      .where('id', '=', id)
      .execute();
  });
  return dto(deps.db, await byId(deps.db, actor, id));
}

const BATCH = 10;

/** ينفذ المواعيد اللي حلت. اللي فات وقتها والخادم واقف تتنفذ بترتيبها، كل موعد مرة وحدة. */
export async function runSchedules(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const rows = await trx
    .selectFrom('transfer_schedules')
    .selectAll()
    .where('status', '=', 'active')
    .where('next_at', '<=', now)
    .orderBy('next_at')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of rows) {
    const dueAt = row.next_at;
    if (dueAt === null) continue;
    let rejection: string | null = null;
    const transferId = await attempt(
      trx,
      () => runStandingOrder(trx, deps, orderOf(row), newId(deps)),
      (error) => {
        if (!(error instanceof AppError)) throw error;
        rejection = error.code;
      },
    );
    await trx
      .insertInto('transfer_schedule_runs')
      .values({
        schedule_id: row.id,
        world_id: row.world_id,
        due_at: dueAt,
        transfer_id: transferId ?? null,
        rejection_code: rejection,
        created_at: now,
      })
      .execute();
    const timesLeft = row.times_left === null ? null : row.times_left - 1;
    const misses = transferId === undefined ? row.misses + 1 : 0;
    const over = row.every === 'once' || timesLeft === 0;
    const stopped = !over && (misses >= MAX_MISSES || rejection === 'QUOTE_CHANGED');
    await trx
      .updateTable('transfer_schedules')
      .set({
        times_left: timesLeft,
        times_done: row.times_done + (transferId === undefined ? 0 : 1),
        misses,
        status: over ? 'done' : stopped ? 'stopped' : 'active',
        next_at:
          over || stopped || row.every === 'once'
            ? null
            : repeatAfter(dueAt, row.every, row.first_at, RIYADH),
        updated_at: now,
      })
      .where('id', '=', row.id)
      .execute();
    if (transferId !== undefined) continue;
    const { displayName } = await trx
      .selectFrom('characters')
      .select('display_name as displayName')
      .where('id', '=', row.receiver_id)
      .executeTakeFirstOrThrow();
    await notify(trx, deps, {
      worldId: row.world_id,
      characterId: row.owner_id,
      eventKey: `schedule:${row.id}:${dueAt.toISOString()}`,
      kind: 'schedule_missed',
      subject: displayName,
      amountMinor: row.amount_minor,
      currency: row.currency,
      link: { type: 'module', id: 'main_bank', ref: 'schedules' },
    });
    await emit(trx, deps, row.world_id, [
      { characterId: row.owner_id, types: ['notification', 'balance'] },
    ]);
  }
  return rows.length === BATCH;
}

/** حذف الحساب يلغي مواعيده. */
export async function releaseSchedules(
  trx: Trx,
  deps: Deps,
  characterIds: readonly string[],
): Promise<void> {
  const now = deps.clock.now();
  await trx
    .updateTable('transfer_schedules')
    .set({ status: 'cancelled', next_at: null, updated_at: now })
    .where('owner_id', 'in', characterIds)
    .where('status', '=', 'active')
    .execute();
  await trx
    .updateTable('payment_requests')
    .set({ status: 'cancelled', closed_at: now })
    .where('party_kind', '=', 'character')
    .where('party_id', 'in', characterIds)
    .where('status', '=', 'open')
    .execute();
}
