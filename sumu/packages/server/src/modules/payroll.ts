/**
 * الراتب اليومي (القسم 14): استحقاق واحد لكل عقد وفترة نصف مفتوحة تنتهي 21:00 بالرياض.
 *
 * `paid_through` مؤشر آخر فترة مصروفة. العامل يصرف كل ما بعده بالترتيب، فتأخره ثلاثة أيام يعني
 * ثلاثة كشوف مستقلة لا مبلغاً واحداً، والقيد الفريد (العقد، الفترة) يمنع التكرار بين عاملين.
 */
import {
  endOfServiceMinor,
  lastDailyOccurrence,
  nextDailyOccurrence,
  periodEndingAt,
  proratedMinor,
  TASK_BONUS_BPS,
} from '@sumu/economy';
import type { Selectable } from 'kysely';
import { attempt } from '../db/lock.ts';
import type { DB } from '../db/schema.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { newId } from '../util/ids.ts';
import { emit, notify } from './events.ts';
import { addExperience, completedCourses, experienceOf } from './experience.ts';
import { productivityOf } from './productivity.ts';
import { setting } from './settings.ts';
import { receive } from './wallet.ts';

export type ContractRow = Selectable<DB['employment_contracts']>;

export interface PayClock {
  readonly at: string;
  readonly zone: string;
}

export async function payClock(db: DbOrTrx, now: Date): Promise<PayClock> {
  const [at, zone] = await Promise.all([
    setting(db, 'payroll.at', now),
    setting(db, 'payroll.time_zone', now),
  ]);
  return { at: at.value, zone: zone.value };
}

export interface PeriodDue {
  readonly key: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly baseMinor: bigint;
  readonly allowanceMinor: bigint;
  readonly bonusMinor: bigint;
  readonly dueMinor: bigint;
  readonly tasksDone: number;
  /** يوم عمل كامل، ويُحسب في نهاية الخدمة. */
  readonly fullDay: boolean;
}

/** المستحق من مؤشر العقد إلى `until` داخل الفترة التي تنتهي عند `cutoff`. */
export async function periodDue(
  db: DbOrTrx,
  contract: ContractRow,
  clock: PayClock,
  cutoff: Date,
  until: Date = cutoff,
): Promise<PeriodDue> {
  const period = periodEndingAt(cutoff, clock.at, clock.zone);
  const from = Math.max(contract.paid_through.getTime(), period.startsAt.getTime());
  const worked = until.getTime() - from;
  const whole = period.endsAt.getTime() - period.startsAt.getTime();
  const { done } = await db
    .selectFrom('work_tasks')
    .select((eb) => eb.fn.countAll<bigint>().as('done'))
    .where('contract_id', '=', contract.id)
    .where('period_key', '=', period.key)
    .where('status', '=', 'correct')
    .executeTakeFirstOrThrow();
  const tasksDone = Number(done);
  const baseMinor = proratedMinor(contract.daily_wage_minor, worked, whole);
  const allowanceMinor = proratedMinor(contract.allowance_minor, worked, whole);
  const bonusMinor =
    (contract.daily_wage_minor * BigInt(TASK_BONUS_BPS) * BigInt(tasksDone)) / 10_000n;
  return {
    key: period.key,
    startsAt: new Date(from),
    endsAt: until,
    baseMinor,
    allowanceMinor,
    bonusMinor,
    dueMinor: baseMinor + allowanceMinor + bonusMinor,
    tasksDone,
    fullDay: worked >= whole,
  };
}

