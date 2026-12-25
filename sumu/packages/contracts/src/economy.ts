import { z } from './zod.ts';
import { byId, Ok, route } from './define.ts';
import {
  Currency,
  DisplayName,
  Id,
  Instant,
  Minor,
  PlayerCard,
  PositiveMinor,
  PublicNo,
} from './schemas.ts';

/** عقود المرحلة الثالثة: السوق والشركات والفروع والشحن والتصنيع والعقار والمزادات. */

const int = z.number().int();
const PartyKind = z.enum(['character', 'company']);
const Text = (max: number) => z.string().trim().max(max);

/* ---------- الشحن ---------- */

export const Shipment = z
  .object({
    id: Id,
    reference: z.string(),
    kind: z.enum(['supply', 'transfer', 'trade', 'delivery']),
    source: z.enum(['local', 'international', 'player', 'shop']),
    seller: z.string(),
    buyer: z.string(),
    companyId: Id.nullable(),
    branchId: Id.nullable(),
    goodId: z.string(),
    goodName: z.string(),
    unit: z.string(),
    quantity: int,
    quality: int,
    currency: Currency,
    unitMinor: Minor,
    goodsMinor: Minor,
    shippingMinor: Minor,
    dutiesMinor: Minor,
    insuranceMinor: Minor,
    totalMinor: Minor,
    insured: z.boolean(),
    status: z.enum(['transit', 'arrived', 'received', 'returned', 'cancelled']),
    delayMinutes: int,
    damaged: int,
    createdAt: Instant,
    dueAt: Instant,
    receivedAt: Instant.nullable(),
    /** طرف المشتري يقدر يستلم أو يرجع. */
    canReceive: z.boolean(),
    canReturn: z.boolean(),
  })
  .meta({ id: 'Shipment', description: 'سجل واحد للشحنة في كل الشاشات' });

/* ---------- سوق المدينة ---------- */

export const MarketGood = z
  .object({
    id: z.string(),
    name: z.string(),
    unit: z.string(),
    category: z.string(),
    priceMinor: Minor,
    currency: Currency,
    /** فرق سعر اليوم عن أمس. */
    changeBps: int,
    /** متاجر لاعبين تبيعه الآن وأقل سعر عندهم. */
    sellers: int,
    fromMinor: Minor.nullable(),
    watched: z.boolean(),
  })
  .meta({ id: 'MarketGood' });

export const StoreOffer = z.object({
  branchId: Id,
  companyId: Id,
  company: z.string(),
  logo: z.string(),
  colour: z.string(),
  district: z.string(),
  priceMinor: Minor,
  left: int,
  reputation: int,
  mine: z.boolean(),
});

export const MarketGoodDetails = MarketGood.extend({
  history: z.array(z.object({ at: Instant, priceMinor: Minor })),
  stores: z.array(StoreOffer),
  owned: int,
  resaleMinor: Minor,
  deliveryMinor: Minor,
  deliveryMinutes: int,
}).meta({ id: 'MarketGoodDetails' });

export const Belonging = z.object({
  id: Id,
  goodId: z.string(),
  name: z.string(),
  unit: z.string(),
  category: z.string(),
  quantity: int,
  reserved: int,
  costMinor: Minor,
  /** سعر البيع الفوري للوحدة الآن. */
  resaleMinor: Minor,
  currency: Currency,
});

const ASSET_KINDS = ['belonging', 'stock', 'property', 'shares', 'branch', 'vehicle'] as const;
export const AssetKind = z.enum(ASSET_KINDS);

export const Listing = z
  .object({
    id: Id,
    reference: z.string(),
    kind: AssetKind,
    assetId: Id,
    goodId: z.string().nullable(),
    title: z.string(),
    detail: z.string(),
    seller: z.string(),
    sellerKind: PartyKind,
    quantity: int,
    left: int,
    /** حصة المعروض من الشركة، لعروض الحصص فقط. */
    sharePpm: int.nullable(),
    unitMinor: Minor,
    currency: Currency,
    cityName: z.string(),
    negotiable: z.boolean(),
    status: z.enum(['open', 'sold', 'cancelled']),
    mine: z.boolean(),
    watched: z.boolean(),
    createdAt: Instant,
  })
  .meta({ id: 'Listing' });

export const Offer = z
  .object({
    id: Id,
    listing: Listing,
    buyer: z.string(),
    quantity: int,
    unitMinor: Minor,
    totalMinor: Minor,
    status: z.enum(['open', 'accepted', 'rejected', 'cancelled', 'expired']),
    mine: z.boolean(),
    expiresAt: Instant,
    createdAt: Instant,
  })
  .meta({ id: 'Offer' });

/* ---------- العقار ---------- */

export const Property = z
  .object({
    id: Id,
    publicNo: z.string(),
    title: z.string(),
    type: z.string(),
    typeName: z.string(),
    cityId: z.string(),
    cityName: z.string(),
    districtId: z.string(),
    districtName: z.string(),
    area: int,
    development: int,
    conditionPpm: int,
    currency: Currency,
    valueMinor: Minor,
    /** سعر الشراء المباشر من السوق مع رسوم النقل، أو null إذا كان مملوكاً. */
    priceMinor: Minor.nullable(),
    feeMinor: Minor.nullable(),
    /** سعر البائع إن عرضه مالكه. */
    listing: z.object({ id: Id, priceMinor: Minor, negotiable: z.boolean() }).nullable(),
    fairRentMinor: Minor,
    maintenanceMinor: Minor,
    hqFactorPpm: int,
    ownerKind: z.enum(['system', 'character', 'company']),
    owner: z.string().nullable(),
    mine: z.boolean(),
    companyId: Id.nullable(),
    use: z.enum(['idle', 'lease', 'hq', 'branch', 'building']),
    busy: z.boolean(),
    rent: z
      .object({
        askedMinor: Minor,
        tenant: z.string().nullable(),
        /** متوقع وصول مستأجر، أو نهاية العقد الجاري. */
        at: Instant.nullable(),
        rentMinor: Minor.nullable(),
      })
      .nullable(),
    developsUntil: Instant.nullable(),
    costMinor: Minor,
    x: z.number(),
    y: z.number(),
  })
  .meta({ id: 'Property' });

