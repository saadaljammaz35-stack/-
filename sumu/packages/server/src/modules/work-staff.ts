/**
 * قرارات صاحب العمل على موظفيه (القسمان 13 و14): المتقدمون والإجازات والمكافأة والخصم المسبب
 * والعروض والتقييم.
 *
 * كل قرار محدود بصلاحية صاحبه وبحدود معلنة، وما يشوف من الموظف إلا بيانات عقده. الخصم يلزمه سجل
 * يثبت سببه، وانخفاض الإنتاجية وحده ما هو سبب، والموظف له يعترض عليه.
 */
import type {
  CompanyPeopleDto,
  EmployeeFileDto,
  PayAdjustmentDto,
  WorkReviewDto,
} from '@sumu/contracts';
import {
  ABSENCES_FOR_DISMISSAL,
  convertMinor,
  courseOf,
  DEDUCTION_CODES,
  DEDUCTION_DAYS,
  type DeductionCode,
  deductionLimitMinor,
  dismissalMinor,
  leastWageMinor,
  MISTAKES_FOR_DEDUCTION,
  OFFICER_BONUS_DAYS,
  overtimeHoursLeft,
  overtimeMinor,
  OWNER_BONUS_DAYS,
  REVIEW_EVERY_DAYS,
  shiftInstant,
  WORK_OFFER_HOURS,
} from '@sumu/economy';
import { sql } from 'kysely';
import { lockFor } from '../db/lock.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { dayKey, recentDays } from './books.ts';
import { contractDto, payslipsOf, sendOffer, workCityOf } from './careers.ts';
import { access, type Access, type CompanyRow, requireClean, tellCompany } from './companies.ts';
import { nextDues } from './company-pay.ts';
import { emit, notify } from './events.ts';
import { completedCourses, experienceOf } from './experience.ts';
import { once } from './idempotency.ts';
import { accountOf, company as firm } from './party.ts';
import { type ContractRow, payClock } from './payroll.ts';
import { cardsById, type PlayerActor } from './players.ts';
import { present } from './study.ts';
import { approveLeave, tellEmployee } from './work-requests.ts';
import {
  absencesOf,
  addAdjustment,
  adjustmentDto,
  leaveDto,
  presenceNow,
  reviewDto,
  workFile,
} from './work-record.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** يقفل الشركة ثم العقد، ويتأكد إن صاحب القرار يدير هذا الفرع وما يقرر على نفسه. */
async function holdStaff(trx: Trx, actor: PlayerActor, contractId: string) {
  const seen = found(
    await trx
      .selectFrom('employment_contracts')
      .select(['company_id', 'branch_id'])
      .where('id', '=', contractId)
      .where('world_id', '=', actor.worldId)
      .executeTakeFirst(),
  );
  const companyId = found(seen.company_id);
  await lockFor(trx, 'company', companyId);
  const { company, role } = await access(
    trx,
    actor,
    companyId,
    'manage',
    seen.branch_id ?? undefined,
  );
  const contract = await trx
    .selectFrom('employment_contracts')
    .selectAll()
    .where('id', '=', contractId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  if (contract.status !== 'active') throw new AppError('STAGE_PASSED');
  if (contract.character_id === actor.characterId) throw new AppError('OWN_FILE');
  return { company, role, contract };
}

const tellBoth = (trx: Trx, deps: Deps, contract: ContractRow) =>
  tellCompany(trx, deps, contract.world_id, found(contract.company_id), [
    { characterId: contract.character_id, types: ['career', 'notification'] },
  ]);

/* ---------- ما يثبته السجل ---------- */

interface Proof {
  readonly code: DeductionCode;
  readonly maxMinor: bigint;
  readonly days: readonly string[];
}

/** الأيام اللي يقدر السجل يثبت فيها كل سبب خلال أسبوع، وما انخصم فيها من قبل. */
async function proofs(db: DbOrTrx, contract: ContractRow, now: Date): Promise<Proof[]> {
  const week = recentDays(now, DEDUCTION_DAYS);
  const [days, mistakes, taken] = await Promise.all([
    db
      .selectFrom('work_days')
      .select(['day_key', 'status'])
      .where('contract_id', '=', contract.id)
      .where('day_key', 'in', week)
      .execute(),
    db
      .selectFrom('work_tasks')
      .select(['period_key', (eb) => eb.fn.countAll<bigint>().as('wrong')])
      .where('contract_id', '=', contract.id)
      .where('period_key', 'in', week)
      .where('status', '=', 'wrong')
      .groupBy('period_key')
      .execute(),
    db
      .selectFrom('pay_adjustments')
      .select(['code', 'day_key'])
      .where('contract_id', '=', contract.id)
      .where('kind', '=', 'deduction')
      .where('status', '<>', 'cancelled')
      .where('day_key', 'in', week)
      .execute(),
  ]);
  const done = new Set(taken.map((row) => `${row.code ?? ''}:${row.day_key}`));
  const proved: Record<DeductionCode, string[]> = {
    absence: days.filter((row) => row.status === 'away').map((row) => row.day_key),
    mistakes: mistakes
      .filter((row) => Number(row.wrong) >= MISTAKES_FOR_DEDUCTION)
      .map((row) => row.period_key),
    other: days.filter((row) => row.status !== 'leave').map((row) => row.day_key),
  };
  return DEDUCTION_CODES.map((code) => ({
    code,
    maxMinor: deductionLimitMinor(code, contract.daily_wage_minor),
    days: proved[code]
      .filter((day) => !done.has(`${code}:${day}`))
      .toSorted()
      .toReversed(),
  }));
}

/** سقف المكافأة: صلاحية صاحب القرار، وما يفضل من الخزينة بعد التزامات اليوم. */
async function bonusRoom(
  db: DbOrTrx,
  deps: Deps,
  company: CompanyRow,
  contract: ContractRow,
  role: Access['role'],
): Promise<{ readonly byRole: bigint; readonly byCash: bigint }> {
  const days = role === 'owner' ? OWNER_BONUS_DAYS : OFFICER_BONUS_DAYS;
  const [treasury, dues, waiting] = await Promise.all([
    accountOf(db, company.world_id, firm(company.id)),
    nextDues(db, deps, company),
    db
      .selectFrom('pay_adjustments')
      .select((eb) => eb.fn.coalesce(eb.fn.sum<bigint>('amount_minor'), eb.lit(0)).as('total'))
      .where('contract_id', '=', contract.id)
      .where('kind', 'in', ['bonus', 'annual'])
      .where('status', '=', 'pending')
      .executeTakeFirstOrThrow(),
  ]);
  const floor = (value: bigint) => (value > 0n ? value : 0n);
  return {
    byRole: floor(contract.daily_wage_minor * BigInt(days) - BigInt(waiting.total)),
    byCash: floor(treasury.availableMinor - dues.totalMinor),
  };
}

const overtimeTaken = async (db: DbOrTrx, contractId: string, day: string): Promise<boolean> =>
  (await db
    .selectFrom('work_offers')
    .select('id')
    .where('contract_id', '=', contractId)
    .where('kind', '=', 'overtime')
    .where('day_key', '=', day)
    .where('status', 'in', ['open', 'accepted', 'done'])
    .executeTakeFirst()) !== undefined;

const lastReview = (db: DbOrTrx, contractId: string) =>
  db
    .selectFrom('work_reviews')
    .select('created_at')
    .where('contract_id', '=', contractId)
    .orderBy('created_at', 'desc')
    .limit(1)
    .executeTakeFirst();

const reviewOpensAt = (last: Date | undefined, now: Date): Date | null => {
  if (last === undefined) return null;
  const at = new Date(last.getTime() + REVIEW_EVERY_DAYS * DAY);
  return at > now ? at : null;
};

/* ---------- العرض ---------- */

export async function employeeFile(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<EmployeeFileDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const contract = found(
    await db
      .selectFrom('employment_contracts')
      .selectAll()
      .where('id', '=', id)
      .where('world_id', '=', actor.worldId)
      .executeTakeFirst(),
  );
  const companyId = found(contract.company_id);
  const { company, role } = await access(
    db,
    actor,
    companyId,
    'manage',
    contract.branch_id ?? undefined,
  );
  const today = dayKey(now);
  const [points, done, clock, cards, branch, city] = await Promise.all([
    experienceOf(db, contract.character_id),
    completedCourses(db, contract.character_id),
    payClock(db, now),
    cardsById(db, [contract.character_id]),
    contract.branch_id === null
      ? undefined
      : db
          .selectFrom('branches')
          .select('name')
          .where('id', '=', contract.branch_id)
          .executeTakeFirst(),
    workCityOf(db, contract),
  ]);
  const shift = [contract.shift_start, contract.shift_end] as const;
  const [dto, file, slips, proved, room, absences, review, presence, overtime, courses] =
    await Promise.all([
      contractDto(db, deps, contract, { points, done, clock }),
      workFile(db, contract, now),
      payslipsOf(db, { characterId: contract.character_id, contractId: id }, now),
      proofs(db, contract, now),
      bonusRoom(db, deps, company, contract, role),
      absencesOf(db, id, now),
      lastReview(db, id),
      presenceNow(db, [contract], now),
      overtimeTaken(db, id, today),
      present(db, { characterId: contract.character_id }),
    ]);
  const active = contract.status === 'active';
  const canStay =
    active &&
    !overtime &&
    presence.get(id) !== 'leave' &&
    now < shiftInstant(today, contract.shift_end);
  return {
    contract: dto,
    player: found(cards.get(contract.character_id)),
    companyId,
    branch: branch?.name ?? null,
    file,
    payslips: slips,
    limits: {
      leastWageMinor: leastWageMinor(contract.field, city ?? company.city_id).toString(),
      bonusMinor: (room.byRole < room.byCash ? room.byRole : room.byCash).toString(),
      overtimeHours: canStay ? overtimeHoursLeft(shift) : 0,
      overtimeHourMinor: overtimeMinor(contract.daily_wage_minor, shift, 1).toString(),
      deductions: proved.map((item) => ({
        code: item.code,
        maxMinor: item.maxMinor.toString(),
        days: active ? [...item.days] : [],
      })),
      dismissalMinor: dismissalMinor(contract.daily_wage_minor, contract.paid_days).toString(),
      dismissalForAbsence: absences.length >= ABSENCES_FOR_DISMISSAL,
      reviewFrom: reviewOpensAt(review?.created_at, now)?.toISOString() ?? null,
    },
    courses: courses
      .filter((course) => course.status === 'open')
      .map((course) => ({
        id: course.id,
        name: course.name,
        hours: course.hours,
        priceMinor: coursePrice(BigInt(course.priceMinor), contract, now).toString(),
      })),
  };
}

/** رسوم الدورة بعملة الشركة. */
const coursePrice = (sarMinor: bigint, contract: Pick<ContractRow, 'currency'>, now: Date) =>
  convertMinor(sarMinor, 'SAR', contract.currency, now);

export async function companyPeople(
  deps: Deps,
  actor: PlayerActor,
  companyId: string,
): Promise<CompanyPeopleDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const { permissions, branchId } = await access(db, actor, companyId, 'view');
  if (!permissions.has('manage')) throw new AppError('FORBIDDEN');
  const inBranch = branchId === null ? sql<boolean>`true` : sql<boolean>`branch_id = ${branchId}`;
  const since = new Date(now.getTime() - 14 * DAY);
  const [applicants, contracts] = await Promise.all([
    db
      .selectFrom('job_applications as a')
      .innerJoin('job_openings as o', 'o.id', 'a.opening_id')
      .leftJoin('branches as b', 'b.id', 'o.branch_id')
      .select(['a.id', 'a.character_id', 'a.status', 'a.created_at', 'o.title', 'b.name as branch'])
      .where('o.company_id', '=', companyId)
      .where('a.status', 'in', ['review', 'interview', 'offer'])
      .$if(branchId !== null, (qb) => qb.where('o.branch_id', '=', branchId))
      .orderBy('a.created_at')
      .limit(50)
      .execute(),
    db
      .selectFrom('employment_contracts')
      .select(['id', 'character_id', 'job_title', 'currency'])
      .where('company_id', '=', companyId)
      .where(inBranch)
      .where((eb) => eb.or([eb('status', '=', 'active'), eb('ends_at', '>', since)]))
      .execute(),
  ]);
  const ids = contracts.map((row) => row.id);
  const [leaves, deductions, reviews] =
    ids.length === 0
      ? [[], [], []]
      : await Promise.all([
          db
            .selectFrom('work_leaves')
            .selectAll()
            .where('contract_id', 'in', ids)
            .where('status', '=', 'requested')
            .orderBy('created_at')
            .execute(),
          db
            .selectFrom('pay_adjustments')
            .selectAll()
            .where('contract_id', 'in', ids)
            .where('objected_at', '>', since)
            .orderBy('objected_at', 'desc')
            .limit(20)
            .execute(),
          db
            .selectFrom('work_reviews')
            .selectAll()
            .where('contract_id', 'in', ids)
            .where('objected_at', '>', since)
            .orderBy('objected_at', 'desc')
            .limit(20)
            .execute(),
        ]);
  const byContract = new Map(contracts.map((row) => [row.id, row]));
  const cards = await cardsById(db, [
    ...applicants.map((row) => row.character_id),
    ...contracts.map((row) => row.character_id),
  ]);
  const cardOf = (characterId: string) => found(cards.get(characterId));
  return {
    applicants: applicants.flatMap((row) =>
      row.status === 'review' || row.status === 'interview' || row.status === 'offer'
        ? [
            {
              id: row.id,
              player: cardOf(row.character_id),
              title: row.title,
              branch: row.branch,
              status: row.status,
              createdAt: row.created_at.toISOString(),
            },
          ]
        : [],
    ),
    leaves: leaves.map((row) => ({
      contractId: row.contract_id,
      player: cardOf(row.character_id),
      title: byContract.get(row.contract_id)?.job_title ?? '',
      leave: leaveDto(row, now),
    })),
    objections: [
      ...deductions.map((row) => ({
        contractId: row.contract_id,
        player: cardOf(row.character_id),
        at: found(row.objected_at).toISOString(),
        about: {
          kind: 'deduction' as const,
          currency: found(byContract.get(row.contract_id)).currency,
          item: adjustmentDto(row, now),
        },
      })),
      ...reviews.map((row) => ({
        contractId: row.contract_id,
        player: cardOf(row.character_id),
        at: found(row.objected_at).toISOString(),
        about: { kind: 'review' as const, item: reviewDto(row, now) },
      })),
    ].toSorted((a, b) => b.at.localeCompare(a.at)),
  };
}

