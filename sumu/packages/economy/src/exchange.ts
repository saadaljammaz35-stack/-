/**
 * سوق الأسهم (القسم 21): الجلسات والقيمة العادلة وصانع السوق والرسوم وحدود الأوامر.
 *
 * القيمة العادلة مجموع هزّات مستقلة صغيرة ترجع بهدوء لمتوسطها، فلا اتجاه صاعد مضمون ولا موجة ناعمة
 * يمكن توقعها. بذرة كل سهم عشوائية لكل عالم ومحفوظة على الخادم فقط.
 */
import type { SectorId } from './business.ts';
import type { CurrencyCode } from './currencies.ts';
import { basisPoints } from './money.ts';
import { unitOf } from './noise.ts';
import { civilAt, civilDateKey, instantOf, nextDailyOccurrence } from './time.ts';

export const EXCHANGE_IDS = ['riyadh', 'dubai', 'london'] as const;
export type ExchangeId = (typeof EXCHANGE_IDS)[number];

export interface ExchangeDef {
  readonly id: ExchangeId;
  readonly name: string;
  readonly city: string;
  readonly currency: CurrencyCode;
  readonly timeZone: string;
  readonly index: string;
}

export const EXCHANGES: Readonly<Record<ExchangeId, ExchangeDef>> = {
  riyadh: {
    id: 'riyadh',
    name: 'سوق الرياض',
    city: 'الرياض',
    currency: 'SAR',
    timeZone: 'Asia/Riyadh',
    index: 'مؤشر سُمُوّ',
  },
  dubai: {
    id: 'dubai',
    name: 'سوق دبي',
    city: 'دبي',
    currency: 'AED',
    timeZone: 'Asia/Dubai',
    index: 'مؤشر المرسى',
  },
  london: {
    id: 'london',
    name: 'سوق لندن',
    city: 'لندن',
    currency: 'GBP',
    timeZone: 'Europe/London',
    index: 'مؤشر الضفة',
  },
};
export const isExchangeId = (value: string): value is ExchangeId => Object.hasOwn(EXCHANGES, value);
export const exchangeOfCurrency = (currency: CurrencyCode): ExchangeDef | undefined =>
  EXCHANGE_IDS.map((id) => EXCHANGES[id]).find((item) => item.currency === currency);

export interface ExchangePolicy {
  /** ساعات الجلسة اليومية بالتوقيت المحلي لكل سوق. الجلسة يومية بلا إجازة أسبوعية. */
  readonly sessions: Readonly<Record<ExchangeId, { opens: string; closes: string }>>;
  readonly brokerBps: number;
  readonly bankBps: number;
  /** أقصى حركة في اليوم عن إقفال أمس، وأول يوم تداول بعد الطرح. */
  readonly dailyLimitBps: number;
  readonly firstDayBps: number;
  /** سقف الانزلاق المعلن لأوامر السوق. */
  readonly slippageBps: number;
  readonly maxSlippageBps: number;
  readonly maxOpenOrders: number;
  readonly orderDays: readonly number[];
  /** أكبر أمر واحد من أسهم الشركة. */
  readonly maxOrderBps: number;
  /** ملكية تُعلن للسوق عند بلوغها. */
  readonly discloseBps: number;
  readonly maker: {
    readonly levels: number;
    readonly spreadBps: number;
    readonly stepBps: number;
    readonly maxPressureBps: number;
    /** أكبر حصة يشتريها النظام من شركة لاعبين مدرجة. */
    readonly maxPoolBps: number;
  };
  readonly dividendNoticeHours: number;
  readonly ipo: {
    readonly minEquityMinor: string;
    readonly minAgeDays: number;
    readonly minOfferBps: number;
    readonly maxOfferBps: number;
    readonly hours: number;
    /** أقل تغطية ينجح معها الطرح. */
    readonly minFillBps: number;
    readonly feeMinor: string;
    /** أكبر حصة من الطرح يشتريها مستثمرو النظام إذا كان السعر معقولاً. */
    readonly systemBps: number;
    readonly minShares: number;
    readonly minPriceBps: number;
    readonly maxPriceBps: number;
  };
}

