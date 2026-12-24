/**
 * الأندية (القسم 27): كرة قدم وثلاث ألعاب إلكترونية من تأليف سُمُوّ، لكل وحدة مراكزها وتشكيلاتها.
 * كل الأسماء خيالية. الأرقام هنا مقترحة وتتعدل من الإعدادات.
 */
import { unitOf } from './noise.ts';
import { civilAt, civilDateKey, instantOf, RIYADH } from './time.ts';

const WEEK_MS = 7 * 86_400_000;

export const DISCIPLINE_IDS = ['football', 'arena', 'strike', 'pitch'] as const;
export type Discipline = (typeof DISCIPLINE_IDS)[number];
export type TeamStyle = 'attack' | 'balanced' | 'defend';
export type TrainingPlan = 'light' | 'balanced' | 'hard';
export type TeamTier = 'local' | 'regional' | 'world';

export interface PositionDef {
  readonly name: string;
  readonly attack: number;
  readonly defence: number;
}
export interface FormationDef {
  readonly name: string;
  readonly about: string;
  /** كم واحد في كل مركز، بترتيبها من الخلف للأمام. */
  readonly slots: readonly (readonly [position: string, count: number])[];
}
export interface DisciplineDef {
  readonly name: string;
  readonly esport: boolean;
  readonly about: string;
  readonly starters: number;
  readonly squadMax: number;
  /** وش ينحسب: أهداف أو جولات. */
  readonly unit: string;
  /** وقت جولة الدوري اليومية بتوقيت الرياض. */
  readonly kickoff: string;
  /** نصيب اللعبة من جمهور النادي. */
  readonly interest: number;
  readonly positions: Readonly<Record<string, PositionDef>>;
  readonly formations: Readonly<Record<string, FormationDef>>;
}

export const DISCIPLINES: Readonly<Record<Discipline, DisciplineDef>> = {
  football: {
    name: 'كرة القدم',
    esport: false,
    about: 'أحد عشر لاعب، ومباراة وحدة تحسم',
    starters: 11,
    squadMax: 25,
    unit: 'هدف',
    kickoff: '20:00',
    interest: 1,
    positions: {
      gk: { name: 'حارس', attack: 0, defence: 2.2 },
      df: { name: 'مدافع', attack: 0.35, defence: 1 },
      mf: { name: 'وسط', attack: 0.85, defence: 0.75 },
      fw: { name: 'مهاجم', attack: 1.5, defence: 0.15 },
    },
    formations: {
      '4-4-2': {
        name: '4-4-2',
        about: 'متوازنة وسهلة على أي تشكيلة',
        slots: [
          ['gk', 1],
          ['df', 4],
          ['mf', 4],
          ['fw', 2],
        ],
      },
      '4-3-3': {
        name: '4-3-3',
        about: 'هجوم أكثر ووسط أقل',
        slots: [
          ['gk', 1],
          ['df', 4],
          ['mf', 3],
          ['fw', 3],
        ],
      },
      '3-5-2': {
        name: '3-5-2',
        about: 'تسيطر على الوسط وتخاطر بالدفاع',
        slots: [
          ['gk', 1],
          ['df', 3],
          ['mf', 5],
          ['fw', 2],
        ],
      },
      '5-3-2': {
        name: '5-3-2',
        about: 'دفاع متأخر وهجمات مرتدة',
        slots: [
          ['gk', 1],
          ['df', 5],
          ['mf', 3],
          ['fw', 2],
        ],
      },
    },
  },
  arena: {
    name: 'ميدان الخمسة',
    esport: true,
    about: 'خمسة ضد خمسة على خريطة وحدة، والفوز بأفضل من ثلاث',
    starters: 5,
    squadMax: 10,
    unit: 'خريطة',
    kickoff: '19:00',
    interest: 0.6,
    positions: {
      lane: { name: 'جناح', attack: 0.8, defence: 1.1 },
      hunter: { name: 'صياد', attack: 1, defence: 0.9 },
      mid: { name: 'وسط', attack: 1.15, defence: 0.8 },
      marksman: { name: 'رامي', attack: 1.4, defence: 0.5 },
      support: { name: 'داعم', attack: 0.45, defence: 1.5 },
    },
    formations: {
      standard: {
        name: 'متوازن',
        about: 'واحد في كل مركز',
        slots: [
          ['lane', 1],
          ['hunter', 1],
          ['mid', 1],
          ['marksman', 1],
          ['support', 1],
        ],
      },
      dive: {
        name: 'اقتحام مبكر',
        about: 'رامي ثاني بدل الداعم، تكسب بدري أو تنكشف',
        slots: [
          ['lane', 1],
          ['hunter', 1],
          ['mid', 1],
          ['marksman', 2],
          ['support', 0],
        ],
      },
      protect: {
        name: 'حماية الرامي',
        about: 'داعمين حول رامي واحد وصبر للنهاية',
        slots: [
          ['lane', 1],
          ['hunter', 1],
          ['mid', 0],
          ['marksman', 1],
          ['support', 2],
        ],
      },
    },
  },
  strike: {
    name: 'خط النار',
    esport: true,
    about: 'خمسة ضد خمسة تكتيكية، وكل خريطة لمن يوصل 13 جولة',
    starters: 5,
    squadMax: 10,
    unit: 'خريطة',
    kickoff: '22:00',
    interest: 0.6,
    positions: {
      leader: { name: 'قائد', attack: 0.75, defence: 1.25 },
      support: { name: 'مساند', attack: 0.7, defence: 1.25 },
      sniper: { name: 'قناص', attack: 1.2, defence: 0.9 },
      entry: { name: 'مقتحم', attack: 1.25, defence: 0.6 },
    },
    formations: {
      standard: {
        name: 'متوازن',
        about: 'مقتحمين وقناص ومساند وقائد',
        slots: [
          ['leader', 1],
          ['support', 1],
          ['sniper', 1],
          ['entry', 2],
        ],
      },
      rush: {
        name: 'هجوم سريع',
        about: 'ثلاثة مقتحمين بدون قناص',
        slots: [
          ['leader', 1],
          ['support', 1],
          ['sniper', 0],
          ['entry', 3],
        ],
      },
      hold: {
        name: 'مسك المواقع',
        about: 'مساندين اثنين ودفاع مرتب',
        slots: [
          ['leader', 1],
          ['support', 2],
          ['sniper', 1],
          ['entry', 1],
        ],
      },
    },
  },
  pitch: {
    name: 'ملاعب رقمية',
    esport: true,
    about: 'ثلاثة ضد ثلاثة كورة إلكترونية، والفوز بأفضل من ثلاث',
    starters: 3,
    squadMax: 7,
    unit: 'مباراة',
    kickoff: '18:00',
    interest: 0.45,
    positions: {
      back: { name: 'خلفي', attack: 0.5, defence: 1.5 },
      maker: { name: 'صانع', attack: 1, defence: 1 },
      striker: { name: 'هداف', attack: 1.5, defence: 0.5 },
    },
    formations: {
      standard: {
        name: 'متوازن',
        about: 'واحد في كل مركز',
        slots: [
          ['back', 1],
          ['maker', 1],
          ['striker', 1],
        ],
      },
      press: {
        name: 'ضغط عالي',
        about: 'هدافين وصانع بدون خلفي',
        slots: [
          ['back', 0],
          ['maker', 1],
          ['striker', 2],
        ],
      },
      wall: {
        name: 'سد الملعب',
        about: 'خلفيين وهداف ينتظر الفرصة',
        slots: [
          ['back', 2],
          ['maker', 0],
          ['striker', 1],
        ],
      },
    },
  },
};

