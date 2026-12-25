/**
 * طلبات الموظف على ملفه (القسمان 13 و14): الحضور والإجازة والاعتراض والرد على العروض.
 *
 * الاعتراض ينحسم من السجل المثبت في لحظته: ما ما يثبته السجل يرجع للموظف، وما يبقى على كلمة
 * صاحب العمل وحده. والإجازة اللي ما رد عليها أحد خلال يوم تنقبل من نفسها.
 */
import type { PayAdjustmentDto, WorkLeaveDto, WorkReviewDto } from '@sumu/contracts';
import {
  courseOf,
  LEAVE_AHEAD_DAYS,
  LEAVE_ANSWER_HOURS,
  leaveBalance,
  measuredStars,
  nextDailyOccurrence,
  OBJECTION_HOURS,
  REVIEW_EVERY_DAYS,
  shiftInstant,
} from '@sumu/economy';
import { lockFor } from '../db/lock.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { book, dayKey } from './books.ts';
import { workCityOf } from './careers.ts';
import { addClaim } from './claims.ts';
import { controls, tellCompany } from './companies.ts';
import { emit, notify } from './events.ts';
import { once } from './idempotency.ts';
import { audienceOf, company as firm, settle } from './party.ts';
import { type ContractRow, graceEnd, payClock, payFromEmployer } from './payroll.ts';
import type { PlayerActor } from './players.ts';
import { startCourse } from './study.ts';
import { requirePresence } from './whereabouts.ts';
import {
  addAdjustment,
  adjustmentDto,
  leaveDto,
  type LeaveRow,
  type OfferRow,
  reviewDto,
  shiftWindow,
  stampDay,
  usedLeave,
} from './work-record.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/* ---------- الأقفال والتبليغ ---------- */

/** عقد اللاعب نفسه مقفلاً: الشركة أولاً ثم العقد، نفس ترتيب الصرف والفصل. */
async function ownContract(trx: Trx, actor: PlayerActor, id: string): Promise<ContractRow> {
  const seen = found(
    await trx
      .selectFrom('employment_contracts')
      .select('company_id')
      .where('id', '=', id)
      .where('character_id', '=', actor.characterId)
      .executeTakeFirst(),
  );
  if (seen.company_id !== null) await lockFor(trx, 'company', seen.company_id);
  return trx
    .selectFrom('employment_contracts')
    .selectAll()
    .where('id', '=', id)
    .forUpdate()
    .executeTakeFirstOrThrow();
}

/** من يقدر يقرر في موظفي فرع: المالك المسيطر والمدير التنفيذي ومدير الفرع نفسه. */
async function deciders(
  db: DbOrTrx,
  contract: Pick<ContractRow, 'company_id' | 'branch_id'>,
): Promise<string[]> {
  const companyId = found(contract.company_id);
  const roles = await db
    .selectFrom('company_roles')
    .select(['character_id', 'role', 'branch_id'])
    .where('company_id', '=', companyId)
    .execute();
  const ids = new Set(
    roles
      .filter(
        (row) =>
          row.role === 'ceo' ||
          (row.role === 'branch_manager' && row.branch_id === contract.branch_id),
      )
      .map((row) => row.character_id),
  );
  for (const id of await audienceOf(db, companyId)) {
    if (!ids.has(id) && (await controls(db, id, companyId))) ids.add(id);
  }
  if (ids.size > 0) return [...ids];
  const { founder_id: founder } = await db
    .selectFrom('companies')
    .select('founder_id')
    .where('id', '=', companyId)
    .executeTakeFirstOrThrow();
  return [founder];
}

