import { z } from './zod.ts';
import { byId, Ok, route } from './define.ts';
import { Currency, Id, Instant, Minor, PlayerCard } from './schemas.ts';

/** عقود الفعاليات والصدارة (القسمان 25 و26). */

const Note = z.string().trim().min(10).max(500);
const Cycle = z.enum(['daily', 'weekly', 'monthly', 'yearly', 'practice']);
const AppealStatus = z.enum(['open', 'accepted', 'rejected']);

export const ContestCard = z
  .object({
    id: Id,
    cycle: Cycle,
    name: z.string(),
    /** soon قبل التسجيل، open التسجيل مفتوح، live الجولات شغّالة، counting تنحسب، paying تنصرف. */
    status: z.enum(['soon', 'open', 'live', 'counting', 'paying', 'final', 'cancelled']),
    registerAt: Instant,
    startsAt: Instant,
    /** آخر وقت للتسجيل. */
    closesAt: Instant,
    endsAt: Instant,
    rounds: z.number().int(),
    offers: z.number().int(),
    answerSeconds: z.number().int(),
    pauseSeconds: z.number().int(),
    budgetMinor: Minor,
    poolMinor: Minor,
    firstMinor: Minor,
    slots: z.number().int(),
    currency: Currency,
    entries: z.number().int(),
    mine: z
      .object({
        registeredAt: Instant,
        /** null = ما تأهلت أو ما طلعت النتيجة. */
        place: z.number().int().nullable(),
        netMinor: Minor.nullable(),
        right: z.number().int().nullable(),
        prizeMinor: Minor,
        paid: z.boolean(),
        excluded: z.string().nullable(),
      })
      .nullable(),
  })
  .meta({ id: 'ContestCard' });

export const ContestResult = z
  .object({
    place: z.number().int(),
    player: PlayerCard,
    netMinor: Minor,
    right: z.number().int(),
    tookMs: z.number().int(),
    prizeMinor: Minor,
    me: z.boolean(),
  })
  .meta({ id: 'ContestResult' });

export const Deal = z
  .object({
    id: z.string(),
    goodId: z.string(),
    name: z.string(),
    units: z.number().int(),
    buyMinor: Minor,
    shipMinor: Minor,
    saleMinor: Minor,
    spoilBps: z.number().int(),
  })
  .meta({ id: 'Deal' });

/** بعد إقفال الجولة فقط: الصافي والعرض الأعلى. */
export const RoundReview = z
  .object({
    round: z.number().int(),
    deals: z.array(Deal.extend({ lossMinor: Minor, netMinor: Minor })),
    bestId: z.string(),
    mineId: z.string().nullable(),
    tookMs: z.number().int().nullable(),
  })
  .meta({ id: 'RoundReview' });

export const ContestPage = ContestCard.extend({
  rules: z.array(z.string()),
  prizes: z.array(
    z.object({ from: z.number().int(), to: z.number().int(), topMinor: Minor, bottomMinor: Minor }),
  ),
  /** المحجوز فعلاً في صندوق الفعالية ومصدره. */
  reservedMinor: Minor,
  reservedFrom: z.string(),
  leftover: z.string(),
  example: RoundReview,
  top: z.array(ContestResult),
  appeal: z.object({
    until: Instant.nullable(),
    open: z.boolean(),
    status: AppealStatus.nullable(),
    decision: z.string().nullable(),
  }),
  corrections: z.array(
    z.object({
      at: Instant,
      reason: z.string(),
      fromPlace: z.number().int().nullable(),
      toPlace: z.number().int().nullable(),
      deltaMinor: Minor,
    }),
  ),
}).meta({ id: 'ContestPage' });

export const ContestRound = z
  .object({
    serverTime: Instant,
    phase: z.enum(['waiting', 'deal', 'pause', 'over']),
    round: z.number().int(),
    rounds: z.number().int(),
    opensAt: Instant.nullable(),
    closesAt: Instant.nullable(),
    /** بداية الجولة التالية، أو null إذا هذي آخر وحدة. */
    nextAt: Instant.nullable(),
    deals: z.array(Deal),
    answer: z.string().nullable(),
    /** آخر جولة تقفلت، مشروحة. */
    last: RoundReview.nullable(),
    totalMinor: Minor,
    right: z.number().int(),
  })
  .meta({ id: 'ContestRound' });

export const LEADER_CATEGORY_IDS = [
  'wealth',
  'trade',
  'companies',
  'property',
  'clubs',
  'events',
] as const;
const Category = z.enum(LEADER_CATEGORY_IDS);

export const LeaderRow = z
  .object({
    place: z.number().int(),
    player: PlayerCard,
    /** مبلغ بالهللة أو نقاط، حسب وحدة الفئة. */
    value: z.string(),
    title: z.string().nullable(),
    /** موجب = صعد من بداية اليوم. */
    change: z.number().int(),
    me: z.boolean(),
  })
  .meta({ id: 'LeaderRow' });