export const isDiscipline = (id: string): id is Discipline => Object.hasOwn(DISCIPLINES, id);
/** الخانات مفرودة بالترتيب: كل خانة بمركزها. */
export const formationSlots = (discipline: Discipline, formation: string): string[] => {
  const def = DISCIPLINES[discipline].formations[formation];
  if (def === undefined) throw new RangeError(`unknown formation ${formation}`);
  return def.slots.flatMap(([position, count]) => Array.from({ length: count }, () => position));
};
export const defaultFormation = (discipline: Discipline): string =>
  Object.keys(DISCIPLINES[discipline].formations)[0] ?? '';

/* ---------- الإعدادات ---------- */

export interface ClubPolicy {
  readonly licenceMinor: string;
  readonly minCapitalMinor: string;
  readonly startFans: number;
  readonly startTicketMinor: string;
  readonly venue: readonly {
    capacity: number;
    costMinor: string;
    upkeepMinor: string;
    hours: number;
  }[];
  readonly ground: readonly {
    growth: number;
    costMinor: string;
    upkeepMinor: string;
    hours: number;
  }[];
  /** نصيب اللاعب من باقي عقده إذا فسخه النادي، وأقصى مدة تنحسب. */
  readonly buyoutBps: number;
  readonly buyoutMaxDays: number;
  /** نادي خارجي يشتري من ناديك بهذي النسبة من القيمة. */
  readonly abroadBps: number;
  readonly transferFeeBps: number;
  readonly signingBps: number;
  readonly unpaidDays: number;
  readonly prizes: Readonly<Record<'trial' | TeamTier, readonly string[]>>;
  readonly points: Readonly<Record<TeamTier, readonly number[]>>;
  readonly fansCap: Readonly<Record<TeamTier, number>>;
  readonly strength: Readonly<Record<'trial' | TeamTier, readonly [number, number]>>;
  readonly freeAgents: number;
}