export const EXCHANGE_POLICY: ExchangePolicy = {
  sessions: {
    riyadh: { opens: '10:00', closes: '23:00' },
    dubai: { opens: '10:00', closes: '22:00' },
    london: { opens: '08:00', closes: '20:00' },
  },
  brokerBps: 12,
  bankBps: 3,
  dailyLimitBps: 1_000,
  firstDayBps: 3_000,
  slippageBps: 200,
  maxSlippageBps: 1_000,
  maxOpenOrders: 40,
  orderDays: [1, 7, 30],
  maxOrderBps: 500,
  discloseBps: 500,
  maker: { levels: 5, spreadBps: 30, stepBps: 20, maxPressureBps: 900, maxPoolBps: 4_000 },
  dividendNoticeHours: 24,
  ipo: {
    minEquityMinor: '100000000',
    minAgeDays: 3,
    minOfferBps: 1_000,
    maxOfferBps: 4_900,
    hours: 48,
    minFillBps: 5_000,
    feeMinor: '1000000',
    systemBps: 4_000,
    minShares: 10,
    minPriceBps: 5_000,
    maxPriceBps: 20_000,
  },
};

/* ---------- الجلسات ---------- */

export interface Session {
  readonly open: boolean;
  readonly opensAt: Date;
  readonly closesAt: Date;
  /** يوم الجلسة الحالية، أو آخر جلسة إن كان السوق مقفلاً. */
  readonly dayKey: string;
}

function minutesOf(time: string): number {
  const [hour = 0, minute = 0] = time.split(':').map(Number);
  return hour * 60 + minute;
}

export function sessionOf(exchange: ExchangeId, policy: ExchangePolicy, now: Date): Session {
  const { timeZone } = EXCHANGES[exchange];
  const { opens, closes } = policy.sessions[exchange];
  const civil = civilAt(now, timeZone);
  const minute = civil.hour * 60 + civil.minute;
  const open = minute >= minutesOf(opens) && minute < minutesOf(closes);
  const today = (time: string) =>
    instantOf(
      { ...civil, hour: Math.floor(minutesOf(time) / 60), minute: minutesOf(time) % 60, second: 0 },
      timeZone,
    );
  // قبل الافتتاح نحن ما زلنا على إقفال جلسة أمس.
  const day =
    minute >= minutesOf(opens) ? now : new Date(today(opens).getTime() - 24 * 3_600_000 + 60_000);
  return {
    open,
    opensAt: open ? today(opens) : nextDailyOccurrence(now, opens, timeZone),
    closesAt: open ? today(closes) : nextDailyOccurrence(now, closes, timeZone),
    dayKey: civilDateKey(day, timeZone),
  };
}

/* ---------- الشركات المدرجة من البداية ---------- */

export interface ListedDef {
  readonly code: string;
  readonly exchange: ExchangeId;
  readonly name: string;
  readonly sector: SectorId;
  readonly bio: string;
  /** سعر الأساس بأصغر وحدة، وعدد الأسهم بالملايين. */
  readonly baseMinor: bigint;
  readonly millions: number;
  /** تذبذب السهم: 100 = عادي. */
  readonly vol: number;
  /** نسبة الربح الموزع. */
  readonly payoutBps: number;
}

const firm = (
  exchange: ExchangeId,
  code: string,
  name: string,
  sector: SectorId,
  bio: string,
  base: number,
  millions: number,
  vol: number,
  payoutBps: number,
): ListedDef => ({
  code,
  exchange,
  name,
  sector,
  bio,
  baseMinor: BigInt(Math.round(base * 100)),
  millions,
  vol,
  payoutBps,
});