/* ---------- المتقدمون ---------- */

export async function decideApplicant(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  input: { accept: boolean; reason: string },
): Promise<void> {
  if (!input.accept && input.reason.length < 3) {
    throw new AppError('VALIDATION', { field: 'reason' });
  }
  await transact(deps, async (trx) => {
    const seen = found(
      await trx
        .selectFrom('job_applications as a')
        .innerJoin('job_openings as o', 'o.id', 'a.opening_id')
        .select(['a.opening_id', 'o.company_id', 'o.branch_id'])
        .where('a.id', '=', id)
        .where('a.world_id', '=', actor.worldId)
        .executeTakeFirst(),
    );
    const companyId = found(seen.company_id);
    const { company } = await access(trx, actor, companyId, 'manage', seen.branch_id ?? undefined);
    const row = await trx
      .selectFrom('job_applications')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirstOrThrow();
    if (row.character_id === actor.characterId) throw new AppError('OWN_FILE');
    const open = row.status === 'review' || row.status === 'interview';
    if (!open && !(row.status === 'offer' && !input.accept)) throw new AppError('STAGE_PASSED');
    const opening = await trx
      .selectFrom('job_openings')
      .selectAll()
      .where('id', '=', seen.opening_id)
      .executeTakeFirstOrThrow();
    if (input.accept) {
      if (
        company.status !== 'active' ||
        opening.status !== 'open' ||
        opening.filled >= opening.seats
      ) {
        throw new AppError('JOB_CLOSED');
      }
      await requireClean(trx, companyId);
      await sendOffer(trx, deps, row, opening);
    } else {
      await trx
        .updateTable('job_applications')
        .set({ status: 'rejected', reason: input.reason, updated_at: deps.clock.now() })
        .where('id', '=', id)
        .execute();
      await notify(trx, deps, {
        worldId: row.world_id,
        characterId: row.character_id,
        eventKey: `job-refused:${id}`,
        kind: 'work_note',
        subject: `اعتذر ${opening.employer_name} عن طلبك: ${input.reason}`,
        link: { type: 'module', id: 'jobs' },
      });
    }
    await tellCompany(trx, deps, actor.worldId, companyId, [
      { characterId: row.character_id, types: ['career', 'notification'] },
    ]);
  });
}

