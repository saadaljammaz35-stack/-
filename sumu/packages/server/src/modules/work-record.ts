/**
 * سجل العمل (القسمان 13 و14): حضور اليوم والإجازات والزيادات والخصومات والتقييم.
 *
 * وحدة خفيفة تعتمد عليها الرواتب والإنتاجية وفروع الشركات، فما تستورد منهم شيئاً. الغياب يعني إن
 * الموظف مو في مدينة دوامه وقت الوردية وبلا إجازة، وإقفال التطبيق ما ينحسب غياب أبداً.
 */
import type {
  PayAdjustmentDto,
  WageClaimDto,
  WorkFileDto,
  WorkLeaveDto,
  WorkOfferDto,
  WorkReviewDto,
} from '@sumu/contracts';
import {
  ABSENCE_WINDOW_DAYS,
  attendanceMoment,
  commissionMinor,
  courseOf,
  isInsured,
  LEAVE_ANSWER_HOURS,
  LEAVE_EVERY_DAYS,
  leaveBalance,
  OBJECTION_HOURS,
  payslipDeductionCap,
  shiftInstant,
  type WorkDayStatus,
} from '@sumu/economy';
import { type Selectable, sql } from 'kysely';
import type { DB } from '../db/schema.ts';
import type { AdjustmentKind } from '../db/work-tables.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { newId } from '../util/ids.ts';
import { dayKey, recentDays } from './books.ts';

type Contract = Selectable<DB['employment_contracts']>;
export type AdjustmentRow = Selectable<DB['pay_adjustments']>;
export type LeaveRow = Selectable<DB['work_leaves']>;
export type OfferRow = Selectable<DB['work_offers']>;
export type ReviewRow = Selectable<DB['work_reviews']>;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** المرن وعن بُعد ما لهم مكان يغيبون عنه. */
export const onSite = (contract: Pick<Contract, 'kind'>): boolean =>
  contract.kind === 'full' || contract.kind === 'part';
const shiftOf = (contract: Pick<Contract, 'shift_start' | 'shift_end'>) =>
  [contract.shift_start, contract.shift_end] as const;

/* ---------- الحضور ---------- */

/** حضور يوم عمل من سجل الرحلات والإجازات، والتسجيل باليد وقت الوردية يثبته. */
export async function attendanceOf(
  db: DbOrTrx,
  contract: Contract,
  day: string,
  cutoff: Date,
): Promise<WorkDayStatus> {
  const at = attendanceMoment(day, shiftOf(contract), cutoff);
  const { rows } = await sql<{
    leave: boolean;
    seen: boolean;
    flying: boolean;
    city: string | null;
    work_city: string | null;
  }>`
    select
      exists (select 1 from work_leaves l where l.contract_id = ${contract.id}
        and l.status = 'approved' and ${day} between l.from_day and l.to_day) as leave,
      exists (select 1 from work_days d where d.contract_id = ${contract.id}
        and d.day_key = ${day} and d.checked_in_at is not null) as seen,
      exists (select 1 from trips t where t.character_id = ${contract.character_id}
        and t.status <> 'cancelled' and t.departs_at <= ${at} and t.arrives_at > ${at}) as flying,
      coalesce(
        (select t.to_city from trips t where t.character_id = ${contract.character_id}
          and t.status <> 'cancelled' and t.arrives_at <= ${at}
          order by t.arrives_at desc limit 1),
        (select t.from_city from trips t where t.character_id = ${contract.character_id}
          and t.status <> 'cancelled' and t.departs_at > ${at}
          order by t.departs_at limit 1),
        (select c.city_id from characters c where c.id = ${contract.character_id})
      ) as city,
      coalesce(
        (select b.city_id from branches b where b.id = ${contract.branch_id}),
        (select o.city_id from job_openings o where o.id = ${contract.opening_id})
      ) as work_city
  `.execute(db);
  const [row] = rows;
  if (row === undefined) return 'present';
  if (row.leave) return 'leave';
  if (row.seen || !onSite(contract) || at < contract.starts_at || row.work_city === null) {
    return 'present';
  }
  return row.flying || row.city !== row.work_city ? 'away' : 'present';
}

