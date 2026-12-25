/**
 * الوظائف (القسم 13): تقديم ← مراجعة ← مقابلة ← عرض ← تفاوض ← قبول أو رفض، ثم عقد له راتب.
 *
 * المراحل المرتبطة بالوقت تتقدم عند القراءة من ساعة الخادم. المقعد يُحجز لحظة التوقيع فقط،
 * وبقفل صف الفرصة، فلا يُحسب آخر مقعد لاثنين.
 */
import type {
  CareersDto,
  ContractDto,
  JobApplicationDto,
  OpeningDto,
  PayslipDto,
  WorkOutcomeDto,
  WorkTaskDto,
} from '@sumu/contracts';
import {
  courseOf,
  effectiveExperience,
  endOfServiceMinor,
  FIELD_IDS,
  FIELDS,
  JOBS,
  makeDecision,
  negotiatedWageMinor,
  nextDailyOccurrence,
  RIYADH,
  shiftsClash,
  SYSTEM_TRANSPORT_BPS,
  TASK_BONUS_BPS,
  WORK_TASKS_PER_PERIOD,
  civilDateKey,
} from '@sumu/economy';
import type { Selectable } from 'kysely';
import { lockFor } from '../db/lock.ts';
import type { DB } from '../db/schema.ts';
import { json, transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId, randomInt } from '../util/ids.ts';
import { emit, notify } from './events.ts';
import { completedCourses, type ExperienceMap, experienceOf } from './experience.ts';
import { once } from './idempotency.ts';
import {
  type ContractRow,
  payClock,
  type PayClock,
  payThrough,
  periodDue,
  settleFinal,
} from './payroll.ts';
import type { PlayerActor } from './players.ts';
import { audienceOf } from './party.ts';
import { conditionsOf, productivityOf } from './productivity.ts';
import { requirePresence } from './whereabouts.ts';
import { setting } from './settings.ts';
import { adjustmentDto, attendanceOf, closeFile, workFile } from './work-record.ts';

const MAX_OPEN_APPLICATIONS = 4;

/** يفتح فرص جهات النظام في عالم. آمن للتكرار، ويحدّث النص والأجر دون لمس المقاعد المشغولة. */
export async function openJobMarket(trx: Trx, deps: Deps, worldId: string): Promise<void> {
  const now = deps.clock.now();
  await trx
    .insertInto('job_openings')
    .values(
      JOBS.map((job, sort) => ({
        id: newId(deps),
        world_id: worldId,
        code: job.code,
        employer_name: job.employer,
        title: job.title,
        city_id: job.cityId,
        field: job.field,
        kind: job.kind,
        shift_start: job.shift[0],
        shift_end: job.shift[1],
        daily_wage_minor: job.wageMinor,
        allowance_minor: job.allowanceMinor,
        transport_minor: (job.allowanceMinor * BigInt(SYSTEM_TRANSPORT_BPS)) / 10_000n,
        currency: 'SAR' as const,
        required_experience: job.experience,
        required_course: job.course ?? null,
        seats: job.seats,
        sort,
        created_at: now,
        updated_at: now,
      })),
    )
    .onConflict((oc) =>
      oc.columns(['world_id', 'code']).doUpdateSet((eb) => ({
        employer_name: eb.ref('excluded.employer_name'),
        title: eb.ref('excluded.title'),
        daily_wage_minor: eb.ref('excluded.daily_wage_minor'),
        allowance_minor: eb.ref('excluded.allowance_minor'),
        transport_minor: eb.ref('excluded.transport_minor'),
        required_experience: eb.ref('excluded.required_experience'),
        required_course: eb.ref('excluded.required_course'),
        seats: eb.fn<number>('greatest', ['excluded.seats', 'job_openings.filled']),
        sort: eb.ref('excluded.sort'),
        updated_at: now,
      })),
    )
    .execute();
}

/* ---------- قراءة وضع اللاعب ---------- */

type OpeningRow = Selectable<DB['job_openings']> & { city_name: string };
type ApplicationRow = Selectable<DB['job_applications']>;

interface Standing {
  readonly cityId: string;
  readonly cityName: string;
  readonly points: ExperienceMap;
  readonly done: ReadonlySet<string>;
  /** نسبة إنجاز الدورات الجارية، لشريط التقدم في الشروط الناقصة. */
  readonly studying: ReadonlyMap<string, number>;
  readonly contracts: readonly ContractRow[];
  readonly clock: PayClock;
}