/* ---------- الإجازات ---------- */

export async function decideLeave(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  input: { approve: boolean; reason: string },
): Promise<void> {
  if (!input.approve && input.reason.length < 3) {
    throw new AppError('VALIDATION', { field: 'reason' });
  }
  await transact(deps, async (trx) => {
    const seen = found(
      await trx
        .selectFrom('work_leaves')
        .select('contract_id')
        .where('id', '=', id)
        .where('world_id', '=', actor.worldId)
        .executeTakeFirst(),
    );
    const { contract } = await holdStaff(trx, actor, seen.contract_id);
    const leave = await trx
      .selectFrom('work_leaves')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirstOrThrow();
    if (leave.status !== 'requested') throw new AppError('STAGE_PASSED');
    const reason = input.reason === '' ? null : input.reason;
    if (input.approve) await approveLeave(trx, deps, leave, actor.characterId, reason);
    else {
      await trx
        .updateTable('work_leaves')
        .set({
          status: 'rejected',
          decided_by: actor.characterId,
          reason,
          decided_at: deps.clock.now(),
        })
        .where('id', '=', id)
        .execute();
    }
    await tellEmployee(trx, deps, contract, {
      key: `leave-answer:${id}`,
      subject: input.approve ? 'انقبلت إجازتك' : `ما انقبلت إجازتك: ${input.reason}`,
    });
    await tellBoth(trx, deps, contract);
  });
}

