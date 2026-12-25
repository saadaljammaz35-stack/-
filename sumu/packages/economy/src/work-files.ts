/**
 * ملف الموظف (القسمان 13 و14): الحضور والإجازة والإضافي والعمولة والخصم المسبب والتقييم والتعويض.
 *
 * المعتمد: الراتب حق مستقل، وإقفال التطبيق مو غياب، وانخفاض الإنتاجية وحده ما يبرر خصم أجر متفق
 * عليه، وتأثير المدير محدود وعليه اعتراض. النِسب والحدود هنا مقترحة وموثقة في القرارات.
 */
import type { FieldId } from './careers.ts';
import { localMinor } from './goods.ts';
import { instantOf, RIYADH } from './time.ts';

/** حالة يوم العمل كما يثبتها الخادم من مكان اللاعب وإجازاته. */
export const WORK_DAY_STATUSES = ['present', 'away', 'leave'] as const;
export type WorkDayStatus = (typeof WORK_DAY_STATUSES)[number];

/* ---------- الأجر الأدنى والمزايا ---------- */

/** أقل أجر يومي لكل مهنة بريالات الرياض، ويتحرك مع غلاء المدينة وعملتها. */
const FIELD_LEAST_WAGE: Readonly<Record<FieldId, number>> = {
  retail: 180,
  hospitality: 180,
  logistics: 190,
  media: 200,
  education: 210,
  engineering: 220,
  tech: 230,
  finance: 230,
  management: 240,
  health: 240,
};
export const leastWageMinor = (field: FieldId, cityId: string): bigint =>
  localMinor(FIELD_LEAST_WAGE[field], cityId);

/** التأمين الصحي على عقد الدوام الكامل: يغطي نصف خدمات الصحة، وهو منفعة ما تنصرف كاش. */
export const HEALTH_COVER_BPS = 5_000;
export const isInsured = (kind: 'full' | 'part' | 'flexible' | 'remote'): boolean =>
  kind === 'full';

/** نصيب النقل من بدلات جهات النظام، والباقي سكن. */
export const SYSTEM_TRANSPORT_BPS = 4_000;

/* ---------- الإضافي والعمولة ---------- */

const hoursOf = (shift: readonly [number, number]) => Math.max(1, shift[1] - shift[0]);
export const MAX_OVERTIME_HOURS = 4;
export const MAX_DAILY_HOURS = 14;
export const OVERTIME_BPS = 15_000;

export const overtimeHoursLeft = (shift: readonly [number, number]): number =>
  Math.max(0, Math.min(MAX_OVERTIME_HOURS, MAX_DAILY_HOURS - hoursOf(shift)));

/** ساعة الإضافي بأجر ساعة ونصف من الأجر الأساسي. */
export const overtimeMinor = (
  dailyWageMinor: bigint,
  shift: readonly [number, number],
  hours: number,
): bigint =>
  (dailyWageMinor * BigInt(OVERTIME_BPS) * BigInt(hours)) / (10_000n * BigInt(hoursOf(shift)));

export const MAX_COMMISSION_BPS = 500;
/** عمولة الموظف من مبيعات فرعه، وسقفها ضعف أجره اليومي عن كل كشف. */
export function commissionMinor(salesMinor: bigint, bps: number, dailyWageMinor: bigint): bigint {
  if (salesMinor <= 0n || bps <= 0) return 0n;
  const share = (salesMinor * BigInt(bps)) / 10_000n;
  const top = dailyWageMinor * 2n;
  return share < top ? share : top;
}

/* ---------- الإجازة المدفوعة ---------- */

export const LEAVE_EVERY_DAYS = 7;
export const MAX_LEAVE_DAYS = 5;
export const LEAVE_AHEAD_DAYS = 30;
/** لو ما رد صاحب العمل خلال هذي المهلة تنقبل الإجازة من نفسها. */
export const LEAVE_ANSWER_HOURS = 24;

/** يوم إجازة عن كل سبعة أيام عمل، وما يتجمع للموظف أكثر من خمسة. */
export const leaveBalance = (paidDays: number, usedDays: number): number =>
  Math.max(0, Math.min(MAX_LEAVE_DAYS, Math.floor(paidDays / LEAVE_EVERY_DAYS) - usedDays));

