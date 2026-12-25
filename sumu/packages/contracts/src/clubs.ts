import { byId, Ok, route } from './define.ts';
import { Currency, Id, Instant, Minor, PlayerCard, PositiveMinor, PublicNo } from './schemas.ts';
import { z } from './zod.ts';

/** عقود الأندية والبطولات (القسم 27). */

const DisciplineId = z.enum(['football', 'arena', 'strike', 'pitch']);
const TierId = z.enum(['local', 'regional', 'world']);
const Style = z.enum(['attack', 'balanced', 'defend']);
const Training = z.enum(['light', 'balanced', 'hard']);
const Role = z.enum(['player', 'coach', 'physio', 'scout']);
const Days = z.number().int().min(1).max(90);
const Score = z.number().int().nullable();

export const TeamRef = z
  .object({
    id: Id,
    /** null لفرق النظام. */
    clubId: Id.nullable(),
    name: z.string(),
    crest: z.string(),
    colour: z.string(),
    rating: z.number().int(),
  })
  .meta({ id: 'TeamRef' });

export const MatchCard = z
  .object({
    id: Id,
    tournamentId: Id,
    tournament: z.string(),
    discipline: DisciplineId,
    round: z.number().int(),
    rounds: z.number().int(),
    home: TeamRef,
    away: TeamRef,
    kickoffAt: Instant,
    endsAt: Instant,
    status: z.enum(['scheduled', 'live', 'done']),
    /** النتيجة لحد هذي اللحظة. */
    homeScore: Score,
    awayScore: Score,
    mine: z.enum(['home', 'away']).nullable(),
  })
  .meta({ id: 'MatchCard' });

export const ClubPerson = z
  .object({
    id: Id,
    role: Role,
    roleName: z.string(),
    discipline: DisciplineId.nullable(),
    position: z.string().nullable(),
    positionName: z.string().nullable(),
    name: z.string(),
    /** لاعب حقيقي سجّل نفسه. */
    player: PlayerCard.nullable(),
    age: z.number().int(),
    skill: z.number(),
    potential: z.tuple([z.number().int(), z.number().int()]),
    fitness: z.number().int(),
    morale: z.number().int(),
    outUntil: Instant.nullable(),
    matches: z.number().int(),
    goals: z.number().int(),
    /** أقل أجر يومي يرضى فيه. اللاعب الحقيقي يقرر بنفسه. */
    wageMinor: Minor,
    /** مقدم التوقيع مع الحر. */
    signingMinor: Minor,
    valueMinor: Minor,
    leavesAt: Instant.nullable(),
  })
  .meta({ id: 'ClubPerson' });

export const ClubContract = z
  .object({
    id: Id,
    personId: Id,
    clubId: Id,
    clubName: z.string(),
    teamId: Id.nullable(),
    status: z.enum(['offered', 'active', 'ended', 'terminated', 'declined']),
    wageMinor: Minor,
    signingMinor: Minor,
    days: z.number().int(),
    startsAt: Instant.nullable(),
    endsAt: Instant.nullable(),
    /** راتب متأخر ما قدر النادي يدفعه. */
    owedMinor: Minor,
    /** تعويض الفسخ لو صار الحين. */
    buyoutMinor: Minor,
  })
  .meta({ id: 'ClubContract' });

export const SquadMember = z
  .object({
    person: ClubPerson,
    contract: ClubContract,
    slot: z.number().int().nullable(),
    /** سعر بيعه لنادي خارجي الحين. null للطاقم وللاعب الحقيقي. */
    abroadMinor: Minor.nullable(),
  })
  .meta({ id: 'SquadMember' });

export const ClubTransfer = z
  .object({
    id: Id,
    person: ClubPerson,
    from: z.object({ id: Id, name: z.string() }),
    to: z.object({ id: Id, name: z.string() }).nullable(),
    feeMinor: Minor,
    wageMinor: Minor.nullable(),
    days: z.number().int().nullable(),
    incoming: z.boolean(),
    status: z.enum(['open', 'accepted', 'rejected', 'cancelled', 'expired']),
    expiresAt: Instant,
  })
  .meta({ id: 'ClubTransfer' });