/** شركات أصلية من خيال اللعبة. ما فيها اسم ولا شعار شركة حقيقية. */
export const LISTED: readonly ListedDef[] = [
  firm(
    'riyadh',
    'SNBL',
    'سنابل الديرة',
    'food',
    'مطاحن ومخابز توزّع على مناطق المملكة',
    48.6,
    40,
    80,
    6_000,
  ),
  firm(
    'riyadh',
    'WHAJ',
    'وهج الصحراء للطاقة',
    'energy',
    'محطات شمسية وعقود توريد طويلة',
    92.4,
    60,
    90,
    7_000,
  ),
  firm(
    'riyadh',
    'BRJM',
    'برج الديرة العقارية',
    'real_estate',
    'مجمعات سكنية ومكاتب للإيجار',
    31.2,
    80,
    100,
    5_500,
  ),
  firm(
    'riyadh',
    'MOJT',
    'موج الصوت للاتصالات',
    'telecom',
    'أبراج وشبكات وباقات بيانات',
    57.8,
    70,
    70,
    6_500,
  ),
  firm(
    'riyadh',
    'QFLH',
    'قوافل نجد للنقل',
    'transport',
    'أسطول شاحنات بين المدن والموانئ',
    26.4,
    45,
    110,
    4_000,
  ),
  firm(
    'riyadh',
    'DRAA',
    'مصانع الدرعة',
    'industry',
    'أثاث ومعدات ومواد بناء',
    39.5,
    50,
    105,
    4_500,
  ),
  firm('riyadh', 'RFUF', 'رفوف الحي', 'trade', 'متاجر تجزئة ومستودعات توزيع', 64.3, 35, 95, 5_000),
  firm(
    'riyadh',
    'LOHA',
    'لوحة الرمل التقنية',
    'tech',
    'برمجيات متاجر ومدفوعات',
    118.0,
    25,
    160,
    1_500,
  ),
  firm(
    'riyadh',
    'AFYA',
    'واحة العافية الطبية',
    'health',
    'مراكز صحية وصيدليات',
    83.7,
    30,
    75,
    5_000,
  ),
  firm(
    'riyadh',
    'GHAF',
    'مزارع الغاف',
    'agriculture',
    'تمور وخضار وبيوت محمية',
    22.1,
    40,
    115,
    4_500,
  ),
  firm(
    'riyadh',
    'MJLS',
    'مجلس الحكاية الإعلامية',
    'media',
    'إنتاج محتوى وإعلانات',
    45.9,
    20,
    145,
    2_000,
  ),
  firm('riyadh', 'DALH', 'دلّة الضيافة', 'tourism', 'فنادق ومنتجعات برية', 52.5, 30, 120, 3_500),
  firm('riyadh', 'KFFA', 'كفّة المال', 'finance', 'وساطة وإدارة محافظ', 71.0, 50, 85, 6_500),
  firm(
    'riyadh',
    'SBRA',
    'سبورة الغد التعليمية',
    'education',
    'مدارس ودورات مهنية',
    36.8,
    22,
    90,
    4_000,
  ),

  firm(
    'dubai',
    'BHAR',
    'بحّار الخليج للشحن',
    'transport',
    'خطوط شحن بحري ومخازن',
    18.7,
    60,
    105,
    4_500,
  ),
  firm('dubai', 'SRAB', 'سراب للمنتجعات', 'tourism', 'منتجعات شاطئية ورحلات', 42.0, 40, 125, 4_000),
  firm(
    'dubai',
    'MRSW',
    'واجهة المرسى العقارية',
    'real_estate',
    'أبراج ووحدات فندقية',
    29.6,
    75,
    115,
    5_500,
  ),
  firm('dubai', 'NJMT', 'نجمة الشراع التقنية', 'tech', 'منصات سفر وتجارة', 96.2, 20, 170, 1_000),
  firm('dubai', 'SDFA', 'صدفة للتجزئة', 'trade', 'عطور وهدايا ومجوهرات', 33.4, 35, 100, 5_000),
  firm(
    'dubai',
    'DLFN',
    'دلفين للطاقة البحرية',
    'energy',
    'طاقة رياح وخدمات موانئ',
    61.5,
    45,
    95,
    6_000,
  ),

  firm(
    'london',
    'BRDG',
    'جسر الضباب العقارية',
    'real_estate',
    'بيوت طوب ومكاتب قديمة مجددة',
    7.4,
    90,
    85,
    6_000,
  ),
  firm('london', 'KNZL', 'كنزة الشمال', 'trade', 'ملابس شتوية ومتاجر شوارع', 11.9, 40, 105, 4_500),
  firm('london', 'TEAH', 'شاي الخامسة', 'food', 'مقاهي وتوريد شاي', 5.8, 65, 80, 5_500),
  firm('london', 'RAIL', 'سكة الضفتين', 'transport', 'قطارات ضواحي ومحطات', 9.1, 80, 75, 6_500),
  firm('london', 'QUIL', 'ريشة للنشر', 'media', 'كتب وصحافة وبودكاست', 6.6, 30, 130, 3_000),
  firm('london', 'CLKW', 'عقارب التقنية', 'tech', 'أجهزة ذكية وبرمجيات بنوك', 21.3, 25, 155, 1_500),
];

