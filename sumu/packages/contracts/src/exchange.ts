import { z } from './zod.ts';
import { byId, Ok, route } from './define.ts';
import { Currency, Id, Instant, Minor, PositiveMinor } from './schemas.ts';

/** عقود أسواق الأسهم والمحفظة والطرح العام (القسمان 19 و21). */

const int = z.number().int();
/** كمية أسهم صحيحة. لا كسور في السوق. */
const Shares = z.string().regex(/^[1-9]\d{0,11}$/);
const Count = z.string().regex(/^\d+$/);
const ExchangeKey = z.enum(['riyadh', 'dubai', 'london']);
const OrderSide = z.enum(['buy', 'sell']);

export const Exchange = z
  .object({
    id: ExchangeKey,
    name: z.string(),
    city: z.string(),
    currency: Currency,
    open: z.boolean(),
    opensAt: Instant,
    closesAt: Instant,
    /** الساعات المحلية المعلنة. */
    hours: z.object({ opens: z.string(), closes: z.string() }),
    index: z.object({
      name: z.string(),
      /** القيمة × 100. */
      value: int,
      changeBps: int,
      history: z.array(z.object({ day: z.string(), value: int })),
    }),
    stocks: int,
    rising: int,
    falling: int,
  })
  .meta({ id: 'Exchange' });

export const Stock = z
  .object({
    id: Id,
    code: z.string(),
    name: z.string(),
    sector: z.string(),
    exchange: ExchangeKey,
    currency: Currency,
    status: z.enum(['offering', 'listed', 'halted', 'delisted']),
    /** شركة لاعبين مدرجة. */
    playerOwned: z.boolean(),
    /** آخر صفقة فعلية، أو سعر الإدراج قبل أول صفقة. */
    lastMinor: Minor,
    traded: z.boolean(),
    changeMinor: Minor,
    changeBps: int,
    volume: Count,
    liquidity: z.enum(['high', 'medium', 'low', 'none']),
    watched: z.boolean(),
    myShares: Count,
    spark: z.array(int),
  })
  .meta({ id: 'Stock' });

const Level = z.object({ priceMinor: Minor, shares: Count, mine: z.boolean() });

export const StockOrder = z
  .object({
    id: Id,
    stockId: Id,
    code: z.string(),
    name: z.string(),
    currency: Currency,
    side: OrderSide,
    kind: z.enum(['limit', 'market']),
    shares: Count,
    filled: Count,
    priceMinor: Minor,
    averageMinor: Minor.nullable(),
    spentMinor: Minor,
    feeMinor: Minor,
    /** النقد المحجوز للجزء غير المنفذ. */
    heldMinor: Minor,
    status: z.enum(['open', 'filled', 'cancelled', 'expired']),
    reason: z.string().nullable(),
    expiresAt: Instant.nullable(),
    createdAt: Instant,
    closedAt: Instant.nullable(),
    /** باسم أي شركة، أو null للحساب الشخصي. */
    company: z.string().nullable(),
  })
  .meta({ id: 'StockOrder' });

export const OrderPreview = z
  .object({
    side: OrderSide,
    kind: z.enum(['limit', 'market']),
    shares: Count,
    currency: Currency,
    /** ما يُتوقع تنفيذه على العمق الحالي. ليس وعداً بالسعر. */
    expected: z.object({ shares: Count, valueMinor: Minor, averageMinor: Minor.nullable() }),
    /** أقصى سعر للشراء أو أقل سعر للبيع. */
    capMinor: Minor,
    fees: z.object({ brokerMinor: Minor, bankMinor: Minor, totalMinor: Minor }),
    /** أقصى ما يُحجز من النقد عند الشراء، أو صافي المتوقع عند البيع. */
    cashMinor: Minor,
    availableMinor: Minor,
    availableAfterMinor: Minor,
    sharesBefore: Count,
    sharesAfter: Count,
    /** حصتك من الشركة بعد التنفيذ الكامل، جزء من المليون. */
    ownershipPpm: int,
    marketOpen: z.boolean(),
    warnings: z.array(z.string()),
    problem: z.string().nullable(),
  })
  .meta({ id: 'OrderPreview' });