/** وين كل موظف هاللحظة بالنسبة لدوامه. */
export async function presenceNow(
  db: DbOrTrx,
  contracts: readonly Pick<Contract, 'id'>[],
  now: Date,
): Promise<ReadonlyMap<string, WorkDayStatus>> {
  if (contracts.length === 0) return new Map();
  const day = dayKey(now);
  const { rows } = await sql<{ id: string; status: WorkDayStatus }>`
    select k.id, case
      when exists (select 1 from work_leaves l where l.contract_id = k.id
        and l.status = 'approved' and ${day} between l.from_day and l.to_day) then 'leave'
      when k.kind in ('flexible', 'remote') then 'present'
      when exists (select 1 from trips t where t.character_id = k.character_id
        and t.status = 'booked' and t.departs_at <= ${now} and t.arrives_at > ${now}) then 'away'
      when coalesce(b.city_id, o.city_id, c.city_id) <> c.city_id then 'away'
      else 'present' end as status
    from employment_contracts k
    join characters c on c.id = k.character_id
    left join branches b on b.id = k.branch_id
    left join job_openings o on o.id = k.opening_id
    where k.id in (${sql.join(contracts.map(({ id }) => id))})
  `.execute(db);
  return new Map(rows.map((row) => [row.id, row.status]));
}

export async function stampDay(
  trx: Trx,
  contract: Contract,
  day: string,
  now: Date,
  set: {
    readonly status: WorkDayStatus;
    readonly checked_in_at?: Date;
    readonly checked_out_at?: Date;
  },
): Promise<void> {
  await trx
    .insertInto('work_days')
    .values({
      contract_id: contract.id,
      world_id: contract.world_id,
      character_id: contract.character_id,
      day_key: day,
      created_at: now,
      ...set,
    })
    .onConflict((oc) => oc.columns(['contract_id', 'day_key']).doUpdateSet(set))
    .execute();
}

/** ساعات الإضافي المقبولة لكل موظف في يوم. تمدد ورديته في قدرة الفرع. */
export async function overtimeOn(
  db: DbOrTrx,
  contracts: readonly Pick<Contract, 'id'>[],
  day: string,
): Promise<ReadonlyMap<string, number>> {
  if (contracts.length === 0) return new Map();
  const rows = await db
    .selectFrom('work_offers')
    .select(['contract_id', 'hours'])
    .where(
      'contract_id',
      'in',
      contracts.map(({ id }) => id),
    )
    .where('kind', '=', 'overtime')
    .where('status', '=', 'accepted')
    .where('day_key', '=', day)
    .execute();
  return new Map(rows.map((row) => [row.contract_id, row.hours ?? 0]));
}

/** آخر تقييم خلال أسبوعين، وكم مرة سجّل حضوره باليد هالأسبوع. */
export async function careRecord(
  db: DbOrTrx,
  contractId: string,
  at: Date,
): Promise<{ stars: number | null; checkIns: number }> {
  const { rows } = await sql<{ stars: number | null; check_ins: bigint }>`
    select
      (select r.final_stars from work_reviews r where r.contract_id = ${contractId}
        and r.created_at > ${new Date(at.getTime() - 14 * DAY)}
        order by r.created_at desc limit 1) as stars,
      (select count(*) from work_days d where d.contract_id = ${contractId}
        and d.day_key > ${dayKey(new Date(at.getTime() - 7 * DAY))}
        and d.checked_in_at is not null) as check_ins
  `.execute(db);
  return { stars: rows[0]?.stars ?? null, checkIns: Number(rows[0]?.check_ins ?? 0) };
}

/* ---------- الإجازات ---------- */

export async function usedLeave(db: DbOrTrx, contractId: string): Promise<number> {
  const { days } = await db
    .selectFrom('work_leaves')
    .select((eb) => eb.fn.coalesce(eb.fn.sum<bigint>('days'), eb.lit(0)).as('days'))
    .where('contract_id', '=', contractId)
    .where('status', 'in', ['requested', 'approved'])
    .executeTakeFirstOrThrow();
  return Number(days);
}

/* ---------- الزيادات والخصومات ---------- */

export interface AdjustmentInput {
  readonly kind: AdjustmentKind;
  readonly code?: AdjustmentRow['code'];
  readonly day: string;
  readonly amountMinor: bigint;
  readonly reason: string;
  readonly by?: string;
  readonly entryId?: string;
}