const sar = (riyals: number): string => (riyals * 100).toString();
const LOCAL = [20_000, 12_000, 8_000, 5_000, 3_000, 2_000, 1_000, 1_000] as const;
export const CLUB_POLICY: ClubPolicy = {
  licenceMinor: sar(20_000),
  minCapitalMinor: sar(40_000),
  startFans: 200,
  startTicketMinor: sar(15),
  venue: [
    { capacity: 500, costMinor: sar(0), upkeepMinor: sar(60), hours: 0 },
    { capacity: 1_200, costMinor: sar(60_000), upkeepMinor: sar(180), hours: 12 },
    { capacity: 3_000, costMinor: sar(220_000), upkeepMinor: sar(520), hours: 24 },
    { capacity: 6_500, costMinor: sar(800_000), upkeepMinor: sar(1_500), hours: 48 },
    { capacity: 12_000, costMinor: sar(2_800_000), upkeepMinor: sar(4_200), hours: 72 },
  ],
  ground: [
    { growth: 1, costMinor: sar(0), upkeepMinor: sar(40), hours: 0 },
    { growth: 1.15, costMinor: sar(45_000), upkeepMinor: sar(110), hours: 12 },
    { growth: 1.3, costMinor: sar(160_000), upkeepMinor: sar(300), hours: 24 },
    { growth: 1.45, costMinor: sar(520_000), upkeepMinor: sar(800), hours: 48 },
    { growth: 1.6, costMinor: sar(1_600_000), upkeepMinor: sar(2_000), hours: 72 },
  ],
  buyoutBps: 5_000,
  buyoutMaxDays: 30,
  abroadBps: 5_000,
  transferFeeBps: 500,
  signingBps: 7_000,
  unpaidDays: 3,
  prizes: {
    trial: [sar(800), sar(400), sar(200), sar(0)],
    local: LOCAL.map(sar),
    regional: LOCAL.map((value) => sar(value * 5)),
    world: LOCAL.map((value) => sar(value * 25)),
  },
  points: {
    local: [40, 28, 20, 14, 9, 6, 3, 1],
    regional: [120, 84, 60, 42, 27, 18, 9, 3],
    world: [400, 280, 200, 140, 90, 60, 30, 10],
  },
  fansCap: { local: 3_000, regional: 12_000, world: 40_000 },
  strength: { trial: [34, 46], local: [36, 50], regional: [52, 66], world: [68, 84] },
  freeAgents: 24,
};

export const CLUB_ROLES: Readonly<Record<ClubRole, string>> = {
  player: 'لاعب',
  coach: 'مدرب',
  physio: 'أخصائي لياقة',
  scout: 'كشاف مواهب',
};
export const TIERS_AR: Readonly<Record<TeamTier, string>> = {
  local: 'المحلي',
  regional: 'الخليجي',
  world: 'العالمي',
};
export const CLUB_DAYS = [7, 14, 30, 60] as const;
/** المباراة تسع دقايق حقيقية. */
export const MATCH_SECONDS = 540;

/* ---------- الأسعار ---------- */

const step = (riyals: number, to: number): bigint =>
  BigInt(Math.max(1, Math.round(riyals / to)) * to) * 100n;
const ROLE_WAGE = { player: 1, coach: 1.4, physio: 0.8, scout: 0.8 } as const;
export type ClubRole = keyof typeof ROLE_WAGE;

/** الأجر اليومي اللي يرضى فيه بمهارته. المهارة هنا من 0 إلى 100. */
export const wageDemandMinor = (role: ClubRole, skill: number): bigint =>
  step(35 * 1.055 ** (skill - 30) * ROLE_WAGE[role], 5);

const ageFactor = (age: number): number =>
  age <= 21 ? 1.5 : age <= 25 ? 1.25 : age <= 29 ? 1 : age <= 32 ? 0.7 : 0.4;
/** قيمة اللاعب بالسوق: مهارته وعمره والمساحة اللي باقي يوصلها. */
export const personValueMinor = (person: {
  readonly role: ClubRole;
  readonly skill: number;
  readonly potential: number;
  readonly age: number;
}): bigint =>
  step(
    900 *
      1.085 ** (person.skill - 30) *
      (person.role === 'player' ? ageFactor(person.age) : 0.8) *
      (1 + Math.max(0, person.potential - person.skill) / 100),
    50,
  );

/** تعويض فسخ العقد من طرف النادي: نصف الباقي، وأقله أجر يوم. */
export function buyoutMinor(
  wageMinor: bigint,
  now: Date,
  endsAt: Date,
  policy: Pick<ClubPolicy, 'buyoutBps' | 'buyoutMaxDays'>,
): bigint {
  const left = Math.min(
    policy.buyoutMaxDays * 86_400_000,
    Math.max(0, endsAt.getTime() - now.getTime()),
  );
  if (left === 0) return 0n;
  const share = (wageMinor * BigInt(left) * BigInt(policy.buyoutBps)) / (86_400_000n * 10_000n);
  return share > wageMinor ? share : wageMinor;
}

/** نصيب المدة من الأجر اليومي، بالهللة الكاملة. */
export const wageForMinor = (wageMinor: bigint, from: Date, to: Date): bigint =>
  to <= from ? 0n : (wageMinor * BigInt(to.getTime() - from.getTime())) / 86_400_000n;

/* ---------- الحضور ---------- */

/** التذكرة العادلة تزيد مع مستوى الملعب. */
export const fairTicketMinor = (level: number): bigint => BigInt(1_500 + 300 * (level - 1));

/** جمهور المباراة على ملعبك: على قد جمهورك وسعر تذكرتك وسعة ملعبك. */
export function matchCrowd(input: {
  readonly fans: number;
  readonly interest: number;
  readonly capacity: number;
  readonly ticketMinor: bigint;
  readonly level: number;
  readonly noise: number;
}): number {
  const fair = Number(fairTicketMinor(input.level)) / 100;
  const price = Number(input.ticketMinor) / 100;
  const pull = Math.min(1.25, (fair / price) ** 1.4);
  const wanted = input.fans * 0.9 * input.interest * pull * (0.85 + 0.3 * input.noise);
  return Math.max(0, Math.min(input.capacity, Math.round(wanted)));
}

