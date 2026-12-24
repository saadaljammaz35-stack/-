/**
 * فعالية التاسعة (القسم 25). الجوائز ومواعيدها اليومية معتمدة، والأيام الأطول والمدد إعدادات معلنة.
 *
 * «صفقة الليلة»: كل اللاعبين يشوفون نفس العروض بنفس اللحظة وبنفس الميزانية المؤقتة. الجولات تمشي
 * على ساعة الخادم، فالمتأخر يفوته ما فات، والمنقطع يرجع للجولة الجارية وقراراته السابقة محفوظة.
 */
import { GOODS, type GoodDef } from './goods.ts';
import { basisPoints } from './money.ts';
import { unitOf } from './noise.ts';
import { civilAt, nextDailyOccurrence, RIYADH } from './time.ts';

export const CONTEST_CYCLES = ['daily', 'weekly', 'monthly', 'yearly'] as const;
export type ContestCycle = (typeof CONTEST_CYCLES)[number];
export const CONTEST_NAMES: Readonly<Record<ContestCycle, string>> = {
  daily: 'صفقة الليلة',
  weekly: 'صفقة الأسبوع',
  monthly: 'صفقة الشهر',
  yearly: 'صفقة السنة',
};

export interface ContestPrize {
  readonly poolMinor: string;
  readonly slots: number;
  readonly firstMinor: string;
}
/** المجموع وعدد الفائزين وحصة الأول كما في القسم 25، وحصة الأول داخلة في المجموع. */
export const CONTEST_PRIZES: Readonly<Record<ContestCycle, ContestPrize>> = {
  daily: { poolMinor: '2000000000', slots: 100, firstMinor: '500000000' },
  weekly: { poolMinor: '5000000000', slots: 500, firstMinor: '1000000000' },
  monthly: { poolMinor: '50000000000', slots: 1_000, firstMinor: '10000000000' },
  yearly: { poolMinor: '2500000000000', slots: 10_000, firstMinor: '500000000000' },
};

export interface ContestPlan {
  /** وقت البداية بتوقيت الرياض. */
  readonly time: string;
  /** يوم الأسبوع (0 الأحد)، أو يوم الشهر، أو شهر ويوم. بدونها كل يوم. */
  readonly weekday?: number;
  readonly monthDay?: number;
  readonly month?: number;
  readonly rounds: number;
  readonly offers: number;
  readonly answerSeconds: number;
  readonly pauseSeconds: number;
  readonly budgetMinor: string;
  /** كم ساعة قبل البداية يفتح التسجيل. */
  readonly registerHours: number;
}

export interface ContestPolicy {
  readonly plans: Readonly<Record<ContestCycle, ContestPlan>>;
  readonly practice: Pick<
    ContestPlan,
    'rounds' | 'offers' | 'answerSeconds' | 'pauseSeconds' | 'budgetMinor'
  >;
  /** جواب أسرع من هذا ينحسب به، فما تفوز نقرة آلية بكسر ثانية. */
  readonly fastestSeconds: number;
  /** التسجيل يبقى مفتوح لين تقفل هذي الجولة، واللي فات بصفر. */
  readonly lateRounds: number;
  readonly remindMinutes: number;
  readonly appealHours: number;
}

const BASE = { answerSeconds: 40, pauseSeconds: 8, budgetMinor: '1000000' } as const;
export const CONTEST_POLICY: ContestPolicy = {
  plans: {
    daily: { ...BASE, time: '21:00', rounds: 8, offers: 4, registerHours: 21 },
    weekly: { ...BASE, time: '21:15', weekday: 4, rounds: 10, offers: 5, registerHours: 72 },
    monthly: { ...BASE, time: '21:30', monthDay: 1, rounds: 12, offers: 5, registerHours: 168 },
    yearly: {
      ...BASE,
      time: '21:45',
      month: 9,
      monthDay: 23,
      rounds: 15,
      offers: 6,
      registerHours: 720,
    },
  },
  practice: { rounds: 4, offers: 3, answerSeconds: 45, pauseSeconds: 4, budgetMinor: '1000000' },
  fastestSeconds: 3,
  lateRounds: 2,
  remindMinutes: 10,
  appealHours: 24,
};

/** بداية الفعالية التالية بعد لحظة. */
export function nextContestAt(plan: ContestPlan, after: Date): Date {
  let at = nextDailyOccurrence(after, plan.time, RIYADH);
  for (let day = 0; day < 370; day += 1) {
    const civil = civilAt(at, RIYADH);
    const weekday = new Date(Date.UTC(civil.year, civil.month - 1, civil.day)).getUTCDay();
    if (
      (plan.weekday === undefined || plan.weekday === weekday) &&
      (plan.monthDay === undefined || plan.monthDay === civil.day) &&
      (plan.month === undefined || plan.month === civil.month)
    ) {
      return at;
    }
    at = nextDailyOccurrence(at, plan.time, RIYADH);
  }
  throw new RangeError('contest plan never happens');
}