/** يبلّغ أصحاب القرار بطلب أو رد من موظف، ويحدّث شاشات الشركة. */
async function tellDeciders(
  trx: Trx,
  deps: Deps,
  contract: ContractRow,
  eventKey: string,
  subject: string,
): Promise<void> {
  const companyId = found(contract.company_id);
  const { display_name: name } = await trx
    .selectFrom('characters')
    .select('display_name')
    .where('id', '=', contract.character_id)
    .executeTakeFirstOrThrow();
  const ids = (await deciders(trx, contract)).filter((id) => id !== contract.character_id);
  for (const characterId of ids) {
    await notify(trx, deps, {
      worldId: contract.world_id,
      characterId,
      eventKey,
      kind: 'staff_request',
      subject: `${name}: ${subject}`,
      link: { type: 'module', id: 'company_hub', ref: `people:${companyId}` },
    });
  }
  await tellCompany(trx, deps, contract.world_id, companyId, [
    { characterId: contract.character_id, types: ['career'] },
    ...ids.map((characterId) => ({ characterId, types: ['notification'] as const })),
  ]);
}

/** ملاحظة على ملف الموظف نفسه. */
export async function tellEmployee(
  trx: Trx,
  deps: Deps,
  contract: Pick<ContractRow, 'id' | 'world_id' | 'character_id' | 'currency'>,
  input: {
    readonly key: string;
    readonly subject: string;
    readonly kind?: 'work_note' | 'work_offer';
    readonly amountMinor?: bigint;
  },
): Promise<void> {
  await notify(trx, deps, {
    worldId: contract.world_id,
    characterId: contract.character_id,
    eventKey: input.key,
    kind: input.kind ?? 'work_note',
    subject: input.subject,
    ...(input.amountMinor === undefined
      ? {}
      : { amountMinor: input.amountMinor, currency: contract.currency }),
    link: { type: 'module', id: 'jobs', ref: `contract:${contract.id}` },
  });
}

/* ---------- الحضور ---------- */

export async function attend(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  action: 'in' | 'out',
): Promise<void> {
  await transact(deps, async (trx) => {
    const contract = await ownContract(trx, actor, id);
    if (contract.status !== 'active') throw new AppError('STAGE_PASSED');
    const now = deps.clock.now();
    const today = dayKey(now);
    const row = await trx
      .selectFrom('work_days')
      .selectAll()
      .where('contract_id', '=', id)
      .where('day_key', '=', today)
      .executeTakeFirst();
    if (action === 'out') {
      if (row === undefined || row.checked_in_at === null) throw new AppError('STAGE_PASSED');
      if (row.checked_out_at !== null) return;
      await stampDay(trx, contract, today, now, { status: row.status, checked_out_at: now });
    } else {
      if ((row?.checked_in_at ?? null) !== null) return;
      const window = shiftWindow(contract, now);
      if (!window.open) throw new AppError('SHIFT_OVER', { from: window.from.toISOString() });
      const leave = await trx
        .selectFrom('work_leaves')
        .select('id')
        .where('contract_id', '=', id)
        .where('status', '=', 'approved')
        .where('from_day', '<=', today)
        .where('to_day', '>=', today)
        .executeTakeFirst();
      if (leave !== undefined) throw new AppError('ON_LEAVE');
      if (contract.kind === 'full' || contract.kind === 'part') {
        const city = await workCityOf(trx, contract);
        await requirePresence(trx, actor.characterId, now, city ?? undefined);
      }
      await stampDay(trx, contract, today, now, { status: 'present', checked_in_at: now });
    }
    await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['career'] }]);
  });
}

/* ---------- الإجازة ---------- */

const plusDays = (key: string, days: number) =>
  dayKey(new Date(shiftInstant(key, 12).getTime() + days * DAY));

