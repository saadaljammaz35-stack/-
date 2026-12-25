import { z } from './zod.ts';
import { byId, Ok, route } from './define.ts';
import { Currency, Id, Instant, Minor, PlayerCard, PositiveMinor, PublicNo } from './schemas.ts';

/** عقود البنوك والسجل الائتماني والتمويل وضمان الودائع (الأقسام 10 إلى 12). */

const int = z.number().int();
const Text = (max: number) => z.string().trim().max(max);

/* ---------- البنوك ---------- */

export const BANK_COLOURS = ['green', 'navy', 'gold', 'maroon', 'slate', 'teal'] as const;
export const BANK_EMBLEMS = ['palm', 'falcon', 'dune', 'star', 'wave', 'gate'] as const;
const BankColour = z.enum(BANK_COLOURS);
const BankEmblem = z.enum(BANK_EMBLEMS);
const Activity = z.enum(['lending', 'accounts', 'deposits']);

export const BankTerms = z
  .object({
    version: int,
    transferFlatMinor: Minor,
    transferBps: int,
    cardFeeBps: int,
    depositExtraBps: int,
    loanMarginPpm: int,
    effectiveFrom: Instant,
  })
  .meta({ id: 'BankTerms', description: 'أسعار البنك بإصدار ووقت سريان' });

const DepositOffer = z.object({
  id: z.enum(['week', 'month', 'quarter']),
  name: z.string(),
  days: int,
  profitBps: int,
});

const BankCardProduct = z.enum(['gold', 'signature']);
/** بطاقة إضافية بشروط البنك. */
const BankCardTerms = z.object({
  product: BankCardProduct,
  name: z.string(),
  feeMinor: Minor,
  maxDailyLimitMinor: Minor,
  cashbackBps: int,
  minWealthMinor: Minor,
  offered: z.boolean(),
});
const MinorRange = z.object({ min: Minor, max: Minor });
const CardBounds = z.object({
  cashbackBps: z.object({ min: int, max: int }),
  maxDailyMinor: MinorRange,
  minWealthMinor: MinorRange,
});

export const Bank = z
  .object({
    id: Id,
    name: z.string(),
    kind: z.enum(['system', 'private', 'player']),
    status: z.enum(['open', 'restricted', 'closed']),
    colour: BankColour,
    emblem: BankEmblem,
    slogan: z.string(),
    /** سمعة من 0 إلى 100 حسب خدمة البنك. بنك النظام بدون سمعة محسوبة. */
    reputation: int.nullable(),
    branches: z.array(z.string()),
    founder: z.string().nullable(),
    foundedAt: Instant,
    terms: BankTerms,
    deposits: z.array(DepositOffer),
    cards: z.array(BankCardTerms),
    restricted: z.array(Activity),
    /** حساباتي فيه ومجموعها المضمون بالريال. */
    myAccounts: int,
    myTotalMinor: Minor,
    myInsuredMinor: Minor,
    managed: z.boolean(),
  })
  .meta({ id: 'Bank' });

const Range = z.object({ min: int, max: int });

export const BankFounding = z
  .object({
    capitalMinor: Minor,
    haveMinor: Minor,
    capitalMet: z.boolean(),
    grade: z.string(),
    creditMet: z.boolean(),
    /** بنكي القائم إن وجد. */
    bankId: Id.nullable(),
    canFound: z.boolean(),
  })
  .meta({ id: 'BankFounding' });

export const BankDay = z
  .object({
    day: z.string(),
    customers: int,
    loanIncomeMinor: Minor,
    feeIncomeMinor: Minor,
    depositCostMinor: Minor,
    lossesMinor: Minor,
    runningMinor: Minor,
    playersMinor: Minor,
    netMinor: Minor,
  })
  .meta({
    id: 'BankDay',
    description: 'عملاء السوق محاكاة معلنة، وعملاء اللاعبين من القيود الفعلية',
  });

export const BankRestriction = z
  .object({
    id: Id,
    activity: Activity,
    reason: z.string(),
    since: Instant,
    reviewing: z.boolean(),
    reply: z.string().nullable(),
  })
  .meta({ id: 'BankRestriction' });

