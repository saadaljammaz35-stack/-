import { z } from './zod.ts';
import { byId, Ok, route } from './define.ts';
import { BankAccount, Currency, Id, Instant, Minor, PositiveMinor } from './schemas.ts';
import { PayAdjustment, WorkDayStatusSchema, WorkFile } from './work-files.ts';

/** عقود المرحلة الثانية: العمل الحر والعضوية والوظائف والدراسة والبطاقات والادخار والمدير المالي. */

export const TIERS = ['silver', 'gold', 'diamond'] as const;
export const Tier = z.enum(TIERS);

export const Membership = z
  .object({
    tier: Tier.nullable(),
    source: z.enum(['trial', 'simulated', 'grant', 'store']).nullable(),
    endsAt: Instant.nullable(),
    renews: z.boolean(),
    /** اشتراك المتجر الشغّال، أو null للتجربة والهدية. */
    subscription: z
      .object({
        tier: Tier,
        period: z.enum(['month', 'year']),
        renews: z.boolean(),
        endsAt: Instant,
      })
      .nullable(),
    trialAvailable: z.boolean(),
    trialDays: z.number().int(),
    /** الشراء الفعلي مقفل. محاكاة الاستحقاق متاحة خارج الإنتاج فقط وبلا أي خصم حقيقي. */
    simulated: z.boolean(),
    packages: z.array(
      z.object({ tier: Tier, monthlyMinor: Minor, yearlyMinor: Minor, currency: Currency }),
    ),
  })
  .meta({ id: 'Membership' });

export const UPGRADE_KINDS = ['speed', 'storage', 'skill', 'equipment'] as const;
export const UpgradeKindSchema = z.enum(UPGRADE_KINDS);

export const FreelanceUpgrade = z.object({
  kind: UpgradeKindSchema,
  level: z.number().int(),
  max: z.number().int(),
  /** null = وصل الحد المعتمد. */
  priceMinor: Minor.nullable(),
  /** القيمة الآن وبعد الترقية بوحدتها: ثوانٍ للسرعة والسعة، وجزء من المليون للمعاملات. */
  now: z.number(),
  next: z.number().nullable(),
  /** دخل الساعة مع جمع متواصل، الآن وبعد الترقية. */
  hourNowMinor: Minor,
  hourNextMinor: Minor.nullable(),
});

export const Freelance = z
  .object({
    started: z.boolean(),
    serverTime: Instant,
    currency: Currency,
    readyMinor: Minor,
    readyCycles: z.number().int(),
    /** نهاية الدورة الجارية، أو null عند توقف الإنتاج لامتلاء السعة. */
    cycleEndsAt: Instant.nullable(),
    cycleSeconds: z.number(),
    cyclePayMinor: Minor,
    perHourMinor: Minor,
    perDayMinor: Minor,
    storageUsedSeconds: z.number(),
    storageSeconds: z.number(),
    fullAt: Instant.nullable(),
    full: z.boolean(),
    skillFactorPpm: z.number(),
    equipmentFactorPpm: z.number(),
    hqFactorPpm: z.number(),
    hqLabel: z.string().nullable(),
    autoCollect: z.boolean(),
    autoCollectAllowed: z.boolean(),
    collectedMinor: Minor,
    collectedCycles: z.number().int(),
    spentMinor: Minor,
    upgrades: z.array(FreelanceUpgrade),
  })
  .meta({ id: 'Freelance' });

export const Question = z.object({ prompt: z.string(), options: z.array(z.string()) });
export const EmploymentKindSchema = z.enum(['full', 'part', 'flexible', 'remote']);
export const FieldSchema = z.object({ id: z.string(), name: z.string() });

export const Opening = z
  .object({
    id: Id,
    title: z.string(),
    employer: z.string(),
    cityId: z.string(),
    cityName: z.string(),
    field: FieldSchema,
    kind: EmploymentKindSchema,
    shift: z.tuple([z.number().int(), z.number().int()]),
    dailyWageMinor: Minor,
    allowanceMinor: Minor,
    currency: Currency,
    seatsLeft: z.number().int(),
    byPlayer: z.boolean(),
    eligible: z.boolean(),
    /** وظيفة حالية تتعارض ورديتها، وتنتهي لو قبلت العرض. */
    clashesWith: z.string().nullable(),
    /** كل شرط ناقص بمقداره الحالي والمطلوب، ليظهر شريط تقدمه. */
    missing: z.array(
      z.discriminatedUnion('type', [
        z.object({ type: z.literal('experience'), have: z.number().int(), need: z.number().int() }),
        z.object({
          type: z.literal('course'),
          courseId: z.string(),
          name: z.string(),
          progress: z.number(),
        }),
        z.object({ type: z.literal('city'), cityName: z.string() }),
        z.object({ type: z.literal('seats') }),
      ]),
    ),
  })
  .meta({ id: 'Opening' });