export function fansAfter(fans: number, outcome: 'win' | 'draw' | 'loss', cap: number): number {
  const change =
    outcome === 'win'
      ? Math.max(12, Math.round(fans * 0.03))
      : outcome === 'draw'
        ? Math.round(fans * 0.003)
        : -Math.round(fans * 0.008);
  // فوق سقف الدرجة ما يزيد، لكن ما ينقص جمهورك بسبب السقف.
  return Math.max(50, change > 0 ? Math.max(fans, Math.min(cap, fans + change)) : fans + change);
}

/* ---------- القوة ---------- */

export interface Member {
  readonly position: string;
  readonly skill: number;
  readonly fitness: number;
  readonly morale: number;
}
/** بديل ناشئ يسد الخانة الفاضية، فالمباراة تنلعب دايم. */
export const YOUTH_SKILL = 26;

/** قوة اللاعب بمركز بعينه اليوم. */
export const effectiveSkill = (member: Member, position: string): number =>
  member.skill *
  (0.8 + 0.2 * (member.fitness / 100)) *
  (0.92 + 0.16 * (member.morale / 100)) *
  (member.position === position ? 1 : 0.82);

export interface Power {
  readonly attack: number;
  readonly defence: number;
}
export function teamPower(input: {
  readonly discipline: Discipline;
  readonly formation: string;
  /** قوة كل خانة بترتيب التشكيلة. */
  readonly ratings: readonly number[];
  readonly style: TeamStyle;
  readonly coach: number | null;
  readonly home: boolean;
}): Power {
  const { positions } = DISCIPLINES[input.discipline];
  const weigh = (slots: readonly string[], rating: (index: number) => number) =>
    slots.reduce(
      (sum, position, index) => {
        const def = positions[position];
        if (def === undefined) return sum;
        return {
          attack: sum.attack + def.attack * rating(index),
          defence: sum.defence + def.defence * rating(index),
        };
      },
      { attack: 0, defence: 0 },
    );
  const base = weigh(formationSlots(input.discipline, defaultFormation(input.discipline)), () => 1);
  const total = weigh(
    formationSlots(input.discipline, input.formation),
    (index) => input.ratings[index] ?? YOUTH_SKILL,
  );
  const coach = input.coach === null ? 0.97 : 1 + ((input.coach - 40) / 100) * 0.12;
  const all = coach * (input.home ? 1.04 : 1);
  const [push, guard] =
    input.style === 'attack' ? [1.07, 0.94] : input.style === 'defend' ? [0.93, 1.07] : [1, 1];
  return {
    attack: (total.attack / base.attack) * all * push,
    defence: (total.defence / base.defence) * all * guard,
  };
}

/* ---------- المباراة ---------- */

export type MatchEventKind = 'start' | 'goal' | 'chance' | 'save' | 'card' | 'map' | 'play' | 'end';
export interface MatchEvent {
  /** ثانية من البداية. تنعرض إذا جا وقتها بس. */
  readonly at: number;
  readonly kind: MatchEventKind;
  readonly side: 'home' | 'away' | null;
  /** الدقيقة أو رقم الخريطة. */
  readonly mark: string;
  readonly text: string;
  readonly personId: string | null;
  /** النتيجة بعد هذا الحدث. */
  readonly score: readonly [number, number];
}
export interface MatchTeam {
  readonly name: string;
  readonly power: Power;
  readonly members: readonly {
    readonly id: string | null;
    readonly name: string;
    readonly position: string;
  }[];
}
export interface MatchResult {
  readonly home: number;
  readonly away: number;
  /** نتائج الخرائط في الألعاب الإلكترونية. */
  readonly detail: string;
  readonly events: readonly MatchEvent[];
  readonly scorers: readonly string[];
}

const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/** أهداف متوقعة من هجوم مقابل دفاع. */
export const expectedGoals = (attack: number, defence: number): number =>
  between(1.35 * (attack / defence) ** 2.2, 0.12, 6);
/** احتمال كسب خريطة وحدة. */
export function mapChance(own: Power, other: Power): number {
  const ratio = (own.attack * own.defence) / (other.attack * other.defence);
  const pull = ratio ** 2.2;
  return between(pull / (1 + pull), 0.03, 0.97);
}

function poisson(mean: number, unit: number): number {
  let term = Math.exp(-mean);
  let total = term;
  let count = 0;
  while (unit > total && count < 15) {
    count += 1;
    term *= mean / count;
    total += term;
  }
  return count;
}
const pick = <T>(list: readonly T[], unit: number): T | undefined =>
  list[Math.min(list.length - 1, Math.floor(unit * list.length))];

const GOALS = [
  (name: string) => `هدف! ${name} يحطها بالزاوية`,
  (name: string) => `هدف! ${name} ما رحم الحارس`,
  (name: string) => `هدف! راسية من ${name}`,
  (name: string) => `هدف! ${name} يخلصها من لمسة وحدة`,
] as const;
const CHANCES = [
  (name: string) => `${name} يسدد وتطلع جنب القائم`,
  (name: string) => `فرصة لـ${name} والدفاع يبعدها`,
  (name: string) => `${name} ينفرد لكنه يتأخر`,
] as const;
const PLAYS = [
  (name: string) => `${name} يخلص على اثنين ورا بعض`,
  (name: string) => `حركة ذكية من ${name} تقلب الجولة`,
  (name: string) => `${name} يمسك الموقع لحاله`,
  (name: string) => `توقيت ممتاز من ${name}`,
] as const;