export async function addAdjustment(
  trx: Trx,
  deps: Deps,
  contract: Contract,
  input: AdjustmentInput,
): Promise<string> {
  const id = newId(deps);
  await trx
    .insertInto('pay_adjustments')
    .values({
      id,
      world_id: contract.world_id,
      contract_id: contract.id,
      character_id: contract.character_id,
      kind: input.kind,
      code: input.code ?? null,
      day_key: input.day,
      amount_minor: input.amountMinor,
      reason: input.reason,
      status: input.entryId === undefined ? 'pending' : 'applied',
      payroll_entry_id: input.entryId ?? null,
      created_by: input.by ?? null,
      created_at: deps.clock.now(),
    })
    .execute();
  return id;
}

export interface Extras {
  readonly attendance: WorkDayStatus;
  readonly extraMinor: bigint;
  readonly deductionMinor: bigint;
  readonly commissionMinor: bigint;
  readonly apply: readonly string[];
  readonly cancel: readonly { readonly id: string; readonly why: string }[];
}

/** مبيعات الفرع اللي تنحسب عليها عمولة هذا الكشف: يوم أمس كامل، والكشف الأخير يضم اليوم. */
async function commissionOf(
  db: DbOrTrx,
  contract: Contract,
  day: string,
  final: boolean,
): Promise<bigint> {
  if (contract.commission_bps === 0 || contract.branch_id === null) return 0n;
  const noon = shiftInstant(day, 12);
  const days = [dayKey(new Date(noon.getTime() - DAY)), ...(final ? [day] : [])].filter(
    (key) => key > dayKey(contract.starts_at),
  );
  if (days.length === 0) return 0n;
  const { sales } = await db
    .selectFrom('company_books')
    .select((eb) => eb.fn.coalesce(eb.fn.sum<bigint>('amount_minor'), eb.lit(0)).as('sales'))
    .where('unit_id', '=', contract.branch_id)
    .where('line', '=', 'sales')
    .where('day_key', 'in', days)
    .executeTakeFirstOrThrow();
  return commissionMinor(BigInt(sales), contract.commission_bps, contract.daily_wage_minor);
}

/** ما يدخل كشف فترة فوق الأساسي والبدلات وتحته. الخصم له سقف، والزايد ينتظر كشفاً ثاني. */
export async function extrasOf(
  db: DbOrTrx,
  contract: Contract,
  day: string,
  until: Date,
  wageMinor: bigint,
  final: boolean,
): Promise<Extras> {
  const attendance = await attendanceOf(db, contract, day, until);
  // جهات النظام ما تزيد ولا تخصم، إلا تصفية الإجازات في الكشف الأخير.
  const [pending, commission] =
    contract.company_id === null && !final
      ? [[], 0n]
      : await Promise.all([
          db
            .selectFrom('pay_adjustments')
            .selectAll()
            .where('contract_id', '=', contract.id)
            .where('status', '=', 'pending')
            .where('day_key', '<=', day)
            .orderBy('created_at')
            .orderBy('id')
            .execute(),
          commissionOf(db, contract, day, final),
        ]);
  const cap = payslipDeductionCap(wageMinor);
  const apply: string[] = [];
  const cancel: { id: string; why: string }[] = [];
  let extra = commission;
  let deducted = 0n;
  for (const row of pending) {
    if (row.kind === 'deduction') {
      if (deducted + row.amount_minor <= cap) {
        deducted += row.amount_minor;
        apply.push(row.id);
      } else if (final) cancel.push({ id: row.id, why: 'سقط بانتهاء العقد' });
    } else if (row.kind === 'overtime' && attendance !== 'present') {
      cancel.push({ id: row.id, why: 'ما كنت في دوامك ذاك اليوم' });
    } else {
      extra += row.amount_minor;
      apply.push(row.id);
    }
  }
  return {
    attendance,
    extraMinor: extra,
    deductionMinor: deducted,
    commissionMinor: commission,
    apply,
    cancel,
  };
}