export const ClubSponsor = z
  .object({
    /** مفتاح العرض للرعاة من النظام، ورقم العقد لغيرهم. */
    key: z.string(),
    id: Id.nullable(),
    name: z.string(),
    companyId: Id.nullable(),
    dailyMinor: Minor,
    winMinor: Minor,
    days: z.number().int(),
    paidDays: z.number().int(),
    status: z.enum(['offered', 'active', 'done', 'declined', 'cancelled']),
    endsAt: Instant.nullable(),
  })
  .meta({ id: 'ClubSponsor' });

const Facility = z.object({
  level: z.number().int(),
  /** جاهزية المستوى الجديد إذا التوسعة شغّالة. */
  readyAt: Instant.nullable(),
  upkeepMinor: Minor,
  next: z
    .object({
      level: z.number().int(),
      costMinor: Minor,
      hours: z.number().int(),
      about: z.string(),
    })
    .nullable(),
});

export const TeamSummary = z
  .object({
    id: Id,
    discipline: DisciplineId,
    disciplineName: z.string(),
    tier: TierId,
    tierName: z.string(),
    rating: z.number().int(),
    rank: z.number().int(),
    squad: z.number().int(),
    starters: z.number().int(),
    next: MatchCard.nullable(),
    last: MatchCard.nullable(),
    league: z
      .object({ id: Id, name: z.string(), place: z.number().int(), of: z.number().int() })
      .nullable(),
  })
  .meta({ id: 'TeamSummary' });

export const ClubCard = z
  .object({
    id: Id,
    name: z.string(),
    crest: z.string(),
    colour: z.string(),
    cityName: z.string(),
    fans: z.number().int(),
    owner: PlayerCard,
    disciplines: z.array(z.string()),
  })
  .meta({ id: 'ClubCard' });

export const ClubMoney = z
  .object({
    balanceMinor: Minor,
    currency: Currency,
    owedMinor: Minor,
    /** رواتب وتشغيل اليوم الواحد. */
    dailyCostMinor: Minor,
    days: z.array(
      z.object({
        startsAt: Instant,
        endsAt: Instant,
        label: z.string(),
        inMinor: Minor,
        outMinor: Minor,
      }),
    ),
    lines: z.array(z.object({ line: z.string(), name: z.string(), amountMinor: Minor })),
  })
  .meta({ id: 'ClubMoney' });

export const Club = z
  .object({
    card: ClubCard,
    bio: z.string(),
    role: z.enum(['owner', 'manager']).nullable(),
    ticketMinor: Minor,
    fairTicketMinor: Minor,
    capacity: z.number().int(),
    venue: Facility,
    ground: Facility,
    teams: z.array(TeamSummary),
    /** الألعاب اللي ما فتح فيها فريق. */
    openable: z.array(z.object({ id: DisciplineId, name: z.string(), about: z.string() })),
    honours: z.array(z.object({ name: z.string(), place: z.number().int(), at: Instant })),
    sponsors: z.array(ClubSponsor),
    /** للمالك والإداري بس. */
    desk: z
      .object({
        money: ClubMoney,
        staff: z.array(SquadMember),
        offers: z.array(ClubSponsor),
        transfers: z.array(ClubTransfer),
        managers: z.array(z.object({ player: PlayerCard, waiting: z.boolean() })),
      })
      .nullable(),
  })
  .meta({ id: 'Club' });

export const TeamPage = z
  .object({
    team: TeamSummary,
    club: ClubCard,
    canManage: z.boolean(),
    formation: z.string(),
    style: Style,
    training: Training,
    autoEnter: z.boolean(),
    coach: SquadMember.nullable(),
    power: z.object({ attack: z.number(), defence: z.number() }),
    slots: z.array(
      z.object({
        slot: z.number().int(),
        position: z.string(),
        positionName: z.string(),
        personId: Id.nullable(),
        rating: z.number(),
      }),
    ),
    squad: z.array(SquadMember),
    formations: z.array(z.object({ id: z.string(), name: z.string(), about: z.string() })),
    plans: z.array(z.object({ id: Training, name: z.string(), about: z.string() })),
    matches: z.array(MatchCard),
    /** يقدر يدخل البطولة التجريبية الحين، وإلا متى. */
    trialAt: Instant.nullable(),
    leagueAt: Instant,
    /** أقل عدد يدخله الدوري. */
    leagueNeeds: z.number().int(),
  })
  .meta({ id: 'TeamPage' });