/** يصرف فترة واحدة من صاحب عمل تابع للنظام، ويكتب كشفها. */
async function payPeriod(
  trx: Trx,
  deps: Deps,
  contract: ContractRow,
  due: PeriodDue,
  key: string,
): Promise<void> {
  const owner = { worldId: contract.world_id, characterId: contract.character_id };
  const [points, done] = await Promise.all([
    experienceOf(trx, contract.character_id),
    completedCourses(trx, contract.character_id),
  ]);
  const { productivityPpm } = productivityOf(contract, points, done, due.tasksDone);
  const moved =
    due.dueMinor === 0n
      ? null
      : await receive(trx, deps, {
          owner,
          currency: contract.currency,
          amountMinor: due.dueMinor,
          kind: 'salary',
          entryKind: 'salary',
          subject: contract.employer_name,
          dedupeKey: `salary:${contract.id}:${key}`,
          occurredAt: due.endsAt,
          metadata: { period: key, tasks: due.tasksDone },
          from: { system: 'market' },
        });
  await trx
    .insertInto('payroll_entries')
    .values({
      id: newId(deps),
      world_id: contract.world_id,
      contract_id: contract.id,
      character_id: contract.character_id,
      company_id: null,
      period_key: key,
      starts_at: due.startsAt,
      ends_at: due.endsAt,
      base_minor: due.baseMinor,
      allowance_minor: due.allowanceMinor,
      bonus_minor: due.bonusMinor,
      due_minor: due.dueMinor,
      paid_minor: due.dueMinor,
      productivity_ppm: productivityPpm,
      tasks_done: due.tasksDone,
      status: 'paid',
      transaction_id: moved?.transactionId ?? null,
      created_at: deps.clock.now(),
    })
    .execute();
  if (moved !== null) {
    await notify(trx, deps, {
      ...owner,
      eventKey: `salary:${contract.id}:${key}`,
      kind: 'salary',
      subject: contract.employer_name,
      amountMinor: due.dueMinor,
      currency: contract.currency,
      link: { type: 'entry', id: moved.entryId },
    });
  }
}

/** يصرف كل فترة فاتت من مؤشر العقد إلى آخر موعد. العقد مقفل من المستدعي. */
export async function payThrough(
  trx: Trx,
  deps: Deps,
  contract: ContractRow,
  clock: PayClock,
): Promise<ContractRow> {
  const now = deps.clock.now();
  const last = lastDailyOccurrence(now, clock.at, clock.zone);
  let current = contract;
  let salaries = 0;
  while (current.paid_through < last) {
    const cutoff = nextDailyOccurrence(current.paid_through, clock.at, clock.zone);
    const due = await periodDue(trx, current, clock, cutoff);
    await payPeriod(trx, deps, current, due, due.key);
    salaries += 1;
    current = {
      ...current,
      paid_through: cutoff,
      paid_days: current.paid_days + (due.fullDay ? 1 : 0),
    };
  }
  if (salaries === 0) return current;
  await trx
    .updateTable('employment_contracts')
    .set({ paid_through: current.paid_through, paid_days: current.paid_days })
    .where('id', '=', current.id)
    .execute();
  // نقطة خبرة في المجال عن كل راتب.
  await addExperience(
    trx,
    { worldId: current.world_id, characterId: current.character_id },
    current.field,
    salaries,
  );
  await emit(trx, deps, current.world_id, [
    {
      characterId: current.character_id,
      types: ['balance', 'notification', 'career', 'profile'],
    },
  ]);
  return current;
}

/** آخر كشف عند إنهاء العقد: جزء اليوم الجاري ومكافأة نهاية الخدمة. */
export async function settleFinal(
  trx: Trx,
  deps: Deps,
  contract: ContractRow,
  clock: PayClock,
): Promise<void> {
  const now = deps.clock.now();
  if (now > contract.paid_through) {
    const cutoff = nextDailyOccurrence(contract.paid_through, clock.at, clock.zone);
    const due = await periodDue(trx, contract, clock, cutoff, now);
    await payPeriod(trx, deps, contract, due, `${due.key}:final`);
  }
  const bonus = endOfServiceMinor(contract.daily_wage_minor, contract.paid_days);
  if (bonus > 0n) {
    await receive(trx, deps, {
      owner: { worldId: contract.world_id, characterId: contract.character_id },
      currency: contract.currency,
      amountMinor: bonus,
      kind: 'end_of_service',
      entryKind: 'end_of_service',
      subject: contract.employer_name,
      dedupeKey: `end-of-service:${contract.id}`,
      from: { system: 'market' },
    });
  }
}

const BATCH = 25;

/** دفعة رواتب جهات النظام. عقود شركات اللاعبين تُصرف من خزائنها في وحدة الشركات. */
export async function payrollBatch(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const clock = await payClock(trx, now);
  const last = lastDailyOccurrence(now, clock.at, clock.zone);
  const contracts = await trx
    .selectFrom('employment_contracts')
    .selectAll()
    .where('status', '=', 'active')
    .where('company_id', 'is', null)
    .where('paid_through', '<', last)
    .orderBy('paid_through')
    .orderBy('id')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  let failed = 0;
  for (const contract of contracts) {
    await attempt(
      trx,
      () => payThrough(trx, deps, contract, clock),
      (error) => {
        failed += 1;
        deps.log.error('payroll.contract_failed', {
          contract: contract.id,
          message: error instanceof Error ? error.message : 'unknown error',
        });
      },
    );
  }
  return contracts.length === BATCH && failed < BATCH;
}
