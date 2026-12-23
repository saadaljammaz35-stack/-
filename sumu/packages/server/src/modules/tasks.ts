import type { TaskDto, TaskOutcomeDto } from '@sumu/contracts';
import type { SettingKey } from '@sumu/economy';
import type { MatchShipmentPayload } from '../db/schema.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId, randomInt } from '../util/ids.ts';
import { emit, notify } from './events.ts';
import { post, systemAccountId } from './ledger.ts';
import type { PlayerActor } from './players.ts';
import { setting } from './settings.ts';

/** يعرض المهمة على لاعب مرة واحدة لكل فترة. السيناريو والمكافأة يُثبَّتان الآن في الخادم. */
export async function assignTask(
  trx: Trx,
  deps: Deps,
  { worldId, characterId, taskId }: { worldId: string; characterId: string; taskId: string },
): Promise<void> {
  const now = deps.clock.now();
  const definition = await trx
    .selectFrom('task_definitions')
    .selectAll()
    .where('id', '=', taskId)
    .where('active', '=', true)
    .orderBy('version', 'desc')
    .limit(1)
    .executeTakeFirstOrThrow();
  const scenarios = Object.keys(definition.payload.scenarios);
  const reward = await setting(trx, definition.reward_key as SettingKey, now);
  await trx
    .insertInto('task_assignments')
    .values({
      id: newId(deps),
      world_id: worldId,
      character_id: characterId,
      task_id: definition.id,
      task_version: definition.version,
      period_key: definition.repeat_rule,
      scenario: found(scenarios[randomInt(deps.random, scenarios.length)]),
      reward_minor: BigInt(reward.value as string),
      currency: 'SAR',
      created_at: now,
    })
    .onConflict((oc) => oc.columns(['character_id', 'task_id', 'period_key']).doNothing())
    .execute();
}

function assignmentsQuery(db: DbOrTrx, characterId: string) {
  return db
    .selectFrom('task_assignments as a')
    .innerJoin('task_definitions as d', (join) =>
      join.onRef('d.id', '=', 'a.task_id').onRef('d.version', '=', 'a.task_version'),
    )
    .select((eb) => [
      'a.id',
      'a.task_id',
      'a.scenario',
      'a.reward_minor',
      'a.currency',
      'a.status',
      'a.attempts',
      'a.completed_at',
      'a.reward_transaction_id',
      'd.title_ar',
      'd.summary_ar',
      'd.payload',
      eb
        .selectFrom('ledger_postings as p')
        .innerJoin('bank_accounts as ba', 'ba.ledger_account_id', 'p.account_id')
        .select('p.id')
        .whereRef('p.transaction_id', '=', 'a.reward_transaction_id')
        .where('ba.character_id', '=', characterId)
        .as('reward_entry_id'),
    ])
    .where('a.character_id', '=', characterId);
}

type AssignmentRow = Awaited<ReturnType<ReturnType<typeof assignmentsQuery>['execute']>>[number];

function scenarioOf(row: { payload: MatchShipmentPayload; scenario: string }) {
  return found(row.payload.scenarios[row.scenario]);
}

/** الجواب الصحيح لا يغادر الخادم. */
function taskDto(row: AssignmentRow): TaskDto {
  const { order, options } = scenarioOf(row);
  return {
    id: row.id,
    code: row.task_id,
    title: row.title_ar,
    summary: row.summary_ar,
    rewardMinor: row.reward_minor.toString(),
    currency: row.currency,
    status: row.status,
    attempts: row.attempts,
    order: { ...order },
    options: options.map(({ id, code, orderNo, destination, items }) => ({
      id,
      code,
      orderNo,
      destination,
      items,
    })),
    completedAt: row.completed_at?.toISOString() ?? null,
    rewardEntryId: row.reward_entry_id?.toString() ?? null,
  };
}

export async function listTasks(deps: Deps, actor: PlayerActor): Promise<TaskDto[]> {
  return (await assignmentsQuery(deps.db, actor.characterId).orderBy('a.created_at').execute()).map(
    taskDto,
  );
}

async function lockAssignment(trx: Trx, actor: PlayerActor, id: string) {
  return found(
    await trx
      .selectFrom('task_assignments')
      .select(['id', 'status'])
      .where('id', '=', id)
      .where('character_id', '=', actor.characterId)
      .forUpdate()
      .executeTakeFirst(),
  );
}

export async function acceptTask(deps: Deps, actor: PlayerActor, id: string): Promise<TaskDto> {
  return transact(deps, async (trx) => {
    const { status } = await lockAssignment(trx, actor, id);
    if (status === 'available') {
      await trx
        .updateTable('task_assignments')
        .set({ status: 'accepted', accepted_at: deps.clock.now() })
        .where('id', '=', id)
        .execute();
      await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['task'] }]);
    }
    return taskDto(
      await assignmentsQuery(trx, actor.characterId)
        .where('a.id', '=', id)
        .executeTakeFirstOrThrow(),
    );
  });
}

