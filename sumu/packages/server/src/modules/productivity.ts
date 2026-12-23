/** عوامل الإنتاجية (القسم 14) لعقد معيّن، ونتيجتها الغائبة والفعلية. */
import {
  ACTIVE_MINUTES_PER_TASK,
  awayProductivityPpm,
  effectiveExperience,
  periodProductivityPpm,
  type ProductivityFactors,
} from '@sumu/economy';
import { type ExperienceMap, trainingShare } from './experience.ts';
import type { ContractRow } from './payroll.ts';

/** مقترح: ما يوفره صاحب العمل. شركات اللاعبين ترفعه بالمعدات والرضا في مرحلتها. */
export interface Workplace {
  readonly manager: number;
  readonly equipment: number;
  readonly satisfaction: number;
}

export const SYSTEM_WORKPLACE: Workplace = { manager: 0.7, equipment: 0.6, satisfaction: 0.75 };

export function factorsOf(
  contract: ContractRow,
  points: ExperienceMap,
  done: ReadonlySet<string>,
  workplace: Workplace = SYSTEM_WORKPLACE,
): ProductivityFactors {
  return {
    skill: effectiveExperience(points, contract.field) / 60,
    commitment: 0.4 + contract.paid_days / 50,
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