export const StockReport = z.object({
  no: int,
  from: Instant,
  to: Instant,
  revenueMinor: Minor,
  profitMinor: Minor,
  assetsMinor: Minor.nullable(),
  debtMinor: Minor.nullable(),
  dividendMinor: Minor,
  /** ربح السهم بأجزاء الألف من أصغر وحدة. */
  perShareMilli: z.string().regex(/^-?\d+$/),
});

export const StockNews = z
  .object({
    id: Id,
    stockId: Id,
    code: z.string(),
    name: z.string(),
    kind: z.enum([
      'listing',
      'results',
      'dividend',
      'owner',
      'management',
      'halt',
      'trouble',
      'offer',
    ]),
    title: z.string(),
    body: z.string(),
    at: Instant,
  })
  .meta({ id: 'StockNews' });

const Position = z.object({
  shares: Count,
  reserved: Count,
  averageMinor: Minor,
  costMinor: Minor,
  valueMinor: Minor,
  unrealisedMinor: Minor,
  realisedMinor: Minor,
  dividendsMinor: Minor,
  feesMinor: Minor,
  ownershipPpm: int,
});

export const StockOffer = z
  .object({
    id: Id,
    stockId: Id,
    companyId: Id,
    code: z.string(),
    name: z.string(),
    sector: z.string(),
    bio: z.string(),
    currency: Currency,
    exchange: ExchangeKey,
    shares: Count,
    priceMinor: Minor,
    raiseMinor: Minor,
    offerPpm: int,
    /** قيمة الشركة عند سعر الطرح، والقيمة العادلة المحسوبة من دفاترها. */
    valueMinor: Minor,
    fairMinor: Minor,
    demandShares: Count,
    coveragePpm: int,
    minShares: int,
    minFillPpm: int,
    status: z.enum(['open', 'done', 'cancelled']),
    closesAt: Instant,
    mine: z
      .object({
        id: Id,
        shares: Count,
        allotted: Count,
        heldMinor: Minor,
        status: z.enum(['open', 'allotted', 'refunded', 'cancelled']),
      })
      .nullable(),
  })
  .meta({ id: 'StockOffer' });

export const StockAlert = z.object({
  id: Id,
  direction: z.enum(['above', 'below']),
  priceMinor: Minor,
  firedAt: Instant.nullable(),
});

export const StockDetails = z
  .object({
    stock: Stock,
    serverTime: Instant,
    bio: z.string(),
    companyId: Id.nullable(),
    haltReason: z.string().nullable(),
    session: z.object({ open: z.boolean(), opensAt: Instant, closesAt: Instant }),
    day: z.object({
      openMinor: Minor.nullable(),
      highMinor: Minor.nullable(),
      lowMinor: Minor.nullable(),
      previousMinor: Minor,
      valueMinor: Minor,
      playerVolume: Count,
      systemVolume: Count,
    }),
    band: z.object({ lowMinor: Minor, highMinor: Minor }),
    book: z.object({ bids: z.array(Level), asks: z.array(Level) }),
    totalShares: Count,
    capMinor: Minor,
    fees: z.object({ brokerBps: int, bankBps: int, slippageBps: int, maxSlippageBps: int }),
    orderDays: z.array(int),
    position: Position.nullable(),
    orders: z.array(StockOrder),
    alerts: z.array(StockAlert),
    reports: z.array(StockReport),
    dividends: z.array(
      z.object({
        id: Id,
        totalMinor: Minor,
        perShareMilli: Count,
        recordAt: Instant,
        status: z.enum(['announced', 'paid', 'cancelled']),
        myMinor: Minor,
      }),
    ),
    news: z.array(StockNews),
    /** من يملك 5% أو أكثر، حسب قاعدة الإفصاح. */
    owners: z.array(z.object({ name: z.string(), ppm: int })),
    /** آخر الصفقات ومصدر سيولتها. */
    trades: z.array(
      z.object({
        id: Id,
        priceMinor: Minor,
        shares: Count,
        source: z.enum(['player', 'mixed', 'system']),
        at: Instant,
      }),
    ),
  })
  .meta({ id: 'StockDetails' });

