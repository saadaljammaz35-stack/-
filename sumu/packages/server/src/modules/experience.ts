/** الخبرة لكل مجال، ومجموعها في الملف الشخصي. تنتقل بين أصحاب العمل لأنها ملك اللاعب. */
import type { FieldId } from '@sumu/economy';
import { COURSES } from '@sumu/economy';
import type { DbOrTrx, Trx } from '../deps.ts';
import type { Owner } from './wallet.ts';

export type ExperienceMap = Partial<Record<FieldId, number>>;

export async function experienceOf(db: DbOrTrx, characterId: string): Promise<ExperienceMap> {
  const rows = await db
    .selectFrom('experience')
    .select(['field', 'points'])
    .where('character_id', '=', characterId)
    .execute();
  return Object.fromEntries(rows.map((row) => [row.field, row.points]));
}

export async function addExperience(
  trx: Trx,
  owner: Owner,
  field: FieldId,
  points: number,
): Promise<void> {
  if (points <= 0) return;
  await trx
    .insertInto('experience')
    .values({ world_id: owner.worldId, character_id: owner.characterId, field, points })
    .onConflict((oc) =>
      oc
        .columns(['character_id', 'field'])
        .doUpdateSet((eb) => ({ points: eb('experience.points', '+', points) })),
    )
    .execute();
  await trx
    .updateTable('characters')
    .set((eb) => ({ experience: eb('experience', '+', points) }))
    .where('id', '=', owner.characterId)
    .execute();
}

export async function completedCourses(
  db: DbOrTrx,
  characterId: string,
): Promise<ReadonlySet<string>> {
  const rows = await db
    .selectFrom('enrolments')
    .select('course_id')
    .where('character_id', '=', characterId)
    .where('completed_at', 'is not', null)
    .execute();
  return new Set(rows.map((row) => row.course_id));
}

/** نسبة دورات المجال المكتملة، وتدخل في إنتاجية الغياب. */
export function trainingShare(field: FieldId, done: ReadonlySet<string>): number {
  const all = COURSES.filter((course) => course.field === field);
  if (all.length === 0) return 0.5;
  return all.filter((course) => done.has(course.id)).length / all.length;
}