/** مباراة كاملة من بذرتها: نفس البذرة ونفس التشكيلتين تعطي نفس النتيجة ونفس الأحداث. */
export function playMatch(
  discipline: Discipline,
  seed: string,
  home: MatchTeam,
  away: MatchTeam,
): MatchResult {
  const roll = (key: string) => unitOf(`match:${seed}:${key}`);
  const { positions } = DISCIPLINES[discipline];
  const sides = { home, away } as const;
  /** من يبان في الحدث: على قد وزن مركزه بالهجوم. */
  const star = (side: 'home' | 'away', key: string) => {
    const members = sides[side].members;
    const weights = members.map((member) => positions[member.position]?.attack ?? 0);
    let left = roll(key) * weights.reduce((sum, weight) => sum + weight, 0);
    for (const [index, member] of members.entries()) {
      left -= weights[index] ?? 0;
      if (left <= 0) return member;
    }
    return members.at(-1) ?? { id: null, name: 'لاعب', position: '' };
  };
  return discipline === 'football'
    ? footballMatch(roll, star, home, away)
    : seriesMatch(discipline, roll, star, home, away);
}

type Star = (side: 'home' | 'away', key: string) => { id: string | null; name: string };

function footballMatch(
  roll: (key: string) => number,
  star: Star,
  home: MatchTeam,
  away: MatchTeam,
): MatchResult {
  const goals = {
    home: poisson(expectedGoals(home.power.attack, away.power.defence), roll('goals:home')),
    away: poisson(expectedGoals(away.power.attack, home.power.defence), roll('goals:away')),
  };
  const moments = (['home', 'away'] as const).flatMap((side) => [
    ...Array.from({ length: goals[side] }, (_, index) => ({
      side,
      kind: 'goal' as const,
      minute: 2 + Math.floor(roll(`${side}:goal:${index}`) * 88),
      key: `${side}:goal:${index}`,
    })),
    ...Array.from({ length: 2 + Math.floor(roll(`${side}:chances`) * 4) }, (_, index) => ({
      side,
      kind: 'chance' as const,
      minute: 1 + Math.floor(roll(`${side}:chance:${index}`) * 89),
      key: `${side}:chance:${index}`,
    })),
  ]);
  moments.sort((a, b) => a.minute - b.minute || (a.key < b.key ? -1 : 1));
  const score: [number, number] = [0, 0];
  const scorers: string[] = [];
  const events: MatchEvent[] = [
    {
      at: 0,
      kind: 'start',
      side: null,
      mark: '1',
      text: 'انطلقت المباراة',
      personId: null,
      score: [0, 0],
    },
  ];
  for (const { side, kind, minute, key } of moments) {
    const who = star(side, `${key}:who`);
    if (kind === 'goal') {
      score[side === 'home' ? 0 : 1] += 1;
      if (who.id !== null) scorers.push(who.id);
    }
    const line = pick<(name: string) => string>(
      kind === 'goal' ? GOALS : CHANCES,
      roll(`${key}:text`),
    );
    events.push({
      at: minute * 6,
      kind,
      side,
      mark: minute.toString(),
      text: line?.(who.name) ?? who.name,
      personId: who.id,
      score: [score[0], score[1]],
    });
  }
  events.push({
    at: MATCH_SECONDS,
    kind: 'end',
    side: null,
    mark: '90',
    text: 'صافرة النهاية',
    personId: null,
    score: [score[0], score[1]],
  });
  return { home: goals.home, away: goals.away, detail: '', events, scorers };
}

function seriesMatch(
  discipline: Exclude<Discipline, 'football'>,
  roll: (key: string) => number,
  star: Star,
  home: MatchTeam,
  away: MatchTeam,
): MatchResult {
  const chance = mapChance(home.power, away.power);
  const score: [number, number] = [0, 0];
  const maps: string[] = [];
  const scorers: string[] = [];
  const events: MatchEvent[] = [
    {
      at: 0,
      kind: 'start',
      side: null,
      mark: '1',
      text: 'بدت الخريطة الأولى',
      personId: null,
      score: [0, 0],
    },
  ];
  for (let map = 0; map < 3 && score[0] < 2 && score[1] < 2; map += 1) {
    const side = roll(`map:${map}`) < chance ? 'home' : 'away';
    for (let play = 0; play < 3; play += 1) {
      const by = roll(`map:${map}:play:${play}:side`) < chance ? 'home' : 'away';
      const who = star(by, `map:${map}:play:${play}`);
      events.push({
        at: map * 180 + 30 + play * 42,
        kind: 'play',
        side: by,
        mark: (map + 1).toString(),
        text:
          pick<(name: string) => string>(PLAYS, roll(`map:${map}:play:${play}:text`))?.(who.name) ??
          who.name,
        personId: who.id,
        score: [score[0], score[1]],
      });
    }
    score[side === 'home' ? 0 : 1] += 1;
    const best = star(side, `map:${map}:best`);
    if (best.id !== null) scorers.push(best.id);
    const [top, low] =
      discipline === 'strike'
        ? [13, 3 + Math.floor(roll(`map:${map}:low`) * 9)]
        : discipline === 'arena'
          ? [
              21 + Math.floor(roll(`map:${map}:top`) * 14),
              6 + Math.floor(roll(`map:${map}:low`) * 14),
            ]
          : [2 + Math.floor(roll(`map:${map}:top`) * 3), Math.floor(roll(`map:${map}:low`) * 2)];
    const line = side === 'home' ? `${top}-${low}` : `${low}-${top}`;
    maps.push(line);
    events.push({
      at: (map + 1) * 180,
      kind: 'map',
      side,
      mark: (map + 1).toString(),
      text: `الخريطة ${map + 1} لـ${side === 'home' ? home.name : away.name}، والأفضل ${best.name}`,
      personId: best.id,
      score: [score[0], score[1]],
    });
  }
  const last = events.at(-1)?.at ?? MATCH_SECONDS;
  events.push({
    at: last,
    kind: 'end',
    side: null,
    mark: maps.length.toString(),
    text: 'انتهت المواجهة',
    personId: null,
    score: [score[0], score[1]],
  });
  return { home: score[0], away: score[1], detail: maps.join('، '), events, scorers };
}