/* ---------- المكافأة والخصم ---------- */

const adjustmentById = async (db: DbOrTrx, id: string, now: Date): Promise<PayAdjustmentDto> =>
  adjustmentDto(
    await db
      .selectFrom('pay_adjustments')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow(),
    now,
  );

export async function giveBonus(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { kind: 'bonus' | 'annual'; amountMinor: string; reason: string },
): Promise<PayAdjustmentDto> {
  const { adjustmentId } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'work.bonus',
      key,
      request: { id, input },
    },
    async (trx) => {
      const { company, role, contract } = await holdStaff(trx, actor, id);
      await requireClean(trx, company.id);
      const amount = BigInt(input.amountMinor);
      const room = await bonusRoom(trx, deps, company, contract, role);
      if (amount > room.byRole) {
        throw new AppError('LIMIT_REACHED', { maxMinor: room.byRole.toString() });
      }
      if (amount > room.byCash) {
        throw new AppError('INSUFFICIENT_FUNDS', { availableMinor: room.byCash.toString() });
      }
      const now = deps.clock.now();
      if (input.kind === 'annual') {
        const year = await trx
          .selectFrom('pay_adjustments')
          .select('created_at')
          .where('contract_id', '=', id)
          .where('kind', '=', 'annual')
          .where('status', '<>', 'cancelled')
          .where('created_at', '>', new Date(now.getTime() - 365 * DAY))
          .executeTakeFirst();
        if (year !== undefined) {
          throw new AppError('TOO_SOON', {
            at: new Date(year.created_at.getTime() + 365 * DAY).toISOString(),
          });
        }
      }
      const newOne = await addAdjustment(trx, deps, contract, {
        kind: input.kind,
        day: dayKey(now),
        amountMinor: amount,
        reason: input.reason,
        by: actor.characterId,
      });
      await tellEmployee(trx, deps, contract, {
        key: `bonus:${newOne}`,
        subject: `${input.kind === 'annual' ? 'مكافأة سنوية' : 'مكافأة'}: ${input.reason}`,
        amountMinor: amount,
      });
      await tellBoth(trx, deps, contract);
      return { adjustmentId: newOne };
    },
  );
  return adjustmentById(deps.db, adjustmentId, deps.clock.now());
}