type Pace = Pick<ContestPlan, 'rounds' | 'answerSeconds' | 'pauseSeconds'>;
/** بداية جولة ونهايتها. ثابتة للجميع من بداية الفعالية. */
export function contestRoundTimes(
  startsAt: Date,
  pace: Pace,
  round: number,
): { opensAt: Date; closesAt: Date } {
  const opens = startsAt.getTime() + round * (pace.answerSeconds + pace.pauseSeconds) * 1_000;
  return { opensAt: new Date(opens), closesAt: new Date(opens + pace.answerSeconds * 1_000) };
}
export const contestEndsAt = (startsAt: Date, pace: Pace): Date =>
  contestRoundTimes(startsAt, pace, pace.rounds - 1).closesAt;
/** الجولة الجارية أو اللي بعد الاستراحة، أو null قبل البداية وبعد النهاية. */
export function contestRoundAt(startsAt: Date, pace: Pace, now: Date): number | null {
  const passed = now.getTime() - startsAt.getTime();
  if (passed < 0) return null;
  const round = Math.floor(passed / ((pace.answerSeconds + pace.pauseSeconds) * 1_000));
  return round < pace.rounds ? round : null;
}

export interface Deal {
  readonly id: string;
  readonly goodId: string;
  readonly name: string;
  readonly units: number;
  readonly buyMinor: bigint;
  readonly shipMinor: bigint;
  /** بيع الكمية كاملة قبل خصم التالف. */
  readonly saleMinor: bigint;
  readonly spoilBps: number;
}

export const dealLoss = (deal: Pick<Deal, 'saleMinor' | 'spoilBps'>): bigint =>
  basisPoints(deal.saleMinor, BigInt(deal.spoilBps));
/** الصافي: البيع ناقص التالف والشراء والشحن. */
export const dealNet = (
  deal: Pick<Deal, 'saleMinor' | 'spoilBps' | 'buyMinor' | 'shipMinor'>,
): bigint => deal.saleMinor - dealLoss(deal) - deal.buyMinor - deal.shipMinor;

/** مثال القسم 25 للشرح: الثانية أعلى بصافي 240 مقابل 150 مع أن سعر بيعها أقل. */
export const DEAL_EXAMPLE: readonly [Deal, Deal] = [
  {
    id: 'a',
    goodId: 'coffee',
    name: 'العرض الأول',
    units: 1,
    buyMinor: 90_000n,
    shipMinor: 15_000n,
    saleMinor: 120_000n,
    spoilBps: 0,
  },
  {
    id: 'b',
    goodId: 'dates',
    name: 'العرض الثاني',
    units: 1,
    buyMinor: 80_000n,
    shipMinor: 6_000n,
    saleMinor: 110_000n,
    spoilBps: 0,
  },
];

const SPOILS = [0, 0, 200, 300, 500, 800, 1_000] as const;
const LETTERS = ['a', 'b', 'c', 'd', 'e', 'f'] as const;
const TRADED: readonly GoodDef[] = GOODS.filter((good) => good.wholesale >= 5);
/** لأقرب خطوة بالريال. */
const step = (minor: number, riyals: number): bigint =>
  BigInt(Math.round(minor / (riyals * 100))) * BigInt(riyals * 100);

/**
 * عروض جولة. كلها ضمن الميزانية، وصافيها مختلف، والفرق بينها يصغر كل ما تقدمت الجولات.
 * أعلى سعر بيع وأرخص شراء ما يكفون وحدهم: الشحن والتلف يقلبون الترتيب.
 */