export const StockChart = z.object({
  range: z.enum(['day', 'week', 'month', 'year']),
  /** أقل من نقطتين = ما فيه تداولات كافية. */
  enough: z.boolean(),
  points: z.array(z.object({ at: Instant, closeMinor: Minor, volume: Count })),
});

export const Portfolio = z
  .object({
    /** المجاميع بالريال بصرف اليوم. */
    valueMinor: Minor,
    costMinor: Minor,
    unrealisedMinor: Minor,
    realisedMinor: Minor,
    dividendsMinor: Minor,
    todayMinor: Minor,
    items: z.array(
      z.object({
        stock: Stock,
        position: Position,
      }),
    ),
    orders: z.array(StockOrder),
    history: z.array(StockOrder),
    offers: z.array(StockOffer),
  })
  .meta({ id: 'Portfolio' });

export const OfferPreview = z
  .object({
    exchange: ExchangeKey,
    exchangeName: z.string(),
    currency: Currency,
    checks: z.array(z.object({ id: z.string(), label: z.string(), met: z.boolean() })),
    eligible: z.boolean(),
    shares: Count,
    priceMinor: Minor,
    raiseMinor: Minor,
    feeMinor: Minor,
    fairMinor: Minor,
    priceRange: z.object({ lowMinor: Minor, highMinor: Minor }),
    valueAfterMinor: Minor,
    debtMinor: Minor,
    hours: int,
    minFillPpm: int,
    /** أثر الطرح الكامل على كل مالك: حصته، وهل يبقى قرار الإدارة بيده. */
    holders: z.array(
      z.object({
        name: z.string(),
        beforePpm: int,
        afterPpm: int,
        control: z.enum(['keeps', 'loses', 'none']),
      }),
    ),
    clauses: z.array(z.string()),
  })
  .meta({ id: 'OfferPreview' });

const OrderBody = z.object({
  side: OrderSide,
  kind: z.enum(['limit', 'market']),
  shares: Shares,
  limitMinor: PositiveMinor.optional(),
  slippageBps: int.min(0).max(5_000).optional(),
  days: int.min(1).max(60).optional(),
  companyId: Id.optional(),
});