export const BankDesk = z
  .object({
    bank: Bank,
    owner: z.boolean(),
    /** مال البنك نفسه. ما تدخل فيه أرصدة المودعين. */
    ownMinor: Minor,
    capitalMinor: Minor,
    requiredMinor: Minor,
    withdrawableMinor: Minor,
    playerDepositsMinor: Minor,
    playerAccounts: int,
    reserveMinor: Minor,
    lentMinor: Minor,
    lendingLeftMinor: Minor,
    badLoansMinor: Minor,
    weekNetMinor: Minor,
    tellers: int,
    tellersNeeded: int,
    dailyCostMinor: Minor,
    days: z.array(BankDay),
    /** السعر المعلن اللي بيسري بعد المهلة. */
    nextTerms: BankTerms.nullable(),
    ranges: z.object({
      transferFlatMinor: Range,
      transferBps: Range,
      cardFeeBps: Range,
      depositExtraBps: Range,
      loanMarginPpm: Range,
    }),
    cardBounds: z.object({ gold: CardBounds, signature: CardBounds }),
    branches: z.array(z.object({ city: z.string(), name: z.string(), openedAt: Instant })),
    branchOffers: z.array(z.object({ city: z.string(), name: z.string(), priceMinor: Minor })),
    managers: z.array(PlayerCard),
    restrictions: z.array(BankRestriction),
    troubleSince: Instant.nullable(),
    closesAt: Instant.nullable(),
  })
  .meta({ id: 'BankDesk' });

export const DepositClaim = z
  .object({
    id: Id,
    bank: z.string(),
    reason: z.string(),
    totalMinor: Minor,
    insuredMinor: Minor,
    claimMinor: Minor,
    paidMinor: Minor,
    status: z.enum(['open', 'paid']),
    decidedAt: Instant,
    paidAt: Instant.nullable(),
  })
  .meta({ id: 'DepositClaim' });

/* ---------- السجل الائتماني ---------- */

const Grade = z.enum(['new', 'troubled', 'weak', 'fair', 'good', 'very_good', 'excellent']);

export const CreditEvent = z
  .object({
    id: Id,
    kind: z.enum([
      'instalment_paid',
      'instalment_late',
      'loan_closed',
      'loan_default',
      'loan_written_off',
      'fine_paid',
      'fine_overdue',
      'payroll_met',
      'payroll_short',
      'verdict_unpaid',
    ]),
    subject: z.string(),
    points: int,
    amountMinor: Minor.nullable(),
    currency: Currency.nullable(),
    at: Instant,
    voided: z.boolean(),
    canAppeal: z.boolean(),
    appealing: z.boolean(),
    reply: z.string().nullable(),
  })
  .meta({ id: 'CreditEvent' });

export const Credit = z
  .object({
    holder: z.string(),
    companyId: Id.nullable(),
    grade: Grade,
    score: int,
    min: int,
    max: int,
    policyVersion: int,
    factors: z.array(
      z.object({ id: z.enum(['punctuality', 'delays', 'debt', 'history']), points: int }),
    ),
    debtMinor: Minor,
    debtBps: int,
    /** وش يحتاج عشان يوصل «ممتاز». */
    goals: z.array(z.object({ label: z.string(), have: int, need: int, met: z.boolean() })),
    tips: z.array(z.string()),
    events: z.array(CreditEvent),
  })
  .meta({ id: 'Credit' });

/* ---------- التمويل ---------- */

const LoanProductId = z.enum(['personal', 'property', 'vehicle', 'project']);
export const LOAN_STATUS = [
  'active',
  'late',
  'disputed',
  'defaulted',
  'closed',
  'written_off',
] as const;

const LoanCore = z.object({
  id: Id,
  reference: z.string(),
  bankId: Id,
  bank: z.string(),
  product: LoanProductId,
  title: z.string(),
  companyId: Id.nullable(),
  currency: Currency,
  principalMinor: Minor,
  profitMinor: Minor,
  totalMinor: Minor,
  paidMinor: Minor,
  leftMinor: Minor,
  instalmentMinor: Minor,
  days: int,
  daysPaid: int,
  nextDueAt: Instant.nullable(),
  status: z.enum(LOAN_STATUS),
  signedAt: Instant,
  closedAt: Instant.nullable(),
});
export const Loan = LoanCore.meta({ id: 'Loan' });

export const LoanDetails = LoanCore.extend({
  downMinor: Minor,
  ratePpm: int,
  contractVersion: z.string(),
  collateral: z
    .object({ kind: z.enum(['property', 'vehicle']), id: Id, title: z.string() })
    .nullable(),
  overdueMinor: Minor,
  lateFeeMinor: Minor,
  lateSince: Instant.nullable(),
  defaultsAt: Instant.nullable(),
  /** المبلغ اللي يقفل التمويل الحين بعد إسقاط ربح الأيام الباقية. */
  payoffMinor: Minor,
  waivedMinor: Minor,
  reschedule: z.object({ days: z.array(int), extraDailyPpm: int }).nullable(),
  canDispute: z.boolean(),
  dispute: z
    .object({ note: z.string(), dueAt: Instant.nullable(), reply: z.string().nullable() })
    .nullable(),
  instalments: z.array(
    z.object({
      no: int,
      dueAt: Instant,
      amountMinor: Minor,
      paidMinor: Minor,
      lateFeeMinor: Minor,
      status: z.enum(['due', 'late', 'paid', 'waived']),
    }),
  ),
}).meta({ id: 'LoanDetails' });

