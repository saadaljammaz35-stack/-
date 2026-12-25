/** عوامل الإنتاجية (القسم 14) لعقد معيّن، ونتيجتها الغائبة والفعلية. */
import {
  ACTIVE_MINUTES_PER_TASK,
  awayProductivityPpm,
  careOf,
  effectiveExperience,
  managerWithStars,
  MAX_COMFORT_PPM,
  periodProductivityPpm,
  type ProductivityFactors,
} from '@sumu/economy';
import type { DbOrTrx } from '../deps.ts';
import { type ExperienceMap, trainingShare } from './experience.ts';
import type { ContractRow } from './payroll.ts';
import { careRecord } from './work-record.ts';

/** مقترح: ما يوفره صاحب العمل. شركات اللاعبين ترفعه بالمعدات والرضا في مرحلتها. */
export interface Workplace {
  readonly manager: number;
  readonly equipment: number;
  readonly satisfaction: number;
  /** زيادة التزام من تسجيل الحضور باليد. */
  readonly care?: number;
}

export const SYSTEM_WORKPLACE: Workplace = { manager: 0.7, equipment: 0.6, satisfaction: 0.75 };

/** بيئة العمل في شركة لاعب: مدير الفرع ومستوى تجهيزاته، ورضا الموظفين عن انتظام رواتبهم. */
export async function workplaceOf(
  db: DbOrTrx,
  contract: Pick<ContractRow, 'company_id' | 'branch_id'>,
): Promise<Workplace> {
  if (contract.company_id === null) return SYSTEM_WORKPLACE;
  const [company, branch] = await Promise.all([
    db
      .selectFrom('companies')
      .select(['trouble_since', 'reputation'])
      .where('id', '=', contract.company_id)
      .executeTakeFirst(),
    contract.branch_id === null
      ? undefined
      : db
          .selectFrom('branches')
          .select(['has_manager', 'level'])
          .where('id', '=', contract.branch_id)
          .executeTakeFirst(),
  ]);
  return {
    manager: branch?.has_manager === true ? 0.9 : 0.6,
    equipment: Math.min(1, 0.5 + 0.06 * (branch?.level ?? 1)),
    satisfaction:
      (company?.trouble_since ?? null) !== null ? 0.3 : 0.6 + (company?.reputation ?? 50) / 300,
  };
}

/** خدمات الصحة والضيافة والاتصالات السارية في لحظة. */
export const activePerks = (db: DbOrTrx, characterId: string, at: Date) =>
  db
    .selectFrom('perks')
    .select(['perk', 'comfort_ppm'])
    .select((eb) => eb.fn.max('ends_at').as('until'))
    .where('character_id', '=', characterId)
    .where('ends_at', '>', at)
    .groupBy(['perk', 'comfort_ppm'])
    .execute();

export async function comfortOf(db: DbOrTrx, characterId: string, at: Date): Promise<number> {
  const rows = await activePerks(db, characterId, at);
  return Math.min(
    MAX_COMFORT_PPM,
    rows.reduce((sum, row) => sum + row.comfort_ppm, 0),
  );
}

/** راحة العامل نفسه من خدمات مدينته ترفع رضاه فوق ما يوفره صاحب العمل. */
export const withComfort = (workplace: Workplace, comfortPpm: number): Workplace => ({
  ...workplace,
  satisfaction: Math.min(1, workplace.satisfaction + comfortPpm / 1_000_000),
});

/** سجل العامل نفسه: تقييم مديره بأثر محدود، وحضوره المسجل هالأسبوع. */
export async function withRecord(
  db: DbOrTrx,
  workplace: Workplace,
  contractId: string,
  at: Date,
): Promise<Workplace> {
  const { stars, checkIns } = await careRecord(db, contractId, at);
  return {
    ...workplace,
    manager: managerWithStars(workplace.manager, stars),
    care: careOf(checkIns),
  };
}

/** كل ما يأثر على إنتاجية عقد في لحظة: جهة العمل وراحة العامل وسجله. */
export async function conditionsOf(
  db: DbOrTrx,
  contract: Pick<ContractRow, 'id' | 'character_id' | 'company_id' | 'branch_id'>,
  at: Date,
): Promise<Workplace> {
  const [workplace, comfort] = await Promise.all([
    workplaceOf(db, contract),
    comfortOf(db, contract.character_id, at),
  ]);
  return withRecord(db, withComfort(workplace, comfort), contract.id, at);
}

export function factorsOf(
  contract: ContractRow,
  points: ExperienceMap,
  done: ReadonlySet<string>,
  workplace: Workplace = SYSTEM_WORKPLACE,
): ProductivityFactors {
  return {
    skill: effectiveExperience(points, contract.field) / 60,
    commitment: 0.4 + contract.paid_days / 50 + (workplace.care ?? 0),
    manager: workplace.manager,
    training: trainingShare(contract.field, done),
    equipment: workplace.equipment,
    satisfaction: workplace.satisfaction,
  };
}

export function productivityOf(
  contract: ContractRow,
  points: ExperienceMap,
  done: ReadonlySet<string>,
  tasksDone: number,
  workplace?: Workplace,
): { awayPpm: number; productivityPpm: number } {
  const awayPpm = awayProductivityPpm(factorsOf(contract, points, done, workplace));
  const shiftMinutes = (contract.shift_end - contract.shift_start) * 60;
  return {
    awayPpm,
    productivityPpm: periodProductivityPpm(
      awayPpm,
      shiftMinutes,
      tasksDone * ACTIVE_MINUTES_PER_TASK,
    ),
  };
}