export async function requestLeave(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { fromDay: string; days: number; note: string },
): Promise<WorkLeaveDto> {
  const { leaveId } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'work.leave',
      key,
      request: { id, input },
    },
    async (trx) => {
      const contract = await ownContract(trx, actor, id);
      if (contract.status !== 'active') throw new AppError('STAGE_PASSED');
      const now = deps.clock.now();
      const clock = await payClock(trx, now);
      // اليوم اللي انصرف كشفه خلاص، فأول يوم متاح هو يوم الكشف الجاي.
      const first = dayKey(nextDailyOccurrence(now, clock.at, clock.zone));
      const toDay = plusDays(input.fromDay, input.days - 1);
      if (input.fromDay < first || toDay > plusDays(first, LEAVE_AHEAD_DAYS)) {
        throw new AppError('VALIDATION', { field: 'fromDay', first });
      }
      const balance = leaveBalance(contract.paid_days, await usedLeave(trx, id));
      if (balance < input.days) throw new AppError('LEAVE_SHORT', { balance });
      const clash = await trx
        .selectFrom('work_leaves')
        .select('id')
        .where('contract_id', '=', id)
        .where('status', 'in', ['requested', 'approved'])
        .where('from_day', '<=', toDay)
        .where('to_day', '>=', input.fromDay)
        .executeTakeFirst();
      if (clash !== undefined) throw new AppError('STAGE_PASSED', { field: 'fromDay' });
      // جهات النظام توافق مباشرة ما دام الرصيد يغطي.
      const direct = contract.company_id === null;
      const newLeaveId = newId(deps);
      await trx
        .insertInto('work_leaves')
        .values({
          id: newLeaveId,
          world_id: contract.world_id,
          contract_id: id,
          character_id: actor.characterId,
          from_day: input.fromDay,
          to_day: toDay,
          days: input.days,
          note: input.note === '' ? null : input.note,
          status: direct ? 'approved' : 'requested',
          decided_by: null,
          reason: null,
          created_at: now,
          decided_at: direct ? now : null,
        })
        .execute();
      if (direct) {
        await emit(trx, deps, actor.worldId, [
          { characterId: actor.characterId, types: ['career'] },
        ]);
      } else {
        await tellDeciders(trx, deps, contract, `leave:${newLeaveId}`, 'يطلب إجازة مدفوعة');
      }
      return { leaveId: newLeaveId };
    },
  );
  const row = await deps.db
    .selectFrom('work_leaves')
    .selectAll()
    .where('id', '=', leaveId)
    .executeTakeFirstOrThrow();
  return leaveDto(row, deps.clock.now());
}

export async function cancelLeave(deps: Deps, actor: PlayerActor, id: string): Promise<void> {
  await transact(deps, async (trx) => {
    const seen = found(
      await trx
        .selectFrom('work_leaves')
        .select('contract_id')
        .where('id', '=', id)
        .where('character_id', '=', actor.characterId)
        .executeTakeFirst(),
    );
    const contract = await ownContract(trx, actor, seen.contract_id);
    const now = deps.clock.now();
    const leave = await trx
      .selectFrom('work_leaves')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirstOrThrow();
    if (!leaveDto(leave, now).canCancel) throw new AppError('STAGE_PASSED');
    await trx
      .updateTable('work_leaves')
      .set({ status: 'cancelled', decided_at: now })
      .where('id', '=', id)
      .execute();
    if (contract.company_id === null) {
      await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['career'] }]);
    } else {
      await tellCompany(trx, deps, contract.world_id, contract.company_id, [
        { characterId: actor.characterId, types: ['career'] },
      ]);
    }
  });
}

/** الموافقة، سواء من صاحب القرار أو بانتهاء المهلة. يوم انحسب غياباً قبلها يتصحح في السجل. */
export async function approveLeave(
  trx: Trx,
  deps: Deps,
  leave: LeaveRow,
  by: string | null,
  reason: string | null,
): Promise<void> {
  const now = deps.clock.now();
  await trx
    .updateTable('work_leaves')
    .set({ status: 'approved', decided_by: by, reason, decided_at: now })
    .where('id', '=', leave.id)
    .execute();
  await trx
    .updateTable('work_days')
    .set({ status: 'leave' })
    .where('contract_id', '=', leave.contract_id)
    .where('status', '=', 'away')
    .where('day_key', '>=', leave.from_day)
    .where('day_key', '<=', leave.to_day)
    .execute();
  await trx
    .updateTable('pay_adjustments')
    .set({ status: 'cancelled', outcome: 'إجازتك انقبلت لهذا اليوم' })
    .where('contract_id', '=', leave.contract_id)
    .where('kind', '=', 'deduction')
    .where('code', '=', 'absence')
    .where('status', '=', 'pending')
    .where('day_key', '>=', leave.from_day)
    .where('day_key', '<=', leave.to_day)
    .execute();
}