async function standing(db: DbOrTrx, deps: Deps, actor: PlayerActor): Promise<Standing> {
  const now = deps.clock.now();
  const [character, points, done, open, contracts, clock] = await Promise.all([
    db
      .selectFrom('characters')
      .innerJoin('cities', 'cities.id', 'characters.city_id')
      .select(['cities.id', 'cities.name_ar'])
      .where('characters.id', '=', actor.characterId)
      .executeTakeFirstOrThrow(),
    experienceOf(db, actor.characterId),
    completedCourses(db, actor.characterId),
    db
      .selectFrom('enrolments')
      .select(['course_id', 'starts_at', 'ends_at'])
      .where('character_id', '=', actor.characterId)
      .where('completed_at', 'is', null)
      .execute(),
    db
      .selectFrom('employment_contracts')
      .selectAll()
      .where('character_id', '=', actor.characterId)
      .where('status', '=', 'active')
      .orderBy('created_at')
      .execute(),
    payClock(db, now),
  ]);
  return {
    cityId: character.id,
    cityName: character.name_ar,
    points,
    done,
    studying: new Map(
      open.map((row) => [
        row.course_id,
        Math.min(
          1,
          (now.getTime() - row.starts_at.getTime()) /
            (row.ends_at.getTime() - row.starts_at.getTime()),
        ),
      ]),
    ),
    contracts,
    clock,
  };
}

const openings = (db: DbOrTrx, worldId: string) =>
  db
    .selectFrom('job_openings as o')
    .innerJoin('cities', 'cities.id', 'o.city_id')
    .selectAll('o')
    .select('cities.name_ar as city_name')
    .where('o.world_id', '=', worldId);

const work = (row: { kind: OpeningRow['kind']; shift_start: number; shift_end: number }) => ({
  kind: row.kind,
  shift: [row.shift_start, row.shift_end] as const,
});

const clashing = (contracts: readonly ContractRow[], opening: OpeningRow) =>
  contracts.filter((contract) => shiftsClash(work(contract), work(opening)));

function openingDto(row: OpeningRow, player: Standing): OpeningDto {
  const missing: OpeningDto['missing'] = [];
  const have = effectiveExperience(player.points, row.field);
  if (have < row.required_experience) {
    missing.push({ type: 'experience', have, need: row.required_experience });
  }
  if (row.required_course !== null && !player.done.has(row.required_course)) {
    missing.push({
      type: 'course',
      courseId: row.required_course,
      name: courseOf(row.required_course)?.name ?? row.required_course,
      progress: player.studying.get(row.required_course) ?? 0,
    });
  }
  if (row.kind !== 'remote' && row.city_id !== player.cityId) {
    missing.push({ type: 'city', cityName: row.city_name });
  }
  const seatsLeft = row.status === 'open' ? row.seats - row.filled : 0;
  if (seatsLeft <= 0) missing.push({ type: 'seats' });
  return {
    id: row.id,
    title: row.title,
    employer: row.employer_name,
    cityId: row.city_id,
    cityName: row.city_name,
    field: { id: row.field, name: FIELDS[row.field] },
    kind: row.kind,
    shift: [row.shift_start, row.shift_end],
    dailyWageMinor: row.daily_wage_minor.toString(),
    allowanceMinor: row.allowance_minor.toString(),
    currency: row.currency,
    seatsLeft,
    byPlayer: row.company_id !== null,
    eligible: missing.length === 0,
    clashesWith: clashing(player.contracts, row)[0]?.job_title ?? null,
    missing,
  };
}

function applicationDto(row: ApplicationRow, opening: OpeningDto): JobApplicationDto {
  return {
    id: row.id,
    opening,
    status: row.status,
    reviewUntil: row.review_until.toISOString(),
    question: row.status === 'interview' ? row.question : null,
    offerWageMinor: row.offer_wage_minor?.toString() ?? null,
    offerExpiresAt: row.offer_expires_at?.toISOString() ?? null,
    canNegotiate: row.status === 'offer' && !row.negotiated && !opening.byPlayer,
    reason: row.reason,
    createdAt: row.created_at.toISOString(),
  };
}

