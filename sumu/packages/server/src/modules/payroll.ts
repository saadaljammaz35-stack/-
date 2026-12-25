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
import { book } from './books.ts';
import { addClaim } from './claims.ts';
import { emit, notify } from './events.ts';
import { addExperience, completedCourses, experienceOf } from './experience.ts';
import { accountOf, company as firm, settle } from './party.ts';
import { conditionsOf, productivityOf } from './productivity.ts';
import { setting } from './settings.ts';
import { receive } from './wallet.ts';
import { type Extras, extrasOf, hasPending, settleExtras, stampDay } from './work-record.ts';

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
  /** نصيب النقل من البدلات. */
  readonly transportMinor: bigint;
  readonly bonusMinor: bigint;
  /** العمولة والإضافي والمكافآت والخصم المسبب، وحضور اليوم. */
  readonly extras: Extras;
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
  const wageMinor = baseMinor + allowanceMinor;
  const extras = await extrasOf(db, contract, period.key, until, wageMinor, until < cutoff);
  return {
    key: period.key,
    startsAt: new Date(from),
    endsAt: until,
    baseMinor,
    allowanceMinor,
    transportMinor: proratedMinor(contract.transport_minor, worked, whole),
    bonusMinor,
    extras,
    dueMinor: wageMinor + bonusMinor + extras.extraMinor - extras.deductionMinor,
    tasksDone,
    fullDay: worked >= whole,
  };
}

interface EmployerPayment {
  readonly amountMinor: bigint;
  readonly kind: 'salary' | 'end_of_service';
  readonly dedupeKey: string;
  readonly occurredAt?: Date;
  readonly metadata?: Record<string, unknown>;
}

interface Paid {
  readonly paidMinor: bigint;
  readonly transactionId: string | null;
  readonly entryId: string | null;
}

/** يدفع من جهة النظام كاملاً، أو من خزينة الشركة بقدر المتاح فيها. */
export async function payFromEmployer(
  trx: Trx,
  deps: Deps,
  contract: ContractRow,
  input: EmployerPayment,
): Promise<Paid> {
  const nothing = { paidMinor: 0n, transactionId: null, entryId: null };
  if (input.amountMinor === 0n) return nothing;
  if (contract.company_id === null) {
    const moved = await receive(trx, deps, {
      owner: { worldId: contract.world_id, characterId: contract.character_id },
      currency: contract.currency,
      entryKind: input.kind,
      subject: contract.employer_name,
      from: { system: 'market' },
      ...input,
    });
    return {
      paidMinor: input.amountMinor,
      transactionId: moved.transactionId,
      entryId: moved.entryId,
    };
  }
  const treasury = await accountOf(trx, contract.world_id, firm(contract.company_id));
  const amountMinor =
    treasury.availableMinor < input.amountMinor ? treasury.availableMinor : input.amountMinor;
  if (amountMinor <= 0n) return nothing;
  const moved = await settle(trx, deps, {
    worldId: contract.world_id,
    currency: contract.currency,
    from: firm(contract.company_id),
    to: { kind: 'character', id: contract.character_id },
    fromKind: 'wages',
    toKind: input.kind,
    subject: contract.job_title,
    toSubject: contract.employer_name,
    ...input,
    amountMinor,
  });
  return {
    paidMinor: amountMinor,
    transactionId: moved.transactionId,
    entryId: moved.toEntry.id,
  };
}

/** مهلة الشركة قبل تدخل الخزانة. */
export async function graceEnd(db: DbOrTrx, now: Date): Promise<Date> {
  const { value } = await setting(db, 'wages.policy', now);
  return new Date(now.getTime() + value.graceHours * 3_600_000);
}

