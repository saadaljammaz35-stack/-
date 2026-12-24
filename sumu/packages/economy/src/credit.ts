/**
 * السجل الائتماني (القسم 11): سجل مستقل للشخص وللشركة، ودرجة محسوبة من أحداث موثقة بنسخة قواعد معلنة.
 * الاشتراك ما يدخل في الحساب أبداً، والسجل الجديد غير المتعثر.
 */
export type CreditGrade = 'new' | 'troubled' | 'weak' | 'fair' | 'good' | 'very_good' | 'excellent';
export const CREDIT_GRADES: readonly CreditGrade[] = [
  'new',
  'troubled',
  'weak',
  'fair',
  'good',
  'very_good',
  'excellent',
];

export type CreditEventKind =
  | 'instalment_paid'
  | 'instalment_late'
  | 'loan_closed'
  | 'loan_default'
  | 'loan_written_off'
  | 'fine_paid'
  | 'fine_overdue'
  | 'payroll_met'
  | 'payroll_short'
  | 'verdict_unpaid';

export interface CreditPolicy {
  readonly version: number;
  readonly base: number;
  readonly points: Readonly<Record<CreditEventKind, number>>;
  /** أعلى ما يجمعه كل نوع من النقاط الموجبة. */
  readonly caps: Readonly<Partial<Record<CreditEventKind, number>>>;
  /** أثر الحدث السلبي ينقص تدريجياً إلى الصفر خلال هذه الأيام. */
  readonly fadeDays: number;
  readonly grades: Readonly<Record<'fair' | 'good' | 'very_good' | 'excellent', number>>;
  /** «ممتاز» يحتاج سجلاً فعلياً، وليس عمر الحساب فقط. */
  readonly excellent: {
    readonly closedLoans: number;
    readonly paidInstalments: number;
    readonly cleanDays: number;
  };
}

export const CREDIT_POLICY: CreditPolicy = {
  version: 1,
  base: 600,
  points: {
    instalment_paid: 4,
    instalment_late: -20,
    loan_closed: 25,
    loan_default: -160,
    loan_written_off: -220,
    fine_paid: 2,
    fine_overdue: -15,
    payroll_met: 3,
    payroll_short: -25,
    verdict_unpaid: -60,
  },
  caps: { instalment_paid: 120, loan_closed: 100, fine_paid: 10, payroll_met: 90 },
  fadeDays: 60,
  grades: { fair: 560, good: 650, very_good: 730, excellent: 800 },
  excellent: { closedLoans: 2, paidInstalments: 20, cleanDays: 14 },
};

export interface CreditFacts {
  readonly events: readonly {
    readonly kind: CreditEventKind;
    readonly points: number;
    readonly at: Date;
  }[];
  readonly since: Date;
  readonly debtMinor: bigint;
  /** صافي الثروة أو صافي قيمة الشركة. */
  readonly netMinor: bigint;
  readonly late: number;
  readonly defaulted: number;
}

export type CreditFactorId = 'punctuality' | 'delays' | 'debt' | 'history';

export interface CreditStanding {
  readonly score: number;
  readonly grade: CreditGrade;
  readonly factors: readonly { readonly id: CreditFactorId; readonly points: number }[];
  readonly closedLoans: number;
  readonly paidInstalments: number;
  readonly lastTroubleAt: Date | null;
}

const DAY = 86_400_000;
export const CREDIT_MIN = 300;
export const CREDIT_MAX = 900;

/** نسبة الدين من كل ما يملك قبل خصم الدين، بنقاط الأساس. */
export function debtRatioBps(debtMinor: bigint, netMinor: bigint): number {
  if (debtMinor <= 0n) return 0;
  const gross = netMinor + debtMinor;
  return gross <= 0n ? 10_000 : Number((debtMinor * 10_000n) / gross);
}

export function creditStanding(
  facts: CreditFacts,
  policy: CreditPolicy,
  now: Date,
): CreditStanding {
  const gained = new Map<CreditEventKind, number>();
  let delays = 0;
  let last: Date | null = null;
  const count = (kind: CreditEventKind) => facts.events.filter((item) => item.kind === kind).length;
  for (const event of facts.events) {
    if (event.points >= 0) {
      gained.set(event.kind, (gained.get(event.kind) ?? 0) + event.points);
      continue;
    }
    const age = (now.getTime() - event.at.getTime()) / DAY;
    delays += event.points * Math.max(0, 1 - age / policy.fadeDays);
    if (last === null || event.at > last) last = event.at;
  }
  const punctuality = [...gained].reduce(
    (sum, [kind, points]) => sum + Math.min(points, policy.caps[kind] ?? points),
    0,
  );
  const ratio = debtRatioBps(facts.debtMinor, facts.netMinor);
  const debt =
    ratio === 0 ? 10 : ratio <= 2_500 ? 20 : ratio <= 5_000 ? 0 : ratio <= 7_500 ? -30 : -60;
  const history = Math.min(30, Math.floor((now.getTime() - facts.since.getTime()) / DAY));
  const factors = [
    { id: 'punctuality' as const, points: punctuality },
    { id: 'delays' as const, points: Math.round(delays) },
    { id: 'debt' as const, points: debt },
    { id: 'history' as const, points: Math.max(0, history) },
  ];
  const score = Math.max(
    CREDIT_MIN,
    Math.min(
      CREDIT_MAX,
      factors.reduce((sum, factor) => sum + factor.points, policy.base),
    ),
  );
  const closedLoans = count('loan_closed');
  const paidInstalments = count('instalment_paid');
  const clean = last === null || now.getTime() - last.getTime() >= policy.excellent.cleanDays * DAY;
  const proven =
    closedLoans >= policy.excellent.closedLoans &&
    paidInstalments >= policy.excellent.paidInstalments &&
    clean &&
    facts.late === 0;
  const grade: CreditGrade =
    facts.defaulted > 0
      ? 'troubled'
      : facts.events.length === 0
        ? 'new'
        : score < policy.grades.fair
          ? 'weak'
          : score < policy.grades.good
            ? 'fair'
            : score < policy.grades.very_good
              ? 'good'
              : score >= policy.grades.excellent && proven
                ? 'excellent'
                : 'very_good';
  return { score, grade, factors, closedLoans, paidInstalments, lastTroubleAt: last };
}