/* ---------- الاعتراض ---------- */

const stillOpen = (row: { created_at: Date; objected_at: Date | null }, now: Date) =>
  row.objected_at === null && row.created_at.getTime() + OBJECTION_HOURS * HOUR > now.getTime();

/** هل كان لهذا اليوم طلب إجازة معلق أو مقبول؟ */
const askedForLeave = async (db: DbOrTrx, contractId: string, day: string): Promise<boolean> =>
  (await db
    .selectFrom('work_leaves')
    .select('id')
    .where('contract_id', '=', contractId)
    .where('status', 'in', ['requested', 'approved'])
    .where('from_day', '<=', day)
    .where('to_day', '>=', day)
    .executeTakeFirst()) !== undefined;

export async function objectDeduction(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  note: string,
): Promise<PayAdjustmentDto> {
  return transact(deps, async (trx) => {
    const seen = found(
      await trx
        .selectFrom('pay_adjustments')
        .select('contract_id')
        .where('id', '=', id)
        .where('character_id', '=', actor.characterId)
        .where('kind', '=', 'deduction')
        .executeTakeFirst(),
    );
    const contract = await ownContract(trx, actor, seen.contract_id);
    const now = deps.clock.now();
    const row = await trx
      .selectFrom('pay_adjustments')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirstOrThrow();
    if (!stillOpen(row, now) || (row.status !== 'pending' && row.status !== 'applied')) {
      throw new AppError('STAGE_PASSED');
    }
    // السبب الثابت في السجل يبقى، وما عداه يرجع: كلمة صاحب العمل وحدها ما تكفي لخصم أجر.
    const stands =
      row.code === 'mistakes' ||
      (row.code === 'absence' && !(await askedForLeave(trx, contract.id, row.day_key)));
    const outcome = stands
      ? row.code === 'absence'
        ? 'السجل يثبت غيابك ذاك اليوم وما كان له طلب إجازة، فالخصم ثابت'
        : 'أخطاء مهام ذاك اليوم مثبتة في السجل، فالخصم ثابت'
      : row.code === 'absence'
        ? 'كان لك طلب إجازة على ذاك اليوم، فرجع لك الخصم'
        : 'ما فيه سجل يثبت السبب، فرجع لك الخصم';
    const status = stands ? row.status : row.status === 'pending' ? 'cancelled' : 'returned';
    const updated = await trx
      .updateTable('pay_adjustments')
      .set({ objection: note, objected_at: now, outcome, status })
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirstOrThrow();
    if (status === 'returned') await giveBack(trx, deps, contract, id, row.amount_minor);
    await tellEmployee(trx, deps, contract, {
      key: `objection:${id}`,
      subject: outcome,
      amountMinor: row.amount_minor,
    });
    if (contract.company_id !== null) {
      await tellDeciders(
        trx,
        deps,
        contract,
        `objection:${id}`,
        stands ? 'اعترض على خصم وثبت من السجل' : 'اعترض على خصم ورجع له لأن السجل ما يثبته',
      );
    }
    await emit(trx, deps, actor.worldId, [
      { characterId: actor.characterId, types: ['balance', 'notification', 'career'] },
    ]);
    return adjustmentDto(updated, now);
  });
}

/** خصم نزل في كشف مدفوع يرجع من خزينة الشركة، والناقص منه ذمة أجور عليها. */
async function giveBack(
  trx: Trx,
  deps: Deps,
  contract: ContractRow,
  id: string,
  amountMinor: bigint,
): Promise<void> {
  const now = deps.clock.now();
  const paid = await payFromEmployer(trx, deps, contract, {
    amountMinor,
    kind: 'salary',
    dedupeKey: `deduction-return:${id}`,
  });
  if (contract.company_id === null) return;
  await book(
    trx,
    { worldId: contract.world_id, companyId: contract.company_id, branchId: contract.branch_id },
    now,
    'wages',
    -amountMinor,
  );
  if (paid.paidMinor < amountMinor) {
    await addClaim(
      trx,
      deps,
      { id: contract.company_id, world_id: contract.world_id },
      {
        kind: 'wages',
        subject: `خصم رجع لصاحبه: ${contract.job_title}`,
        amountMinor: amountMinor - paid.paidMinor,
        creditor: { kind: 'character', id: contract.character_id },
        dueAt: await graceEnd(trx, now),
      },
    );
  }
}

