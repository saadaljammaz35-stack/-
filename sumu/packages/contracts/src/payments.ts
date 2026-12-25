/** القسم 9: التحويل المؤجل والدوري، وطلب الدفع، وتحويلات خزينة الشركة. */
import { z } from './zod.ts';
import { byId, cursor, route, type RouteDef } from './define.ts';
import * as s from './schemas.ts';

const int = z.number().int();

export const SCHEDULE_EVERY = ['once', 'daily', 'weekly', 'monthly'] as const;

export const TransferSchedule = z
  .object({
    id: s.Id,
    from: s.Party,
    to: s.Party,
    currency: s.Currency,
    amountMinor: s.Minor,
    /** أعلى رسوم وافق عليها صاحبها. لو زادت يتوقف الموعد لين يوافق من جديد. */
    maxFeeMinor: s.Minor,
    every: z.enum(SCHEDULE_EVERY),
    firstAt: s.Instant,
    nextAt: s.Instant.nullable(),
    timesLeft: int.nullable(),
    timesDone: int,
    status: z.enum(['active', 'done', 'cancelled', 'stopped']),
    /** آخر موعد حلّ ونتيجته. */
    last: z
      .object({
        dueAt: s.Instant,
        transferId: s.Id.nullable(),
        rejectionCode: z.string().nullable(),
      })
      .nullable(),
    createdAt: s.Instant,
  })
  .meta({ id: 'TransferSchedule' });

export const PayParty = z.object({
  kind: z.enum(['player', 'company']),
  name: z.string(),
  publicNo: z.string(),
  avatar: s.AvatarKey.nullable(),
  logo: z.string().nullable(),
  colour: z.string().nullable(),
});

const RequestCode = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{8}$/);

export const PaymentRequest = z
  .object({
    code: RequestCode,
    to: PayParty,
    currency: s.Currency,
    amountMinor: s.Minor,
    note: z.string().nullable(),
    maxUses: int,
    uses: int,
    status: z.enum(['open', 'paid', 'cancelled', 'expired']),
    expiresAt: s.Instant,
    createdAt: s.Instant,
    /** الطلب لي أو لشركة أدير فلوسها، فأقدر ألغيه وما أدفعه لنفسي. */
    mine: z.boolean(),
    paidByMe: z.boolean(),
  })
  .meta({ id: 'PaymentRequest', description: 'رمز يفتح مراجعة فقط. فتحه ما يخصم شي.' });

const PayFrom = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('me'), accountId: s.Id }),
  z.object({ kind: z.literal('company'), id: s.Id }),
]);
const Note = z.string().trim().max(80).nullable().default(null);
const PayTo = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('request'), code: RequestCode }),
  z.object({ kind: z.literal('company'), id: s.Id, amountMinor: s.PositiveMinor, note: Note }),
  z.object({
    kind: z.literal('player'),
    publicNo: s.PublicNo,
    amountMinor: s.PositiveMinor,
    note: Note,
  }),
]);

export const PayPreview = z
  .object({
    from: PayParty,
    to: PayParty,
    currency: s.Currency,
    amountMinor: s.Minor,
    feeMinor: s.Minor,
    totalMinor: s.Minor,
    note: z.string().nullable(),
    /** اللي ينخصم فعلياً من حساب الدافع بعملته. يختلف لو الحساب بعملة ثانية. */
    charged: z.object({
      currency: s.Currency,
      minor: s.Minor,
      ratePpm: z.string().nullable(),
      spreadBps: int,
    }),
    balanceBeforeMinor: s.Minor,
    balanceAfterMinor: s.Minor,
    /** الباقي من تفويضي اليوم في خزينة الشركة. فارغ لو الدفع من حسابي. */
    mandateLeftMinor: s.Minor.nullable(),
  })
  .meta({ id: 'PayPreview', description: 'عرض تكلفة فقط. ما يحرّك مالاً.' });

export const CompanyPayment = z
  .object({
    id: s.Id,
    direction: z.enum(['in', 'out']),
    other: z.object({ kind: z.enum(['player', 'company']), name: z.string() }),
    /** من نفذها بنفسه. */
    by: z.string(),
    currency: s.Currency,
    amountMinor: s.Minor,
    feeMinor: s.Minor,
    note: z.string().nullable(),
    reference: z.string(),
    createdAt: s.Instant,
  })
  .meta({ id: 'CompanyPayment' });

const byCode = z.object({ code: RequestCode });