export const PropertyDetails = Property.extend({
  hq: z.object({
    location: z.number(),
    area: z.number(),
    type: z.number(),
    development: z.number(),
    /** دخل العمل الحر لليوم مع جمع متواصل: الآن، وبعد جعله مقراً. */
    dayNowMinor: Minor,
    dayAfterMinor: Minor,
    currentLabel: z.string().nullable(),
  }),
  develop: z
    .object({ priceMinor: Minor, hours: int, valueAfterMinor: Minor, hqFactorAfterPpm: int })
    .nullable(),
  repairMinor: Minor,
  sellNowMinor: Minor,
  history: z.array(
    z.object({
      kind: z.string(),
      priceMinor: Minor.nullable(),
      detail: z.string().nullable(),
      at: Instant,
    }),
  ),
}).meta({ id: 'PropertyDetails' });

/* ---------- الشركات ---------- */

export const COMPANY_ROLES = ['ceo', 'accountant', 'branch_manager', 'auditor'] as const;
export const CompanyRoleSchema = z.enum(COMPANY_ROLES);
export const COMPANY_PERMISSIONS = ['view', 'manage', 'money', 'people', 'own'] as const;

export const CompanyCard = z
  .object({
    id: Id,
    publicNo: z.string(),
    name: z.string(),
    form: z.enum(['sole', 'llc', 'holding']),
    sector: z.string(),
    sectorName: z.string(),
    cityName: z.string(),
    logo: z.string(),
    colour: z.string(),
    status: z.enum(['draft', 'active', 'restructuring', 'bankrupt', 'closed', 'merged']),
    reputation: int,
    currency: Currency,
  })
  .meta({ id: 'CompanyCard' });

export const MyCompany = CompanyCard.extend({
  sharePpm: int,
  role: z.enum(['owner', 'partner', ...COMPANY_ROLES]),
  cashMinor: Minor,
  todaySalesMinor: Minor,
  todayProfitMinor: Minor,
  branches: int,
  /** أهم شيء يحتاج تصرفاً الآن. */
  alert: z.string().nullable(),
});

export const CompanyInvite = z.object({
  company: CompanyCard,
  founder: z.string(),
  sharePpm: int,
  contributionMinor: Minor,
  capitalMinor: Minor,
  expiresAt: Instant.nullable(),
});

export const Pnl = z.object({
  salesMinor: Minor,
  cogsMinor: Minor,
  grossMinor: Minor,
  wagesMinor: Minor,
  rentMinor: Minor,
  utilitiesMinor: Minor,
  otherMinor: Minor,
  netMinor: Minor,
  units: int,
});

export const Forecast = z.object({
  revenueMinor: Minor,
  costOfSalesMinor: Minor,
  wagesMinor: Minor,
  rentMinor: Minor,
  utilitiesMinor: Minor,
  profitMinor: Minor,
  breakEvenMinor: Minor,
  /** لو كانت المبيعات 60% من المتوقع. */
  weakMinor: Minor,
  setupMinor: Minor,
  staff: int,
  paybackDays: z.number().nullable(),
  /** فروع سلسلتك في المدينة التي ستتقاسم معه الزبائن. */
  neighbours: int,
  /** كفاءة الإدارة بعد الفتح، وتنقص إذا زادت الفروع بلا مديرين. */
  managementPpm: int,
});

export const BranchCard = z.object({
  id: Id,
  name: z.string(),
  cityId: z.string(),
  cityName: z.string(),
  districtName: z.string(),
  level: int,
  status: z.enum(['preparing', 'open', 'paused', 'closed']),
  opensAt: Instant,
  todaySalesMinor: Minor,
  todayProfitMinor: Minor,
  stockUnits: int,
  alert: z.string().nullable(),
});

export const Claim = z.object({
  id: Id,
  reference: z.string(),
  kind: z.enum(['wages', 'verdict', 'treasury', 'fine', 'overhead', 'rent']),
  subject: z.string(),
  amountMinor: Minor,
  leftMinor: Minor,
  dueAt: Instant,
  createdAt: Instant,
});

export const Proposal = z.object({
  id: Id,
  kind: z.enum(['dividend', 'raise', 'close', 'merge', 'ceo', 'ipo']),
  title: z.string(),
  /** أثر القرار على كل طرف قبل التصويت. */
  effects: z.array(z.object({ name: z.string(), text: z.string() })),
  status: z.enum(['open', 'done', 'rejected', 'failed', 'cancelled']),
  approvePpm: int,
  rejectPpm: int,
  myVote: z.boolean().nullable(),
  result: z.string().nullable(),
  closesAt: Instant,
});

export const Employee = z.object({
  contractId: Id,
  player: PlayerCard,
  title: z.string(),
  branch: z.string().nullable(),
  dailyWageMinor: Minor,
  paidDays: int,
  productivityPpm: int,
  /** في مدينة الدوام الحين، أو غايب عنها، أو في إجازة. */
  today: z.enum(['present', 'away', 'leave']),
  startsAt: Instant,
});

export const CompanyJob = z.object({
  id: Id,
  title: z.string(),
  branch: z.string().nullable(),
  dailyWageMinor: Minor,
  seats: int,
  filled: int,
  shift: z.tuple([int, int]),
});

export const Research = z.object({
  recipe: z.string(),
  name: z.string(),
  level: int,
  max: int,
  priceMinor: Minor.nullable(),
  wastePct: z.number(),
  quality: int,
});

export const Licence = z.object({
  id: Id,
  recipe: z.string(),
  recipeName: z.string(),
  owner: z.string(),
  licensee: z.string(),
  mineIsOwner: z.boolean(),
  level: int,
  royaltyBps: int,
  paidMinor: Minor,
  status: z.enum(['offered', 'active', 'ended']),
});