export const APPLICATION_STATES = [
  'review',
  'interview',
  'offer',
  'accepted',
  'rejected',
  'declined',
  'expired',
] as const;
export const JobApplication = z
  .object({
    id: Id,
    opening: Opening,
    status: z.enum(APPLICATION_STATES),
    reviewUntil: Instant,
    question: Question.nullable(),
    offerWageMinor: Minor.nullable(),
    offerExpiresAt: Instant.nullable(),
    canNegotiate: z.boolean(),
    reason: z.string().nullable(),
    createdAt: Instant,
  })
  .meta({ id: 'JobApplication' });

export const Contract = z
  .object({
    id: Id,
    title: z.string(),
    employer: z.string(),
    field: FieldSchema,
    kind: EmploymentKindSchema,
    shift: z.tuple([z.number().int(), z.number().int()]),
    dailyWageMinor: Minor,
    allowanceMinor: Minor,
    currency: Currency,
    status: z.enum(['active', 'ended']),
    startsAt: Instant,
    endsAt: Instant.nullable(),
    paidDays: z.number().int(),
    nextSalaryAt: Instant.nullable(),
    /** المستحق في الصرف القادم بعد احتساب أول يوم بجزء وقته. */
    nextSalaryMinor: Minor.nullable(),
    awayProductivityPpm: z.number(),
    productivityPpm: z.number(),
    tasksDone: z.number().int(),
    tasksMax: z.number().int(),
    taskBonusMinor: Minor,
    endOfServiceMinor: Minor,
    byPlayer: z.boolean(),
  })
  .meta({ id: 'Contract' });

export const Payslip = z
  .object({
    id: Id,
    contractId: Id,
    title: z.string(),
    employer: z.string(),
    currency: Currency,
    startsAt: Instant,
    endsAt: Instant,
    baseMinor: Minor,
    /** مجموع البدلات، ومنه بدل النقل. */
    allowanceMinor: Minor,
    transportMinor: Minor,
    bonusMinor: Minor,
    /** عمولة وإضافي ومكافآت وتعويض، وتفصيلها في السطور. */
    extraMinor: Minor,
    deductionMinor: Minor,
    attendance: WorkDayStatusSchema,
    lines: z.array(PayAdjustment),
    dueMinor: Minor,
    paidMinor: Minor,
    coveredMinor: Minor,
    productivityPpm: z.number(),
    tasksDone: z.number().int(),
    status: z.enum(['paid', 'partial', 'covered']),
  })
  .meta({ id: 'Payslip' });

export const Careers = z
  .object({
    serverTime: Instant,
    cityName: z.string(),
    contracts: z.array(Contract),
    applications: z.array(JobApplication),
    openings: z.array(Opening),
    experience: z.array(
      FieldSchema.extend({ points: z.number().int(), effective: z.number().int() }),
    ),
  })
  .meta({ id: 'Careers' });

export const WorkTask = z.object({
  id: Id,
  question: Question,
  done: z.number().int(),
  max: z.number().int(),
  bonusMinor: Minor,
  currency: Currency,
});
export const WorkOutcome = z.object({
  correct: z.boolean(),
  answer: z.string(),
  contract: Contract,
});

export const Course = z
  .object({
    id: z.string(),
    name: z.string(),
    field: FieldSchema,
    kind: z.enum(['course', 'certificate', 'degree']),
    hours: z.number().int(),
    priceMinor: Minor,
    currency: Currency,
    experience: z.number().int(),
    status: z.enum(['done', 'studying', 'open', 'locked']),
    startedAt: Instant.nullable(),
    endsAt: Instant.nullable(),
    completedAt: Instant.nullable(),
    requires: z.object({ id: z.string(), name: z.string(), done: z.boolean() }).nullable(),
    requiredExperience: z.object({ have: z.number().int(), need: z.number().int() }).nullable(),
    /** الوظائف التي تطلبها، ليعرف اللاعب أثرها قبل الدفع. */
    opens: z.array(z.string()),
  })
  .meta({ id: 'Course' });

