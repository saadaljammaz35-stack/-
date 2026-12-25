/** القسمان 13 و14: ملف الموظف كما يشوفه الموظف وصاحب العمل. */
import { z } from './zod.ts';
import { Currency, Id, Instant, Minor } from './schemas.ts';

const int = z.number().int();
export const DayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const DeductionCodeSchema = z.enum(['absence', 'mistakes', 'other']);
export const WorkDayStatusSchema = z.enum(['present', 'away', 'leave']);

/** زيادة أو خصم بسببه. المبلغ موجب دائماً، والنوع يحدد اتجاهه. */
export const PayAdjustment = z
  .object({
    id: Id,
    kind: z.enum([
      'bonus',
      'annual',
      'overtime',
      'commission',
      'leave',
      'compensation',
      'deduction',
    ]),
    code: DeductionCodeSchema.nullable(),
    day: DayKey,
    amountMinor: Minor,
    reason: z.string(),
    status: z.enum(['pending', 'applied', 'returned', 'cancelled']),
    createdAt: Instant,
    objection: z.string().nullable(),
    outcome: z.string().nullable(),
    /** المهلة مفتوحة وما سبق الاعتراض عليه. */
    canObject: z.boolean(),
  })
  .meta({ id: 'PayAdjustment' });

export const WorkLeave = z
  .object({
    id: Id,
    fromDay: DayKey,
    toDay: DayKey,
    days: int,
    note: z.string().nullable(),
    status: z.enum(['requested', 'approved', 'rejected', 'cancelled']),
    reason: z.string().nullable(),
    /** بعدها تنقبل من نفسها لو ما رد صاحب العمل. */
    answerBy: Instant.nullable(),
    canCancel: z.boolean(),
  })
  .meta({ id: 'WorkLeave' });

export const WorkOffer = z
  .object({
    id: Id,
    kind: z.enum(['change', 'overtime', 'training']),
    status: z.enum(['open', 'accepted', 'done', 'declined', 'cancelled', 'expired']),
    title: z.string().nullable(),
    dailyWageMinor: Minor.nullable(),
    housingMinor: Minor.nullable(),
    transportMinor: Minor.nullable(),
    commissionBps: int.nullable(),
    hours: int.nullable(),
    day: DayKey.nullable(),
    course: z.object({ id: z.string(), name: z.string(), hours: z.number() }).nullable(),
    amountMinor: Minor.nullable(),
    expiresAt: Instant,
    effectiveAt: Instant.nullable(),
    createdAt: Instant,
  })
  .meta({ id: 'WorkOffer' });

export const WorkReview = z
  .object({
    id: Id,
    stars: int,
    /** بعد الاعتراض: الأعلى من تقييم المدير والسجل المقاس. */
    finalStars: int,
    note: z.string(),
    createdAt: Instant,
    objection: z.string().nullable(),
    outcome: z.string().nullable(),
    canObject: z.boolean(),
  })
  .meta({ id: 'WorkReview' });

/** ذمة للموظف على جهة عمله: المستحق والمدفوع والمتبقي ومرجعها. */
export const WageClaim = z.object({
  id: Id,
  reference: z.string(),
  subject: z.string(),
  currency: Currency,
  amountMinor: Minor,
  paidMinor: Minor,
  leftMinor: Minor,
  status: z.enum(['open', 'paid', 'moved', 'written_off']),
  dueAt: Instant,
  createdAt: Instant,
});

export const WorkFile = z
  .object({
    housingMinor: Minor,
    transportMinor: Minor,
    commissionBps: int,
    /** تأمين صحي: منفعة تنزل من سعر خدمات الصحة وما تنصرف كاش. */
    insured: z.boolean(),
    today: z.object({
      status: WorkDayStatusSchema,
      shiftFrom: Instant,
      shiftTo: Instant,
      canCheckIn: z.boolean(),
      canCheckOut: z.boolean(),
      checkedInAt: Instant.nullable(),
      checkedOutAt: Instant.nullable(),
    }),
    days: z.array(
      z.object({
        day: DayKey,
        status: WorkDayStatusSchema,
        checkedInAt: Instant.nullable(),
        checkedOutAt: Instant.nullable(),
      }),
    ),
    /** أيام غياب مثبتة خلال أسبوعين. */
    absences: int,
    leave: z.object({ balance: int, everyDays: int, items: z.array(WorkLeave) }),
    adjustments: z.array(PayAdjustment),
    offers: z.array(WorkOffer),
    reviews: z.array(WorkReview),
    claims: z.array(WageClaim),
  })
  .meta({ id: 'WorkFile' });

export type WorkFileDto = z.output<typeof WorkFile>;
export type PayAdjustmentDto = z.output<typeof PayAdjustment>;
export type WorkLeaveDto = z.output<typeof WorkLeave>;
export type WorkOfferDto = z.output<typeof WorkOffer>;
export type WorkReviewDto = z.output<typeof WorkReview>;
export type WageClaimDto = z.output<typeof WageClaim>;