/** يصرف فترة واحدة ويكتب كشفها. الناقص على الشركة يصير ذمة مستقلة باسم العامل. */
export async function payPeriod(
  trx: Trx,
  deps: Deps,
  contract: ContractRow,
  due: PeriodDue,
  key: string,
  /** نصيب العامل عند التوزيع النسبي. بدونه يُصرف كامل المستحق إن توفر. */
  share?: { readonly payMinor: bigint; readonly payrollId: string },
): Promise<bigint> {
  const owner = { worldId: contract.world_id, characterId: contract.character_id };
  const [points, done, conditions] = await Promise.all([
    experienceOf(trx, contract.character_id),
    completedCourses(trx, contract.character_id),
    conditionsOf(trx, contract, due.endsAt),
  ]);
  const { productivityPpm } = productivityOf(contract, points, done, due.tasksDone, conditions);
  const paid = await payFromEmployer(trx, deps, contract, {
    amountMinor: share?.payMinor ?? due.dueMinor,
    kind: 'salary',
    dedupeKey: `salary:${contract.id}:${key}`,
    occurredAt: due.endsAt,
    metadata: { period: key, tasks: due.tasksDone },
  });
  const entryId = newId(deps);
  const shortMinor = due.dueMinor - paid.paidMinor;
  await trx
    .insertInto('payroll_entries')
    .values({
      id: entryId,
      world_id: contract.world_id,
      contract_id: contract.id,
      character_id: contract.character_id,
      company_id: contract.company_id,
      period_key: key,
      starts_at: due.startsAt,
      ends_at: due.endsAt,
      base_minor: due.baseMinor,
      allowance_minor: due.allowanceMinor,
      transport_minor: due.transportMinor,
      bonus_minor: due.bonusMinor,
      extra_minor: due.extras.extraMinor,
      deduction_minor: due.extras.deductionMinor,
      attendance: due.extras.attendance,
      due_minor: due.dueMinor,
      paid_minor: paid.paidMinor,
      productivity_ppm: productivityPpm,
      tasks_done: due.tasksDone,
      status: shortMinor > 0n ? 'partial' : 'paid',
      transaction_id: paid.transactionId,
      created_at: deps.clock.now(),
    })
    .execute();
  await settleExtras(trx, deps, contract, due.key, due.extras, entryId);
  await stampDay(trx, contract, due.key, deps.clock.now(), { status: due.extras.attendance });
  if (contract.company_id !== null) {
    await book(
      trx,
      { worldId: contract.world_id, companyId: contract.company_id, branchId: contract.branch_id },
      due.endsAt,
      'wages',
      -due.dueMinor,
    );
  }
  if (contract.company_id !== null && shortMinor > 0n) {
    await addClaim(
      trx,
      deps,
      { id: contract.company_id, world_id: contract.world_id },
      {
        kind: 'wages',
        subject: `راتب ${contract.job_title}`,
        amountMinor: shortMinor,
        creditor: { kind: 'character', id: contract.character_id },
        dueAt: await graceEnd(trx, deps.clock.now()),
        payrollEntryId: entryId,
        payrollId: share?.payrollId ?? null,
      },
    );
  }
  if (due.dueMinor > 0n) {
    await notify(trx, deps, {
      ...owner,
      eventKey: `salary:${contract.id}:${key}`,
      kind: shortMinor > 0n ? 'salary_partial' : 'salary',
      subject: contract.employer_name,
      amountMinor: paid.paidMinor,
      currency: contract.currency,
      link:
        paid.entryId === null
          ? { type: 'module', id: 'jobs' }
          : { type: 'entry', id: paid.entryId },
    });
  }
  return paid.paidMinor;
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
  if (now > contract.paid_through || (await hasPending(trx, contract.id))) {
    const cutoff = nextDailyOccurrence(contract.paid_through, clock.at, clock.zone);
    const due = await periodDue(trx, contract, clock, cutoff, now);
    await payPeriod(trx, deps, contract, due, `${due.key}:final`);
  }
  const bonus = endOfServiceMinor(contract.daily_wage_minor, contract.paid_days);
  const paid = await payFromEmployer(trx, deps, contract, {
    amountMinor: bonus,
    kind: 'end_of_service',
    dedupeKey: `end-of-service:${contract.id}`,
  });
  if (contract.company_id !== null) {
    await book(
      trx,
      { worldId: contract.world_id, companyId: contract.company_id, branchId: contract.branch_id },
      now,
      'wages',
      -bonus,
    );
  }
  if (contract.company_id !== null && paid.paidMinor < bonus) {
    await addClaim(
      trx,
      deps,
      { id: contract.company_id, world_id: contract.world_id },
      {
        kind: 'wages',
        subject: `نهاية خدمة ${contract.job_title}`,
        amountMinor: bonus - paid.paidMinor,
        creditor: { kind: 'character', id: contract.character_id },
        dueAt: await graceEnd(trx, now),
      },
    );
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