export const Leaders = z
  .object({
    updatedAt: Instant.nullable(),
    nextAt: Instant.nullable(),
    everyMinutes: z.number().int(),
    category: Category,
    name: z.string(),
    about: z.string(),
    unit: z.enum(['money', 'points']),
    scope: z.enum(['global', 'city']),
    cityName: z.string(),
    total: z.number().int(),
    items: z.array(LeaderRow),
    nextAfter: z.number().int().nullable(),
    me: LeaderRow.nullable(),
    /** اللي فوقك مباشرة وكم باقي عليه. */
    ahead: z.object({ player: PlayerCard, place: z.number().int(), gap: z.string() }).nullable(),
    honours: z.array(
      z.object({
        place: z.number().int(),
        name: z.string(),
        perks: z.string(),
        player: PlayerCard.nullable(),
        since: Instant.nullable(),
      }),
    ),
  })
  .meta({ id: 'Leaders' });

export const Standing = z
  .object({
    title: z.string(),
    next: z.object({ name: z.string(), fromMinor: Minor, leftMinor: Minor }).nullable(),
    netMinor: Minor,
    places: z.array(
      z.object({
        category: Category,
        name: z.string(),
        global: z.number().int().nullable(),
        city: z.number().int().nullable(),
      }),
    ),
    appeals: z.array(
      z.object({
        reference: z.string(),
        category: Category,
        note: z.string(),
        status: AppealStatus,
        decision: z.string().nullable(),
        createdAt: Instant,
      }),
    ),
  })
  .meta({ id: 'Standing' });

export const arenaRoutes = {
  contests: route({
    method: 'GET',
    path: '/v1/contests',
    auth: 'player',
    summary: 'فعاليات التاسعة القادمة والسابقة وسجل اللاعب',
    response: z.object({
      serverTime: Instant,
      /** false في عالم العرض: التدريب بس. */
      official: z.boolean(),
      upcoming: z.array(ContestCard),
      recent: z.array(ContestCard),
      practice: ContestCard.nullable(),
      record: z.object({
        joined: z.number().int(),
        best: z.number().int().nullable(),
        topTen: z.number().int(),
        wins: z.number().int(),
        prizesMinor: Minor,
      }),
    }),
  }),
  contest: route({
    method: 'GET',
    path: '/v1/contests/{id}',
    auth: 'player',
    summary: 'قواعد الفعالية ومواعيدها وجدول جوائزها ونتيجتها',
    params: byId,
    response: ContestPage,
    errors: ['NOT_FOUND'],
  }),
  joinContest: route({
    method: 'POST',
    path: '/v1/contests/{id}/join',
    auth: 'player',
    idempotent: true,
    summary: 'التسجيل مجاني ولا يمس رصيد اللاعب',
    params: byId,
    body: z.object({}),
    response: ContestCard,
    errors: ['NOT_FOUND', 'REGISTRATION_CLOSED'],
  }),
  startPractice: route({
    method: 'POST',
    path: '/v1/contests/practice',
    auth: 'player',
    idempotent: true,
    summary: 'تدريب بنفس القواعد وبدون جوائز',
    body: z.object({}),
    response: ContestCard,
  }),
  contestRound: route({
    method: 'GET',
    path: '/v1/contests/{id}/round',
    auth: 'player',
    summary: 'الجولة الجارية بوقت الخادم. ترجع لها بعد أي انقطاع',
    params: byId,
    response: ContestRound,
    errors: ['NOT_FOUND', 'NOT_REGISTERED'],
  }),
  answerContest: route({
    method: 'POST',
    path: '/v1/contests/{id}/answer',
    auth: 'player',
    idempotent: true,
    summary: 'قرار الجولة. واحد لكل جولة ويقفل مع مهلتها',
    params: byId,
    body: z.object({ round: z.number().int().min(0).max(50), offerId: z.string().min(1).max(4) }),
    response: Ok,
    errors: ['NOT_FOUND', 'NOT_REGISTERED', 'ROUND_CLOSED', 'ANSWERED', 'VALIDATION'],
  }),
  contestReview: route({
    method: 'GET',
    path: '/v1/contests/{id}/review',
    auth: 'player',
    summary: 'شرح كل جولة تقفلت وقرارك فيها',
    params: byId,
    response: z.object({ rounds: z.array(RoundReview) }),
    errors: ['NOT_FOUND', 'NOT_REGISTERED'],
  }),
  contestResults: route({
    method: 'GET',
    path: '/v1/contests/{id}/results',
    auth: 'player',
    summary: 'الترتيب النهائي',
    params: byId,
    query: z.object({ after: z.coerce.number().int().min(0).default(0) }),
    response: z.object({
      items: z.array(ContestResult),
      nextAfter: z.number().int().nullable(),
      total: z.number().int(),
    }),
    errors: ['NOT_FOUND'],
  }),
  appealContest: route({
    method: 'POST',
    path: '/v1/contests/{id}/appeal',
    auth: 'player',
    idempotent: true,
    summary: 'اعتراض على النتيجة خلال مهلته',
    params: byId,
    body: z.object({ note: Note }),
    response: Ok,
    errors: ['NOT_FOUND', 'NOT_REGISTERED', 'STAGE_PASSED', 'CASE_EXISTS'],
  }),
  leaders: route({
    method: 'GET',
    path: '/v1/leaders',
    auth: 'player',
    summary: 'الصدارة من لقطة موحدة تتحدث كل خمس دقايق',
    query: z.object({
      category: Category.default('wealth'),
      scope: z.enum(['global', 'city']).default('global'),
      after: z.coerce.number().int().min(0).default(0),
    }),
    response: Leaders,
  }),
  leaderStanding: route({
    method: 'GET',
    path: '/v1/leaders/me',
    auth: 'player',
    summary: 'لقبك ومراكزك واعتراضاتك',
    response: Standing,
  }),
  appealValuation: route({
    method: 'POST',
    path: '/v1/leaders/appeals',
    auth: 'player',
    idempotent: true,
    summary: 'اعتراض على تقييم أصل يخصك',
    body: z.object({ category: Category, note: Note }),
    response: z.object({ reference: z.string() }),
    errors: ['CASE_EXISTS'],
  }),
} as const;