export async function contractDto(
  db: DbOrTrx,
  deps: Deps,
  contract: ContractRow,
  player: Pick<Standing, 'points' | 'done' | 'clock'>,
): Promise<ContractDto> {
  const now = deps.clock.now();
  const { at, zone } = player.clock;
  const active = contract.status === 'active';
  const nextAt = active ? nextDailyOccurrence(now, at, zone) : null;
  const due = nextAt === null ? null : await periodDue(db, contract, player.clock, nextAt);
  const tasksDone = due?.tasksDone ?? 0;
  const { awayPpm, productivityPpm } = productivityOf(
    contract,
    player.points,
    player.done,
    tasksDone,
    await conditionsOf(db, contract, nextAt ?? now),
  );
  return {
    id: contract.id,
    title: contract.job_title,
    employer: contract.employer_name,
    field: { id: contract.field, name: FIELDS[contract.field] },
    kind: contract.kind,
    shift: [contract.shift_start, contract.shift_end],
    dailyWageMinor: contract.daily_wage_minor.toString(),
    allowanceMinor: contract.allowance_minor.toString(),
    currency: contract.currency,
    status: contract.status,
    startsAt: contract.starts_at.toISOString(),
    endsAt: contract.ends_at?.toISOString() ?? null,
    paidDays: contract.paid_days,
    nextSalaryAt: nextAt?.toISOString() ?? null,
    nextSalaryMinor: due?.dueMinor.toString() ?? null,
    awayProductivityPpm: awayPpm,
    productivityPpm,
    tasksDone,
    tasksMax: WORK_TASKS_PER_PERIOD,
    taskBonusMinor: ((contract.daily_wage_minor * BigInt(TASK_BONUS_BPS)) / 10_000n).toString(),
    endOfServiceMinor: endOfServiceMinor(contract.daily_wage_minor, contract.paid_days).toString(),
    byPlayer: contract.company_id !== null,
  };
}

/** يقدّم المراحل التي حان وقتها لهذا اللاعب. */
async function advance(deps: Deps, actor: PlayerActor): Promise<void> {
  const now = deps.clock.now();
  await deps.db
    .updateTable('job_applications')
    .set({ status: 'interview', updated_at: now })
    .where('character_id', '=', actor.characterId)
    .where('status', '=', 'review')
    .where('review_until', '<=', now)
    .execute();
  await deps.db
    .updateTable('job_applications')
    .set({ status: 'expired', reason: 'انتهت مهلة العرض قبل ما ترد عليه', updated_at: now })
    .where('character_id', '=', actor.characterId)
    .where('status', '=', 'offer')
    .where('offer_expires_at', '<=', now)
    .execute();
}

export async function careers(deps: Deps, actor: PlayerActor): Promise<CareersDto> {
  await advance(deps, actor);
  const player = await standing(deps.db, deps, actor);
  const [rows, applications] = await Promise.all([
    openings(deps.db, actor.worldId).where('o.status', '=', 'open').orderBy('o.sort').execute(),
    deps.db
      .selectFrom('job_applications')
      .selectAll()
      .where('character_id', '=', actor.characterId)
      .orderBy('created_at', 'desc')
      .limit(20)
      .execute(),
  ]);
  const list = rows.map((row) => openingDto(row, player));
  const byId = new Map(list.map((item) => [item.id, item]));
  const shown: JobApplicationDto[] = [];
  for (const row of applications) {
    const opening =
      byId.get(row.opening_id) ??
      openingDto(
        await openings(deps.db, actor.worldId)
          .where('o.id', '=', row.opening_id)
          .executeTakeFirstOrThrow(),
        player,
      );
    shown.push(applicationDto(row, opening));
  }
  return {
    serverTime: deps.clock.now().toISOString(),
    cityName: player.cityName,
    contracts: await Promise.all(
      player.contracts.map((contract) => contractDto(deps.db, deps, contract, player)),
    ),
    applications: shown,
    openings: list,
    experience: FIELD_IDS.map((id) => ({
      id,
      name: FIELDS[id],
      points: player.points[id] ?? 0,
      effective: effectiveExperience(player.points, id),
    })),
  };
}

/* ---------- التقديم ---------- */

const pickWith = (deps: Deps) => (n: number) => randomInt(deps.random, n);

