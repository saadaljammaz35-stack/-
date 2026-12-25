/** القسمان 13 و14: طلبات الموظف وقرارات صاحب العمل على ملفه. */
import { z } from './zod.ts';
import { byId, Ok, route } from './define.ts';
import { Contract, Payslip } from './income.ts';
import { Currency, DisplayName, Id, Instant, Minor, PlayerCard, PositiveMinor } from './schemas.ts';
import {
  DayKey,
  DeductionCodeSchema,
  PayAdjustment,
  WorkFile,
  WorkLeave,
  WorkReview,
} from './work-files.ts';

const int = z.number().int();
const Reason = z.string().trim().min(3).max(200);

/** ما يشوفه صاحب العمل: بيانات العقد فقط، بلا ممتلكات الموظف ولا حساباته ولا مراسلاته. */
export const EmployeeFile = z
  .object({
    contract: Contract,
    player: PlayerCard,
    companyId: Id,
    branch: z.string().nullable(),
    file: WorkFile,
    payslips: z.array(Payslip),
    limits: z.object({
      leastWageMinor: Minor,
      bonusMinor: Minor,
      overtimeHours: int,
      overtimeHourMinor: Minor,
      /** الأيام اللي يثبت فيها السجل كل سبب، وأعلى خصم له. */
      deductions: z.array(
        z.object({ code: DeductionCodeSchema, maxMinor: Minor, days: z.array(DayKey) }),
      ),
      dismissalMinor: Minor,
      dismissalForAbsence: z.boolean(),
      reviewFrom: Instant.nullable(),
    }),
    courses: z.array(
      z.object({ id: z.string(), name: z.string(), hours: z.number(), priceMinor: Minor }),
    ),
  })
  .meta({ id: 'EmployeeFile' });

export const CompanyPeople = z
  .object({
    applicants: z.array(
      z.object({
        id: Id,
        player: PlayerCard,
        title: z.string(),
        branch: z.string().nullable(),
        status: z.enum(['review', 'interview', 'offer']),
        createdAt: Instant,
      }),
    ),
    leaves: z.array(
      z.object({ contractId: Id, player: PlayerCard, title: z.string(), leave: WorkLeave }),
    ),
    /** اعتراضات آخر أسبوعين ونتيجتها. */
    objections: z.array(
      z.object({
        contractId: Id,
        player: PlayerCard,
        at: Instant,
        about: z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('deduction'), currency: Currency, item: PayAdjustment }),
          z.object({ kind: z.literal('review'), item: WorkReview }),
        ]),
      }),
    ),
  })
  .meta({ id: 'CompanyPeople' });