export const CompanyDetails = z
  .object({
    company: CompanyCard,
    bio: z.string(),
    serverTime: Instant,
    permissions: z.array(z.enum(COMPANY_PERMISSIONS)),
    sharePpm: int,
    /** حصص اللاعب الحرة وكل الحصص بوحدة البيع بين اللاعبين. */
    lots: z.object({ free: int, total: int }),
    cashMinor: Minor,
    heldMinor: Minor,
    equityMinor: Minor,
    /** سهمها في السوق إن كانت مدرجة أو تحت الطرح. */
    stock: z
      .object({ id: Id, code: z.string(), status: z.enum(['offering', 'listed', 'halted']) })
      .nullable(),
    assets: z.object({
      stockMinor: Minor,
      propertyMinor: Minor,
      equipmentMinor: Minor,
      /** المركبات والطائرات المملوكة، وتأمين الطائرات المستأجرة اللي يرجع. */
      vehiclesMinor: Minor,
      sharesMinor: Minor,
    }),
    debtMinor: Minor,
    today: Pnl,
    week: Pnl,
    days: z.array(
      z.object({ day: z.string(), salesMinor: Minor, costMinor: Minor, netMinor: Minor }),
    ),
    /** سبب تغيّر الربح عن اليوم السابق بكلام واضح. */
    explain: z.string().nullable(),
    nextDuesMinor: Minor,
    nextDuesAt: Instant,
    branches: z.array(BranchCard),
    management: z.object({ branches: int, capacity: int, factorPpm: int }),
    holders: z.array(
      z.object({
        name: z.string(),
        /** system = مستثمرو السوق في شركة مدرجة. */
        kind: z.enum(['character', 'company', 'system']),
        companyId: Id.nullable(),
        publicNo: z.string(),
        sharePpm: int,
        valueMinor: Minor,
      }),
    ),
    /** حصص الشركة نفسها في شركات ثانية. */
    holdings: z.array(
      z.object({
        company: CompanyCard,
        sharePpm: int,
        valueMinor: Minor,
        lots: z.object({ free: int, total: int }),
      }),
    ),
    partners: z.array(
      z.object({
        name: z.string(),
        status: z.enum(['invited', 'signed', 'declined', 'cancelled']),
        sharePpm: int,
        contributionMinor: Minor,
      }),
    ),
    roles: z.array(
      z.object({
        player: PlayerCard,
        role: CompanyRoleSchema,
        branch: z.string().nullable(),
        /** حده اليومي في تحويلات الخزينة. فارغ لمن ما له صلاحية على الفلوس. */
        mandateMinor: Minor.nullable(),
      }),
    ),
    employees: z.array(Employee),
    jobs: z.array(CompanyJob),
    claims: z.array(Claim),
    trouble: z
      .object({
        since: Instant,
        stage: z.enum(['grace', 'covered', 'restructuring']),
        graceUntil: Instant.nullable(),
        bankruptcyAt: Instant,
      })
      .nullable(),
    proposals: z.array(Proposal),
    research: z.array(Research),
    licences: z.array(Licence),
  })
  .meta({ id: 'CompanyDetails' });

export const BranchProduct = z.object({
  productId: z.string(),
  name: z.string(),
  unit: z.string(),
  kind: z.enum(['good', 'service']),
  active: z.boolean(),
  priceMinor: Minor,
  /** ما يتوقعه الزبون في المدينة اليوم. */
  referenceMinor: Minor,
  unitCostMinor: Minor,
  stock: int.nullable(),
  soldToday: int,
  revenueTodayMinor: Minor,
  missedToday: int,
});

export const StockItem = z.object({
  id: Id,
  goodId: z.string(),
  name: z.string(),
  unit: z.string(),
  quantity: int,
  reserved: int,
  unitCostMinor: Minor,
  valueMinor: Minor,
  quality: int,
  /** سعر البيع الفوري بالجملة للوحدة الآن. */
  wholesaleMinor: Minor,
});

export const Run = z.object({
  id: Id,
  recipe: z.string(),
  name: z.string(),
  batches: int,
  startsAt: Instant,
  endsAt: Instant,
  status: z.enum(['running', 'done']),
  goodUnits: int.nullable(),
  wasteUnits: int.nullable(),
  costMinor: Minor,
});

export const Recipe = z.object({
  id: z.string(),
  name: z.string(),
  units: int,
  minutes: int,
  runningMinor: Minor,
  wastePct: z.number(),
  research: int,
  licenceId: Id.nullable(),
  inputs: z.array(
    z.object({
      goodId: z.string(),
      name: z.string(),
      unit: z.string(),
      need: z.number(),
      stock: int,
    }),
  ),
});

export const BranchDetails = z
  .object({
    id: Id,
    company: CompanyCard,
    serverTime: Instant,
    permissions: z.array(z.enum(COMPANY_PERMISSIONS)),
    name: z.string(),
    cityName: z.string(),
    districtId: z.string(),
    districtName: z.string(),
    model: z.enum(['store', 'factory', 'farm', 'service']),
    level: int,
    maxLevel: int,
    status: z.enum(['preparing', 'open', 'paused', 'closed']),
    opensAt: Instant,
    hours: z.tuple([int, int]),
    staff: int,
    staffNeeded: int,
    staffMax: int,
    staffWageMinor: Minor,
    hasManager: z.boolean(),
    managerWageMinor: Minor,
    /** ساعات عمل الفريق المتاحة في الساعة الواحدة ونسبتها من المطلوب. */
    capacityPpm: int,
    quality: int,
    reputation: int,
    autoWholesale: z.boolean(),
    /** المدير يعيد طلب البضاعة قبل ما تخلص. */
    autoRestock: z.boolean(),
    premises: z.object({
      kind: z.enum(['market', 'owned', 'leased']),
      label: z.string(),
      rentMinor: Minor,
    }),
    today: Pnl,
    week: Pnl,
    products: z.array(BranchProduct),
    stock: z.array(StockItem),
    needs: z.array(z.object({ goodId: z.string(), name: z.string(), unit: z.string() })),
    shipments: z.array(Shipment),
    runs: z.array(Run),
    recipes: z.array(Recipe),
    lines: int,
    upgrade: z.object({ priceMinor: Minor, now: Forecast, next: Forecast }).nullable(),
    closeValueMinor: Minor,
    siblings: z.array(z.object({ id: Id, name: z.string() })),
    alert: z.string().nullable(),
  })
  .meta({ id: 'BranchDetails' });