export async function objectReview(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  note: string,
): Promise<WorkReviewDto> {
  return transact(deps, async (trx) => {
    const seen = found(
      await trx
        .selectFrom('work_reviews')
        .select('contract_id')
        .where('id', '=', id)
        .where('character_id', '=', actor.characterId)
        .executeTakeFirst(),
    );
    const contract = await ownContract(trx, actor, seen.contract_id);
    const now = deps.clock.now();
    const row = await trx
      .selectFrom('work_reviews')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirstOrThrow();
    if (!stillOpen(row, now)) throw new AppError('STAGE_PASSED');
    const record = measuredStars(await recordBefore(trx, contract.id, row.created_at));
    const stars = Math.max(row.stars, record);
    const outcome =
      stars > row.stars
        ? `سجلك المقاس يساوي ${record} من 5، فارتفع تقييمك له`
        : `سجلك المقاس يساوي ${record} من 5، فالتقييم ثابت`;
    const updated = await trx
      .updateTable('work_reviews')
      .set({ objection: note, objected_at: now, outcome, final_stars: stars })
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirstOrThrow();
    if (contract.company_id !== null) {
      await tellDeciders(
        trx,
        deps,
        contract,
        `review-objection:${id}`,
        stars > row.stars ? 'اعترض على تقييمه وارتفع من السجل' : 'اعترض على تقييمه وثبت من السجل',
      );
    }
    return reviewDto(updated, now);
  });
}

/** حضور الأسبوع اللي قبل التقييم وصحة مهامه. */
async function recordBefore(db: DbOrTrx, contractId: string, at: Date) {
  const from = dayKey(new Date(at.getTime() - REVIEW_EVERY_DAYS * DAY));
  const to = dayKey(at);
  const [days, tasks] = await Promise.all([
    db
      .selectFrom('work_days')
      .select('status')
      .where('contract_id', '=', contractId)
      .where('day_key', '>', from)
      .where('day_key', '<=', to)
      .execute(),
    db
      .selectFrom('work_tasks')
      .select('status')
      .where('contract_id', '=', contractId)
      .where('period_key', '>', from)
      .where('period_key', '<=', to)
      .where('status', '<>', 'open')
      .execute(),
  ]);
  return {
    days: days.length,
    away: days.filter((row) => row.status === 'away').length,
    correct: tasks.filter((row) => row.status === 'correct').length,
    wrong: tasks.filter((row) => row.status === 'wrong').length,
  };
}

/* ---------- عروض صاحب العمل ---------- */

const OFFER_NAME: Readonly<Record<OfferRow['kind'], string>> = {
  change: 'تعديل العقد',
  overtime: 'العمل الإضافي',
  training: 'التدريب',
};

export async function answerWorkOffer(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  yes: boolean,
): Promise<void> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'work.offer',
      key,
      request: { id, yes },
    },
    async (trx) => {
      const seen = found(
        await trx
          .selectFrom('work_offers')
          .select('contract_id')
          .where('id', '=', id)
          .where('character_id', '=', actor.characterId)
          .executeTakeFirst(),
      );
      const contract = await ownContract(trx, actor, seen.contract_id);
      const now = deps.clock.now();
      const offer = await trx
        .selectFrom('work_offers')
        .selectAll()
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (contract.status !== 'active') throw new AppError('STAGE_PASSED');
      if (offer.status === 'expired' || (offer.status === 'open' && offer.expires_at <= now)) {
        throw new AppError('OFFER_EXPIRED');
      }
      if (offer.status !== 'open') throw new AppError('STAGE_PASSED');
      if (yes) await takeOffer(trx, deps, contract, offer);
      else {
        await trx
          .updateTable('work_offers')
          .set({ status: 'declined', closed_at: now })
          .where('id', '=', id)
          .execute();
      }
      await tellDeciders(
        trx,
        deps,
        contract,
        `work-offer:${id}`,
        `${yes ? 'قبل' : 'اعتذر عن'} ${OFFER_NAME[offer.kind]}`,
      );
      return {};
    },
  );
}