export const MatchPage = z
  .object({
    match: MatchCard,
    detail: z.string(),
    crowd: z.number().int().nullable(),
    gateMinor: Minor.nullable(),
    ratingChange: z.number().int().nullable(),
    sides: z
      .array(
        z.object({
          formation: z.string(),
          coach: z.string().nullable(),
          attack: z.number(),
          defence: z.number(),
          members: z.array(
            z.object({ name: z.string(), positionName: z.string(), rating: z.number() }),
          ),
        }),
      )
      .max(2),
    events: z.array(
      z.object({
        at: Instant,
        kind: z.enum(['start', 'goal', 'chance', 'save', 'card', 'map', 'play', 'end']),
        side: z.enum(['home', 'away']).nullable(),
        mark: z.string(),
        text: z.string(),
        score: z.tuple([z.number().int(), z.number().int()]),
      }),
    ),
  })
  .meta({ id: 'MatchPage' });

export const TournamentCard = z
  .object({
    id: Id,
    kind: z.enum(['trial', 'league']),
    name: z.string(),
    discipline: DisciplineId,
    disciplineName: z.string(),
    tier: TierId,
    tierName: z.string(),
    status: z.enum(['open', 'running', 'done']),
    startsAt: Instant,
    endsAt: Instant,
    teams: z.number().int(),
    firstMinor: Minor,
    mine: z.boolean(),
  })
  .meta({ id: 'TournamentCard' });

export const TournamentPage = z
  .object({
    card: TournamentCard,
    currency: Currency,
    table: z.array(
      z.object({
        place: z.number().int(),
        team: TeamRef,
        played: z.number().int(),
        won: z.number().int(),
        drawn: z.number().int(),
        lost: z.number().int(),
        scored: z.number().int(),
        against: z.number().int(),
        points: z.number().int(),
        prizeMinor: Minor,
        mine: z.boolean(),
      }),
    ),
    matches: z.array(MatchCard),
    rules: z.array(z.string()),
  })
  .meta({ id: 'TournamentPage' });

export const Athlete = z
  .object({
    person: ClubPerson,
    contract: ClubContract.nullable(),
    offers: z.array(ClubContract),
    /** يقدر يتمرن الحين، وإلا متى. */
    trainAt: Instant.nullable(),
  })
  .meta({ id: 'Athlete' });

export const ClubsHome = z
  .object({
    mine: z.array(z.object({ club: ClubCard, role: z.enum(['owner', 'manager']) })),
    invites: z.array(ClubCard),
    athlete: Athlete.nullable(),
    founding: z.object({
      licenceMinor: Minor,
      minCapitalMinor: Minor,
      currency: Currency,
      crests: z.array(z.string()),
    }),
    disciplines: z.array(
      z.object({
        id: DisciplineId,
        name: z.string(),
        about: z.string(),
        esport: z.boolean(),
        starters: z.number().int(),
        kickoff: z.string(),
        positions: z.array(z.object({ id: z.string(), name: z.string() })),
      }),
    ),
    live: z.array(MatchCard),
    top: z.array(TeamRef.extend({ rank: z.number().int(), discipline: DisciplineId })),
  })
  .meta({ id: 'ClubsHome' });

const Wage = PositiveMinor;
const Name = z.string().trim().min(3).max(24);
const CONTRACT_ERRORS = ['NOT_FOUND', 'FORBIDDEN', 'STAGE_PASSED'] as const;