export const workRoutes = {
  attend: route({
    method: 'POST',
    path: '/v1/careers/contracts/{id}/attendance',
    auth: 'player',
    summary: 'تسجيل الحضور أو الانصراف وقت الوردية. تركه ما ينقص الراتب',
    params: byId,
    body: z.object({ action: z.enum(['in', 'out']) }),
    response: Ok,
    errors: ['SHIFT_OVER', 'WRONG_CITY', 'IN_FLIGHT', 'ON_LEAVE', 'STAGE_PASSED'],
  }),
  requestLeave: route({
    method: 'POST',
    path: '/v1/careers/contracts/{id}/leaves',
    auth: 'player',
    summary: 'طلب إجازة مدفوعة من الرصيد',
    idempotent: true,
    params: byId,
    body: z.object({
      fromDay: DayKey,
      days: int.min(1).max(5),
      note: z.string().trim().max(200).default(''),
    }),
    response: WorkLeave,
    errors: ['LEAVE_SHORT', 'STAGE_PASSED'],
  }),
  cancelLeave: route({
    method: 'DELETE',
    path: '/v1/careers/leaves/{id}',
    auth: 'player',
    summary: 'إلغاء إجازة ما بدت',
    params: byId,
    response: Ok,
    errors: ['STAGE_PASSED'],
  }),
  objectDeduction: route({
    method: 'POST',
    path: '/v1/careers/adjustments/{id}/object',
    auth: 'player',
    summary: 'اعتراض الموظف على خصم. مكتب العمل يحتكم للسجل، وما ما يثبت يرجع',
    params: byId,
    body: z.object({ note: Reason }),
    response: PayAdjustment,
    errors: ['STAGE_PASSED'],
  }),
  objectReview: route({
    method: 'POST',
    path: '/v1/careers/reviews/{id}/object',
    auth: 'player',
    summary: 'اعتراض الموظف على تقييم المدير. يثبت الأعلى منه ومن السجل المقاس',
    params: byId,
    body: z.object({ note: Reason }),
    response: WorkReview,
    errors: ['STAGE_PASSED'],
  }),
  answerWorkOffer: route({
    method: 'POST',
    path: '/v1/careers/offers/{id}/answer',
    auth: 'player',
    summary: 'قبول أو رفض عرض صاحب العمل: تعديل العقد أو إضافي أو تدريب',
    idempotent: true,
    params: byId,
    body: z.object({ accept: z.boolean() }),
    response: Ok,
    errors: ['OFFER_EXPIRED', 'STAGE_PASSED', 'BUSY_STUDYING', 'INSUFFICIENT_FUNDS'],
  }),

  companyPeople: route({
    method: 'GET',
    path: '/v1/companies/{id}/people',
    auth: 'player',
    summary: 'المتقدمون وطلبات الإجازة والاعتراضات، لمن يدير الناس',
    params: byId,
    response: CompanyPeople,
    errors: ['FORBIDDEN'],
  }),
  employeeFile: route({
    method: 'GET',
    path: '/v1/company-employees/{id}',
    auth: 'player',
    summary: 'ملف موظف لصاحب العمل: بيانات عقده فقط',
    params: byId,
    response: EmployeeFile,
    errors: ['FORBIDDEN'],
  }),
  decideApplicant: route({
    method: 'POST',
    path: '/v1/company-applicants/{id}/decide',
    auth: 'player',
    summary: 'عرض مباشر على المتقدم أو اعتذار مسبب',
    params: byId,
    body: z.object({ accept: z.boolean(), reason: z.string().trim().max(200).default('') }),
    response: Ok,
    errors: ['STAGE_PASSED', 'JOB_CLOSED'],
  }),
  decideLeave: route({
    method: 'POST',
    path: '/v1/company-leaves/{id}/decide',
    auth: 'player',
    summary: 'الموافقة على إجازة موظف أو رفضها بسبب',
    params: byId,
    body: z.object({ approve: z.boolean(), reason: z.string().trim().max(200).default('') }),
    response: Ok,
    errors: ['STAGE_PASSED'],
  }),
  giveBonus: route({
    method: 'POST',
    path: '/v1/company-employees/{id}/bonus',
    auth: 'player',
    summary: 'مكافأة أو علاوة سنوية تنزل مع الكشف الجاي',
    idempotent: true,
    params: byId,
    body: z.object({
      kind: z.enum(['bonus', 'annual']),
      amountMinor: PositiveMinor,
      reason: Reason,
    }),
    response: PayAdjustment,
    errors: ['LIMIT_REACHED', 'INSUFFICIENT_FUNDS', 'OWN_FILE', 'COMPANY_BLOCKED', 'TOO_SOON'],
  }),
  deductPay: route({
    method: 'POST',
    path: '/v1/company-employees/{id}/deductions',
    auth: 'player',
    summary: 'خصم مسبب يثبته السجل. الإنتاجية وحدها ما هي سبب',
    idempotent: true,
    params: byId,
    body: z.object({
      code: DeductionCodeSchema,
      day: DayKey,
      amountMinor: PositiveMinor,
      reason: Reason,
    }),
    response: PayAdjustment,
    errors: ['NO_PROOF', 'LIMIT_REACHED', 'OWN_FILE'],
  }),
  cancelAdjustment: route({
    method: 'DELETE',
    path: '/v1/company-adjustments/{id}',
    auth: 'player',
    summary: 'تراجع صاحب العمل عن خصم أو مكافأة ما نزلت في كشف',
    params: byId,
    response: Ok,
    errors: ['STAGE_PASSED'],
  }),
  offerWork: route({
    method: 'POST',
    path: '/v1/company-employees/{id}/offers',
    auth: 'player',
    summary: 'عرض ترقية أو تعديل عقد، أو إضافي اليوم، أو تدريب على حساب الشركة',
    idempotent: true,
    params: byId,
    body: z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('change'),
        title: DisplayName,
        dailyWageMinor: PositiveMinor,
        housingMinor: Minor,
        transportMinor: Minor,
        commissionBps: int.min(0).max(500),
      }),
      z.object({ kind: z.literal('overtime'), hours: int.min(1).max(4) }),
      z.object({ kind: z.literal('training'), courseId: z.string().max(40) }),
    ]),
    response: Ok,
    errors: [
      'WAGE_TOO_LOW',
      'LIMIT_REACHED',
      'OFFER_WAITING',
      'COMPANY_BLOCKED',
      'OWN_FILE',
      'SHIFT_OVER',
      'NOT_ELIGIBLE',
      'INSUFFICIENT_FUNDS',
    ],
  }),
  cancelWorkOffer: route({
    method: 'DELETE',
    path: '/v1/company-offers/{id}',
    auth: 'player',
    summary: 'سحب عرض ما رد عليه الموظف',
    params: byId,
    response: Ok,
    errors: ['STAGE_PASSED'],
  }),
  reviewEmployee: route({
    method: 'POST',
    path: '/v1/company-employees/{id}/reviews',
    auth: 'player',
    summary: 'تقييم أسبوعي بأثر محدود، وللموظف يعترض عليه',
    params: byId,
    body: z.object({ stars: int.min(1).max(5), note: Reason }),
    response: WorkReview,
    errors: ['TOO_SOON', 'OWN_FILE'],
  }),
} as const;

export type EmployeeFileDto = z.output<typeof EmployeeFile>;
export type CompanyPeopleDto = z.output<typeof CompanyPeople>;