/* ---------- القيمة العادلة ---------- */

const DAY_MS = 86_400_000;

/** هزّة واحدة بمتوسط صفر وانحراف واحد تقريباً. */
const shock = (seed: string) => (unitOf(`${seed}:a`) + unitOf(`${seed}:b`) - 1) * 2.449;

/** مجموع هزّات مستقلة يتلاشى أثر القديم منها. لا يوجد تدرّج بين خطوتين يكشف القادم. */
function drift(seed: string, step: number, fade: number, memory: number): number {
  let sum = 0;
  let weight = 1;
  for (let back = 0; back < memory; back += 1) {
    sum += shock(`${seed}:${step - back}`) * weight;
    weight *= fade;
  }
  return sum;
}

const REPORT_DAYS = 7;
/** النتائج تصدر كل أسبوع، ولكل شركة يومها حتى تتوزع أخبار السوق. */
const reportShift = (code: string) => Math.floor(unitOf(`report:${code}`) * REPORT_DAYS);
const REPORT_HOUR_UTC = 14;

/** رقم آخر تقرير صدر قبل هذه اللحظة أو عندها. */
export const reportAt = (code: string, at: Date): number =>
  Math.floor((at.getTime() / DAY_MS - REPORT_HOUR_UTC / 24 - reportShift(code)) / REPORT_DAYS);
export const reportTime = (code: string, no: number): Date =>
  new Date((no * REPORT_DAYS + reportShift(code) + REPORT_HOUR_UTC / 24) * DAY_MS);

export interface StockFacts {
  readonly code: string;
  readonly exchange: ExchangeId;
  readonly sector: SectorId;
  readonly seed: string;
  readonly marketSeed: string;
  readonly baseMinor: bigint;
  readonly vol: number;
  readonly payoutBps: number;
  readonly totalShares: bigint;
}

/** مفاجأة النتائج من ‎-1 إلى 1. تُعرف وقت صدور التقرير فقط. */
const surpriseOf = (facts: StockFacts, no: number) => unitOf(`${facts.seed}:report:${no}`) * 2 - 1;

export interface StockReport {
  readonly no: number;
  readonly from: Date;
  readonly to: Date;
  readonly revenueMinor: bigint;
  readonly profitMinor: bigint;
  /** الموزع على كل المساهمين. */
  readonly dividendMinor: bigint;
  readonly surprise: number;
}

/** ربح أسبوع عادي نسبة إلى قيمة الشركة السوقية الأساسية. */
const WEEKLY_YIELD = 0.0055;