const LenderOffer = z.object({
  bankId: Id,
  bank: z.string(),
  dailyPpm: int,
  /** أعلى مبلغ يقدر البنك يموله الحين. */
  capacityMinor: Minor.nullable(),
});

export const LoanProduct = z
  .object({
    id: LoanProductId,
    name: z.string(),
    about: z.string(),
    days: z.array(int),
    minMinor: Minor,
    /** أعلى مبلغ حسب سجلك ودخلك، أو null لتمويل الأصول لأنه يعتمد على سعر الأصل. */
    maxMinor: Minor.nullable(),
    assetBps: int,
    currency: Currency,
    lenders: z.array(LenderOffer),
    blocked: z.string().nullable(),
  })
  .meta({ id: 'LoanProduct' });

export const Financing = z
  .object({
    grade: Grade,
    score: int,
    dailyIncomeMinor: Minor,
    dailyDuesMinor: Minor,
    /** باقي ما يتحمله الدخل من أقساط يومية. */
    roomMinor: Minor,
    currency: Currency,
    products: z.array(LoanProduct),
    loans: z.array(Loan),
    closed: z.array(Loan),
    companies: z.array(z.object({ id: Id, name: z.string() })),
  })
  .meta({ id: 'Financing' });

export const LoanQuote = z
  .object({
    id: Id,
    bank: z.string(),
    product: LoanProductId,
    title: z.string(),
    currency: Currency,
    priceMinor: Minor.nullable(),
    downMinor: Minor,
    principalMinor: Minor,
    profitMinor: Minor,
    totalMinor: Minor,
    instalmentMinor: Minor,
    days: int,
    firstDueAt: Instant,
    lastDueAt: Instant,
    checks: z.array(z.object({ id: z.string(), label: z.string(), met: z.boolean() })),
    eligible: z.boolean(),
    /** نسخة العقد. التوقيع يخص هذي النسخة بس. */
    version: z.string(),
    clauses: z.array(z.string()),
    expiresAt: Instant,
  })
  .meta({ id: 'LoanQuote' });

const LoanAsset = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('property'), id: Id }),
  z.object({ kind: z.literal('vehicle'), model: z.string().max(40), colour: z.string().max(20) }),
]);