/** نقاط الفريق من نتيجته: 3 للفوز، والفوز 2-1 بالألعاب الإلكترونية نقطتين والخسران نقطة. */
export function pointsFor(discipline: Discipline, own: number, other: number): number {
  if (discipline === 'football') return own > other ? 3 : own === other ? 1 : 0;
  if (own > other) return other === 0 ? 3 : 2;
  return own === 0 ? 0 : 1;
}

/* ---------- البطولة ---------- */

/** جدول دوري من دور واحد: كل فريقين مرة، ولكل فريق مباراة بالجولة، والأرض تتبادل. */
export function roundRobin(teams: number): { round: number; home: number; away: number }[] {
  if (teams < 2 || teams % 2 !== 0) throw new RangeError('round robin needs an even field');
  const matches: { round: number; home: number; away: number }[] = [];
  const ring = Array.from({ length: teams - 1 }, (_, index) => index + 1);
  for (let round = 0; round < teams - 1; round += 1) {
    const order = [0, ...ring.slice(round), ...ring.slice(0, round)];
    for (let index = 0; index < teams / 2; index += 1) {
      const [a, b] = [order[index] ?? 0, order[teams - 1 - index] ?? 0];
      const swap = index === 0 ? round % 2 === 1 : index % 2 === 1;
      matches.push(swap ? { round, home: b, away: a } : { round, home: a, away: b });
    }
  }
  return matches;
}

export interface Standing {
  readonly team: string;
  readonly played: number;
  readonly won: number;
  readonly drawn: number;
  readonly lost: number;
  readonly scored: number;
  readonly against: number;
  readonly points: number;
}
/** الترتيب من النتائج نفسها كل مرة، فما فيه عداد ينحسب مرتين. */
export function standings(
  discipline: Discipline,
  teams: readonly string[],
  results: readonly { home: string; away: string; homeScore: number; awayScore: number }[],
): Standing[] {
  const table = new Map(
    teams.map((team) => [
      team,
      { team, played: 0, won: 0, drawn: 0, lost: 0, scored: 0, against: 0, points: 0 },
    ]),
  );
  const add = (team: string, own: number, other: number) => {
    const row = table.get(team);
    if (row === undefined) return;
    row.played += 1;
    row.scored += own;
    row.against += other;
    row.points += pointsFor(discipline, own, other);
    if (own > other) row.won += 1;
    else if (own === other) row.drawn += 1;
    else row.lost += 1;
  };
  for (const match of results) {
    add(match.home, match.homeScore, match.awayScore);
    add(match.away, match.awayScore, match.homeScore);
  }
  const order = new Map(teams.map((team, index) => [team, index]));
  return [...table.values()].sort(
    (a, b) =>
      b.points - a.points ||
      b.scored - b.against - (a.scored - a.against) ||
      b.scored - a.scored ||
      (order.get(a.team) ?? 0) - (order.get(b.team) ?? 0),
  );
}

/** موسم الدوري أسبوع: القرعة السبت الظهر، وجولة كل يوم لين الجمعة. */
export function seasonAt(now: Date): { key: string; drawAt: Date; nextAt: Date } {
  const today = civilAt(now, RIYADH);
  const noon = instantOf({ ...today, hour: 12, minute: 0, second: 0 }, RIYADH);
  const weekday = new Date(Date.UTC(today.year, today.month - 1, today.day)).getUTCDay();
  const saturday = new Date(noon.getTime() - ((weekday + 1) % 7) * 86_400_000);
  const drawAt = saturday > now ? new Date(saturday.getTime() - WEEK_MS) : saturday;
  return {
    key: civilDateKey(drawAt, RIYADH),
    drawAt,
    nextAt: new Date(drawAt.getTime() + WEEK_MS),
  };
}
/** وقت جولة الدوري لكل لعبة. */
export function roundAt(drawAt: Date, discipline: Discipline, round: number): Date {
  const [hour = 20, minute = 0] = DISCIPLINES[discipline].kickoff.split(':').map(Number);
  const first = instantOf({ ...civilAt(drawAt, RIYADH), hour, minute, second: 0 }, RIYADH);
  return new Date(first.getTime() + round * 86_400_000);
}
/** أقل عدد لاعبين يدخل فيه الفريق الدوري، والباقي يسدّه الناشئين. */
export const leagueNeeds = (discipline: Discipline): number =>
  Math.ceil(DISCIPLINES[discipline].starters * 0.6);