/* ---------- الخصم المسبب ---------- */

export const DEDUCTION_CODES = ['absence', 'mistakes', 'other'] as const;
export type DeductionCode = (typeof DEDUCTION_CODES)[number];
const DEDUCTION_BPS: Readonly<Record<DeductionCode, bigint>> = {
  absence: 5_000n,
  mistakes: 1_000n,
  other: 500n,
};
export const deductionLimitMinor = (code: DeductionCode, dailyWageMinor: bigint): bigint =>
  (dailyWageMinor * DEDUCTION_BPS[code]) / 10_000n;
/** أكثر ما ينخصم من كشف واحد مهما تعددت الأسباب: نصف الأساسي والبدلات. */
export const PAYSLIP_DEDUCTION_BPS = 5_000;
export const payslipDeductionCap = (wageMinor: bigint): bigint =>
  (wageMinor * BigInt(PAYSLIP_DEDUCTION_BPS)) / 10_000n;
export const DEDUCTION_DAYS = 7;
export const MISTAKES_FOR_DEDUCTION = 2;
export const OBJECTION_HOURS = 72;

/* ---------- المكافآت والعروض ---------- */

/** سقف مكافأة المدير المفوض بأجور الموظف اليومية، والمالك له سقف أوسع من نقد شركته. */
export const OFFICER_BONUS_DAYS = 3;
export const OWNER_BONUS_DAYS = 30;
export const WORK_OFFER_HOURS = 48;

/* ---------- التقييم ---------- */

export const REVIEW_EVERY_DAYS = 7;
/** كل نجمة فوق الثلاث أو تحتها تحرّك عامل المدير خمس نقاط، ووزنه كله عشرة في المية. */
export const managerWithStars = (base: number, stars: number | null): number =>
  stars === null ? base : Math.min(1, Math.max(0, base + (stars - 3) * 0.05));

/** نجوم السجل المقاس: ستة أعشار حضور وأربعة أعشار صحة مهام الدوام. يحتكم له الاعتراض. */
export function measuredStars(record: {
  readonly days: number;
  readonly away: number;
  readonly correct: number;
  readonly wrong: number;
}): number {
  const attendance = record.days === 0 ? 1 : 1 - record.away / record.days;
  const answered = record.correct + record.wrong;
  const accuracy = answered === 0 ? 0.6 : record.correct / answered;
  return Math.min(5, Math.max(1, Math.round(1 + 4 * (0.6 * attendance + 0.4 * accuracy))));
}

/** تسجيل الحضور باليد يرفع التزام العامل بحد أسبوع، وتركه ما ينقص شيئاً. */
export const CHECK_IN_CARE = 0.02;
export const careOf = (checkIns: number): number => Math.min(7, checkIns) * CHECK_IN_CARE;

/* ---------- الفصل ---------- */

export const ABSENCES_FOR_DISMISSAL = 3;
export const ABSENCE_WINDOW_DAYS = 14;
/** تعويض الفصل بدون سبب مثبت: أجر يوم عن كل خمسة أيام عمل، من يوم إلى سبعة. */
export const dismissalMinor = (dailyWageMinor: bigint, paidDays: number): bigint =>
  dailyWageMinor * BigInt(Math.min(7, Math.max(1, Math.floor(paidDays / 5))));

/* ---------- الوردية ---------- */

/** لحظة ساعة معينة من يوم مدني بتوقيت الورديات. الساعة 24 أول اليوم التالي. */
export function shiftInstant(dayKey: string, hour: number): Date {
  const [year = 0, month = 1, day = 1] = dayKey.split('-').map(Number);
  const start = instantOf({ year, month, day, hour: 0, minute: 0, second: 0 }, RIYADH);
  return new Date(start.getTime() + hour * 3_600_000);
}

/** اللحظة اللي ينقاس عندها حضور اليوم: نصف الوردية، أو قبل موعد الصرف بدقيقة أيهما أسبق. */
export function attendanceMoment(
  dayKey: string,
  shift: readonly [number, number],
  cutoff: Date,
): Date {
  const middle = shiftInstant(dayKey, (shift[0] + shift[1]) / 2);
  return new Date(Math.min(middle.getTime(), cutoff.getTime() - 60_000));
}