export const bankingRoutes = {
  banks: route({
    method: 'GET',
    path: '/v1/banks',
    auth: 'player',
    summary: 'البنوك وأسعارها وضمان ودائعي فيها',
    response: z.object({ coverageMinor: Minor, items: z.array(Bank), founding: BankFounding }),
  }),
  bank: route({
    method: 'GET',
    path: '/v1/banks/{id}',
    auth: 'player',
    summary: 'صفحة البنك',
    params: byId,
    response: Bank,
    errors: ['NOT_FOUND'],
  }),
  foundBank: route({
    method: 'POST',
    path: '/v1/banks',
    auth: 'player',
    idempotent: true,
    summary: 'تأسيس بنك برأس المال والائتمان المعتمدين',
    body: z.object({
      name: z.string().trim().min(3).max(24),
      slogan: Text(60).default(''),
      colour: BankColour,
      emblem: BankEmblem,
      accountId: Id.optional(),
    }),
    response: Bank,
    errors: [
      'NOT_ELIGIBLE',
      'INSUFFICIENT_FUNDS',
      'NAME_TAKEN',
      'NAME_NOT_ALLOWED',
      'LIMIT_REACHED',
    ],
  }),
  bankDesk: route({
    method: 'GET',
    path: '/v1/banks/{id}/desk',
    auth: 'player',
    summary: 'لوحة إدارة البنك لمالكه ومديريه',
    params: byId,
    response: BankDesk,
    errors: ['NOT_FOUND'],
  }),
  editBank: route({
    method: 'PATCH',
    path: '/v1/banks/{id}',
    auth: 'player',
    summary: 'هوية البنك وعدد موظفيه',
    params: byId,
    body: z.object({
      slogan: Text(60).optional(),
      colour: BankColour.optional(),
      emblem: BankEmblem.optional(),
      tellers: int.min(1).max(2_000).optional(),
    }),
    response: BankDesk,
    errors: ['NOT_FOUND', 'FORBIDDEN'],
  }),
  priceBank: route({
    method: 'POST',
    path: '/v1/banks/{id}/terms',
    auth: 'player',
    idempotent: true,
    summary: 'إصدار أسعار جديد يسري بعد مهلة الإعلان',
    params: byId,
    body: z.object({
      transferFlatMinor: Minor,
      transferBps: int.min(0),
      cardFeeBps: int.min(0),
      depositExtraBps: int.min(0),
      loanMarginPpm: int.min(0),
    }),
    response: BankDesk,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'VALIDATION'],
  }),
  editBankCard: route({
    method: 'PATCH',
    path: '/v1/banks/{id}/cards/{product}',
    auth: 'player',
    summary: 'شروط فئة من بطاقات البنك، وتسري على البطاقات الجديدة',
    params: z.object({ id: Id, product: BankCardProduct }),
    body: z.object({
      name: z.string().trim().min(2).max(24),
      cashbackBps: int.min(0),
      maxDailyMinor: PositiveMinor,
      minWealthMinor: Minor,
      offered: z.boolean(),
    }),
    response: BankDesk,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'VALIDATION'],
  }),
  openBankBranch: route({
    method: 'POST',
    path: '/v1/banks/{id}/branches',
    auth: 'player',
    idempotent: true,
    summary: 'فتح فرع للبنك في مدينة',
    params: byId,
    body: z.object({ city: z.string(), priceMinor: PositiveMinor }),
    response: BankDesk,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'PRICE_CHANGED', 'INSUFFICIENT_FUNDS', 'LIMIT_REACHED'],
  }),
  moveBankCapital: route({
    method: 'POST',
    path: '/v1/banks/{id}/capital',
    auth: 'player',
    idempotent: true,
    summary: 'زيادة مال البنك أو سحب الفائض فوق الحد النظامي',
    params: byId,
    body: z.object({ direction: z.enum(['in', 'out']), amountMinor: PositiveMinor }),
    response: BankDesk,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'INSUFFICIENT_FUNDS', 'LIMIT_REACHED'],
  }),
  addBankManager: route({
    method: 'POST',
    path: '/v1/banks/{id}/managers',
    auth: 'player',
    summary: 'تعيين مدير للبنك',
    params: byId,
    body: z.object({ publicNo: PublicNo }),
    response: BankDesk,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'LIMIT_REACHED'],
  }),
  removeBankManager: route({
    method: 'POST',
    path: '/v1/banks/{id}/managers/remove',
    auth: 'player',
    summary: 'إعفاء مدير',
    params: byId,
    body: z.object({ publicNo: PublicNo }),
    response: BankDesk,
    errors: ['NOT_FOUND', 'FORBIDDEN'],
  }),
  reviewBankRestriction: route({
    method: 'POST',
    path: '/v1/banks/{id}/restrictions/{restrictionId}/review',
    auth: 'player',
    summary: 'طلب مراجعة تقييد من البنك المركزي',
    params: z.object({ id: Id, restrictionId: Id }),
    body: z.object({ note: z.string().trim().min(3).max(200) }),
    response: BankDesk,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),
  closeBank: route({
    method: 'POST',
    path: '/v1/banks/{id}/close',
    auth: 'player',
    idempotent: true,
    summary: 'إقفال اختياري: الودائع تنتقل كاملة والباقي يرجع للمالك',
    params: byId,
    response: Ok,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'NOT_ELIGIBLE'],
  }),
  depositClaims: route({
    method: 'GET',
    path: '/v1/bank/claims',
    auth: 'player',
    summary: 'تعويضاتي ومطالباتي من تصفية البنوك',
    response: z.object({ items: z.array(DepositClaim) }),
  }),

  credit: route({
    method: 'GET',
    path: '/v1/credit',
    auth: 'player',
    summary: 'السجل الائتماني لي أو لشركتي',
    query: z.object({ companyId: Id.optional() }),
    response: Credit,
    errors: ['NOT_FOUND'],
  }),
  appealCredit: route({
    method: 'POST',
    path: '/v1/credit/{id}/appeal',
    auth: 'player',
    summary: 'اعتراض على حدث في السجل',
    params: byId,
    body: z.object({ note: z.string().trim().min(3).max(200) }),
    response: CreditEvent,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),

  financing: route({
    method: 'GET',
    path: '/v1/financing',
    auth: 'player',
    summary: 'منتجات التمويل وقدرتي عليها وتمويلاتي',
    query: z.object({ companyId: Id.optional() }),
    response: Financing,
    errors: ['NOT_FOUND'],
  }),
  quoteLoan: route({
    method: 'POST',
    path: '/v1/financing/quotes',
    auth: 'player',
    summary: 'حاسبة التمويل: دفعة وأقساط وتكلفة ونسخة عقد للمراجعة',
    body: z.object({
      product: LoanProductId,
      bankId: Id,
      days: int.min(1).max(365),
      /** المبلغ للشخصي والمشروع، والدفعة الأولى لتمويل الأصل. */
      amountMinor: Minor,
      companyId: Id.optional(),
      asset: LoanAsset.optional(),
    }),
    response: LoanQuote,
    errors: ['NOT_FOUND', 'VALIDATION', 'AMOUNT_TOO_SMALL', 'BANK_UNAVAILABLE', 'SOLD_OUT'],
  }),
  signLoan: route({
    method: 'POST',
    path: '/v1/financing/quotes/{id}/sign',
    auth: 'player',
    idempotent: true,
    summary: 'توقيع نسخة العقد: يتحول المال أو تنتقل ملكية الأصل مرهوناً',
    params: byId,
    body: z.object({ version: z.string().max(64) }),
    response: LoanDetails,
    errors: [
      'NOT_FOUND',
      'QUOTE_EXPIRED',
      'QUOTE_CHANGED',
      'QUOTE_USED',
      'NOT_ELIGIBLE',
      'INSUFFICIENT_FUNDS',
      'PRICE_CHANGED',
      'SOLD_OUT',
      'BANK_UNAVAILABLE',
    ],
  }),
  loan: route({
    method: 'GET',
    path: '/v1/loans/{id}',
    auth: 'player',
    summary: 'التمويل وجدول أقساطه',
    params: byId,
    response: LoanDetails,
    errors: ['NOT_FOUND'],
  }),
  payLoan: route({
    method: 'POST',
    path: '/v1/loans/{id}/pay',
    auth: 'player',
    idempotent: true,
    summary: 'سداد أقساط مقدمة أو متأخرة',
    params: byId,
    body: z.object({ instalments: int.min(1).max(365) }),
    response: LoanDetails,
    errors: ['NOT_FOUND', 'STAGE_PASSED', 'INSUFFICIENT_FUNDS'],
  }),
  settleLoan: route({
    method: 'POST',
    path: '/v1/loans/{id}/settle',
    auth: 'player',
    idempotent: true,
    summary: 'سداد مبكر يسقط ربح الأيام الباقية',
    params: byId,
    body: z.object({ payoffMinor: PositiveMinor }),
    response: LoanDetails,
    errors: ['NOT_FOUND', 'STAGE_PASSED', 'INSUFFICIENT_FUNDS', 'PRICE_CHANGED'],
  }),
  rescheduleLoan: route({
    method: 'POST',
    path: '/v1/loans/{id}/reschedule',
    auth: 'player',
    idempotent: true,
    summary: 'إعادة جدولة الباقي مرة وحدة',
    params: byId,
    body: z.object({ days: int.min(1).max(365) }),
    response: LoanDetails,
    errors: ['NOT_FOUND', 'STAGE_PASSED', 'NOT_ELIGIBLE'],
  }),
  disputeLoan: route({
    method: 'POST',
    path: '/v1/loans/{id}/dispute',
    auth: 'player',
    summary: 'اعتراض على قسط متأخر: تتوقف الغرامة ويبقى الموعد لين القرار',
    params: byId,
    body: z.object({ note: z.string().trim().min(3).max(300) }),
    response: LoanDetails,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),
} as const;

export type BankDto = z.infer<typeof Bank>;
export type BankTermsDto = z.infer<typeof BankTerms>;
export type BankFoundingDto = z.infer<typeof BankFounding>;
export type BankDeskDto = z.infer<typeof BankDesk>;
export type BankDayDto = z.infer<typeof BankDay>;
export type DepositClaimDto = z.infer<typeof DepositClaim>;
export type CreditDto = z.infer<typeof Credit>;
export type CreditEventDto = z.infer<typeof CreditEvent>;
export type LoanDto = z.infer<typeof Loan>;
export type LoanDetailsDto = z.infer<typeof LoanDetails>;
export type LoanQuoteDto = z.infer<typeof LoanQuote>;
export type LoanProductDto = z.infer<typeof LoanProduct>;
export type FinancingDto = z.infer<typeof Financing>;