export function stockReport(facts: StockFacts, no: number): StockReport {
  const surprise = surpriseOf(facts, no);
  const cap = Number(facts.baseMinor * facts.totalShares);
  const strength = 1 + 0.35 * surprise * (facts.vol / 100);
  const profit = Math.round(cap * WEEKLY_YIELD * strength);
  const margin = 0.08 + unitOf(`margin:${facts.code}`) * 0.14;
  const profitMinor = BigInt(profit);
  return {
    no,
    from: reportTime(facts.code, no - 1),
    to: reportTime(facts.code, no),
    revenueMinor: BigInt(Math.round((cap * WEEKLY_YIELD * (1 + 0.12 * surprise)) / margin)),
    profitMinor,
    dividendMinor: profit > 0 ? basisPoints(profitMinor, BigInt(facts.payoutBps)) : 0n,
    surprise,
  };
}

/** القيمة العادلة للسهم: الأساس والنتائج وحركة السوق والقطاع والسهم نفسه. */
export function stockFairMinor(facts: StockFacts, at: Date): bigint {
  const time = at.getTime();
  const [day, hour, minute] = [
    Math.floor(time / DAY_MS),
    Math.floor(time / 3_600_000),
    Math.floor(time / 60_000),
  ];
  const vol = facts.vol / 100;
  const own =
    drift(`${facts.seed}:d`, day, 0.96, 90) * 0.012 +
    drift(`${facts.seed}:h`, hour, 0.9, 40) * 0.0035 +
    drift(`${facts.seed}:m`, minute, 0.88, 30) * 0.0009;
  const sector = drift(`${facts.marketSeed}:${facts.sector}`, day, 0.95, 70) * 0.006;
  const market =
    drift(`${facts.marketSeed}:${facts.exchange}`, day, 0.96, 80) * 0.006 +
    drift(`${facts.marketSeed}:${facts.exchange}:h`, hour, 0.9, 40) * 0.0015;
  const last = reportAt(facts.code, at);
  const news = [1, 0.6, 0.35, 0.15].reduce(
    (sum, weight, back) => sum + surpriseOf(facts, last - back) * weight * 0.035,
    0,
  );
  const factor = Math.exp((own + news) * vol + sector + market);
  const value = BigInt(Math.max(1, Math.round(Number(facts.baseMinor) * factor)));
  return value;
}

/** قيمة سهم شركة لاعبين: حقوق الملكية زائد أثر ربحها اليومي، بحدود معلنة. */
export function companyFairMinor(input: {
  readonly netMinor: bigint;
  readonly dailyProfitMinor: bigint;
  readonly totalShares: bigint;
}): bigint {
  const { netMinor, dailyProfitMinor, totalShares } = input;
  if (netMinor <= 0n || totalShares <= 0n) return 1n;
  const growth = dailyProfitMinor * 20n;
  const [low, high] = [-netMinor / 2n, netMinor * 2n];
  const bounded = growth < low ? low : growth > high ? high : growth;
  const value = (netMinor + bounded) / totalShares;
  return value > 0n ? value : 1n;
}

/* ---------- صانع السوق ---------- */

export interface MakerQuote {
  readonly side: 'buy' | 'sell';
  readonly priceMinor: bigint;
  readonly shares: bigint;
}

const scaled = (value: bigint, bps: number) => (value * BigInt(Math.round(bps))) / 10_000n;

/** عمق كل مستوى سعر: جزء ثابت من قيمة الشركة. */
export const makerDepthMinor = (fairMinor: bigint, totalShares: bigint): bigint =>
  (fairMinor * totalShares) / 12_000n;