async function takeOffer(
  trx: Trx,
  deps: Deps,
  contract: ContractRow,
  offer: OfferRow,
): Promise<void> {
  const now = deps.clock.now();
  const close = (set: { status: 'accepted' | 'done'; effective_at?: Date; closed_at?: Date }) =>
    trx.updateTable('work_offers').set(set).where('id', '=', offer.id).execute();
  switch (offer.kind) {
    case 'change': {
      const clock = await payClock(trx, now);
      await close({
        status: 'accepted',
        effective_at: nextDailyOccurrence(now, clock.at, clock.zone),
      });
      return;
    }
    case 'overtime':
      await addAdjustment(trx, deps, contract, {
        kind: 'overtime',
        day: found(offer.day_key),
        amountMinor: found(offer.amount_minor),
        reason: `عمل إضافي، ساعاته ${offer.hours ?? 0}`,
        by: offer.created_by,
      });
      await close({ status: 'accepted' });
      return;
    case 'training': {
      const course = found(courseOf(offer.course_id ?? ''));
      const companyId = found(contract.company_id);
      const amountMinor = found(offer.amount_minor);
      await startCourse(
        trx,
        deps,
        { characterId: contract.character_id, worldId: contract.world_id },
        course,
        async () => {
          if (amountMinor === 0n) return;
          await settle(trx, deps, {
            worldId: contract.world_id,
            kind: 'course_fee',
            dedupeKey: `work-training:${offer.id}`,
            currency: contract.currency,
            from: firm(companyId),
            to: { system: 'market' },
            amountMinor,
            fromKind: 'course_fee',
            toKind: 'course_fee',
            subject: course.name,
          });
          await book(
            trx,
            { worldId: contract.world_id, companyId, branchId: contract.branch_id },
            now,
            'other',
            -amountMinor,
          );
        },
      );
      await close({ status: 'done', closed_at: now });
    }
  }
}

/* ---------- المهل ---------- */

const BATCH = 50;

/** عروض خلصت مهلتها، وإجازات ما رد عليها أحد خلال يوم فتنقبل من نفسها. */
export async function sweepWorkFiles(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const expired = await trx
    .updateTable('work_offers')
    .set({ status: 'expired', closed_at: now })
    .where('id', 'in', (eb) =>
      eb
        .selectFrom('work_offers')
        .select('id')
        .where('status', '=', 'open')
        .where('expires_at', '<=', now)
        .orderBy('expires_at')
        .limit(BATCH)
        .forUpdate()
        .skipLocked(),
    )
    .returning(['world_id', 'character_id'])
    .execute();
  const waiting = await trx
    .selectFrom('work_leaves')
    .selectAll()
    .where('status', '=', 'requested')
    .where('created_at', '<=', new Date(now.getTime() - LEAVE_ANSWER_HOURS * HOUR))
    .orderBy('created_at')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const leave of waiting) {
    await approveLeave(trx, deps, leave, null, null);
    const contract = await trx
      .selectFrom('employment_contracts')
      .selectAll()
      .where('id', '=', leave.contract_id)
      .executeTakeFirstOrThrow();
    await tellEmployee(trx, deps, contract, {
      key: `leave-answer:${leave.id}`,
      subject: 'انقبلت إجازتك لأن مهلة الرد خلصت',
    });
    if (contract.company_id !== null) {
      await tellCompany(trx, deps, contract.world_id, contract.company_id, [
        { characterId: contract.character_id, types: ['career', 'notification'] },
      ]);
    }
  }
  for (const row of expired) {
    await emit(trx, deps, row.world_id, [{ characterId: row.character_id, types: ['career'] }]);
  }
  return expired.length === BATCH || waiting.length === BATCH;
}