export const exchangeRoutes = {
  exchanges: route({
    method: 'GET',
    path: '/v1/exchanges',
    auth: 'player',
    summary: 'أسواق الأسهم وأوقاتها ومؤشراتها',
    response: z.object({ serverTime: Instant, items: z.array(Exchange) }),
  }),
  stocks: route({
    method: 'GET',
    path: '/v1/stocks',
    auth: 'player',
    summary: 'أسهم سوق بالبحث والترتيب',
    query: z.object({
      exchange: ExchangeKey.default('riyadh'),
      q: z.string().trim().max(40).optional(),
      sort: z.enum(['name', 'rising', 'falling', 'volume', 'value']).default('value'),
      watched: z.enum(['1']).optional(),
    }),
    response: z.object({ items: z.array(Stock) }),
  }),
  stock: route({
    method: 'GET',
    path: '/v1/stocks/{id}',
    auth: 'player',
    summary: 'السهم: العمق والحدود والقوائم والإفصاحات وملكيتك',
    params: byId,
    response: StockDetails,
  }),
  stockChart: route({
    method: 'GET',
    path: '/v1/stocks/{id}/chart',
    auth: 'player',
    summary: 'رسم السعر من الصفقات المسجلة فقط',
    params: byId,
    query: z.object({ range: z.enum(['day', 'week', 'month', 'year']).default('day') }),
    response: StockChart,
  }),
  previewOrder: route({
    method: 'POST',
    path: '/v1/stocks/{id}/orders/preview',
    auth: 'player',
    summary: 'أثر الأمر ورسومه قبل إرساله',
    params: byId,
    body: OrderBody,
    response: OrderPreview,
    errors: ['NOT_FOUND', 'CURRENCY_MISMATCH'],
  }),
  placeOrder: route({
    method: 'POST',
    path: '/v1/stocks/{id}/orders',
    auth: 'player',
    idempotent: true,
    summary: 'أمر شراء أو بيع بسعر محدد أو بسعر السوق',
    params: byId,
    body: OrderBody,
    response: StockOrder,
    errors: [
      'MARKET_CLOSED',
      'NO_LIQUIDITY',
      'PRICE_OUT_OF_RANGE',
      'SELF_TRADE',
      'INSUFFICIENT_FUNDS',
      'NO_STOCK',
      'CURRENCY_MISMATCH',
      'LIMIT_REACHED',
      'TRADE_BANNED',
      'STOCK_HALTED',
    ],
  }),
  cancelOrder: route({
    method: 'POST',
    path: '/v1/stock-orders/{id}/cancel',
    auth: 'player',
    summary: 'إلغاء ما بقي من أمر مفتوح',
    params: byId,
    response: StockOrder,
    errors: ['STAGE_PASSED'],
  }),
  portfolio: route({
    method: 'GET',
    path: '/v1/portfolio',
    auth: 'player',
    summary: 'محفظة الأسهم والأوامر والاكتتابات',
    query: z.object({ companyId: Id.optional() }),
    response: Portfolio,
  }),
  addStockAlert: route({
    method: 'POST',
    path: '/v1/stocks/{id}/alerts',
    auth: 'player',
    summary: 'تنبيه عند وصول سعر',
    params: byId,
    body: z.object({ direction: z.enum(['above', 'below']), priceMinor: PositiveMinor }),
    response: StockAlert,
    errors: ['LIMIT_REACHED'],
  }),
  removeStockAlert: route({
    method: 'DELETE',
    path: '/v1/stock-alerts/{id}',
    auth: 'player',
    summary: 'حذف تنبيه سعر',
    params: byId,
    response: Ok,
  }),
  stockNews: route({
    method: 'GET',
    path: '/v1/stock-news',
    auth: 'player',
    summary: 'آخر إفصاحات الشركات المدرجة',
    query: z.object({ exchange: ExchangeKey.optional() }),
    response: z.object({ items: z.array(StockNews) }),
  }),
  stockOffers: route({
    method: 'GET',
    path: '/v1/stock-offers',
    auth: 'player',
    summary: 'الطروحات العامة المفتوحة وآخر ما أُقفل',
    response: z.object({ items: z.array(StockOffer) }),
  }),
  previewOffer: route({
    method: 'POST',
    path: '/v1/companies/{id}/offer-preview',
    auth: 'player',
    summary: 'شروط طرح الشركة وأثره على ملاكها قبل التصويت',
    params: byId,
    body: z.object({ offerBps: int.min(1).max(9_000), priceMinor: PositiveMinor.optional() }),
    response: OfferPreview,
    errors: ['FORBIDDEN', 'NOT_ELIGIBLE'],
  }),
  subscribeOffer: route({
    method: 'POST',
    path: '/v1/stock-offers/{id}/subscriptions',
    auth: 'player',
    idempotent: true,
    summary: 'اكتتاب بحجز المبلغ، والزائد يرجع بعد التخصيص',
    params: byId,
    body: z.object({ shares: Shares, companyId: Id.optional() }),
    response: StockOffer,
    errors: ['INSUFFICIENT_FUNDS', 'OFFER_CLOSED', 'CURRENCY_MISMATCH', 'LIMIT_REACHED'],
  }),
  cancelSubscription: route({
    method: 'POST',
    path: '/v1/stock-subscriptions/{id}/cancel',
    auth: 'player',
    summary: 'سحب الاكتتاب قبل إقفال الطرح',
    params: byId,
    response: StockOffer,
    errors: ['OFFER_CLOSED'],
  }),
} as const;

export type ExchangeDto = z.output<typeof Exchange>;
export type StockDto = z.output<typeof Stock>;
export type StockDetailsDto = z.output<typeof StockDetails>;
export type StockOrderDto = z.output<typeof StockOrder>;
export type StockChartDto = z.output<typeof StockChart>;
export type StockNewsDto = z.output<typeof StockNews>;
export type StockAlertDto = z.output<typeof StockAlert>;
export type StockPositionDto = z.output<typeof Position>;
export type StockReportDto = z.output<typeof StockReport>;
export type OrderPreviewDto = z.output<typeof OrderPreview>;
export type PortfolioDto = z.output<typeof Portfolio>;
export type StockOfferDto = z.output<typeof StockOffer>;
export type OfferPreviewDto = z.output<typeof OfferPreview>;