/** يربط السطور بكشفها. الكشف مكتوب من المستدعي قبلها. */
export async function settleExtras(
  trx: Trx,
  deps: Deps,
  contract: Contract,
  day: string,
  extras: Extras,
  entryId: string,
): Promise<void> {
  if (extras.commissionMinor > 0n) {
    await addAdjustment(trx, deps, contract, {
      kind: 'commission',
      day,
      amountMinor: extras.commissionMinor,
      reason: 'عمولة من مبيعات الفرع',
      entryId,
    });
  }
  if (extras.apply.length > 0) {
    await trx
      .updateTable('pay_adjustments')
      .set({ status: 'applied', payroll_entry_id: entryId })
      .where('id', 'in', extras.apply)
      .execute();
  }
  for (const { id, why } of extras.cancel) {
    await trx
      .updateTable('pay_adjustments')
      .set({ status: 'cancelled', outcome: why })
      .where('id', '=', id)
      .execute();
  }
}

/** بعد صرف الفترة: التعديل المقبول يبدأ، وإضافي اليوم يتقفل. */
export async function applyAccepted(trx: Trx, contractId: string, cutoff: Date): Promise<void> {
  const change = await trx
    .selectFrom('work_offers')
    .selectAll()
    .where('contract_id', '=', contractId)
    .where('kind', '=', 'change')
    .where('status', '=', 'accepted')
    .where('effective_at', '<=', cutoff)
    .orderBy('effective_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (change !== undefined) {
    await trx
      .updateTable('employment_contracts')
      .set({
        ...(change.title === null ? {} : { job_title: change.title }),
        ...(change.daily_wage_minor === null ? {} : { daily_wage_minor: change.daily_wage_minor }),
        allowance_minor: change.allowance_minor ?? 0n,
        transport_minor: change.transport_minor ?? 0n,
        commission_bps: change.commission_bps ?? 0,
      })
      .where('id', '=', contractId)
      .execute();
  }
  await trx
    .updateTable('work_offers')
    .set({ status: 'done', closed_at: cutoff })
    .where('contract_id', '=', contractId)
    .where('status', '=', 'accepted')
    .where((eb) =>
      eb.or([
        eb.and([eb('kind', '=', 'change'), eb('effective_at', '<=', cutoff)]),
        eb.and([eb('kind', '=', 'overtime'), eb('day_key', '<=', dayKey(cutoff))]),
      ]),
    )
    .execute();
}

/** قبل الكشف الأخير: يقفل المفتوح، ويحط بدل الإجازات اللي ما أخذها وتعويض الفصل إن وجب. */
export async function closeFile(
  trx: Trx,
  deps: Deps,
  contract: Contract,
  compensationMinor: bigint,
): Promise<void> {
  const now = deps.clock.now();
  const today = dayKey(now);
  await trx
    .updateTable('work_offers')
    .set({ status: 'cancelled', closed_at: now })
    .where('contract_id', '=', contract.id)
    .where('status', 'in', ['open', 'accepted'])
    .where('kind', '<>', 'overtime')
    .execute();
  await trx
    .updateTable('work_offers')
    .set({ status: 'cancelled', closed_at: now })
    .where('contract_id', '=', contract.id)
    .where('status', '=', 'open')
    .execute();
  await trx
    .updateTable('work_leaves')
    .set({ status: 'cancelled', decided_at: now })
    .where('contract_id', '=', contract.id)
    .where((eb) =>
      eb.or([
        eb('status', '=', 'requested'),
        eb.and([eb('status', '=', 'approved'), eb('from_day', '>', today)]),
      ]),
    )
    .execute();
  const left = leaveBalance(contract.paid_days, await usedLeave(trx, contract.id));
  if (left > 0) {
    await addAdjustment(trx, deps, contract, {
      kind: 'leave',
      day: today,
      amountMinor: contract.daily_wage_minor * BigInt(left),
      reason: `بدل إجازات ما أخذتها (${left})`,
    });
  }
  if (compensationMinor > 0n) {
    await addAdjustment(trx, deps, contract, {
      kind: 'compensation',
      day: today,
      amountMinor: compensationMinor,
      reason: 'تعويض إنهاء العقد من جهة العمل',
    });
  }
}