export function contestDeals(
  seed: string,
  round: number,
  { offers, budgetMinor }: { offers: number; budgetMinor: bigint },
): Deal[] {
  const roll = (key: string) => unitOf(`contest:${seed}:${round}:${key}`);
  const budget = Number(budgetMinor);
  const goods = TRADED.map((good) => ({ good, order: roll(`good:${good.id}`) }))
    .sort((a, b) => a.order - b.order)
    .slice(0, offers)
    .map(({ good }) => good);
  // مراكز الصافي مخلوطة، فموضع العرض ما يدل على شي.
  const places = goods.map((_, index) => index).sort((a, b) => roll(`p:${a}`) - roll(`p:${b}`));
  const best = budget * (0.11 + 0.09 * roll('best'));
  const gap = budget * Math.max(0.008, 0.045 - 0.004 * round);
  const nets = new Set<bigint>();
  return goods.map((good, index) => {
    const at = (key: string) => roll(`${index}:${key}`);
    const spoilBps = SPOILS[Math.floor(at('spoil') * SPOILS.length)] ?? 0;
    const spend = budget * (0.5 + 0.36 * at('buy'));
    const units = Math.max(2, Math.round(spend / (good.wholesale * 100)));
    const buyMinor = step(spend, 10);
    const shipMinor = step(spend * (0.02 + 0.11 * at('ship')), 5);
    const target = best - gap * (places.indexOf(index) + 0.35 * at('near'));
    const kept = 1 - spoilBps / 10_000;
    let saleMinor = step((target + Number(buyMinor + shipMinor)) / kept, 10);
    const deal = { id: LETTERS[index] ?? 'z', goodId: good.id, name: good.name, units };
    // عرضان بنفس الصافي يعني جوابين صح، فنفرّق بينهما بعشرة ريال.
    while (nets.has(dealNet({ buyMinor, shipMinor, saleMinor, spoilBps }))) saleMinor += 1_000n;
    nets.add(dealNet({ buyMinor, shipMinor, saleMinor, spoilBps }));
    return { ...deal, buyMinor, shipMinor, saleMinor, spoilBps };
  });
}

export const bestDeal = (deals: readonly Deal[]): Deal => {
  const [first, ...rest] = deals;
  if (first === undefined) throw new RangeError('a round needs deals');
  return rest.reduce((best, deal) => (dealNet(deal) > dealNet(best) ? deal : best), first);
};

export interface ContestAnswer {
  readonly round: number;
  readonly offerId: string;
  /** من فتح الجولة إلى وصول الجواب للخادم. */
  readonly tookMs: number;
}
export interface ContestScore {
  readonly netMinor: bigint;
  /** مجموع وقت الإجابات. الجولة الفائتة بوقتها كامل. */
  readonly tookMs: number;
  readonly right: number;
  readonly answered: number;
}

export function contestScore(
  seed: string,
  plan: Pick<ContestPlan, 'rounds' | 'offers' | 'answerSeconds' | 'budgetMinor'>,
  answers: readonly ContestAnswer[],
  fastestSeconds: number,
): ContestScore {
  const score = { netMinor: 0n, tookMs: 0, right: 0, answered: 0 };
  for (let round = 0; round < plan.rounds; round += 1) {
    const answer = answers.find((item) => item.round === round);
    if (answer === undefined) {
      score.tookMs += plan.answerSeconds * 1_000;
      continue;
    }
    const deals = contestDeals(seed, round, {
      offers: plan.offers,
      budgetMinor: BigInt(plan.budgetMinor),
    });
    const deal = deals.find(({ id }) => id === answer.offerId);
    if (deal === undefined) continue;
    score.answered += 1;
    score.netMinor += dealNet(deal);
    score.tookMs += Math.max(fastestSeconds * 1_000, answer.tookMs);
    if (deal === bestDeal(deals)) score.right += 1;
  }
  return score;
}

export const CONTEST_RULES: readonly string[] = [
  'كل اللاعبين يشوفون نفس العروض بنفس اللحظة وبنفس الميزانية المؤقتة',
  'اختر العرض الأعلى صافي: البيع ناقص الشراء والشحن والتالف. وانتبه، بعض العروض خسارة',
  'لكل جولة مهلة ثابتة وجواب واحد. الجولة اللي تفوتك بصفر',
  'التسجيل مفتوح لين تقفل الجولة الثانية',
  'الترتيب بمجموع الصافي، وعند التساوي الأسرع بمجموع وقت الإجابات، ثم الأسبق تسجيلاً',
  'لو انقطع اتصالك ترجع للجولة الجارية، وأجوبتك السابقة محفوظة',
  'الدخول مجاني، وما ينقص من رصيدك شي ولا يعطيك الاشتراك ولا الثروة أفضلية',
  'إذا قل المتأهلون عن المراكز تبقى جوائز المراكز الفاضية في صندوق الفعالية، وحصة كل مركز ما تتغير',
];

/** نقاط الفعاليات للصدارة: حسب المركز ووزن الدورة. */
export function contestPoints(place: number, cycle: ContestCycle): number {
  const weight = { daily: 1, weekly: 2, monthly: 4, yearly: 10 }[cycle];
  const points =
    place === 1
      ? 100
      : place === 2
        ? 80
        : place === 3
          ? 70
          : place <= 10
            ? 50
            : place <= 50
              ? 30
              : place <= 100
                ? 20
                : 5;
  return points * weight;
}
