/** الدراسة (القسم 13): دورة واحدة في المرة، تكتمل بوقت الخادم والتطبيق مقفل. */
import type { CourseDto } from '@sumu/contracts';
import {
  type CourseDef,
  courseOf,
  COURSES,
  effectiveExperience,
  FIELDS,
  JOBS,
} from '@sumu/economy';
import { lockFor } from '../db/lock.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { emit, notify } from './events.ts';
import { addExperience, experienceOf } from './experience.ts';
import { once } from './idempotency.ts';
import type { PlayerActor } from './players.ts';
import { chargeCard } from './wallet.ts';

const BATCH = 100;

/** يُنهي ما اكتمل وقته مرة واحدة: خبرة وتنبيه. يعيد true إذا بقي غيره. */
export async function finishCourses(trx: Trx, deps: Deps, characterId?: string): Promise<boolean> {
  const now = deps.clock.now();
  let query = trx
    .selectFrom('enrolments')
    .selectAll()
    .where('completed_at', 'is', null)
    .where('ends_at', '<=', now)
    .orderBy('ends_at')
    .limit(BATCH)
    .forUpdate()
    .skipLocked();
  if (characterId !== undefined) query = query.where('character_id', '=', characterId);
  const rows = await query.execute();
  for (const row of rows) {
    const course = courseOf(row.course_id);
    await trx
      .updateTable('enrolments')
      .set({ completed_at: row.ends_at })
      .where('id', '=', row.id)
      .execute();
    if (course === undefined) continue;
    const owner = { worldId: row.world_id, characterId: row.character_id };
    await notify(trx, deps, {
      ...owner,
      eventKey: `course:${row.id}`,
      kind: 'course_done',
      subject: course.name,
      link: { type: 'module', id: 'study', ref: course.id },
    });
    await addExperience(trx, owner, course.field, course.experience);
    await emit(trx, deps, row.world_id, [
      { characterId: row.character_id, types: ['notification', 'study', 'career', 'profile'] },
    ]);
  }
  return rows.length === BATCH;
}

async function finishOwn(deps: Deps, actor: PlayerActor): Promise<void> {
  const due = await deps.db
    .selectFrom('enrolments')
    .select('id')
    .where('character_id', '=', actor.characterId)
    .where('completed_at', 'is', null)
    .where('ends_at', '<=', deps.clock.now())
    .executeTakeFirst();
  if (due !== undefined) await transact(deps, (trx) => finishCourses(trx, deps, actor.characterId));
}

export async function present(
  db: DbOrTrx,
  actor: Pick<PlayerActor, 'characterId'>,
): Promise<CourseDto[]> {
  const [enrolled, points] = await Promise.all([
    db.selectFrom('enrolments').selectAll().where('character_id', '=', actor.characterId).execute(),
    experienceOf(db, actor.characterId),
  ]);
  const byCourse = new Map(enrolled.map((row) => [row.course_id, row]));
  const done = (id: string) => {
    const row = byCourse.get(id);
    return row !== undefined && row.completed_at !== null;
  };
  return COURSES.map((course): CourseDto => {
    const row = byCourse.get(course.id);
    const required = course.requires === undefined ? undefined : courseOf(course.requires);
    const have = effectiveExperience(points, course.field);
    const need = course.requiredExperience ?? 0;
    const locked = (required !== undefined && !done(required.id)) || have < need;
    return {
      id: course.id,
      name: course.name,
      field: { id: course.field, name: FIELDS[course.field] },
      kind: course.kind,
      hours: course.hours,
      priceMinor: course.priceMinor.toString(),
      currency: 'SAR',
      experience: course.experience,
      status:
        row === undefined ? (locked ? 'locked' : 'open') : done(course.id) ? 'done' : 'studying',
      startedAt: row?.starts_at.toISOString() ?? null,
      endsAt: row?.ends_at.toISOString() ?? null,
      completedAt: row?.completed_at?.toISOString() ?? null,
      requires:
        required === undefined
          ? null
          : { id: required.id, name: required.name, done: done(required.id) },
      requiredExperience: need === 0 ? null : { have, need },
      opens: JOBS.filter((job) => job.course === course.id).map((job) => job.title),
    };
  });
}

export async function study(deps: Deps, actor: PlayerActor) {
  await finishOwn(deps, actor);
  return {
    serverTime: deps.clock.now().toISOString(),
    courses: await present(deps.db, actor),
  };
}

/** يبدأ دورة بعد التحقق من شروطها. من يدفع يحدده المستدعي: اللاعب أو صاحب عمله. */
export async function startCourse(
  trx: Trx,
  deps: Deps,
  actor: Pick<PlayerActor, 'characterId' | 'worldId'>,
  course: CourseDef,
  pay: () => Promise<void>,
): Promise<void> {
  await lockFor(trx, 'study', actor.characterId);
  const current = (await present(trx, actor)).find((item) => item.id === course.id);
  if (current?.status === 'locked') throw new AppError('NOT_ELIGIBLE');
  if (current?.status !== 'open') throw new AppError('STAGE_PASSED');
  const busy = await trx
    .selectFrom('enrolments')
    .select(['course_id', 'ends_at'])
    .where('character_id', '=', actor.characterId)
    .where('completed_at', 'is', null)
    .executeTakeFirst();
  if (busy !== undefined) {
    throw new AppError('BUSY_STUDYING', { endsAt: busy.ends_at.toISOString() });
  }
  await pay();
  const now = deps.clock.now();
  await trx
    .insertInto('enrolments')
    .values({
      id: newId(deps),
      world_id: actor.worldId,
      character_id: actor.characterId,
      course_id: course.id,
      price_minor: course.priceMinor,
      starts_at: now,
      ends_at: new Date(now.getTime() + course.hours * 3_600_000),
      created_at: now,
    })
    .execute();
  await emit(trx, deps, actor.worldId, [
    { characterId: actor.characterId, types: ['study', 'balance', 'cards'] },
  ]);
}

export async function enrol(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: { courseId: string; cardId?: string | undefined },
): Promise<CourseDto> {
  const course: CourseDef = found(courseOf(input.courseId));
  await finishOwn(deps, actor);
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'study.enrol',
      key,
      request: input,
    },
    async (trx) => {
      await startCourse(trx, deps, actor, course, async () => {
        if (course.priceMinor === 0n) return;
        await chargeCard(trx, deps, {
          owner: actor,
          amountMinor: course.priceMinor,
          kind: 'course_fee',
          entryKind: 'course_fee',
          subject: course.name,
          dedupeKey: `course:${actor.characterId}:${course.id}`,
          cardId: input.cardId,
          to: { system: 'market' },
        });
      });
      return {};
    },
  );
  return found((await present(deps.db, actor)).find((item) => item.id === course.id));
}