export const hasPending = async (db: DbOrTrx, contractId: string): Promise<boolean> =>
  (await db
    .selectFrom('pay_adjustments')
    .select('id')
    .where('contract_id', '=', contractId)
    .where('status', '=', 'pending')
    .limit(1)
    .executeTakeFirst()) !== undefined;

/** حذف حساب الموظف يقفل كل مفتوح في ملفه. */
export async function dropFiles(trx: Trx, ids: readonly string[], now: Date): Promise<void> {
  await trx
    .updateTable('work_offers')
    .set({ status: 'cancelled', closed_at: now })
    .where('character_id', 'in', ids)
    .where('status', 'in', ['open', 'accepted'])
    .execute();
  await trx
    .updateTable('work_leaves')
    .set({ status: 'cancelled', decided_at: now })
    .where('character_id', 'in', ids)
    .where('status', '=', 'requested')
    .execute();
  await trx
    .updateTable('pay_adjustments')
    .set({ status: 'cancelled', outcome: 'سقط بانتهاء العقد' })
    .where('character_id', 'in', ids)
    .where('status', '=', 'pending')
    .execute();
}

/* ---------- العرض ---------- */

const openTo = (at: Date, now: Date) => at.getTime() + OBJECTION_HOURS * HOUR > now.getTime();

export const adjustmentDto = (row: AdjustmentRow, now: Date): PayAdjustmentDto => ({
  id: row.id,
  kind: row.kind,
  code: row.code,
  day: row.day_key,
  amountMinor: row.amount_minor.toString(),
  reason: row.reason,
  status: row.status,
  createdAt: row.created_at.toISOString(),
  objection: row.objection,
  outcome: row.outcome,
  canObject:
    row.kind === 'deduction' &&
    row.objected_at === null &&
    (row.status === 'pending' || row.status === 'applied') &&
    openTo(row.created_at, now),
});

export const reviewDto = (row: ReviewRow, now: Date): WorkReviewDto => ({
  id: row.id,
  stars: row.stars,
  finalStars: row.final_stars,
  note: row.note,
  createdAt: row.created_at.toISOString(),
  objection: row.objection,
  outcome: row.outcome,
  canObject: row.objected_at === null && openTo(row.created_at, now),
});

export const leaveDto = (row: LeaveRow, now: Date): WorkLeaveDto => ({
  id: row.id,
  fromDay: row.from_day,
  toDay: row.to_day,
  days: row.days,
  note: row.note,
  status: row.status,
  reason: row.reason,
  answerBy:
    row.status === 'requested'
      ? new Date(row.created_at.getTime() + LEAVE_ANSWER_HOURS * HOUR).toISOString()
      : null,
  canCancel:
    row.status === 'requested' || (row.status === 'approved' && row.from_day > dayKey(now)),
});

const offerDto = (row: OfferRow): WorkOfferDto => {
  const course = row.course_id === null ? undefined : courseOf(row.course_id);
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    title: row.title,
    dailyWageMinor: row.daily_wage_minor?.toString() ?? null,
    housingMinor:
      row.allowance_minor === null
        ? null
        : (row.allowance_minor - (row.transport_minor ?? 0n)).toString(),
    transportMinor: row.transport_minor?.toString() ?? null,
    commissionBps: row.commission_bps,
    hours: row.hours,
    day: row.day_key,
    course: course === undefined ? null : { id: course.id, name: course.name, hours: course.hours },
    amountMinor: row.amount_minor?.toString() ?? null,
    expiresAt: row.expires_at.toISOString(),
    effectiveAt: row.effective_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
};

/** ذمم الموظف على جهة عمله: المستحق والمدفوع والمتبقي ومرجعها. */
async function claimsOf(db: DbOrTrx, contract: Contract): Promise<WageClaimDto[]> {
  if (contract.company_id === null) return [];
  const rows = await db
    .selectFrom('company_claims')
    .selectAll()
    .where('company_id', '=', contract.company_id)
    .where('kind', '=', 'wages')
    .where('creditor_kind', '=', 'character')
    .where('creditor_id', '=', contract.character_id)
    .orderBy('created_at', 'desc')
    .limit(20)
    .execute();
  return rows.map((row) => ({
    id: row.id,
    reference: row.reference,
    subject: row.subject,
    currency: contract.currency,
    amountMinor: row.amount_minor.toString(),
    paidMinor: row.paid_minor.toString(),
    leftMinor: (row.status === 'open' ? row.amount_minor - row.paid_minor : 0n).toString(),
    status: row.status,
    dueAt: row.due_at.toISOString(),
    createdAt: row.created_at.toISOString(),
  }));
}