export async function deductPay(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { code: DeductionCode; day: string; amountMinor: string; reason: string },
): Promise<PayAdjustmentDto> {
  const { adjustmentId } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'work.deduct',
      key,
      request: { id, input },
    },
    async (trx) => {
      const { contract } = await holdStaff(trx, actor, id);
      const now = deps.clock.now();
      const proof = found(
        (await proofs(trx, contract, now)).find((item) => item.code === input.code),
      );
      if (!proof.days.includes(input.day)) throw new AppError('NO_PROOF');
      const amount = BigInt(input.amountMinor);
      if (amount > proof.maxMinor) {
        throw new AppError('LIMIT_REACHED', { maxMinor: proof.maxMinor.toString() });
      }
      const newOne = await addAdjustment(trx, deps, contract, {
        kind: 'deduction',
        code: input.code,
        day: input.day,
        amountMinor: amount,
        reason: input.reason,
        by: actor.characterId,
      });
      await tellEmployee(trx, deps, contract, {
        key: `deduction:${newOne}`,
        subject: `خصم مسبب، ولك تعترض عليه: ${input.reason}`,
        amountMinor: amount,
      });
      await tellBoth(trx, deps, contract);
      return { adjustmentId: newOne };
    },
  );
  return adjustmentById(deps.db, adjustmentId, deps.clock.now());
}