/** يموّل ميزانية التدريب من حساب الإصدار عند نقصها، بقيد مستقل يظهر في العرض النقدي. */
async function ensureTrainingBudget(
  trx: Trx,
  deps: Deps,
  worldId: string,
  needed: bigint,
  reason: string,
): Promise<string> {
  const budgetId = await systemAccountId(trx, worldId, 'training_budget', 'SAR');
  const { balance_minor: balance } = await trx
    .selectFrom('ledger_accounts')
    .select('balance_minor')
    .where('id', '=', budgetId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  if (balance < needed) {
    const now = deps.clock.now();
    const { value } = await setting(trx, 'task.training_budget_top_up_minor', now);
    const amount = BigInt(value) > needed ? BigInt(value) : needed;
    await post(trx, deps, {
      worldId,
      kind: 'budget_top_up',
      dedupeKey: `budget:training:${reason}`,
      currency: 'SAR',
      occurredAt: now,
      postings: [
        {
          accountId: await systemAccountId(trx, worldId, 'issuance', 'SAR'),
          amountMinor: -amount,
          entryKind: 'system',
        },
        { accountId: budgetId, amountMinor: amount, entryKind: 'system' },
      ],
    });
  }
  return budgetId;
}

/**
 * يقيّم قرار اللاعب. الخطأ يشرح الفرق ويسمح بالإعادة بلا حد، والصحيح يصرف المكافأة مرة واحدة.
 * إعادة الحل الصحيح تعيد النتيجة نفسها بلا قيد جديد.
 */
export async function submitTask(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  optionId: string,
): Promise<TaskOutcomeDto> {
  return transact(deps, async (trx) => {
    const { status } = await lockAssignment(trx, actor, id);
    const load = () =>
      assignmentsQuery(trx, actor.characterId).where('a.id', '=', id).executeTakeFirstOrThrow();
    const row = await load();
    const { order, options, answer } = scenarioOf(row);
    const chosen = options.find((option) => option.id === optionId);
    if (chosen === undefined) throw new AppError('VALIDATION', { field: 'optionId' });
    if (status === 'available') throw new AppError('TASK_NOT_AVAILABLE');

    const account = await trx
      .selectFrom('bank_accounts as a')
      .innerJoin('ledger_accounts as l', 'l.id', 'a.ledger_account_id')
      .select(['l.id', 'l.balance_minor'])
      .where('a.character_id', '=', actor.characterId)
      .where('a.is_primary', '=', true)
      .executeTakeFirstOrThrow();
    const rewardOf = (current: AssignmentRow, balanceMinor: bigint, firstTime: boolean) => ({
      amountMinor: current.reward_minor.toString(),
      currency: current.currency,
      entryId: found(current.reward_entry_id).toString(),
      balanceMinor: balanceMinor.toString(),
      firstTime,
    });
    if (status === 'completed') {
      return {
        correct: true,
        differences: [],
        task: taskDto(row),
        reward: rewardOf(row, account.balance_minor, false),
      };
    }

    const now = deps.clock.now();
    const correct = chosen.id === answer;
    await trx
      .insertInto('task_submissions')
      .values({
        id: newId(deps),
        world_id: actor.worldId,
        assignment_id: id,
        option_id: optionId,
        correct,
        created_at: now,
      })
      .execute();
    if (!correct) {
      await trx
        .updateTable('task_assignments')
        .set((eb) => ({ attempts: eb('attempts', '+', 1) }))
        .where('id', '=', id)
        .execute();
      const fields = ['orderNo', 'destination', 'items'] as const;
      return {
        correct: false,
        differences: fields
          .filter((field) => chosen[field] !== order[field])
          .map((field) => ({ field, expected: order[field], chosen: chosen[field] })),
        task: taskDto(await load()),
        reward: null,
      };
    }

    const budgetId = await ensureTrainingBudget(trx, deps, actor.worldId, row.reward_minor, id);
    const posted = await post(trx, deps, {
      worldId: actor.worldId,
      kind: 'task_reward',
      dedupeKey: `task:${id}`,
      currency: row.currency,
      occurredAt: now,
      metadata: { assignmentId: id, taskId: row.task_id },
      postings: [
        {
          accountId: budgetId,
          amountMinor: -row.reward_minor,
          entryKind: 'system',
          counterpartyId: actor.characterId,
        },
        {
          accountId: account.id,
          amountMinor: row.reward_minor,
          entryKind: 'task_reward',
          subject: row.title_ar,
        },
      ],
    });
    invariant(!posted.duplicate, 'reward was already posted for an open task');
    await trx
      .updateTable('task_assignments')
      .set((eb) => ({
        status: 'completed',
        attempts: eb('attempts', '+', 1),
        completed_at: now,
        reward_transaction_id: posted.transactionId,
      }))
      .where('id', '=', id)
      .execute();
    const entry = found(posted.entries.find((item) => item.accountId === account.id));
    await notify(trx, deps, {
      worldId: actor.worldId,
      characterId: actor.characterId,
      eventKey: `task:${id}`,
      kind: 'task_reward',
      subject: row.title_ar,
      amountMinor: row.reward_minor,
      currency: row.currency,
      link: { type: 'entry', id: entry.id.toString() },
    });
    await emit(trx, deps, actor.worldId, [
      { characterId: actor.characterId, types: ['balance', 'task', 'notification'] },
    ]);
    const updated = await load();
    return {
      correct: true,
      differences: [],
      task: taskDto(updated),
      reward: rewardOf(updated, entry.balanceAfterMinor, true),
    };
  });
}