export const SupplyQuote = z.object({
  source: z.enum(['local', 'international']),
  unitMinor: Minor,
  goodsMinor: Minor,
  shippingMinor: Minor,
  dutiesMinor: Minor,
  insuranceMinor: Minor,
  totalMinor: Minor,
  landedMinor: Minor,
  minutes: int,
});

/* ---------- المزادات ---------- */

export const Auction = z
  .object({
    id: Id,
    reference: z.string(),
    kind: z.enum(['property', 'belonging', 'vehicle']),
    assetId: Id.nullable(),
    goodId: z.string().nullable(),
    title: z.string(),
    detail: z.string(),
    seller: z.string(),
    mine: z.boolean(),
    weekly: z.boolean(),
    currency: Currency,
    startMinor: Minor,
    incrementMinor: Minor,
    feeBps: int,
    topMinor: Minor.nullable(),
    /** أقل مزايدة مقبولة الآن. */
    nextMinor: Minor,
    reserveMet: z.boolean(),
    bids: int,
    myBidMinor: Minor.nullable(),
    leading: z.boolean(),
    startsAt: Instant,
    endsAt: Instant,
    status: z.enum(['open', 'sold', 'unsold', 'cancelled']),
  })
  .meta({ id: 'Auction' });

/* ---------- الطلبات ---------- */

const Capital = PositiveMinor;
const asCompany = { companyId: Id.optional(), branchId: Id.optional() };
const Hour = int.min(0).max(24);
const Units = int.min(1).max(1_000_000);
const Page = z.object({ entryId: z.string().nullable(), balanceMinor: Minor });

