import type { CaseCardDto } from '@sumu/contracts';
import { leftUntil } from '../lib/time-left.ts';
import { t } from '../strings/index.ts';
import type { TagTone } from '../ui/Tag.tsx';

export const COURT_TOUCH = ['balance', 'court', 'government'] as const;

export const CASE_TONE: Readonly<Record<CaseCardDto['status'], TagTone>> = {
  reply: 'gold',
  hearing: 'gold',
  judged: 'mint',
  appeal: 'gold',
  enforcing: 'red',
  closed: 'gray',
  settled: 'mint',
  withdrawn: 'gray',
};

/** الخطوة الجاية في القضية ووقتها، أو null لو انتهت. */
export function nextStep(item: Pick<CaseCardDto, 'status' | 'nextAt'>, now: Date): string | null {
  const { status, nextAt } = item;
  if (nextAt === null || status === 'closed' || status === 'settled' || status === 'withdrawn') {
    return null;
  }
  return t.courts.next[status](leftUntil(nextAt, now));
}