export const clubRoutes = {
  clubs: route({
    method: 'GET',
    path: '/v1/clubs',
    auth: 'player',
    summary: 'أنديتي ودعواتي ومسيرتي ومباريات الحين',
    response: ClubsHome,
  }),
  foundClub: route({
    method: 'POST',
    path: '/v1/clubs',
    auth: 'player',
    idempotent: true,
    summary: 'يأسس نادي بفريق أول',
    body: z.object({
      name: Name,
      crest: z.string().min(2).max(20),
      colour: z.string().regex(/^#[0-9A-F]{6}$/),
      discipline: DisciplineId,
      capitalMinor: PositiveMinor,
      licenceMinor: Minor,
      accountId: Id.optional(),
    }),
    response: z.object({ id: Id }),
    errors: [
      'VALIDATION',
      'NAME_TAKEN',
      'NAME_NOT_ALLOWED',
      'CONTENT_PRIVATE',
      'LIMIT_REACHED',
      'AMOUNT_TOO_SMALL',
      'PRICE_CHANGED',
      'INSUFFICIENT_FUNDS',
    ],
  }),
  clubList: route({
    method: 'GET',
    path: '/v1/clubs/list',
    auth: 'player',
    summary: 'أندية اللاعبين بالبحث',
    query: z.object({ q: z.string().trim().max(24).optional() }),
    response: z.object({ items: z.array(ClubCard) }),
  }),
  clubRanking: route({
    method: 'GET',
    path: '/v1/clubs/ranking',
    auth: 'player',
    summary: 'التصنيف الدولي لكل لعبة',
    query: z.object({ discipline: DisciplineId }),
    response: z.object({
      items: z.array(
        TeamRef.extend({ rank: z.number().int(), tierName: z.string(), mine: z.boolean() }),
      ),
    }),
  }),
  clubMarket: route({
    method: 'GET',
    path: '/v1/clubs/market',
    auth: 'player',
    summary: 'سوق اللاعبين والطاقم',
    query: z.object({
      role: Role.default('player'),
      discipline: DisciplineId.optional(),
      position: z.string().max(12).optional(),
      source: z.enum(['free', 'real', 'clubs']).default('free'),
      clubId: Id.optional(),
    }),
    response: z.object({
      currency: Currency,
      items: z.array(
        z.object({ person: ClubPerson, club: z.object({ id: Id, name: z.string() }).nullable() }),
      ),
    }),
    errors: ['VALIDATION'],
  }),

  /* ---------- مسيرة اللاعب ---------- */

  startAthlete: route({
    method: 'POST',
    path: '/v1/clubs/athlete',
    auth: 'player',
    idempotent: true,
    summary: 'يسجل نفسه لاعب يقدر ينضم لفريق',
    body: z.object({ discipline: DisciplineId, position: z.string().max(12) }),
    response: Athlete,
    errors: ['VALIDATION', 'STAGE_PASSED'],
  }),
  trainAthlete: route({
    method: 'POST',
    path: '/v1/clubs/athlete/train',
    auth: 'player',
    idempotent: true,
    summary: 'تمرين اليوم، مرة باليوم',
    response: Athlete,
    errors: ['NOT_FOUND', 'TOO_SOON'],
  }),
  retireAthlete: route({
    method: 'DELETE',
    path: '/v1/clubs/athlete',
    auth: 'player',
    summary: 'يعتزل إذا ما عليه عقد',
    response: Ok,
    errors: ['NOT_FOUND', 'CONTRACT_ACTIVE'],
  }),
  answerContract: route({
    method: 'POST',
    path: '/v1/clubs/contracts/{id}/answer',
    auth: 'player',
    idempotent: true,
    summary: 'يقبل عرض النادي أو يرفضه',
    params: byId,
    body: z.object({ accept: z.boolean() }),
    response: Athlete,
    errors: ['NOT_FOUND', 'STAGE_PASSED', 'CONTRACT_ACTIVE', 'LIMIT_REACHED', 'OTHER_FUNDS'],
  }),
  leaveClub: route({
    method: 'POST',
    path: '/v1/clubs/contracts/{id}/leave',
    auth: 'player',
    idempotent: true,
    summary: 'يترك النادي ويرجع باقي مقدم التوقيع',
    params: byId,
    response: Athlete,
    errors: ['NOT_FOUND', 'STAGE_PASSED', 'INSUFFICIENT_FUNDS'],
  }),

  /* ---------- النادي ---------- */

  club: route({
    method: 'GET',
    path: '/v1/clubs/{id}',
    auth: 'player',
    summary: 'صفحة النادي، ومكتبه لصاحبه',
    params: byId,
    response: Club,
    errors: ['NOT_FOUND'],
  }),
  updateClub: route({
    method: 'PATCH',
    path: '/v1/clubs/{id}',
    auth: 'player',
    summary: 'النبذة وسعر التذكرة',
    params: byId,
    body: z.object({
      bio: z.string().trim().max(160).optional(),
      ticketMinor: PositiveMinor.optional(),
    }),
    response: Club,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'VALIDATION', 'CONTENT_PRIVATE', 'AMOUNT_OUT_OF_RANGE'],
  }),
  fundClub: route({
    method: 'POST',
    path: '/v1/clubs/{id}/funds',
    auth: 'player',
    idempotent: true,
    summary: 'إيداع أو سحب بين حساب المالك وخزينة النادي',
    params: byId,
    body: z.object({
      direction: z.enum(['in', 'out']),
      amountMinor: PositiveMinor,
      accountId: Id.optional(),
    }),
    response: Club,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'INSUFFICIENT_FUNDS', 'CLUB_RESERVE'],
  }),
  upgradeClub: route({
    method: 'POST',
    path: '/v1/clubs/{id}/upgrade',
    auth: 'player',
    idempotent: true,
    summary: 'توسعة الملعب أو مركز التدريب',
    params: byId,
    body: z.object({
      facility: z.enum(['venue', 'ground']),
      level: z.number().int().min(2).max(5),
      costMinor: PositiveMinor,
    }),
    response: Club,
    errors: [
      'NOT_FOUND',
      'FORBIDDEN',
      'INSUFFICIENT_FUNDS',
      'PRICE_CHANGED',
      'ASSET_BUSY',
      'STAGE_PASSED',
      'CLUB_UNPAID',
    ],
  }),
  openTeam: route({
    method: 'POST',
    path: '/v1/clubs/{id}/teams',
    auth: 'player',
    idempotent: true,
    summary: 'فريق جديد بلعبة ثانية',
    params: byId,
    body: z.object({ discipline: DisciplineId }),
    response: Club,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'STAGE_PASSED'],
  }),
  closeClub: route({
    method: 'POST',
    path: '/v1/clubs/{id}/close',
    auth: 'player',
    idempotent: true,
    summary: 'يقفل النادي: العقود تتعوض والباقي يرجع للمالك',
    params: byId,
    response: Ok,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'STAGE_PASSED'],
  }),
  clubManager: route({
    method: 'POST',
    path: '/v1/clubs/{id}/managers',
    auth: 'player',
    summary: 'دعوة إداري أو إعفاؤه',
    params: byId,
    body: z.object({ publicNo: PublicNo, on: z.boolean() }),
    response: Club,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'LIMIT_REACHED', 'VALIDATION'],
  }),
  answerClubInvite: route({
    method: 'POST',
    path: '/v1/clubs/{id}/invite',
    auth: 'player',
    summary: 'يقبل دعوة الإدارة أو يرفضها',
    params: byId,
    body: z.object({ accept: z.boolean() }),
    response: Ok,
    errors: ['NOT_FOUND'],
  }),
  signPerson: route({
    method: 'POST',
    path: '/v1/clubs/{id}/sign',
    auth: 'player',
    idempotent: true,
    summary: 'توقيع حر من السوق، أو عرض للاعب حقيقي',
    params: byId,
    body: z.object({ personId: Id, wageMinor: Wage, signingMinor: Minor, days: Days }),
    response: Club,
    errors: [
      'NOT_FOUND',
      'FORBIDDEN',
      'INSUFFICIENT_FUNDS',
      'SOLD_OUT',
      'WAGE_REFUSED',
      'PRICE_CHANGED',
      'LIMIT_REACHED',
      'CLUB_UNPAID',
      'NOT_SUITABLE',
      'VALIDATION',
      'APPLIED_BEFORE',
      'AMOUNT_OUT_OF_RANGE',
    ],
  }),
  renewContract: route({
    method: 'POST',
    path: '/v1/clubs/contracts/{id}/renew',
    auth: 'player',
    idempotent: true,
    summary: 'تمديد العقد بأجر جديد',
    params: byId,
    body: z.object({ wageMinor: Wage, days: Days }),
    response: ClubContract,
    errors: [
      ...CONTRACT_ERRORS,
      'WAGE_REFUSED',
      'CLUB_UNPAID',
      'APPLIED_BEFORE',
      'AMOUNT_OUT_OF_RANGE',
      'INSUFFICIENT_FUNDS',
    ],
  }),
  endContract: route({
    method: 'POST',
    path: '/v1/clubs/contracts/{id}/end',
    auth: 'player',
    idempotent: true,
    summary: 'فسخ العقد بتعويضه',
    params: byId,
    body: z.object({ buyoutMinor: Minor }),
    response: Ok,
    errors: [...CONTRACT_ERRORS, 'PRICE_CHANGED', 'INSUFFICIENT_FUNDS'],
  }),
  sellPerson: route({
    method: 'POST',
    path: '/v1/clubs/contracts/{id}/sell',
    auth: 'player',
    idempotent: true,
    summary: 'بيع لنادي خارجي بسعره الحالي',
    params: byId,
    body: z.object({ priceMinor: PositiveMinor }),
    response: Ok,
    errors: [...CONTRACT_ERRORS, 'PRICE_CHANGED', 'NOT_SUITABLE'],
  }),
  offerTransfer: route({
    method: 'POST',
    path: '/v1/clubs/{id}/transfers',
    auth: 'player',
    idempotent: true,
    summary: 'عرض شراء لاعب من نادي ثاني',
    params: byId,
    body: z.object({ personId: Id, feeMinor: PositiveMinor, wageMinor: Wage, days: Days }),
    response: Club,
    errors: [
      'NOT_FOUND',
      'FORBIDDEN',
      'INSUFFICIENT_FUNDS',
      'WAGE_REFUSED',
      'LIMIT_REACHED',
      'CLUB_UNPAID',
      'APPLIED_BEFORE',
      'NOT_SUITABLE',
      'AMOUNT_OUT_OF_RANGE',
    ],
  }),
  answerTransfer: route({
    method: 'POST',
    path: '/v1/clubs/transfers/{id}',
    auth: 'player',
    idempotent: true,
    summary: 'البائع يقبل أو يرفض، والمشتري يسحب عرضه',
    params: byId,
    body: z.object({ accept: z.boolean() }),
    response: ClubTransfer,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'STAGE_PASSED', 'OFFER_EXPIRED', 'LIMIT_REACHED'],
  }),
  takeSponsor: route({
    method: 'POST',
    path: '/v1/clubs/{id}/sponsors',
    auth: 'player',
    idempotent: true,
    summary: 'توقيع راعي من عروض الأسبوع',
    params: byId,
    body: z.object({ key: z.string().max(40) }),
    response: Club,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'LIMIT_REACHED', 'OFFER_EXPIRED', 'STAGE_PASSED'],
  }),
  offerSponsorship: route({
    method: 'POST',
    path: '/v1/clubs/{id}/sponsorship',
    auth: 'player',
    idempotent: true,
    summary: 'شركة لاعب تعرض رعاية النادي',
    params: byId,
    body: z.object({
      companyId: Id,
      dailyMinor: PositiveMinor,
      days: z.number().int().min(3).max(60),
    }),
    response: ClubSponsor,
    errors: [
      'NOT_FOUND',
      'FORBIDDEN',
      'INSUFFICIENT_FUNDS',
      'CURRENCY_MISMATCH',
      'COMPANY_INACTIVE',
      'APPLIED_BEFORE',
      'OWN_SIDE',
    ],
  }),
  answerSponsorship: route({
    method: 'POST',
    path: '/v1/clubs/sponsors/{id}',
    auth: 'player',
    idempotent: true,
    summary: 'النادي يقبل الرعاية أو يرفضها أو ينهيها',
    params: byId,
    body: z.object({ accept: z.boolean() }),
    response: ClubSponsor,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'STAGE_PASSED', 'LIMIT_REACHED', 'OFFER_EXPIRED'],
  }),

  /* ---------- الفريق والمباريات ---------- */

  team: route({
    method: 'GET',
    path: '/v1/teams/{id}',
    auth: 'player',
    summary: 'الفريق وتشكيلته ومبارياته',
    params: byId,
    response: TeamPage,
    errors: ['NOT_FOUND'],
  }),
  setTeam: route({
    method: 'PATCH',
    path: '/v1/teams/{id}',
    auth: 'player',
    summary: 'التشكيلة والأسلوب والتدريب',
    params: byId,
    body: z.object({
      formation: z.string().max(20).optional(),
      style: Style.optional(),
      training: Training.optional(),
      autoEnter: z.boolean().optional(),
      lineup: z
        .array(z.object({ slot: z.number().int().min(0).max(10), personId: Id }))
        .max(11)
        .optional(),
      /** رتّب التشكيلة لي من الأقوى. */
      arrange: z.boolean().optional(),
    }),
    response: TeamPage,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'VALIDATION'],
  }),
  enterTrial: route({
    method: 'POST',
    path: '/v1/teams/{id}/trial',
    auth: 'player',
    idempotent: true,
    summary: 'يدخل البطولة التجريبية الجاية',
    params: byId,
    response: TournamentCard,
    errors: ['NOT_FOUND', 'FORBIDDEN', 'TOO_SOON', 'NO_STAFF'],
  }),
  tournaments: route({
    method: 'GET',
    path: '/v1/tournaments',
    auth: 'player',
    summary: 'البطولات الجارية والأخيرة',
    query: z.object({ discipline: DisciplineId.optional() }),
    response: z.object({ items: z.array(TournamentCard) }),
  }),
  tournament: route({
    method: 'GET',
    path: '/v1/tournaments/{id}',
    auth: 'player',
    summary: 'جدول البطولة ومبارياتها',
    params: byId,
    response: TournamentPage,
    errors: ['NOT_FOUND'],
  }),
  match: route({
    method: 'GET',
    path: '/v1/matches/{id}',
    auth: 'player',
    summary: 'المباراة وأحداثها لحد الحين',
    params: byId,
    response: MatchPage,
    errors: ['NOT_FOUND'],
  }),
} as const;