/** تغير التصنيف الدولي بعد مباراة (نظام إيلو). */
export function ratingChange(
  home: number,
  away: number,
  homeScore: number,
  awayScore: number,
): number {
  const expected = 1 / (1 + 10 ** ((away - home) / 400));
  const actual = homeScore > awayScore ? 1 : homeScore === awayScore ? 0.5 : 0;
  return Math.round(24 * (actual - expected));
}
export const ratingOfStrength = (strength: number): number => 1_000 + (strength - 43) * 18;

export function nextTier(tier: TeamTier, place: number, teams: number): TeamTier {
  if (place <= 2) return tier === 'local' ? 'regional' : 'world';
  if (place > teams - 2) return tier === 'world' ? 'regional' : 'local';
  return tier;
}

/* ---------- التدريب ---------- */

const GROWTH: Readonly<Record<TrainingPlan, number>> = { light: 0.04, balanced: 0.1, hard: 0.16 };
const TIRING: Readonly<Record<TrainingPlan, number>> = { light: -4, balanced: 3, hard: 8 };
export const TRAINING_PLANS: Readonly<Record<TrainingPlan, { name: string; about: string }>> = {
  light: { name: 'خفيف', about: 'يرجع اللياقة ويطور شوي. يناسب أسبوع المباريات' },
  balanced: { name: 'متوازن', about: 'تطور ثابت بتعب بسيط' },
  hard: { name: 'قوي', about: 'تطور أسرع، بس ينزل اللياقة ويزيد الإصابات' },
};

/** أثر يوم تدريب. القيم من 0 إلى 100. */
export function trainingDay(input: {
  readonly plan: TrainingPlan;
  readonly skill: number;
  readonly potential: number;
  readonly age: number;
  readonly fitness: number;
  readonly coach: number | null;
  readonly physio: number | null;
  readonly growth: number;
}): { skill: number; fitness: number } {
  const room = between((input.potential - input.skill) / 15, 0, 1.2);
  const age = input.age <= 21 ? 1.4 : input.age <= 26 ? 1 : input.age <= 30 ? 0.6 : 0.2;
  const coach = 0.6 + (input.coach ?? 0) / 100;
  const decline = input.age > 32 ? 0.05 : 0;
  return {
    skill: GROWTH[input.plan] * room * age * coach * input.growth - decline,
    fitness: 10 + (input.physio ?? 0) / 20 - TIRING[input.plan],
  };
}
export const MATCH_TIRING = 16;
export const injuryChance = (fitness: number): number => (fitness < 50 ? 0.035 : 0.012);
/** تمرين اللاعب الحقيقي لنفسه، مرة باليوم. */
export const selfTraining = (skill: number, potential: number): number =>
  0.4 * between((potential - skill) / 30, 0.05, 1);

/* ---------- الناس ---------- */

const FIRST = [
  'سلطان',
  'فيصل',
  'تركي',
  'نايف',
  'بندر',
  'مشعل',
  'راكان',
  'زياد',
  'هتان',
  'ريان',
  'عزام',
  'يزن',
  'مهند',
  'وسام',
  'أنس',
  'باسل',
  'لوكا',
  'ماتيو',
  'دييغو',
  'كوفي',
  'أمادو',
  'إيفان',
  'ساندرو',
  'ميلان',
  'أوسكار',
  'تياغو',
] as const;
const LAST = [
  'الهضبة',
  'الوادي',
  'النفود',
  'الغدير',
  'المرقاب',
  'الصمّان',
  'العارض',
  'الواحة',
  'الرابية',
  'الخزامى',
  'الشعيب',
  'السدرة',
  'الطلحة',
  'الجال',
  'الريضان',
  'المرسى',
  'الدانة',
  'الحزم',
] as const;
const TAGS = [
  'ظل',
  'نيزك',
  'رعد',
  'سراب',
  'شاهين',
  'لهب',
  'عاصف',
  'صدى',
  'وميض',
  'ليث',
  'برق',
  'زلزال',
  'مدار',
  'شهاب',
  'غيمة',
  'ضباب',
  'نورس',
  'فلك',
] as const;

export interface NewPerson {
  readonly role: ClubRole;
  readonly discipline: Discipline | null;
  readonly position: string | null;
  readonly name: string;
  readonly age: number;
  readonly skill: number;
  readonly potential: number;
}

/** شخص جديد بالسوق. أغلبهم مستوى بسيط، والنجوم قليل. */
export function newPerson(seed: string, role: ClubRole, discipline: Discipline | null): NewPerson {
  const roll = (key: string) => unitOf(`person:${seed}:${key}`);
  const luck = roll('tier');
  const [low, high] =
    luck < 0.58 ? [30, 45] : luck < 0.86 ? [45, 60] : luck < 0.975 ? [60, 74] : [74, 86];
  const skill = low + (high - low) * roll('skill');
  const player = role === 'player';
  const age = player ? 17 + Math.floor(roll('age') * 17) : 34 + Math.floor(roll('age') * 25);
  const room = player ? Math.max(0, (30 - age) * 1.6 * roll('room')) + 2 : 0;
  const def = discipline === null ? null : DISCIPLINES[discipline];
  // كل مركز يطلع بقد حاجته في التشكيلة.
  const slots = discipline === null ? [] : formationSlots(discipline, defaultFormation(discipline));
  const name =
    player && def?.esport === true
      ? `${pick(TAGS, roll('tag')) ?? 'ظل'} ${10 + Math.floor(roll('no') * 89)}`
      : `${pick(FIRST, roll('first')) ?? 'سلطان'} ${pick(LAST, roll('last')) ?? 'الوادي'}`;
  return {
    role,
    discipline: role === 'physio' || role === 'scout' ? null : discipline,
    position: player ? (pick(slots, roll('position')) ?? null) : null,
    name,
    age,
    skill: Math.round(skill * 100) / 100,
    potential: Math.min(97, Math.round((skill + room) * 100) / 100),
  };
}