/* ---------- الإدارة ---------- */

export const AdminContest = z
  .object({
    id: Id,
    cycle: Cycle,
    name: z.string(),
    status: ContestCard.shape.status,
    startsAt: Instant,
    endsAt: Instant,
    entries: z.number().int(),
    poolMinor: Minor,
    paidMinor: Minor,
    duePrizes: z.number().int(),
    revision: z.number().int(),
  })
  .meta({ id: 'AdminContest' });

export const AdminAppeal = z
  .object({
    id: Id,
    kind: z.enum(['contest', 'valuation']),
    subject: z.string(),
    contestId: Id.nullable(),
    player: z.object({ publicNo: z.string(), displayName: z.string() }),
    note: z.string(),
    facts: z.array(z.object({ label: z.string(), value: z.string() })),
    status: AppealStatus,
    createdAt: Instant,
  })
  .meta({ id: 'AdminAppeal' });

const Reason = z.string().trim().min(10).max(300);
export const adminArenaRoutes = {
  adminContests: route({
    method: 'GET',
    path: '/admin/v1/contests',
    auth: 'admin',
    summary: 'الفعاليات وصناديقها والاعتراضات المفتوحة',
    response: z.object({
      items: z.array(AdminContest),
      funds: z.array(z.object({ cycle: Cycle, balanceMinor: Minor })),
      appeals: z.array(AdminAppeal),
      lastRun: z
        .object({ at: Instant, players: z.number().int(), tookMs: z.number().int() })
        .nullable(),
    }),
  }),
  adminCancelContest: route({
    method: 'POST',
    path: '/admin/v1/contests/{id}/cancel',
    auth: 'admin',
    summary: 'إلغاء فعالية قبل بدايتها بسبب معلن',
    params: byId,
    body: z.object({ reason: Reason }),
    response: Ok,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'STAGE_PASSED'],
  }),
  adminCorrectContest: route({
    method: 'POST',
    path: '/admin/v1/contests/{id}/corrections',
    auth: 'admin',
    summary: 'تصحيح نتيجة بعد اعتراض. الفرق يتوثق والنتيجة السابقة ما تنحذف',
    params: byId,
    body: z.object({
      publicNo: z.string().regex(/^\d{7}$/),
      action: z.enum(['exclude', 'restore']),
      reason: Reason,
    }),
    response: z.object({ changed: z.number().int() }),
    errors: ['NOT_FOUND', 'FORBIDDEN', 'STAGE_PASSED'],
  }),
  adminDecideAppeal: route({
    method: 'POST',
    path: '/admin/v1/appeals/{id}/decide',
    auth: 'admin',
    summary: 'رد مسبب على اعتراض نتيجة أو تقييم',
    params: byId,
    body: z.object({ accepted: z.boolean(), decision: Reason }),
    response: Ok,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'STAGE_PASSED'],
  }),
} as const;

export type ContestCardDto = z.output<typeof ContestCard>;
export type ContestPageDto = z.output<typeof ContestPage>;
export type ContestResultDto = z.output<typeof ContestResult>;
export type ContestRoundDto = z.output<typeof ContestRound>;
export type RoundReviewDto = z.output<typeof RoundReview>;
export type DealDto = z.output<typeof Deal>;
export type LeaderRowDto = z.output<typeof LeaderRow>;
export type LeadersDto = z.output<typeof Leaders>;
export type StandingDto = z.output<typeof Standing>;
export type AdminContestDto = z.output<typeof AdminContest>;
export type AdminAppealDto = z.output<typeof AdminAppeal>;