async function applicationById(
  db: DbOrTrx,
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<JobApplicationDto> {
  const row = found(
    await db
      .selectFrom('job_applications')
      .selectAll()
      .where('id', '=', id)
      .where('character_id', '=', actor.characterId)
      .executeTakeFirst(),
  );
  const [opening, player] = await Promise.all([
    openings(db, actor.worldId).where('o.id', '=', row.opening_id).executeTakeFirstOrThrow(),
    standing(db, deps, actor),
  ]);
  return applicationDto(row, openingDto(opening, player));
}

export async function apply(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  openingId: string,
): Promise<JobApplicationDto> {
  await advance(deps, actor);
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'careers.apply',
      key,
      request: { openingId },
    },
    async (trx) => {
      await lockFor(trx, 'career', actor.characterId);
      const now = deps.clock.now();
      const opening = found(
        await openings(trx, actor.worldId).where('o.id', '=', openingId).executeTakeFirst(),
      );
      const player = await standing(trx, deps, actor);
      const view = openingDto(opening, player);
      if (view.seatsLeft <= 0) throw new AppError('JOB_CLOSED');
      if (!view.eligible) throw new AppError('NOT_ELIGIBLE', { missing: view.missing });
      const mine = await trx
        .selectFrom('job_applications')
        .select(['opening_id', 'status', 'updated_at'])
        .where('character_id', '=', actor.characterId)
        .where('updated_at', '>', new Date(now.getTime() - 7 * 86_400_000))
        .execute();
      const open = mine.filter((row) => ['review', 'interview', 'offer'].includes(row.status));
      if (open.some((row) => row.opening_id === openingId)) throw new AppError('APPLIED_BEFORE');
      if (open.length >= MAX_OPEN_APPLICATIONS) {
        throw new AppError('LIMIT_REACHED', { max: MAX_OPEN_APPLICATIONS });
      }
      const { value: minutes } = await setting(trx, 'careers.retry_minutes', now);
      const lastNo = mine
        .filter((row) => row.opening_id === openingId && row.status === 'rejected')
        .map((row) => row.updated_at.getTime());
      const again = Math.max(0, ...lastNo) + minutes * 60_000;
      if (lastNo.length > 0 && again > now.getTime()) {
        throw new AppError('TOO_SOON', { at: new Date(again).toISOString() });
      }
      const { value: seconds } = await setting(trx, 'careers.review_seconds', now);
      const { answer, ...question } = makeDecision(opening.field, pickWith(deps));
      const applicationId = newId(deps);
      await trx
        .insertInto('job_applications')
        .values({
          id: applicationId,
          world_id: actor.worldId,
          character_id: actor.characterId,
          opening_id: openingId,
          status: 'review',
          review_until: new Date(now.getTime() + seconds * 1_000),
          question: json(question),
          answer,
          created_at: now,
          updated_at: now,
        })
        .execute();
      await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['career'] }]);
      return { id: applicationId };
    },
  );
  return applicationById(deps.db, deps, actor, id);
}

/** يقفل طلب اللاعب ويتأكد من مرحلته. */
async function lockApplication(
  trx: Trx,
  actor: PlayerActor,
  id: string,
  stage: ApplicationRow['status'],
): Promise<ApplicationRow> {
  const row = found(
    await trx
      .selectFrom('job_applications')
      .selectAll()
      .where('id', '=', id)
      .where('character_id', '=', actor.characterId)
      .forUpdate()
      .executeTakeFirst(),
  );
  if (row.status === 'expired') throw new AppError('OFFER_EXPIRED');
  if (row.status !== stage) throw new AppError('STAGE_PASSED', { status: row.status });
  return row;
}

/** يوصل للمتقدم عرض العمل بمهلته: بعد جواب المقابلة، أو مباشرة من صاحب العمل. */
export async function sendOffer(
  trx: Trx,
  deps: Deps,
  application: Pick<ApplicationRow, 'id' | 'world_id' | 'character_id'>,
  opening: Pick<OpeningRow, 'title' | 'employer_name' | 'daily_wage_minor' | 'currency'>,
): Promise<void> {
  const now = deps.clock.now();
  const { value: hours } = await setting(trx, 'careers.offer_hours', now);
  await trx
    .updateTable('job_applications')
    .set({
      status: 'offer',
      offer_wage_minor: opening.daily_wage_minor,
      offer_expires_at: new Date(now.getTime() + hours * 3_600_000),
      updated_at: now,
    })
    .where('id', '=', application.id)
    .execute();
  await notify(trx, deps, {
    worldId: application.world_id,
    characterId: application.character_id,
    eventKey: `job-offer:${application.id}`,
    kind: 'job_offer',
    subject: `${opening.title} في ${opening.employer_name}`,
    amountMinor: opening.daily_wage_minor,
    currency: opening.currency,
    link: { type: 'module', id: 'jobs' },
  });
}