export const adminClubRoutes = {
  adminClubs: route({
    method: 'GET',
    path: '/admin/v1/clubs',
    auth: 'admin',
    summary: 'الأندية ورواتبها المتأخرة ومبارياتها العالقة',
    query: z.object({ q: z.string().trim().max(24).optional() }),
    response: z.object({
      items: z.array(
        z.object({
          id: Id,
          name: z.string(),
          owner: z.string(),
          publicNo: PublicNo,
          fans: z.number().int(),
          balanceMinor: Minor,
          owedMinor: Minor,
          teams: z.number().int(),
          foundedAt: Instant,
        }),
      ),
      stuck: z.number().int(),
      running: z.number().int(),
    }),
    errors: ['FORBIDDEN'],
  }),
  adminRenameClub: route({
    method: 'POST',
    path: '/admin/v1/clubs/{id}/rename',
    auth: 'admin',
    summary: 'تغيير اسم مخالف بسبب يوصل للمالك',
    params: byId,
    body: z.object({ name: Name, reason: z.string().trim().min(10).max(300) }),
    response: Ok,
    errors: ['FORBIDDEN', 'NOT_FOUND', 'NAME_TAKEN', 'VALIDATION'],
  }),
} as const;

export type DisciplineId = z.infer<typeof DisciplineId>;
export type TeamRefDto = z.infer<typeof TeamRef>;
export type MatchCardDto = z.infer<typeof MatchCard>;
export type ClubPersonDto = z.infer<typeof ClubPerson>;
export type ClubContractDto = z.infer<typeof ClubContract>;
export type SquadMemberDto = z.infer<typeof SquadMember>;
export type ClubTransferDto = z.infer<typeof ClubTransfer>;
export type ClubSponsorDto = z.infer<typeof ClubSponsor>;
export type TeamSummaryDto = z.infer<typeof TeamSummary>;
export type ClubCardDto = z.infer<typeof ClubCard>;
export type ClubDto = z.infer<typeof Club>;
export type ClubMoneyDto = z.infer<typeof ClubMoney>;
export type TeamPageDto = z.infer<typeof TeamPage>;
export type MatchPageDto = z.infer<typeof MatchPage>;
export type TournamentCardDto = z.infer<typeof TournamentCard>;
export type TournamentPageDto = z.infer<typeof TournamentPage>;
export type AthleteDto = z.infer<typeof Athlete>;
export type ClubsHomeDto = z.infer<typeof ClubsHome>;