export const paymentRoutes = {
  transferSchedules: route({
    method: 'GET',
    path: '/v1/transfer-schedules',
    auth: 'player',
    summary: 'التحويلات المجدولة ومواعيدها',
    response: z.object({ schedules: z.array(TransferSchedule) }),
  }),
  scheduleTransfer: route({
    method: 'POST',
    path: '/v1/transfer-schedules',
    auth: 'player',
    idempotent: true,
    summary: 'جدولة تحويل لمرة أو بشكل دوري. ما ينخصم شي قبل موعده',
    body: z.object({
      fromAccountId: s.Id,
      beneficiaryId: s.Id,
      amountMinor: s.PositiveMinor,
      currency: s.Currency,
      every: z.enum(SCHEDULE_EVERY),
      firstAt: s.Instant,
      times: int.min(1).max(60).nullable().default(null),
      maxFeeMinor: s.Minor,
    }),
    response: TransferSchedule,
    errors: [
      'NOT_FOUND',
      'CURRENCY_MISMATCH',
      'LIMIT_PER_TRANSFER',
      'RECIPIENT_UNAVAILABLE',
      'LIMIT_REACHED',
      'QUOTE_CHANGED',
    ],
  }),
  cancelSchedule: route({
    method: 'POST',
    path: '/v1/transfer-schedules/{id}/cancel',
    auth: 'player',
    summary: 'إلغاء المواعيد الجاية. اللي تنفذ قبل الإلغاء يبقى',
    params: byId,
    response: TransferSchedule,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),

  paymentRequests: route({
    method: 'GET',
    path: '/v1/payment-requests',
    auth: 'player',
    summary: 'طلبات الدفع اللي أنشأتها، أو طلبات شركة أدير فلوسها',
    query: z.object({ companyId: s.Id.optional() }),
    response: z.object({ requests: z.array(PaymentRequest) }),
  }),
  createPaymentRequest: route({
    method: 'POST',
    path: '/v1/payment-requests',
    auth: 'player',
    idempotent: true,
    summary: 'طلب دفع برمز له مدة وعدد مرات',
    body: z.object({
      companyId: s.Id.nullable().default(null),
      amountMinor: s.PositiveMinor,
      currency: s.Currency,
      note: Note,
      maxUses: int.min(1).max(100),
      hours: int.min(1).max(720),
    }),
    response: PaymentRequest,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'CURRENCY_MISMATCH', 'LIMIT_PER_TRANSFER', 'LIMIT_REACHED'],
  }),
  paymentRequest: route({
    method: 'GET',
    path: '/v1/payment-requests/{code}',
    auth: 'player',
    summary: 'فتح طلب دفع للمراجعة. ما يخصم شي',
    params: byCode,
    response: PaymentRequest,
    errors: ['NOT_FOUND'],
  }),
  cancelPaymentRequest: route({
    method: 'POST',
    path: '/v1/payment-requests/{code}/cancel',
    auth: 'player',
    summary: 'إلغاء طلب دفع مفتوح',
    params: byCode,
    response: PaymentRequest,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),
  quotePaymentRequest: route({
    method: 'POST',
    path: '/v1/payment-requests/{code}/quote',
    auth: 'player',
    summary: 'عرض تكلفة طلب من لاعب. يتأكد بنفس تأكيد التحويل',
    params: byCode,
    body: z.object({ fromAccountId: s.Id }),
    response: s.TransferQuote,
    errors: [
      'NOT_FOUND',
      'REQUEST_CLOSED',
      'PAID_BEFORE',
      'CURRENCY_MISMATCH',
      'INSUFFICIENT_FUNDS',
    ],
  }),

  previewPay: route({
    method: 'POST',
    path: '/v1/pay/preview',
    auth: 'player',
    summary: 'عرض تكلفة دفع لشركة أو من خزينة شركة. ما يحرّك مالاً',
    body: z.object({ from: PayFrom, to: PayTo }),
    response: PayPreview,
    errors: [
      'NOT_FOUND',
      'FORBIDDEN',
      'RELATED_PAYEE',
      'MANDATE_LIMIT',
      'COMPANY_BLOCKED',
      'COMPANY_INACTIVE',
      'REQUEST_CLOSED',
      'PAID_BEFORE',
      'INSUFFICIENT_FUNDS',
      'LIMIT_PER_TRANSFER',
      'LIMIT_PER_DAY',
    ],
  }),
  pay: route({
    method: 'POST',
    path: '/v1/pay',
    auth: 'player',
    idempotent: true,
    summary: 'تأكيد الدفع بنفس المجموع المعروض',
    body: z.object({ from: PayFrom, to: PayTo, totalMinor: s.PositiveMinor }),
    response: z.object({
      reference: z.string(),
      preview: PayPreview,
      /** حركة الدافع في كشفه، لو الدفع من حسابه. */
      entryId: z.string().nullable(),
    }),
    errors: ['QUOTE_CHANGED', 'IDEMPOTENCY_CONFLICT', 'INSUFFICIENT_FUNDS', 'MANDATE_LIMIT'],
  }),
  companyPayments: route({
    method: 'GET',
    path: '/v1/companies/{id}/payments',
    auth: 'player',
    summary: 'تحويلات خزينة الشركة، ومن نفذ كل وحدة',
    params: byId,
    query: cursor,
    response: s.Page(CompanyPayment),
    errors: ['NOT_FOUND'],
  }),
  setMandate: route({
    method: 'POST',
    path: '/v1/companies/{id}/mandates',
    auth: 'player',
    summary: 'حد المسؤول اليومي في تحويلات الخزينة. الفراغ يرجعه للحد الافتراضي',
    params: byId,
    body: z.object({ publicNo: s.PublicNo, dailyLimitMinor: s.Minor.nullable() }),
    response: z.object({ dailyLimitMinor: s.Minor }),
    errors: ['NOT_FOUND', 'FORBIDDEN', 'AMOUNT_OUT_OF_RANGE'],
  }),
} as const satisfies Record<string, RouteDef>;