export const economyRoutes = {
  cityMarket: route({
    method: 'GET',
    path: '/v1/market',
    auth: 'player',
    summary: 'سلع المدينة وأسعارها اليوم',
    response: z.object({
      cityName: z.string(),
      currency: Currency,
      day: z.string(),
      goods: z.array(MarketGood),
    }),
  }),
  marketGood: route({
    method: 'GET',
    path: '/v1/market/goods/{id}',
    auth: 'player',
    summary: 'سلعة بتاريخ سعرها ومتاجرها',
    params: z.object({ id: z.string().max(40) }),
    response: MarketGoodDetails,
  }),
  buyGood: route({
    method: 'POST',
    path: '/v1/market/purchases',
    auth: 'player',
    idempotent: true,
    summary: 'شراء بالبطاقة من متاجر المدينة أو متجر لاعب',
    body: z.object({
      goodId: z.string().max(40),
      quantity: int.min(1).max(500),
      unitMinor: PositiveMinor,
      branchId: Id.nullable(),
      delivery: z.boolean(),
      cardId: Id.optional(),
    }),
    response: Page.extend({ totalMinor: Minor, delivery: Shipment.nullable() }),
    errors: [
      'PRICE_CHANGED',
      'SOLD_OUT',
      'INSUFFICIENT_FUNDS',
      'CARD_FROZEN',
      'CARD_LIMIT',
      'OWN_LISTING',
    ],
  }),
  belongings: route({
    method: 'GET',
    path: '/v1/belongings',
    auth: 'player',
    summary: 'مقتنيات اللاعب',
    response: z.object({ items: z.array(Belonging), totalMinor: Minor, currency: Currency }),
  }),
  sellBelonging: route({
    method: 'POST',
    path: '/v1/belongings/{id}/sell',
    auth: 'player',
    idempotent: true,
    summary: 'بيع فوري للسوق',
    params: byId,
    body: z.object({ quantity: int.min(1).max(500), unitMinor: PositiveMinor }),
    response: Page.extend({ totalMinor: Minor }),
    errors: ['PRICE_CHANGED', 'NO_STOCK'],
  }),
  watch: route({
    method: 'POST',
    path: '/v1/watchlist',
    auth: 'player',
    summary: 'متابعة سلعة أو عرض',
    body: z.object({
      kind: z.enum(['good', 'property', 'listing', 'stock', 'auction']),
      ref: z.string().min(1).max(60),
      on: z.boolean(),
    }),
    response: Ok,
  }),
  listings: route({
    method: 'GET',
    path: '/v1/listings',
    auth: 'player',
    summary: 'عروض اللاعبين',
    query: z.object({ kind: AssetKind.optional(), q: Text(40).optional() }),
    response: z.object({ items: z.array(Listing), feeBps: int }),
  }),
  listing: route({
    method: 'GET',
    path: '/v1/listings/{id}',
    auth: 'player',
    summary: 'عرض بعينه وحالته الحين',
    params: byId,
    response: Listing,
    errors: ['NOT_FOUND'],
  }),
  trading: route({
    method: 'GET',
    path: '/v1/trading',
    auth: 'player',
    summary: 'عروضي وما وصلني وما قدمته',
    response: z.object({
      listings: z.array(Listing),
      received: z.array(Offer),
      sent: z.array(Offer),
    }),
  }),
  createListing: route({
    method: 'POST',
    path: '/v1/listings',
    auth: 'player',
    idempotent: true,
    summary: 'عرض أصل للبيع',
    body: z.object({
      kind: AssetKind,
      assetId: Id,
      quantity: Units,
      unitMinor: PositiveMinor,
      negotiable: z.boolean(),
      detail: Text(200).default(''),
      companyId: Id.optional(),
    }),
    response: Listing,
    errors: ['ASSET_BUSY', 'NO_STOCK', 'LIMIT_REACHED'],
  }),
  cancelListing: route({
    method: 'DELETE',
    path: '/v1/listings/{id}',
    auth: 'player',
    summary: 'سحب العرض وإرجاع الأصل',
    params: byId,
    response: Ok,
  }),
  buyListing: route({
    method: 'POST',
    path: '/v1/listings/{id}/buy',
    auth: 'player',
    idempotent: true,
    summary: 'شراء بالسعر المعروض',
    params: byId,
    body: z.object({ quantity: Units, unitMinor: PositiveMinor, ...asCompany }),
    response: Listing,
    errors: [
      'SOLD_OUT',
      'OWN_LISTING',
      'PRICE_CHANGED',
      'INSUFFICIENT_FUNDS',
      'NOT_SUITABLE',
      'OWNERSHIP_LOOP',
    ],
  }),
  makeOffer: route({
    method: 'POST',
    path: '/v1/listings/{id}/offers',
    auth: 'player',
    idempotent: true,
    summary: 'عرض سعر بحجز مبلغه',
    params: byId,
    body: z.object({ quantity: Units, unitMinor: PositiveMinor, ...asCompany }),
    response: Offer,
    errors: ['SOLD_OUT', 'OWN_LISTING', 'INSUFFICIENT_FUNDS', 'APPLIED_BEFORE'],
  }),
  answerOffer: route({
    method: 'POST',
    path: '/v1/offers/{id}/answer',
    auth: 'player',
    idempotent: true,
    summary: 'قبول العرض أو رفضه',
    params: byId,
    body: z.object({ accept: z.boolean() }),
    response: Offer,
    errors: ['STAGE_PASSED', 'SOLD_OUT'],
  }),
  cancelOffer: route({
    method: 'DELETE',
    path: '/v1/offers/{id}',
    auth: 'player',
    summary: 'سحب عرض السعر وفك حجزه',
    params: byId,
    response: Ok,
  }),

  properties: route({
    method: 'GET',
    path: '/v1/properties',
    auth: 'player',
    summary: 'عقارات المدينة المتاحة',
    query: z.object({ cityId: z.string().max(20).optional() }),
    response: z.object({
      cityId: z.string(),
      cityName: z.string(),
      currency: Currency,
      indexBps: int,
      items: z.array(Property),
    }),
  }),
  propertyMarket: route({
    method: 'GET',
    path: '/v1/properties/index',
    auth: 'player',
    summary: 'مؤشرات العقار: مؤشر المدينة وسعر المتر والصفقات في كل حي',
    query: z.object({ cityId: z.string().max(20).optional() }),
    response: z.object({
      cityId: z.string(),
      cityName: z.string(),
      currency: Currency,
      indexBps: int,
      weekBps: int,
      /** آخر 30 يوم، والأخير اليوم. */
      history: z.array(int),
      deals: int,
      districts: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          perMeterMinor: Minor,
          deals: int,
          /** متوسط سعر الصفقة، أو فاضي إذا ما صار بيع. */
          averageMinor: Minor.nullable(),
        }),
      ),
    }),
  }),
  myProperties: route({
    method: 'GET',
    path: '/v1/properties/mine',
    auth: 'player',
    summary: 'أملاكي',
    response: z.object({
      items: z.array(Property),
      valueMinor: Minor,
      rentMinor: Minor,
      maintenanceMinor: Minor,
      currency: Currency,
    }),
  }),
  property: route({
    method: 'GET',
    path: '/v1/properties/{id}',
    auth: 'player',
    summary: 'تفاصيل عقار',
    params: byId,
    response: PropertyDetails,
  }),
  buyProperty: route({
    method: 'POST',
    path: '/v1/properties/{id}/buy',
    auth: 'player',
    idempotent: true,
    summary: 'شراء من السوق مباشرة',
    params: byId,
    body: z.object({ priceMinor: PositiveMinor, companyId: Id.optional() }),
    response: PropertyDetails,
    errors: ['PRICE_CHANGED', 'SOLD_OUT', 'INSUFFICIENT_FUNDS', 'CURRENCY_MISMATCH'],
  }),
  sellProperty: route({
    method: 'POST',
    path: '/v1/properties/{id}/sell',
    auth: 'player',
    idempotent: true,
    summary: 'بيع فوري للسوق',
    params: byId,
    body: z.object({ priceMinor: PositiveMinor }),
    response: Page,
    errors: ['PRICE_CHANGED', 'ASSET_BUSY'],
  }),
  rentProperty: route({
    method: 'POST',
    path: '/v1/properties/{id}/rent',
    auth: 'player',
    summary: 'عرض للإيجار أو إيقاف التجديد',
    params: byId,
    body: z.object({ rentMinor: PositiveMinor.nullable() }),
    response: PropertyDetails,
    errors: ['ASSET_BUSY'],
  }),
  setHeadquarters: route({
    method: 'POST',
    path: '/v1/properties/{id}/hq',
    auth: 'player',
    summary: 'اختيار المقر أو تركه',
    params: byId,
    body: z.object({ on: z.boolean() }),
    response: PropertyDetails,
    errors: ['ASSET_BUSY'],
  }),
  developProperty: route({
    method: 'POST',
    path: '/v1/properties/{id}/develop',
    auth: 'player',
    idempotent: true,
    summary: 'تطوير العقار مستوى',
    params: byId,
    body: z.object({ priceMinor: PositiveMinor }),
    response: PropertyDetails,
    errors: ['PRICE_CHANGED', 'ASSET_BUSY', 'LIMIT_REACHED', 'INSUFFICIENT_FUNDS'],
  }),
  repairProperty: route({
    method: 'POST',
    path: '/v1/properties/{id}/repair',
    auth: 'player',
    idempotent: true,
    summary: 'صيانة كاملة',
    params: byId,
    body: z.object({ priceMinor: PositiveMinor }),
    response: PropertyDetails,
    errors: ['PRICE_CHANGED', 'INSUFFICIENT_FUNDS'],
  }),

  companies: route({
    method: 'GET',
    path: '/v1/companies',
    auth: 'player',
    summary: 'منشآتي ودعوات الشراكة',
    response: z.object({ companies: z.array(MyCompany), invites: z.array(CompanyInvite) }),
  }),
  findCompany: route({
    method: 'GET',
    path: '/v1/companies/find',
    auth: 'player',
    summary: 'البحث عن شركة برقم السجل أو الاسم',
    query: z.object({ q: Text(40) }),
    response: z.object({ items: z.array(CompanyCard) }),
  }),
  foundCompany: route({
    method: 'POST',
    path: '/v1/companies',
    auth: 'player',
    idempotent: true,
    summary: 'توقيع عقد التأسيس',
    body: z.object({
      name: DisplayName,
      sector: z.string().max(20),
      form: z.enum(['sole', 'llc', 'holding']),
      logo: z.string().max(20),
      colour: z.string().regex(/^#[0-9A-F]{6}$/i),
      bio: Text(160).default(''),
      contributionMinor: Capital,
      sharePpm: int.min(1).max(1_000_000),
      partners: z
        .array(
          z.object({
            publicNo: PublicNo,
            sharePpm: int.min(1).max(999_999),
            contributionMinor: Capital,
          }),
        )
        .max(9),
    }),
    response: CompanyCard,
    errors: [
      'NAME_TAKEN',
      'NAME_NOT_ALLOWED',
      'SHARES_MISMATCH',
      'INSUFFICIENT_FUNDS',
      'AMOUNT_TOO_SMALL',
      'LIMIT_REACHED',
    ],
  }),
  answerInvite: route({
    method: 'POST',
    path: '/v1/companies/{id}/sign',
    auth: 'player',
    idempotent: true,
    summary: 'توقيع الشريك أو اعتذاره',
    params: byId,
    body: z.object({ accept: z.boolean() }),
    response: CompanyCard,
    errors: ['STAGE_PASSED', 'INSUFFICIENT_FUNDS', 'OFFER_EXPIRED'],
  }),
  cancelDraft: route({
    method: 'DELETE',
    path: '/v1/companies/{id}/draft',
    auth: 'player',
    summary: 'إلغاء التأسيس وفك حجوزاته',
    params: byId,
    response: Ok,
  }),
  company: route({
    method: 'GET',
    path: '/v1/companies/{id}',
    auth: 'player',
    summary: 'لوحة الشركة',
    params: byId,
    response: CompanyDetails,
  }),
  updateCompany: route({
    method: 'PATCH',
    path: '/v1/companies/{id}',
    auth: 'player',
    summary: 'هوية الشركة',
    params: byId,
    body: z.object({
      bio: Text(160).optional(),
      logo: z.string().max(20).optional(),
      colour: z
        .string()
        .regex(/^#[0-9A-F]{6}$/i)
        .optional(),
    }),
    response: CompanyCard,
  }),
  injectCapital: route({
    method: 'POST',
    path: '/v1/companies/{id}/capital',
    auth: 'player',
    idempotent: true,
    summary: 'ضخ رأس مال من المالك الوحيد',
    params: byId,
    body: z.object({ amountMinor: PositiveMinor }),
    response: Page,
    errors: ['INSUFFICIENT_FUNDS', 'FORBIDDEN'],
  }),
  propose: route({
    method: 'POST',
    path: '/v1/companies/{id}/proposals',
    auth: 'player',
    idempotent: true,
    summary: 'قرار ملاك: أرباح أو زيادة رأس مال أو إغلاق أو اندماج أو مدير',
    params: byId,
    body: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('dividend'), amountMinor: PositiveMinor }),
      z.object({ kind: z.literal('raise'), amountMinor: PositiveMinor }),
      z.object({ kind: z.literal('close') }),
      z.object({ kind: z.literal('merge'), intoId: Id }),
      z.object({ kind: z.literal('ceo'), publicNo: PublicNo.nullable() }),
      z.object({
        kind: z.literal('ipo'),
        offerBps: int.min(1).max(9_000),
        priceMinor: PositiveMinor,
      }),
    ]),
    response: Proposal,
    errors: ['FORBIDDEN', 'INSUFFICIENT_FUNDS', 'COMPANY_BLOCKED', 'STAGE_PASSED', 'NOT_ELIGIBLE'],
  }),
  vote: route({
    method: 'POST',
    path: '/v1/proposals/{id}/vote',
    auth: 'player',
    summary: 'تصويت الملاك بقدر حصصهم',
    params: byId,
    body: z.object({ approve: z.boolean() }),
    response: Proposal,
    errors: ['STAGE_PASSED', 'FORBIDDEN'],
  }),
  setRole: route({
    method: 'POST',
    path: '/v1/companies/{id}/roles',
    auth: 'player',
    summary: 'تفويض أو سحب صلاحية',
    params: byId,
    body: z.object({
      publicNo: PublicNo,
      role: CompanyRoleSchema.nullable(),
      branchId: Id.optional(),
    }),
    response: Ok,
  }),
  payClaims: route({
    method: 'POST',
    path: '/v1/companies/{id}/claims/pay',
    auth: 'player',
    idempotent: true,
    summary: 'سداد الذمم من خزينة الشركة',
    params: byId,
    response: z.object({ paidMinor: Minor, leftMinor: Minor }),
    errors: ['INSUFFICIENT_FUNDS'],
  }),
  postJob: route({
    method: 'POST',
    path: '/v1/companies/{id}/jobs',
    auth: 'player',
    summary: 'نشر فرصة وظيفية للاعبين',
    params: byId,
    body: z.object({
      title: DisplayName,
      branchId: Id,
      dailyWageMinor: PositiveMinor,
      seats: int.min(1).max(50),
      shift: z.tuple([Hour, Hour]),
      /** بدونها: كامل من ثمان ساعات فأكثر، وجزئي لما دونها. */
      kind: z.enum(['full', 'part', 'flexible', 'remote']).optional(),
      housingMinor: Minor.default('0'),
      transportMinor: Minor.default('0'),
      commissionBps: int.min(0).max(500).default(0),
    }),
    response: CompanyJob,
    errors: ['COMPANY_BLOCKED', 'WAGE_TOO_LOW'],
  }),
  closeJob: route({
    method: 'DELETE',
    path: '/v1/company-jobs/{id}',
    auth: 'player',
    summary: 'إقفال الفرصة',
    params: byId,
    response: Ok,
  }),
  endEmployment: route({
    method: 'POST',
    path: '/v1/company-employees/{id}/end',
    auth: 'player',
    idempotent: true,
    summary: 'إنهاء عقد موظف بعد تصفية مستحقاته. بدون غياب مثبت له تعويض',
    params: byId,
    body: z
      .object({ cause: z.enum(['none', 'absence']).default('none'), note: Text(200).default('') })
      .default({ cause: 'none', note: '' }),
    response: Ok,
    errors: ['STAGE_PASSED', 'NO_PROOF'],
  }),
  branchForecast: route({
    method: 'GET',
    path: '/v1/companies/{id}/forecast',
    auth: 'player',
    summary: 'توقع فرع قبل فتحه',
    params: byId,
    query: z.object({ districtId: z.string().max(40), propertyId: Id.optional() }),
    response: Forecast,
  }),
  premises: route({
    method: 'GET',
    path: '/v1/companies/{id}/premises',
    auth: 'player',
    summary: 'مواقع تناسب النشاط',
    params: byId,
    response: z.object({
      owned: z.array(Property),
      offered: z.array(Property),
      districts: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          cityName: z.string(),
          score: z.number(),
          rentMinor: Minor,
        }),
      ),
    }),
  }),
  openBranch: route({
    method: 'POST',
    path: '/v1/companies/{id}/branches',
    auth: 'player',
    idempotent: true,
    summary: 'فتح فرع',
    params: byId,
    body: z.object({
      name: DisplayName,
      districtId: z.string().max(40),
      propertyId: Id.optional(),
      setupMinor: PositiveMinor,
    }),
    response: BranchDetails,
    errors: [
      'PRICE_CHANGED',
      'INSUFFICIENT_FUNDS',
      'NOT_SUITABLE',
      'ASSET_BUSY',
      'COMPANY_BLOCKED',
    ],
  }),
  branch: route({
    method: 'GET',
    path: '/v1/branches/{id}',
    auth: 'player',
    summary: 'لوحة الفرع',
    params: byId,
    response: BranchDetails,
  }),
  updateBranch: route({
    method: 'PATCH',
    path: '/v1/branches/{id}',
    auth: 'player',
    summary: 'تشغيل الفرع',
    params: byId,
    body: z.object({
      name: DisplayName.optional(),
      hours: z.tuple([Hour, Hour]).optional(),
      staff: int.min(0).max(500).optional(),
      hasManager: z.boolean().optional(),
      paused: z.boolean().optional(),
      autoWholesale: z.boolean().optional(),
      autoRestock: z.boolean().optional(),
    }),
    response: BranchDetails,
    errors: ['LIMIT_REACHED', 'COMPANY_BLOCKED'],
  }),
  setProduct: route({
    method: 'POST',
    path: '/v1/branches/{id}/products',
    auth: 'player',
    summary: 'تسعير منتج ونشره',
    params: byId,
    body: z.object({
      productId: z.string().max(40),
      priceMinor: PositiveMinor,
      active: z.boolean(),
    }),
    response: BranchDetails,
  }),
  upgradeBranch: route({
    method: 'POST',
    path: '/v1/branches/{id}/upgrade',
    auth: 'player',
    idempotent: true,
    summary: 'توسعة الفرع مستوى',
    params: byId,
    body: z.object({ priceMinor: PositiveMinor }),
    response: BranchDetails,
    errors: ['PRICE_CHANGED', 'INSUFFICIENT_FUNDS', 'LIMIT_REACHED', 'COMPANY_BLOCKED'],
  }),
  closeBranch: route({
    method: 'POST',
    path: '/v1/branches/{id}/close',
    auth: 'player',
    idempotent: true,
    summary: 'إقفال الفرع وتصفية مخزونه وتجهيزاته',
    params: byId,
    response: Page,
    errors: ['ASSET_BUSY'],
  }),
  supplyQuotes: route({
    method: 'GET',
    path: '/v1/branches/{id}/supply',
    auth: 'player',
    summary: 'عروض المورد المحلي والدولي',
    params: byId,
    query: z.object({
      goodId: z.string().max(40),
      quantity: z.coerce.number().int().min(1).max(100_000),
      insured: z.enum(['true', 'false']).transform((value) => value === 'true'),
    }),
    response: z.object({ quotes: z.array(SupplyQuote), currency: Currency }),
  }),
  orderSupply: route({
    method: 'POST',
    path: '/v1/branches/{id}/supply',
    auth: 'player',
    idempotent: true,
    summary: 'طلب بضاعة بحجز ثمنها',
    params: byId,
    body: z.object({
      goodId: z.string().max(40),
      quantity: int.min(1).max(100_000),
      source: z.enum(['local', 'international']),
      insured: z.boolean(),
      totalMinor: PositiveMinor,
    }),
    response: Shipment,
    errors: ['PRICE_CHANGED', 'INSUFFICIENT_FUNDS', 'NOT_SUITABLE'],
  }),
  moveStock: route({
    method: 'POST',
    path: '/v1/branches/{id}/move',
    auth: 'player',
    idempotent: true,
    summary: 'نقل بضاعة لفرع ثاني',
    params: byId,
    body: z.object({ toBranchId: Id, goodId: z.string().max(40), quantity: Units }),
    response: Shipment,
    errors: ['NO_STOCK', 'INSUFFICIENT_FUNDS'],
  }),
  sellWholesale: route({
    method: 'POST',
    path: '/v1/branches/{id}/wholesale',
    auth: 'player',
    idempotent: true,
    summary: 'بيع جملة فوري للسوق',
    params: byId,
    body: z.object({ goodId: z.string().max(40), quantity: Units, unitMinor: PositiveMinor }),
    response: Page.extend({ totalMinor: Minor }),
    errors: ['NO_STOCK', 'PRICE_CHANGED'],
  }),
  startRun: route({
    method: 'POST',
    path: '/v1/branches/{id}/runs',
    auth: 'player',
    idempotent: true,
    summary: 'تشغيل وصفة إنتاج',
    params: byId,
    body: z.object({ recipe: z.string().max(40), batches: int.min(1).max(48) }),
    response: Run,
    errors: ['NO_STOCK', 'NO_STAFF', 'LIMIT_REACHED', 'INSUFFICIENT_FUNDS'],
  }),
  shipments: route({
    method: 'GET',
    path: '/v1/shipments',
    auth: 'player',
    summary: 'كل شحناتي وشحنات منشآتي',
    response: z.object({ serverTime: Instant, items: z.array(Shipment) }),
  }),
  receiveShipment: route({
    method: 'POST',
    path: '/v1/shipments/{id}/receive',
    auth: 'player',
    idempotent: true,
    summary: 'فحص واستلام وسداد المورد',
    params: byId,
    response: Shipment,
    errors: ['STAGE_PASSED'],
  }),
  returnShipment: route({
    method: 'POST',
    path: '/v1/shipments/{id}/return',
    auth: 'player',
    idempotent: true,
    summary: 'إرجاع بضاعة للمورد المحلي',
    params: byId,
    body: z.object({ quantity: Units }),
    response: Shipment,
    errors: ['NO_STOCK', 'STAGE_PASSED'],
  }),
  research: route({
    method: 'POST',
    path: '/v1/companies/{id}/research',
    auth: 'player',
    idempotent: true,
    summary: 'تطوير وصفة',
    params: byId,
    body: z.object({ recipe: z.string().max(40), priceMinor: PositiveMinor }),
    response: Ok,
    errors: ['PRICE_CHANGED', 'LIMIT_REACHED', 'INSUFFICIENT_FUNDS'],
  }),
  offerLicence: route({
    method: 'POST',
    path: '/v1/companies/{id}/licences',
    auth: 'player',
    summary: 'ترخيص وصفة لشركة ثانية',
    params: byId,
    body: z.object({
      companyNo: z.string().max(12),
      recipe: z.string().max(40),
      royaltyBps: int.min(0).max(3_000),
    }),
    response: Licence,
    errors: ['APPLIED_BEFORE', 'NOT_ELIGIBLE'],
  }),
  answerLicence: route({
    method: 'POST',
    path: '/v1/licences/{id}/answer',
    auth: 'player',
    summary: 'قبول الترخيص أو إنهاؤه',
    params: byId,
    body: z.object({ accept: z.boolean() }),
    response: Licence,
    errors: ['STAGE_PASSED'],
  }),

  auctions: route({
    method: 'GET',
    path: '/v1/auctions',
    auth: 'player',
    summary: 'المزادات المفتوحة ومزاداتي',
    response: z.object({
      serverTime: Instant,
      weeklyAt: Instant,
      open: z.array(Auction),
      mine: z.array(Auction),
      closed: z.array(Auction),
    }),
  }),
  auction: route({
    method: 'GET',
    path: '/v1/auctions/{id}',
    auth: 'player',
    summary: 'مزاد بمزايداته',
    params: byId,
    response: Auction.extend({
      log: z.array(
        z.object({ bidder: z.string(), mine: z.boolean(), amountMinor: Minor, at: Instant }),
      ),
    }),
  }),
  createAuction: route({
    method: 'POST',
    path: '/v1/auctions',
    auth: 'player',
    idempotent: true,
    summary: 'طرح أصل في مزاد',
    body: z.object({
      kind: z.enum(['property', 'belonging', 'vehicle']),
      assetId: Id,
      startMinor: PositiveMinor,
      reserveMinor: Minor,
      hours: int.min(1).max(72).nullable(),
    }),
    response: Auction,
    errors: ['ASSET_BUSY', 'NO_STOCK'],
  }),
  bid: route({
    method: 'POST',
    path: '/v1/auctions/{id}/bids',
    auth: 'player',
    idempotent: true,
    summary: 'مزايدة بحجز مبلغها',
    params: byId,
    body: z.object({ amountMinor: PositiveMinor }),
    response: Auction,
    errors: ['BID_TOO_LOW', 'AUCTION_CLOSED', 'OWN_LISTING', 'INSUFFICIENT_FUNDS'],
  }),
  cancelAuction: route({
    method: 'DELETE',
    path: '/v1/auctions/{id}',
    auth: 'player',
    summary: 'سحب مزاد بلا مزايدات',
    params: byId,
    response: Ok,
    errors: ['STAGE_PASSED'],
  }),
} as const;