/** ضغط صفقات اللاعبين على السعر: يرفعه الشراء وينزله البيع، ويتلاشى مع الوقت. */
export function nextPressure(
  current: number,
  tradedMinor: bigint,
  depthMinor: bigint,
  maxBps: number,
): number {
  const moved = depthMinor <= 0n ? 0 : (Number(tradedMinor) / (Number(depthMinor) * 200)) * 10_000;
  return Math.max(-maxBps, Math.min(maxBps, current + moved));
}
export const fadePressure = (current: number, minutes: number): number =>
  Math.abs(current) < 1 ? 0 : current * 0.985 ** Math.max(0, minutes);

export function makerQuotes(input: {
  readonly seed: string;
  readonly at: Date;
  readonly fairMinor: bigint;
  readonly totalShares: bigint;
  readonly pressureBps: number;
  readonly policy: ExchangePolicy['maker'];
  /** أسهم متوفرة فعلاً للبيع، وأقصى ما يُشترى. */
  readonly sellable: bigint;
  readonly buyable: bigint;
  readonly low: bigint;
  readonly high: bigint;
}): MakerQuote[] {
  const { policy } = input;
  const tick = Math.floor(input.at.getTime() / 60_000);
  const mid = scaled(input.fairMinor, 10_000 + input.pressureBps);
  const depth = makerDepthMinor(input.fairMinor, input.totalShares);
  const quotes: MakerQuote[] = [];
  let [sellable, buyable] = [input.sellable, input.buyable];
  let [lastAsk, lastBid] = [0n, 0n];
  for (let level = 0; level < policy.levels; level += 1) {
    const away = policy.spreadBps / 2 + level * policy.stepBps;
    const share = (side: string) => 0.55 + unitOf(`${input.seed}:${tick}:${side}:${level}`) * 0.9;
    let ask = scaled(mid, 10_000 + away);
    if (ask <= mid) ask = mid + 1n;
    if (ask <= lastAsk) ask = lastAsk + 1n;
    let bid = scaled(mid, 10_000 - away);
    if (bid >= mid) bid = mid - 1n;
    if (lastBid > 0n && bid >= lastBid) bid = lastBid - 1n;
    lastAsk = ask;
    lastBid = bid;
    const size = (price: bigint, side: string) => {
      const shares = BigInt(Math.floor((Number(depth) / Number(price)) * share(side)));
      return shares > 0n ? shares : 1n;
    };
    if (ask >= input.low && ask <= input.high && sellable > 0n) {
      const wanted = size(ask, 'sell');
      const shares = wanted < sellable ? wanted : sellable;
      sellable -= shares;
      quotes.push({ side: 'sell', priceMinor: ask, shares });
    }
    if (bid >= 1n && bid >= input.low && bid <= input.high && buyable > 0n) {
      const wanted = size(bid, 'buy');
      const shares = wanted < buyable ? wanted : buyable;
      buyable -= shares;
      quotes.push({ side: 'buy', priceMinor: bid, shares });
    }
  }
  return quotes;
}

/** تداول مستثمري النظام في دقيقة، ويُسجل منفصلاً عن تداول اللاعبين. */
export function systemTrade(input: {
  readonly seed: string;
  readonly at: Date;
  readonly bidMinor: bigint;
  readonly askMinor: bigint;
  readonly depthMinor: bigint;
}): { priceMinor: bigint; shares: bigint } | null {
  const tick = Math.floor(input.at.getTime() / 60_000);
  const roll = unitOf(`${input.seed}:npc:${tick}`);
  if (roll > 0.7) return null;
  const priceMinor = roll < 0.35 ? input.bidMinor : input.askMinor;
  const shares = BigInt(
    Math.max(
      1,
      Math.floor(
        (Number(input.depthMinor) / Number(priceMinor)) *
          (0.05 + unitOf(`${input.seed}:size:${tick}`) * 0.5),
      ),
    ),
  );
  return { priceMinor, shares };
}

/* ---------- الأوامر ---------- */

export interface OrderFees {
  readonly brokerMinor: bigint;
  readonly bankMinor: bigint;
  readonly totalMinor: bigint;
}