export async function interview(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  option: number,
): Promise<JobApplicationDto> {
  await advance(deps, actor);
  await transact(deps, async (trx) => {
    const row = await lockApplication(trx, actor, id, 'interview');
    const now = deps.clock.now();
    const opening = await openings(trx, actor.worldId)
      .where('o.id', '=', row.opening_id)
      .executeTakeFirstOrThrow();
    if (option !== row.answer) {
      await trx
        .updateTable('job_applications')
        .set({
          status: 'rejected',
          reason: `جواب المقابلة ما كان دقيق. الصحيح: ${row.question.options[row.answer] ?? ''}`,
          updated_at: now,
        })
        .where('id', '=', id)
        .execute();
    } else {
      await sendOffer(trx, deps, row, opening);
    }
    await emit(trx, deps, actor.worldId, [
      { characterId: actor.characterId, types: ['career', 'notification'] },
    ]);
  });
  return applicationById(deps.db, deps, actor, id);
}

export async function negotiate(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<JobApplicationDto> {
  await advance(deps, actor);
  await transact(deps, async (trx) => {
    const row = await lockApplication(trx, actor, id, 'offer');
    if (row.negotiated) throw new AppError('STAGE_PASSED');
    const opening = await openings(trx, actor.worldId)
      .where('o.id', '=', row.opening_id)
      .executeTakeFirstOrThrow();
    if (opening.company_id !== null) throw new AppError('STAGE_PASSED');
    const experience = effectiveExperience(
      await experienceOf(trx, actor.characterId),
      opening.field,
    );
    await trx
      .updateTable('job_applications')
      .set({
        negotiated: true,
        offer_wage_minor: negotiatedWageMinor(
          opening.daily_wage_minor,
          experience,
          opening.required_experience,
        ),
        updated_at: deps.clock.now(),
      })
      .where('id', '=', id)
      .execute();
    await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['career'] }]);
  });
  return applicationById(deps.db, deps, actor, id);
}

export async function decline(deps: Deps, actor: PlayerActor, id: string): Promise<void> {
  await transact(deps, async (trx) => {
    const row = found(
      await trx
        .selectFrom('job_applications')
        .select(['id', 'status'])
        .where('id', '=', id)
        .where('character_id', '=', actor.characterId)
        .forUpdate()
        .executeTakeFirst(),
    );
    if (!['review', 'interview', 'offer'].includes(row.status)) return;
    await trx
      .updateTable('job_applications')
      .set({ status: 'declined', updated_at: deps.clock.now() })
      .where('id', '=', id)
      .execute();
    await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['career'] }]);
  });
}

/* ---------- العقد ---------- */

/** ينهي عقداً: يصرف ما فات وجزء اليوم ونهاية الخدمة، ويحرر المقعد. */
export async function endContract(
  trx: Trx,
  deps: Deps,
  contract: ContractRow,
  reason: string,
  /** تعويض الفصل بدون سبب مثبت. الاستقالة وإقفال الشركة بدونه. */
  compensationMinor = 0n,
): Promise<void> {
  const now = deps.clock.now();
  const clock = await payClock(trx, now);
  const current = await payThrough(trx, deps, contract, clock);
  await closeFile(trx, deps, current, compensationMinor);
  await settleFinal(trx, deps, current, clock);
  await trx
    .updateTable('employment_contracts')
    .set({ status: 'ended', ends_at: now, paid_through: now, ended_reason: reason })
    .where('id', '=', contract.id)
    .execute();
  if (contract.opening_id !== null) {
    await trx
      .updateTable('job_openings')
      .set((eb) => ({ filled: eb('filled', '-', 1), updated_at: now }))
      .where('id', '=', contract.opening_id)
      .where('filled', '>', 0)
      .execute();
  }
}

/** الشركة المتعثرة أو المقفلة ما توظف (القسم 15). */
async function hiringOpen(trx: Trx, companyId: string): Promise<void> {
  const company = await trx
    .selectFrom('companies')
    .select(['status', 'trouble_since'])
    .where('id', '=', companyId)
    .executeTakeFirst();
  if (company?.status !== 'active' || company.trouble_since !== null) {
    throw new AppError('JOB_CLOSED');
  }
}