export async function cancelAdjustment(deps: Deps, actor: PlayerActor, id: string): Promise<void> {
  await transact(deps, async (trx) => {
    const seen = found(
      await trx
        .selectFrom('pay_adjustments')
        .select('contract_id')
        .where('id', '=', id)
        .where('world_id', '=', actor.worldId)
        .where('kind', 'in', ['bonus', 'annual', 'deduction'])
        .executeTakeFirst(),
    );
    const { contract } = await holdStaff(trx, actor, seen.contract_id);
    const changed = await trx
      .updateTable('pay_adjustments')
      .set({ status: 'cancelled', outcome: 'تراجع عنه صاحب العمل' })
      .where('id', '=', id)
      .where('status', '=', 'pending')
      .returning(['kind', 'amount_minor'])
      .executeTakeFirst();
    if (changed === undefined) throw new AppError('STAGE_PASSED');
    await tellEmployee(trx, deps, contract, {
      key: `adjustment-cancelled:${id}`,
      subject:
        changed.kind === 'deduction' ? 'تراجع صاحب العمل عن خصم' : 'تراجع صاحب العمل عن مكافأة',
      amountMinor: changed.amount_minor,
    });
    await tellBoth(trx, deps, contract);
  });
}

/* ---------- العروض ---------- */

export type OfferInput =
  | {
      readonly kind: 'change';
      readonly title: string;
      readonly dailyWageMinor: string;
      readonly housingMinor: string;
      readonly transportMinor: string;
      readonly commissionBps: number;
    }
  | { readonly kind: 'overtime'; readonly hours: number }
  | { readonly kind: 'training'; readonly courseId: string };

export async function offerWork(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: OfferInput,
): Promise<void> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'work.new_offer',
      key,
      request: { id, input },
    },
    async (trx) => {
      const { company, contract } = await holdStaff(trx, actor, id);
      await requireClean(trx, company.id);
      const now = deps.clock.now();
      // عرض خلصت مهلته وما كنسه العامل بعد ما يمنع عرضاً جديداً.
      await trx
        .updateTable('work_offers')
        .set({ status: 'expired', closed_at: now })
        .where('contract_id', '=', id)
        .where('status', '=', 'open')
        .where('expires_at', '<=', now)
        .execute();
      const waiting = await trx
        .selectFrom('work_offers')
        .select('id')
        .where('contract_id', '=', id)
        .where('kind', '=', input.kind)
        .where('status', '=', 'open')
        .executeTakeFirst();
      if (waiting !== undefined) throw new AppError('OFFER_WAITING');
      const offerId = newId(deps);
      const { subject, amountMinor, ...terms } = await termsOf(trx, deps, company, contract, input);
      await trx
        .insertInto('work_offers')
        .values({
          id: offerId,
          world_id: contract.world_id,
          contract_id: id,
          character_id: contract.character_id,
          kind: input.kind,
          status: 'open',
          created_by: actor.characterId,
          created_at: now,
          expires_at: new Date(now.getTime() + WORK_OFFER_HOURS * HOUR),
          ...terms,
        })
        .execute();
      await tellEmployee(trx, deps, contract, {
        key: `work-offer:${offerId}`,
        kind: 'work_offer',
        subject,
        amountMinor,
      });
      await tellBoth(trx, deps, contract);
      return {};
    },
  );
}