export type ShipmentDto = z.output<typeof Shipment>;
export type MarketGoodDto = z.output<typeof MarketGood>;
export type MarketGoodDetailsDto = z.output<typeof MarketGoodDetails>;
export type BelongingDto = z.output<typeof Belonging>;
export type ListingDto = z.output<typeof Listing>;
export type OfferDto = z.output<typeof Offer>;
export type PropertyDto = z.output<typeof Property>;
export type PropertyDetailsDto = z.output<typeof PropertyDetails>;
export type CompanyCardDto = z.output<typeof CompanyCard>;
export type MyCompanyDto = z.output<typeof MyCompany>;
export type CompanyInviteDto = z.output<typeof CompanyInvite>;
export type CompanyDetailsDto = z.output<typeof CompanyDetails>;
export type PnlDto = z.output<typeof Pnl>;
export type ForecastDto = z.output<typeof Forecast>;
export type BranchCardDto = z.output<typeof BranchCard>;
export type BranchDetailsDto = z.output<typeof BranchDetails>;
export type ProposalDto = z.output<typeof Proposal>;
export type ClaimDto = z.output<typeof Claim>;
export type CompanyJobDto = z.output<typeof CompanyJob>;
export type EmployeeDto = z.output<typeof Employee>;
export type LicenceDto = z.output<typeof Licence>;
export type RunDto = z.output<typeof Run>;
export type SupplyQuoteDto = z.output<typeof SupplyQuote>;
export type AuctionDto = z.output<typeof Auction>;
export type AuctionDetailsDto = z.output<(typeof economyRoutes)['auction']['response']>;
export type AssetKindDto = z.output<typeof AssetKind>;
export type CompanyPermission = (typeof COMPANY_PERMISSIONS)[number];
export type CompanyRoleDto = z.output<typeof CompanyRoleSchema>;