/** يبلّغ ملاك الشركة ومديريها بانضمام موظف. */
async function tellEmployer(
  trx: Trx,
  deps: Deps,
  actor: PlayerActor,
  companyId: string,
  contractId: string,
  title: string,
): Promise<string[]> {
  const audience = await audienceOf(trx, companyId);
  const { display_name: name } = await trx
    .selectFrom('characters')
    .select('display_name')
    .where('id', '=', actor.characterId)
    .executeTakeFirstOrThrow();
  for (const characterId of audience) {
    if (characterId === actor.characterId) continue;
    await notify(trx, deps, {
      worldId: actor.worldId,
      characterId,
      eventKey: `joined:${contractId}`,
      kind: 'employee_joined',
      subject: `${name}: ${title}`,
      link: { type: 'module', id: 'company_hub', ref: companyId },
    });
  }
  return audience;
}

export async function accept(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  leaveCurrent: boolean,
): Promise<ContractDto> {
  await advance(deps, actor);
  const { contractId } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'careers.accept',
      key,
      request: { id, leaveCurrent },
    },
    async (trx) => {
      await lockFor(trx, 'career', actor.characterId);
      const application = await lockApplication(trx, actor, id, 'offer');
      const now = deps.clock.now();
      if (application.offer_expires_at !== null && application.offer_expires_at <= now) {
        throw new AppError('OFFER_EXPIRED');
      }
      // قفل الفرصة قبل عدّ المقاعد: متقدمان على آخر مقعد ينجح واحد منهما فقط.
      await trx
        .selectFrom('job_openings')
        .select('id')
        .where('id', '=', application.opening_id)
        .forUpdate()
        .execute();
      const opening = await openings(trx, actor.worldId)
        .where('o.id', '=', application.opening_id)
        .executeTakeFirstOrThrow();
      if (opening.status !== 'open' || opening.filled >= opening.seats) {
        throw new AppError('JOB_CLOSED');
      }
      if (opening.company_id !== null) await hiringOpen(trx, opening.company_id);
      const contracts = await trx
        .selectFrom('employment_contracts')
        .selectAll()
        .where('character_id', '=', actor.characterId)
        .where('status', '=', 'active')
        .forUpdate()
        .execute();
      const leaving = clashing(contracts, opening);
      if (leaving.length > 0 && !leaveCurrent) {
        throw new AppError('SHIFT_CLASH', { title: leaving[0]?.job_title });
      }
      for (const contract of leaving) {
        await endContract(trx, deps, contract, `انتقلت إلى ${opening.employer_name}`);
      }
      const kept = contracts.filter((contract) => !leaving.includes(contract));
      if (kept.length >= 2) throw new AppError('LIMIT_REACHED', { max: 2 });
      const newContractId = newId(deps);
      await trx
        .insertInto('employment_contracts')
        .values({
          id: newContractId,
          world_id: actor.worldId,
          character_id: actor.characterId,
          employer_name: opening.employer_name,
          job_title: opening.title,
          daily_wage_minor: application.offer_wage_minor ?? opening.daily_wage_minor,
          allowance_minor: opening.allowance_minor,
          transport_minor: opening.transport_minor,
          commission_bps: opening.commission_bps,
          currency: opening.currency,
          opening_id: opening.id,
          company_id: opening.company_id,
          branch_id: opening.branch_id,
          field: opening.field,
          kind: opening.kind,
          shift_start: opening.shift_start,
          shift_end: opening.shift_end,
          slot: kept.some((contract) => contract.slot === 'main') ? 'side' : 'main',
          starts_at: now,
          paid_through: now,
          created_at: now,
        })
        .execute();
      await trx
        .updateTable('job_openings')
        .set({ filled: opening.filled + 1, updated_at: now })
        .where('id', '=', opening.id)
        .execute();
      await trx
        .updateTable('job_applications')
        .set({ status: 'accepted', contract_id: newContractId, updated_at: now })
        .where('id', '=', id)
        .execute();
      const employers =
        opening.company_id === null
          ? []
          : await tellEmployer(trx, deps, actor, opening.company_id, newContractId, opening.title);
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['career', 'balance', 'notification'] },
        ...employers
          .filter((characterId) => characterId !== actor.characterId)
          .map((characterId) => ({ characterId, types: ['company', 'notification'] as const })),
      ]);
      return { contractId: newContractId };
    },
  );
  return ownContract(deps, actor, contractId);
}