/** وش يشوف النادي من سقف اللاعب: نطاق يضيق مع الكشاف. */
export function potentialRange(potential: number, scout: number | null): readonly [number, number] {
  const spread = scout === null ? 10 : Math.max(1, Math.round(9 - scout / 11));
  const mid = Math.round(potential / 2) * 2;
  return [Math.max(0, mid - spread), Math.min(99, mid + spread)];
}

/* ---------- فرق النظام ---------- */

export interface RivalDef {
  readonly name: string;
  readonly crest: string;
  readonly colour: string;
  readonly cityId: string;
}
const rival = (name: string, crest: string, colour: string, cityId: string): RivalDef => ({
  name,
  crest,
  colour,
  cityId,
});
/** أندية خيالية تكمل البطولات إلى أن تمتلي بأندية اللاعبين. */
export const RIVALS: Readonly<Record<TeamTier, readonly RivalDef[]>> = {
  local: [
    rival('نادي الهضاب', 'mountain', '#8A5A2B', 'riyadh'),
    rival('شباب العارض', 'bolt', '#B5485F', 'riyadh'),
    rival('نجوم الغدير', 'star', '#3B78C2', 'jeddah'),
    rival('نادي الموج', 'wave', '#1F7A8C', 'jeddah'),
    rival('أسود النفود', 'shield', '#A0522D', 'dammam'),
    rival('نادي الشراع', 'sail', '#4B6A88', 'dammam'),
    rival('رفاق الواحة', 'palm', '#5E9A2E', 'riyadh'),
    rival('نادي البيرق', 'flag', '#7A5CC0', 'jeddah'),
  ],
  regional: [
    rival('نادي اللؤلؤ', 'gem', '#5F7FA3', 'dubai'),
    rival('صقور الخليج', 'falcon', '#8C6A1E', 'dubai'),
    rival('نادي المرسى', 'sail', '#2F6F8F', 'dammam'),
    rival('أبراج الساحل', 'tower', '#596A72', 'dubai'),
    rival('نادي الدانة', 'wave', '#287D7D', 'dammam'),
    rival('فرسان الشمال', 'shield', '#8E3B46', 'riyadh'),
    rival('نادي السدرة', 'palm', '#3F7D3B', 'jeddah'),
    rival('نجوم المدار', 'star', '#5B4B9A', 'dubai'),
  ],
  world: [
    rival('نورث هارلو', 'tower', '#2B4C7E', 'london'),
    rival('ريفرتون يونايتد', 'wave', '#9A3B3B', 'london'),
    rival('أتلتيك مارفيك', 'mountain', '#7B5E2A', 'london'),
    rival('كوستانو', 'sail', '#26736B', 'dubai'),
    rival('ساندور سيتي', 'shield', '#4F4F7A', 'london'),
    rival('بورت أكيلو', 'gem', '#8A4F7D', 'dubai'),
    rival('نادي القمم', 'falcon', '#8C6A1E', 'riyadh'),
    rival('أورورا سبورت', 'star', '#4A7A9C', 'london'),
  ],
};
export const CRESTS = [
  'falcon',
  'palm',
  'mountain',
  'star',
  'wave',
  'shield',
  'bolt',
  'tower',
  'gem',
  'sail',
  'flag',
  'crown',
] as const;

/* ---------- الرعاة ---------- */

const SPONSORS = [
  'قهوة السحاب',
  'مياه الواحة',
  'اتصالات أفق',
  'طاقة المدار',
  'عطور العارض',
  'مجموعة السدرة',
  'تمور البيادر',
  'نظارات مدى',
  'أثاث الديوان',
  'مخابز الفجر',
] as const;
export interface SponsorOffer {
  readonly key: string;
  readonly name: string;
  readonly dailyMinor: bigint;
  readonly winMinor: bigint;
  readonly days: number;
}
/** ثلاث عروض رعاية كل أسبوع على قد جمهور النادي. */
export function sponsorOffers(clubId: string, week: string, fans: number): SponsorOffer[] {
  return [0, 1, 2].map((index) => {
    const roll = (key: string) => unitOf(`sponsor:${clubId}:${week}:${index}:${key}`);
    const start = Math.floor(unitOf(`sponsor:${clubId}:${week}:start`) * SPONSORS.length);
    const base = 120 + fans * 0.8;
    // العرض الأول ثابت أعلى، والثالث أقل ثابت لكن مكافأة الفوز أكبر.
    const [daily, win] = [
      [1.15, 0.4],
      [1, 1],
      [0.75, 2.2],
    ][index] as [number, number];
    const noise = 0.9 + 0.2 * roll('daily');
    return {
      key: `${week}:${index}`,
      name: SPONSORS[(start + index * 3) % SPONSORS.length] ?? SPONSORS[0],
      dailyMinor: step(base * daily * noise, 10),
      winMinor: step(base * win * noise, 10),
      days: [7, 14, 21][index] ?? 14,
    };
  });
}
