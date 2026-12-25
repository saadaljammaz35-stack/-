/**
 * لعبة «الكاشير»: زبون بحساب ومبلغ مدفوع، واللاعب يرجّع الباقي بالفئات. للتسلية بلا جوائز،
 * فالحساب كله في الجوال وما له أثر في الاقتصاد.
 */
export const CASHIER_SECONDS = 60;
/** الفئات اللي في الدرج بالريال، الأكبر أولاً. */
export const CASHIER_NOTES = [100, 50, 20, 10, 5, 2, 1] as const;

export interface CashierCustomer {
  readonly due: number;
  readonly paid: number;
}

/**
 * زبون جديد. يصعب كل ما زاد عدد اللي انخدموا: المبلغ يكبر والباقي يحتاج فئات أكثر.
 * `random` يرجّع رقم من صفر لأقل من واحد.
 */
export function nextCustomer(served: number, random: () => number): CashierCustomer {
  const most = served < 4 ? 45 : served < 10 ? 180 : 460;
  const due = 3 + Math.floor(random() * (most - 3));
  // الزبون يدفع بأقرب مبلغ معقول: خمسة أو عشرة أو خمسين أو ورقة كبيرة، ودايماً أكثر من الحساب.
  const steps = [5, 10, 50, 100, 500].filter((step) => step >= 10 || due < 20);
  const step = steps[Math.floor(random() * steps.length)] ?? 100;
  const paid = (Math.floor(due / step) + 1) * step;
  return { due, paid };
}

/** نقطة لكل زبون، ونقطة زيادة بعد كل ثلاثة ورا بعض. */
export const cashierPoints = (streak: number): number => 1 + Math.floor(streak / 3);