export const CARD_PRODUCTS = ['basic', 'gold', 'signature'] as const;
export const CardProductId = z.enum(CARD_PRODUCTS);
export const Card = z
  .object({
    id: Id,
    label: z.string(),
    product: CardProductId,
    productName: z.string(),
    last4: z.string(),
    status: z.enum(['active', 'frozen', 'cancelled']),
    free: z.boolean(),
    accountId: Id,
    accountLast4: z.string(),
    bankName: z.string(),
    currency: Currency,
    dailyLimitMinor: Minor,
    maxDailyLimitMinor: Minor,
    spentTodayMinor: Minor,
    cashbackBps: z.number().int(),
    issuedAt: Instant,
  })
  .meta({ id: 'Card' });
export const CardOffer = z.object({
  product: CardProductId,
  name: z.string(),
  feeMinor: Minor,
  maxDailyLimitMinor: Minor,
  cashbackBps: z.number().int(),
  minWealthMinor: Minor,
  eligible: z.boolean(),
  owned: z.boolean(),
});
export const CardCharge = z.object({
  id: Id,
  subject: z.string(),
  amountMinor: Minor,
  cashbackMinor: Minor,
  currency: Currency,
  refunded: z.boolean(),
  entryId: z.string(),
  createdAt: Instant,
});

export const SavingsGoal = z
  .object({
    id: Id,
    name: z.string(),
    accountId: Id,
    savedMinor: Minor,
    targetMinor: Minor,
    currency: Currency,
    autoMinor: Minor.nullable(),
    autoEvery: z.enum(['daily', 'weekly', 'monthly']).nullable(),
    nextAutoAt: Instant.nullable(),
    reachedAt: Instant.nullable(),
  })
  .meta({ id: 'SavingsGoal' });
export const DepositProductDto = z.object({
  id: z.string(),
  name: z.string(),
  days: z.number().int(),
  profitBps: z.number().int(),
});
export const TermDeposit = z
  .object({
    id: Id,
    name: z.string(),
    bankName: z.string(),
    principalMinor: Minor,
    profitMinor: Minor,
    currency: Currency,
    startsAt: Instant,
    maturesAt: Instant,
    status: z.enum(['active', 'matured', 'broken', 'insured']),
    closedAt: Instant.nullable(),
  })
  .meta({ id: 'TermDeposit' });
export const Savings = z
  .object({
    serverTime: Instant,
    availableMinor: Minor,
    currency: Currency,
    goals: z.array(SavingsGoal),
    deposits: z.array(TermDeposit),
    products: z.array(DepositProductDto),
    minDepositMinor: Minor,
  })
  .meta({ id: 'Savings' });

export const CATEGORIES = [
  'work',
  'business',
  'property',
  'market',
  'study',
  'savings',
  'finance',
  'government',
  'travel',
  'community',
  'transfers',
  'other',
] as const;
export const CategoryId = z.enum(CATEGORIES);
export const FinanceSummary = z
  .object({
    currency: Currency,
    from: Instant,
    to: Instant,
    inMinor: Minor,
    outMinor: Minor,
    netMinor: Minor,
    count: z.number().int(),
    /** null = ما فيه بيانات للفترة المساوية السابقة. */
    previous: z.object({ inMinor: Minor, outMinor: Minor, netMinor: Minor }).nullable(),
    buckets: z.array(
      z.object({ startsAt: Instant, label: z.string(), inMinor: Minor, outMinor: Minor }),
    ),
    income: z.array(
      z.object({ category: CategoryId, amountMinor: Minor, count: z.number().int() }),
    ),
    spending: z.array(
      z.object({ category: CategoryId, amountMinor: Minor, count: z.number().int() }),
    ),
    /** null = الميزة مع باقة أعلى. القائمة الفاضية = ما فيه حركة. */
    comparison: z
      .array(
        z.object({
          category: CategoryId,
          inMinor: Minor,
          outMinor: Minor,
          previousInMinor: Minor,
          previousOutMinor: Minor,
        }),
      )
      .nullable(),
    comparisonTier: Tier,
    wealth: z.object({
      at: Instant,
      cashMinor: Minor,
      savingsMinor: Minor,
      depositsMinor: Minor,
      assets: z.array(z.object({ kind: z.string(), amountMinor: Minor })),
      liabilitiesMinor: Minor,
      netMinor: Minor,
    }),
  })
  .meta({ id: 'FinanceSummary' });