async function contractRow(db: DbOrTrx, actor: PlayerActor, id: string): Promise<ContractRow> {
  return found(
    await db
      .selectFrom('employment_contracts')
      .selectAll()
      .where('id', '=', id)
      .where('character_id', '=', actor.characterId)
      .executeTakeFirst(),
  );
}

async function ownContract(deps: Deps, actor: PlayerActor, id: string): Promise<ContractDto> {
  const [row, player] = await Promise.all([
    contractRow(deps.db, actor, id),
    standing(deps.db, deps, actor),
  ]);
  return contractDto(deps.db, deps, row, player);
}

export async function contractDetails(deps: Deps, actor: PlayerActor, id: string) {
  const [contract, slips, file] = await Promise.all([
    ownContract(deps, actor, id),
    payslips(deps, actor, id),
    contractRow(deps.db, actor, id).then((row) => workFile(deps.db, row, deps.clock.now())),
  ]);
  return { ...contract, payslips: slips, file };
}

export async function resign(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
): Promise<ContractDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'careers.resign',
      key,
      request: { id },
    },
    async (trx) => {
      await lockFor(trx, 'career', actor.characterId);
      const contract = found(
        await trx
          .selectFrom('employment_contracts')
          .selectAll()
          .where('id', '=', id)
          .where('character_id', '=', actor.characterId)
          .forUpdate()
          .executeTakeFirst(),
      );
      if (contract.status !== 'active') throw new AppError('STAGE_PASSED');
      await endContract(trx, deps, contract, 'استقالة');
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['career', 'balance', 'notification'] },
      ]);
      return {};
    },
  );
  return ownContract(deps, actor, id);
}

export const payslips = (
  deps: Deps,
  actor: PlayerActor,
  contractId?: string,
): Promise<PayslipDto[]> =>
  payslipsOf(deps.db, { characterId: actor.characterId, contractId }, deps.clock.now());

/** كشوف لاعب كلها، أو كشوف عقد واحد لصاحب العمل. كل كشف معه سطور الزيادة والخصم. */
export async function payslipsOf(
  db: DbOrTrx,
  of: { readonly characterId: string; readonly contractId?: string | undefined },
  now: Date,
): Promise<PayslipDto[]> {
  let query = db
    .selectFrom('payroll_entries as p')
    .innerJoin('employment_contracts as c', 'c.id', 'p.contract_id')
    .selectAll('p')
    .select(['c.job_title', 'c.employer_name', 'c.currency'])
    .where('p.character_id', '=', of.characterId)
    .orderBy('p.ends_at', 'desc')
    .orderBy('p.id', 'desc')
    .limit(60);
  if (of.contractId !== undefined) query = query.where('p.contract_id', '=', of.contractId);
  const rows = await query.execute();
  const extras =
    rows.length === 0
      ? []
      : await db
          .selectFrom('pay_adjustments')
          .selectAll()
          .where(
            'payroll_entry_id',
            'in',
            rows.map((row) => row.id),
          )
          .orderBy('created_at')
          .execute();
  return rows.map((row) => ({
    id: row.id,
    contractId: row.contract_id,
    title: row.job_title,
    employer: row.employer_name,
    currency: row.currency,
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    baseMinor: row.base_minor.toString(),
    allowanceMinor: row.allowance_minor.toString(),
    transportMinor: row.transport_minor.toString(),
    bonusMinor: row.bonus_minor.toString(),
    extraMinor: row.extra_minor.toString(),
    deductionMinor: row.deduction_minor.toString(),
    attendance: row.attendance,
    lines: extras
      .filter((item) => item.payroll_entry_id === row.id)
      .map((item) => adjustmentDto(item, now)),
    dueMinor: row.due_minor.toString(),
    paidMinor: row.paid_minor.toString(),
    coveredMinor: row.covered_minor.toString(),
    productivityPpm: row.productivity_ppm,
    tasksDone: row.tasks_done,
    status: row.status,
  }));
}

/* ---------- مهام الدوام ---------- */