export function orderFees(
  valueMinor: bigint,
  policy: Pick<ExchangePolicy, 'brokerBps' | 'bankBps'>,
): OrderFees {
  const brokerMinor = basisPoints(valueMinor, BigInt(policy.brokerBps));
  const bankMinor = basisPoints(valueMinor, BigInt(policy.bankBps));
  return { brokerMinor, bankMinor, totalMinor: brokerMinor + bankMinor };
}

/** حدود سعر اليوم حول إقفال أمس. */
export function priceBand(referenceMinor: bigint, limitBps: number): { low: bigint; high: bigint } {
  const low = (referenceMinor * BigInt(10_000 - limitBps) + 9_999n) / 10_000n;
  const high = (referenceMinor * BigInt(10_000 + limitBps)) / 10_000n;
  return { low: low > 0n ? low : 1n, high: high > low ? high : low + 1n };
}

export interface BookLevel {
  readonly priceMinor: bigint;
  readonly shares: bigint;
}

/** تنفيذ متوقع على العمق الحالي حتى سعر الحد. لا يوعد بسعر نهائي، فالعمق يتغير قبل وصول الأمر. */
export function walkBook(
  levels: readonly BookLevel[],
  side: 'buy' | 'sell',
  shares: bigint,
  limitMinor: bigint | null,
): { filled: bigint; valueMinor: bigint; worstMinor: bigint | null } {
  let left = shares;
  let valueMinor = 0n;
  let worstMinor: bigint | null = null;
  for (const level of levels) {
    if (left === 0n) break;
    if (
      limitMinor !== null &&
      (side === 'buy' ? level.priceMinor > limitMinor : level.priceMinor < limitMinor)
    )
      break;
    const take = level.shares < left ? level.shares : left;
    left -= take;
    valueMinor += take * level.priceMinor;
    worstMinor = level.priceMinor;
  }
  return { filled: shares - left, valueMinor, worstMinor };
}

/** سعر الحد لأمر سوق: أفضل سعر مقابل زائد سقف الانزلاق. */
export function marketCap(
  side: 'buy' | 'sell',
  bestMinor: bigint,
  slippageBps: number,
  band: { low: bigint; high: bigint },
): bigint {
  const raw = scaled(bestMinor, side === 'buy' ? 10_000 + slippageBps : 10_000 - slippageBps);
  const cap = side === 'buy' ? (raw < bestMinor ? bestMinor : raw) : raw > 0n ? raw : 1n;
  if (cap < band.low) return band.low;
  return cap > band.high ? band.high : cap;
}

/* ---------- الطرح ---------- */

/** الأسهم الجديدة التي تساوي نسبة معينة من الشركة بعد الطرح. */
export const offerShares = (totalShares: bigint, offerBps: number): bigint =>
  (totalShares * BigInt(offerBps)) / BigInt(10_000 - offerBps);

/** ما يشتريه مستثمرو النظام: يقل كل ما ارتفع سعر الطرح عن القيمة العادلة. */
export function systemDemand(
  shares: bigint,
  priceMinor: bigint,
  fairMinor: bigint,
  systemBps: number,
): bigint {
  const ratio = Number(priceMinor) / Math.max(1, Number(fairMinor));
  if (ratio > 1.25) return 0n;
  const appetite = ratio <= 1 ? 1 : ratio <= 1.1 ? 0.7 : 0.3;
  return scaled(shares, systemBps * appetite);
}

export type Liquidity = 'high' | 'medium' | 'low' | 'none';
/** سيولة السهم من عمق أوامره مقارنة بقيمة الشركة، بلا أوامر = ما فيه سيولة. */
export function liquidityOf(depthMinor: bigint, capMinor: bigint): Liquidity {
  if (depthMinor <= 0n || capMinor <= 0n) return 'none';
  const ppm = Number((depthMinor * 1_000_000n) / capMinor);
  if (ppm >= 600) return 'high';
  return ppm >= 200 ? 'medium' : 'low';
}