const accountsBody = z.object({ accountId: Id.optional() });

export const incomeRoutes = {
  membership: route({
    method: 'GET',
    path: '/v1/membership',
    auth: 'player',
    summary: 'العضوية الحالية والباقات',
    response: Membership,
  }),
  startTrial: route({
    method: 'POST',
    path: '/v1/membership/trial',
    auth: 'player',
    idempotent: true,
    summary: 'تجربة مجانية مرة واحدة لكل شخصية',
    body: z.object({ tier: Tier }),
    response: Membership,
    errors: ['TRIAL_USED', 'MEMBERSHIP_ACTIVE'],
  }),
  simulateMembership: route({
    method: 'POST',
    path: '/v1/membership/simulate',
    auth: 'player',
    idempotent: true,
    summary: 'محاكاة استحقاق خارج الإنتاج بلا خصم حقيقي',
    body: z.object({ tier: Tier, period: z.enum(['month', 'year']) }),
    response: Membership,
    errors: ['STORE_CLOSED'],
  }),
  sandboxMembership: route({
    method: 'POST',
    path: '/v1/membership/sandbox',
    auth: 'player',
    idempotent: true,
    summary: 'خارج الإنتاج: يحاكي إشعار المتجر بالتجديد أو انتهاء المدة أو رد العملية',
    body: z.object({ action: z.enum(['renew', 'expire', 'refund']) }),
    response: Membership,
    errors: ['STORE_CLOSED', 'NOT_FOUND'],
  }),
  resumeMembership: route({
    method: 'POST',
    path: '/v1/membership/resume',
    auth: 'player',
    summary: 'يرجّع التجديد التلقائي قبل نهاية المدة',
    response: Membership,
    errors: ['NOT_FOUND'],
  }),
  cancelMembership: route({
    method: 'POST',
    path: '/v1/membership/cancel',
    auth: 'player',
    summary: 'إيقاف التجديد مع بقاء الميزة لنهاية المدة',
    response: Membership,
  }),

  freelance: route({
    method: 'GET',
    path: '/v1/freelance',
    auth: 'player',
    summary: 'محطة العمل الحر محسوبة بساعة الخادم',
    response: Freelance,
  }),
  startFreelance: route({
    method: 'POST',
    path: '/v1/freelance/start',
    auth: 'player',
    summary: 'بدء العمل الحر. التكرار يعيد المحطة نفسها',
    response: Freelance,
  }),
  collectFreelance: route({
    method: 'POST',
    path: '/v1/freelance/collect',
    auth: 'player',
    idempotent: true,
    summary: 'جمع الدورات المكتملة فقط',
    response: Freelance.extend({ collectedNowMinor: Minor, entryId: z.string() }),
    errors: ['NOTHING_READY', 'NOT_FOUND'],
  }),
  upgradeFreelance: route({
    method: 'POST',
    path: '/v1/freelance/upgrades',
    auth: 'player',
    idempotent: true,
    summary: 'شراء مستوى واحد بالسعر المعروض',
    body: z.object({
      kind: UpgradeKindSchema,
      level: z.number().int().min(1).max(100),
      priceMinor: PositiveMinor,
    }),
    response: Freelance,
    errors: ['INSUFFICIENT_FUNDS', 'PRICE_CHANGED', 'NOT_FOUND', 'LIMIT_REACHED'],
  }),
  autoCollect: route({
    method: 'PATCH',
    path: '/v1/freelance/auto-collect',
    auth: 'player',
    summary: 'تشغيل الجمع التلقائي للمشترك أو إيقافه',
    body: z.object({ on: z.boolean() }),
    response: Freelance,
    errors: ['MEMBERS_ONLY', 'NOT_FOUND'],
  }),

  careers: route({
    method: 'GET',
    path: '/v1/careers',
    auth: 'player',
    summary: 'الوظائف الحالية والطلبات والفرص المتاحة والمقفلة',
    response: Careers,
  }),
  applyForJob: route({
    method: 'POST',
    path: '/v1/careers/applications',
    auth: 'player',
    idempotent: true,
    summary: 'التقديم على وظيفة',
    body: z.object({ openingId: Id }),
    response: JobApplication,
    errors: ['NOT_ELIGIBLE', 'JOB_CLOSED', 'APPLIED_BEFORE', 'TOO_SOON', 'NOT_FOUND'],
  }),
  interview: route({
    method: 'POST',
    path: '/v1/careers/applications/{id}/interview',
    auth: 'player',
    summary: 'جواب المقابلة مرة واحدة',
    params: byId,
    body: z.object({ option: z.number().int().min(0).max(5) }),
    response: JobApplication,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),
  negotiateOffer: route({
    method: 'POST',
    path: '/v1/careers/applications/{id}/negotiate',
    auth: 'player',
    summary: 'تفاوض واحد على الأجر',
    params: byId,
    response: JobApplication,
    errors: ['NOT_FOUND', 'STAGE_PASSED', 'OFFER_EXPIRED'],
  }),
  acceptOffer: route({
    method: 'POST',
    path: '/v1/careers/applications/{id}/accept',
    auth: 'player',
    idempotent: true,
    summary: 'توقيع العقد وحجز المقعد',
    params: byId,
    body: z.object({ leaveCurrent: z.boolean().default(false) }),
    response: Contract,
    errors: ['NOT_FOUND', 'OFFER_EXPIRED', 'JOB_CLOSED', 'SHIFT_CLASH', 'STAGE_PASSED'],
  }),
  declineOffer: route({
    method: 'POST',
    path: '/v1/careers/applications/{id}/decline',
    auth: 'player',
    summary: 'سحب الطلب أو رفض العرض',
    params: byId,
    response: Ok,
    errors: ['NOT_FOUND'],
  }),
  contract: route({
    method: 'GET',
    path: '/v1/careers/contracts/{id}',
    auth: 'player',
    summary: 'تفاصيل العقد وكشوف رواتبه وملف الموظف',
    params: byId,
    response: Contract.extend({ payslips: z.array(Payslip), file: WorkFile }),
    errors: ['NOT_FOUND'],
  }),
  resign: route({
    method: 'POST',
    path: '/v1/careers/contracts/{id}/resign',
    auth: 'player',
    idempotent: true,
    summary: 'استقالة: يُصرف جزء اليوم ومكافأة نهاية الخدمة',
    params: byId,
    response: Contract,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),
  workTask: route({
    method: 'POST',
    path: '/v1/careers/contracts/{id}/tasks',
    auth: 'player',
    summary: 'مهمة دوام مفتوحة أو جديدة',
    params: byId,
    response: WorkTask,
    errors: ['NOT_FOUND', 'LIMIT_REACHED'],
  }),
  answerWorkTask: route({
    method: 'POST',
    path: '/v1/careers/tasks/{id}',
    auth: 'player',
    summary: 'جواب مهمة الدوام مرة واحدة',
    params: byId,
    body: z.object({ option: z.number().int().min(0).max(5) }),
    response: WorkOutcome,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),
  payslips: route({
    method: 'GET',
    path: '/v1/careers/payslips',
    auth: 'player',
    summary: 'كشوف الرواتب، الأحدث أولاً',
    response: z.object({ payslips: z.array(Payslip) }),
  }),

  study: route({
    method: 'GET',
    path: '/v1/study',
    auth: 'player',
    summary: 'الدورات والشهادات وأثر كل واحدة',
    response: z.object({ serverTime: Instant, courses: z.array(Course) }),
  }),
  enrol: route({
    method: 'POST',
    path: '/v1/study/enrolments',
    auth: 'player',
    idempotent: true,
    summary: 'التسجيل في دورة ودفع رسومها بالبطاقة',
    body: z.object({ courseId: z.string().max(40), cardId: Id.optional() }),
    response: Course,
    errors: [
      'NOT_FOUND',
      'NOT_ELIGIBLE',
      'BUSY_STUDYING',
      'INSUFFICIENT_FUNDS',
      'CARD_FROZEN',
      'CARD_LIMIT',
    ],
  }),

  cards: route({
    method: 'GET',
    path: '/v1/cards',
    auth: 'player',
    summary: 'بطاقات اللاعب والمتاح إصداره من بنك الحساب المختار',
    query: z.object({ accountId: Id.optional() }),
    response: z.object({
      cards: z.array(Card),
      /** الحساب اللي أسعار الإصدار من بنكه. */
      accountId: Id,
      bankId: Id,
      bankName: z.string(),
      offers: z.array(CardOffer),
    }),
  }),
  issueCard: route({
    method: 'POST',
    path: '/v1/cards',
    auth: 'player',
    idempotent: true,
    summary: 'إصدار بطاقة إضافية بعد فحص الأهلية',
    body: z.object({
      product: CardProductId,
      label: z.string().trim().min(2).max(24),
      accountId: Id.optional(),
    }),
    response: Card,
    errors: ['NOT_ELIGIBLE', 'INSUFFICIENT_FUNDS', 'LIMIT_REACHED', 'NOT_FOUND'],
  }),
  updateCard: route({
    method: 'PATCH',
    path: '/v1/cards/{id}',
    auth: 'player',
    summary: 'تجميد أو حد يومي أو اسم',
    params: byId,
    body: z.object({
      frozen: z.boolean().optional(),
      label: z.string().trim().min(2).max(24).optional(),
      dailyLimitMinor: Minor.optional(),
    }),
    response: Card,
    errors: ['NOT_FOUND', 'VALIDATION'],
  }),
  cancelCard: route({
    method: 'DELETE',
    path: '/v1/cards/{id}',
    auth: 'player',
    summary: 'إلغاء بطاقة. العادية المجانية ما تلتغي',
    params: byId,
    response: Ok,
    errors: ['NOT_FOUND', 'FORBIDDEN'],
  }),
  cardCharges: route({
    method: 'GET',
    path: '/v1/cards/{id}/charges',
    auth: 'player',
    summary: 'عمليات بطاقة',
    params: byId,
    response: z.object({ charges: z.array(CardCharge) }),
    errors: ['NOT_FOUND'],
  }),

  openAccount: route({
    method: 'POST',
    path: '/v1/bank/accounts',
    auth: 'player',
    idempotent: true,
    summary: 'فتح حساب إضافي بعملة',
    body: z.object({
      currency: Currency,
      name: z.string().trim().min(2).max(24),
      bankId: Id.optional(),
    }),
    response: BankAccount,
    errors: ['LIMIT_REACHED', 'NOT_FOUND', 'UNAVAILABLE'],
  }),
  updateAccount: route({
    method: 'PATCH',
    path: '/v1/bank/accounts/{id}',
    auth: 'player',
    summary: 'تسمية الحساب أو جعله الأساسي',
    params: byId,
    body: z.object({
      name: z.string().trim().min(2).max(24).optional(),
      primary: z.literal(true).optional(),
    }),
    response: BankAccount,
    errors: ['NOT_FOUND', 'CURRENCY_MISMATCH'],
  }),
  closeAccount: route({
    method: 'DELETE',
    path: '/v1/bank/accounts/{id}',
    auth: 'player',
    summary: 'إغلاق حساب فاضي ما عليه التزام. الحركات السابقة تبقى',
    params: byId,
    response: Ok,
    errors: ['NOT_FOUND', 'ACCOUNT_IN_USE'],
  }),
  moveMoney: route({
    method: 'POST',
    path: '/v1/bank/moves',
    auth: 'player',
    idempotent: true,
    summary: 'نقل بين حسابات اللاعب نفسها. ما يُحسب دخلاً',
    body: z.object({ fromAccountId: Id, toAccountId: Id, amountMinor: PositiveMinor }),
    response: Ok,
    errors: ['NOT_FOUND', 'SAME_ACCOUNT', 'INSUFFICIENT_FUNDS', 'CURRENCY_MISMATCH'],
  }),

  savings: route({
    method: 'GET',
    path: '/v1/savings',
    auth: 'player',
    summary: 'أهداف الادخار والودائع',
    response: Savings,
  }),
  createGoal: route({
    method: 'POST',
    path: '/v1/savings/goals',
    auth: 'player',
    idempotent: true,
    summary: 'هدف ادخار جديد',
    body: z.object({
      name: z.string().trim().min(2).max(30),
      targetMinor: PositiveMinor,
      autoMinor: PositiveMinor.nullable(),
      autoEvery: z.enum(['daily', 'weekly', 'monthly']).nullable(),
    }),
    response: SavingsGoal,
    errors: ['LIMIT_REACHED', 'VALIDATION'],
  }),
  updateGoal: route({
    method: 'PATCH',
    path: '/v1/savings/goals/{id}',
    auth: 'player',
    summary: 'تعديل الهدف أو الإيداع الدوري',
    params: byId,
    body: z.object({
      name: z.string().trim().min(2).max(30).optional(),
      targetMinor: PositiveMinor.optional(),
      auto: z
        .object({ amountMinor: PositiveMinor, every: z.enum(['daily', 'weekly', 'monthly']) })
        .nullable()
        .optional(),
    }),
    response: SavingsGoal,
    errors: ['NOT_FOUND'],
  }),
  moveGoal: route({
    method: 'POST',
    path: '/v1/savings/goals/{id}/moves',
    auth: 'player',
    idempotent: true,
    summary: 'إيداع في الهدف أو سحب منه',
    params: byId,
    body: z.object({ direction: z.enum(['in', 'out']), amountMinor: PositiveMinor }),
    response: SavingsGoal,
    errors: ['NOT_FOUND', 'INSUFFICIENT_FUNDS'],
  }),
  closeGoal: route({
    method: 'DELETE',
    path: '/v1/savings/goals/{id}',
    auth: 'player',
    summary: 'إقفال الهدف ورجوع رصيده للحساب الأساسي',
    params: byId,
    response: Ok,
    errors: ['NOT_FOUND'],
  }),
  openDeposit: route({
    method: 'POST',
    path: '/v1/savings/deposits',
    auth: 'player',
    idempotent: true,
    summary: 'ربط وديعة بأصل وربح معلومين',
    body: accountsBody.extend({
      product: z.string().max(20),
      amountMinor: PositiveMinor,
      bankId: Id.optional(),
    }),
    response: TermDeposit,
    errors: ['NOT_FOUND', 'INSUFFICIENT_FUNDS', 'AMOUNT_TOO_SMALL', 'BANK_UNAVAILABLE'],
  }),
  breakDeposit: route({
    method: 'POST',
    path: '/v1/savings/deposits/{id}/break',
    auth: 'player',
    idempotent: true,
    summary: 'فك مبكر: يرجع الأصل كاملاً بلا ربح',
    params: byId,
    response: TermDeposit,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),

  finance: route({
    method: 'GET',
    path: '/v1/finance/summary',
    auth: 'player',
    summary: 'المدير المالي: التدفق والتصنيفات والثروة',
    query: z.object({
      range: z.enum(['day', 'week', 'month', 'custom']).default('week'),
      from: Instant.optional(),
      to: Instant.optional(),
    }),
    response: FinanceSummary,
    errors: ['VALIDATION'],
  }),
} as const;

export type MembershipDto = z.output<typeof Membership>;
export type TierDto = z.output<typeof Tier>;
export type FreelanceDto = z.output<typeof Freelance>;
export type FreelanceUpgradeDto = z.output<typeof FreelanceUpgrade>;
export type OpeningDto = z.output<typeof Opening>;
export type JobApplicationDto = z.output<typeof JobApplication>;
export type ContractDto = z.output<typeof Contract>;
export type PayslipDto = z.output<typeof Payslip>;
export type CareersDto = z.output<typeof Careers>;
export type WorkTaskDto = z.output<typeof WorkTask>;
export type WorkOutcomeDto = z.output<typeof WorkOutcome>;
export type CourseDto = z.output<typeof Course>;
export type CardDto = z.output<typeof Card>;
export type CardOfferDto = z.output<typeof CardOffer>;
export type CardChargeDto = z.output<typeof CardCharge>;
export type SavingsDto = z.output<typeof Savings>;
export type SavingsGoalDto = z.output<typeof SavingsGoal>;
export type TermDepositDto = z.output<typeof TermDeposit>;
export type FinanceSummaryDto = z.output<typeof FinanceSummary>;
export type CategoryDto = z.output<typeof CategoryId>;
