/**
 * نهاية الشركة: وحدات لها أثر عند الإقفال أو الإفلاس أو الاندماج تسجّل خطواتها هنا.
 * وحدة بلا اعتماديات، فما تدخل وحدات المال والأصول في دائرة استيراد مع الشركات.
 */
import type { Deps, Trx } from '../deps.ts';
import type { CompanyRow } from './companies.ts';

type Step = (trx: Trx, deps: Deps, company: CompanyRow) => Promise<void>;

export interface CompanyEnd {
  /** أول خطوة: يوقف التشغيل ويفك ما يقفل الأصول، قبل أي بيع أو تصفية. */
  readonly stop?: Step;
  /** قبل التصفية الإجبارية: المرهون يُباع لدائنه أولاً. */
  readonly seize?: Step;
  /** بيع أصول الوحدة لخزينة الشركة. */
  readonly sell?: Step;
  /** ديون تنسد كاملة قبل الإقفال الاختياري. */
  readonly settle?: Step;
  /** ما بقي من الدين بعد الذمم في الإفلاس. */
  readonly writeOff?: Step;
  readonly merge?: (trx: Trx, deps: Deps, company: CompanyRow, into: CompanyRow) => Promise<void>;
}

const HOOKS: CompanyEnd[] = [];
export const registerCompanyEnd = (hooks: CompanyEnd): void => {
  HOOKS.push(hooks);
};

export async function companyStep(
  step: 'stop' | 'seize' | 'sell' | 'settle' | 'writeOff',
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
): Promise<void> {
  for (const hooks of HOOKS) await hooks[step]?.(trx, deps, company);
}

export async function companyMerged(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  into: CompanyRow,
): Promise<void> {
  for (const hooks of HOOKS) await hooks.merge?.(trx, deps, company, into);
}