export async function absencesOf(db: DbOrTrx, contractId: string, now: Date): Promise<string[]> {
  const rows = await db
    .selectFrom('work_days')
    .select('day_key')
    .where('contract_id', '=', contractId)
    .where('status', '=', 'away')
    .where('day_key', 'in', recentDays(now, ABSENCE_WINDOW_DAYS))
    .orderBy('day_key', 'desc')
    .execute();
  return rows.map((row) => row.day_key);
}

/** نافذة تسجيل الحضور: من نصف ساعة قبل الوردية لآخرها، والمرن طول اليوم. */
export function shiftWindow(
  contract: Contract,
  now: Date,
): { from: Date; to: Date; open: boolean } {
  const day = dayKey(now);
  const from = shiftInstant(day, contract.shift_start);
  const to = shiftInstant(day, contract.shift_end);
  const inside = now.getTime() >= from.getTime() - HOUR / 2 && now < to;
  return { from, to, open: contract.status === 'active' && (inside || !onSite(contract)) };
}

export async function workFile(db: DbOrTrx, contract: Contract, now: Date): Promise<WorkFileDto> {
  const today = dayKey(now);
  const [presence, days, leaves, adjustments, offers, reviews, claims, used, absences] =
    await Promise.all([
      presenceNow(db, [contract], now),
      db
        .selectFrom('work_days')
        .selectAll()
        .where('contract_id', '=', contract.id)
        .orderBy('day_key', 'desc')
        .limit(14)
        .execute(),
      db
        .selectFrom('work_leaves')
        .selectAll()
        .where('contract_id', '=', contract.id)
        .orderBy('created_at', 'desc')
        .limit(20)
        .execute(),
      db
        .selectFrom('pay_adjustments')
        .selectAll()
        .where('contract_id', '=', contract.id)
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc')
        .limit(40)
        .execute(),
      db
        .selectFrom('work_offers')
        .selectAll()
        .where('contract_id', '=', contract.id)
        .orderBy('created_at', 'desc')
        .limit(10)
        .execute(),
      db
        .selectFrom('work_reviews')
        .selectAll()
        .where('contract_id', '=', contract.id)
        .orderBy('created_at', 'desc')
        .limit(10)
        .execute(),
      claimsOf(db, contract),
      usedLeave(db, contract.id),
      absencesOf(db, contract.id, now),
    ]);
  const active = contract.status === 'active';
  const status = presence.get(contract.id) ?? 'present';
  const own = days.find((row) => row.day_key === today);
  const window = shiftWindow(contract, now);
  return {
    housingMinor: (contract.allowance_minor - contract.transport_minor).toString(),
    transportMinor: contract.transport_minor.toString(),
    commissionBps: contract.commission_bps,
    insured: isInsured(contract.kind),
    today: {
      status,
      shiftFrom: window.from.toISOString(),
      shiftTo: window.to.toISOString(),
      canCheckIn: window.open && status === 'present' && (own?.checked_in_at ?? null) === null,
      canCheckOut:
        active && (own?.checked_in_at ?? null) !== null && (own?.checked_out_at ?? null) === null,
      checkedInAt: own?.checked_in_at?.toISOString() ?? null,
      checkedOutAt: own?.checked_out_at?.toISOString() ?? null,
    },
    days: days.map((row) => ({
      day: row.day_key,
      status: row.status,
      checkedInAt: row.checked_in_at?.toISOString() ?? null,
      checkedOutAt: row.checked_out_at?.toISOString() ?? null,
    })),
    absences: absences.length,
    leave: {
      balance: active ? leaveBalance(contract.paid_days, used) : 0,
      everyDays: LEAVE_EVERY_DAYS,
      items: leaves.map((row) => leaveDto(row, now)),
    },
    adjustments: adjustments.map((row) => adjustmentDto(row, now)),
    offers: offers.map(offerDto),
    reviews: reviews.map((row) => reviewDto(row, now)),
    claims,
  };
}