/** مدينة الدوام من فرع الشركة أو من فرصة العمل. عقد العرض بدون مدينة. */
export async function workCityOf(db: DbOrTrx, contract: ContractRow): Promise<string | null> {
  if (contract.branch_id !== null) {
    const branch = await db
      .selectFrom('branches')
      .select('city_id')
      .where('id', '=', contract.branch_id)
      .executeTakeFirst();
    return branch?.city_id ?? null;
  }
  if (contract.opening_id === null) return null;
  const opening = await db
    .selectFrom('job_openings')
    .select('city_id')
    .where('id', '=', contract.opening_id)
    .executeTakeFirst();
  return opening?.city_id ?? null;
}

export async function openWorkTask(
  deps: Deps,
  actor: PlayerActor,
  contractId: string,
): Promise<WorkTaskDto> {
  return transact(deps, async (trx) => {
    await lockFor(trx, 'work', contractId);
    const contract = await contractRow(trx, actor, contractId);
    if (contract.status !== 'active') throw new AppError('NOT_FOUND');
    const now = deps.clock.now();
    // الوظيفة عن بعد من أي مكان، والباقي يحتاجك في مدينة الدوام.
    if (contract.kind !== 'remote') {
      const city = await workCityOf(trx, contract);
      if (city !== null) await requirePresence(trx, actor.characterId, now, city);
    }
    const clock = await payClock(trx, now);
    const cutoff = nextDailyOccurrence(now, clock.at, clock.zone);
    const periodKey = civilDateKey(cutoff, RIYADH);
    if ((await attendanceOf(trx, contract, periodKey, cutoff)) === 'leave') {
      throw new AppError('ON_LEAVE');
    }
    // مهمة فترة سابقة لم تُحل تسقط ولا تُحسب للفترة الجديدة.
    await trx
      .deleteFrom('work_tasks')
      .where('contract_id', '=', contractId)
      .where('status', '=', 'open')
      .where('period_key', '<>', periodKey)
      .execute();
    // السقف لكل خانة دوام في الفترة، فالتنقل بين العقود لا يفتح مهام ومكافآت إضافية.
    const tasks = await trx
      .selectFrom('work_tasks as w')
      .innerJoin('employment_contracts as c', 'c.id', 'w.contract_id')
      .select(['w.id', 'w.status', 'w.question'])
      .where('w.character_id', '=', actor.characterId)
      .where('w.period_key', '=', periodKey)
      .where('c.slot', '=', contract.slot)
      .where((eb) => eb.or([eb('w.status', '<>', 'open'), eb('w.contract_id', '=', contractId)]))
      .execute();
    const done = tasks.filter((task) => task.status !== 'open').length;
    let current = tasks.find((task) => task.status === 'open');
    if (current === undefined) {
      if (done >= WORK_TASKS_PER_PERIOD) {
        throw new AppError('LIMIT_REACHED', { max: WORK_TASKS_PER_PERIOD });
      }
      const { answer, ...question } = makeDecision(contract.field, pickWith(deps));
      const id = newId(deps);
      await trx
        .insertInto('work_tasks')
        .values({
          id,
          world_id: actor.worldId,
          contract_id: contractId,
          character_id: actor.characterId,
          period_key: periodKey,
          question: json(question),
          answer,
          created_at: now,
        })
        .execute();
      current = { id, status: 'open', question };
    }
    return {
      id: current.id,
      question: current.question,
      done,
      max: WORK_TASKS_PER_PERIOD,
      bonusMinor: ((contract.daily_wage_minor * BigInt(TASK_BONUS_BPS)) / 10_000n).toString(),
      currency: contract.currency,
    };
  });
}

export async function answerWorkTask(
  deps: Deps,
  actor: PlayerActor,
  taskId: string,
  option: number,
): Promise<WorkOutcomeDto> {
  const result = await transact(deps, async (trx) => {
    const task = found(
      await trx
        .selectFrom('work_tasks')
        .selectAll()
        .where('id', '=', taskId)
        .where('character_id', '=', actor.characterId)
        .forUpdate()
        .executeTakeFirst(),
    );
    if (task.status !== 'open') throw new AppError('STAGE_PASSED');
    const correct = option === task.answer;
    await trx
      .updateTable('work_tasks')
      .set({ status: correct ? 'correct' : 'wrong', answered_at: deps.clock.now() })
      .where('id', '=', taskId)
      .execute();
    await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['career'] }]);
    return {
      correct,
      answer: task.question.options[task.answer] ?? '',
      contractId: task.contract_id,
    };
  });
  return {
    correct: result.correct,
    answer: result.answer,
    contract: await ownContract(deps, actor, result.contractId),
  };
}