/** شروط كل نوع من العروض، وما يُكتب منه في سجله. */
async function termsOf(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  contract: ContractRow,
  input: OfferInput,
) {
  const now = deps.clock.now();
  switch (input.kind) {
    case 'change': {
      const wage = BigInt(input.dailyWageMinor);
      const city = (await workCityOf(trx, contract)) ?? company.city_id;
      const least = leastWageMinor(contract.field, city);
      if (wage < least) throw new AppError('WAGE_TOO_LOW', { minMinor: least.toString() });
      const transport = BigInt(input.transportMinor);
      const allowance = BigInt(input.housingMinor) + transport;
      if (allowance > wage) throw new AppError('VALIDATION', { field: 'housingMinor' });
      return {
        title: input.title,
        daily_wage_minor: wage,
        allowance_minor: allowance,
        transport_minor: transport,
        commission_bps: input.commissionBps,
        subject: `عرض تعديل عقدك إلى ${input.title}`,
        amountMinor: wage + allowance,
      };
    }
    case 'overtime': {
      const today = dayKey(now);
      const shift = [contract.shift_start, contract.shift_end] as const;
      const end = shiftInstant(today, contract.shift_end);
      if (now >= end) throw new AppError('SHIFT_OVER');
      const leave = (await presenceNow(trx, [contract], now)).get(contract.id) === 'leave';
      const room = overtimeHoursLeft(shift);
      if (leave || input.hours > room || (await overtimeTaken(trx, contract.id, today))) {
        throw new AppError('LIMIT_REACHED', { max: leave ? 0 : room });
      }
      const amountMinor = overtimeMinor(contract.daily_wage_minor, shift, input.hours);
      return {
        hours: input.hours,
        day_key: today,
        amount_minor: amountMinor,
        // العرض على وردية اليوم، فينتهي مع نهايتها.
        expires_at: end,
        subject: `عمل إضافي اليوم، ساعاته ${input.hours}`,
        amountMinor,
      };
    }
    case 'training': {
      const course = found(courseOf(input.courseId));
      const open = (await present(trx, { characterId: contract.character_id })).find(
        (item) => item.id === course.id,
      );
      if (open?.status !== 'open') throw new AppError('NOT_ELIGIBLE');
      const amountMinor = coursePrice(course.priceMinor, contract, now);
      const { availableMinor } = await accountOf(trx, company.world_id, firm(company.id));
      if (availableMinor < amountMinor) {
        throw new AppError('INSUFFICIENT_FUNDS', { availableMinor: availableMinor.toString() });
      }
      return {
        course_id: course.id,
        amount_minor: amountMinor,
        subject: `تدريب على حساب الشركة: ${course.name}`,
        amountMinor,
      };
    }
  }
}

export async function cancelWorkOffer(deps: Deps, actor: PlayerActor, id: string): Promise<void> {
  await transact(deps, async (trx) => {
    const seen = found(
      await trx
        .selectFrom('work_offers')
        .select('contract_id')
        .where('id', '=', id)
        .where('world_id', '=', actor.worldId)
        .executeTakeFirst(),
    );
    const { contract } = await holdStaff(trx, actor, seen.contract_id);
    const changed = await trx
      .updateTable('work_offers')
      .set({ status: 'cancelled', closed_at: deps.clock.now() })
      .where('id', '=', id)
      .where('status', '=', 'open')
      .returning('id')
      .executeTakeFirst();
    if (changed === undefined) throw new AppError('STAGE_PASSED');
    await tellBoth(trx, deps, contract);
  });
}

/* ---------- التقييم ---------- */

export async function reviewEmployee(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  input: { stars: number; note: string },
): Promise<WorkReviewDto> {
  return transact(deps, async (trx) => {
    const { contract } = await holdStaff(trx, actor, id);
    const now = deps.clock.now();
    const at = reviewOpensAt((await lastReview(trx, id))?.created_at, now);
    if (at !== null) throw new AppError('TOO_SOON', { at: at.toISOString() });
    const row = await trx
      .insertInto('work_reviews')
      .values({
        id: newId(deps),
        world_id: contract.world_id,
        contract_id: id,
        character_id: contract.character_id,
        stars: input.stars,
        final_stars: input.stars,
        note: input.note,
        created_by: actor.characterId,
        created_at: now,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    await tellEmployee(trx, deps, contract, {
      key: `review:${row.id}`,
      subject: `تقييم جديد ${input.stars} من 5، ولك تعترض عليه`,
    });
    await tellBoth(trx, deps, contract);
    await emit(trx, deps, contract.world_id, [
      { characterId: contract.character_id, types: ['notification'] },
    ]);
    return reviewDto(row, now);
  });
}
