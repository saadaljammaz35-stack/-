/**
 * توزيع جوائز الفعاليات (القسمان 25 و26).
 *
 * المعتمد: المجموع وعدد المراكز وحصة الأول.
 * المقترح: وزن المركز r من 2 إلى N يساوي N - r + 1، والهللات الباقية لأكبر البواقي الكسرية،
 * وعند تساوي الكسر يُقدَّم المركز الأعلى.
 */
import { allocateByWeights } from './money.ts';

export interface PrizePool {
  readonly poolMinor: bigint;
  readonly slots: number;
  readonly firstMinor: bigint;
}

export function distributePrizes({ poolMinor, slots, firstMinor }: PrizePool): bigint[] {
  if (!Number.isSafeInteger(slots) || slots < 1) throw new RangeError('slots must be positive');
  if (firstMinor > poolMinor) throw new RangeError('first prize exceeds the pool');
  if (slots === 1) return [poolMinor];
  const weights = Array.from({ length: slots - 1 }, (_, i) => BigInt(slots - 1 - i));
  const prizes = [firstMinor, ...allocateByWeights(poolMinor - firstMinor, weights)];

  // تحقق ما قبل النشر: المجموع كامل والترتيب تنازلي. أي إخلال هنا خطأ برمجي لا حالة لعب.
  let sum = 0n;
  for (const [index, prize] of prizes.entries()) {
    sum += prize;
    const previous = prizes[index - 1];
    if (previous !== undefined && prize > previous) throw new Error('prize order violated');
  }
  if (sum !== poolMinor) throw new Error('prize sum does not match the pool');
  return prizes;
}
