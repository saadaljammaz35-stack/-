import { z } from './zod.ts';
import { byId, Ok, route } from './define.ts';
import { City, Currency, Id, Instant, Minor, PositiveMinor } from './schemas.ts';

/** عقود المرحلة الرابعة: الصرف والسفر والمركبات والخدمات الحكومية وخدمات المدينة. */

const int = z.number().int();
const Text = (max: number) => z.string().trim().max(max);
const CityRef = z.object({ id: z.string(), name: z.string() });

/* ---------- الصرف ---------- */

export const FxRate = z
  .object({
    currency: Currency,
    name: z.string(),
    /** ريالات مقابل وحدة واحدة، بجزء من المليون. */
    ratePpm: Minor,
    changeBps: int,
    history: z.array(z.object({ at: Instant, ratePpm: Minor })),
  })
  .meta({ id: 'FxRate' });

export const FxQuote = z
  .object({
    id: Id,
    from: z.object({ accountId: Id, name: z.string(), currency: Currency, amountMinor: Minor }),
    to: z.object({ accountId: Id, name: z.string(), currency: Currency, amountMinor: Minor }),
    /** وحدات من عملة الوصول مقابل وحدة من عملة الخصم. */
    ratePpm: Minor,
    spreadBps: int,
    expiresAt: Instant,
  })
  .meta({ id: 'FxQuote', description: 'سعر محجوز لثوانٍ. ما يحرّك مالاً قبل التأكيد' });

/* ---------- السفر ---------- */

const CabinId = z.enum(['economy', 'business', 'first', 'jet']);
const Mode = z.enum(['flight', 'train', 'bus', 'car']);

export const Trip = z
  .object({
    id: Id,
    reference: z.string(),
    mode: Mode,
    carrier: z.string(),
    flightNo: z.string(),
    cabin: CabinId,
    seat: z.string(),
    from: CityRef,
    to: CityRef,
    priceMinor: Minor,
    currency: Currency,
    status: z.enum(['booked', 'arrived', 'cancelled']),
    departsAt: Instant,
    arrivesAt: Instant,
    bookedAt: Instant,
    /** ما يرجع لو ألغى الحين. null = الإلغاء مقفل. */
    refundNowMinor: Minor.nullable(),
    refundMinor: Minor,
    /** عملة الحساب الذي دفع، وإليه يرجع المبلغ. */
    refundCurrency: Currency,
  })
  .meta({ id: 'Trip' });

export const Requirement = z.object({ id: z.string(), label: z.string(), met: z.boolean() });

export const CityCompare = z
  .object({
    city: City,
    here: z.boolean(),
    /** مستوى الأسعار والسكن مقارنة بالرياض، بالمئة. */
    pricePercent: int,
    rentPercent: int,
    jobs: int,
    ratePpm: Minor,
    livingCostRiyalMinor: Minor,
    requirements: z.array(Requirement),
    fromMinor: Minor.nullable(),
    fastestMinutes: int.nullable(),
  })
  .meta({ id: 'CityCompare' });

export const FlightOption = z
  .object({
    key: z.string(),
    carrier: z.string(),
    colour: z.string(),
    /** شركة لاعب، وليست من شركات النظام. */
    playerOwned: z.boolean(),
    flightNo: z.string(),
    departsAt: Instant,
    currency: Currency,
    cabins: z.array(
      z.object({ id: CabinId, name: z.string(), minutes: int, priceMinor: Minor, left: int }),
    ),
  })
  .meta({ id: 'FlightOption' });

export const GroundOption = z.object({
  mode: z.enum(['train', 'bus', 'car']),
  name: z.string(),
  vehicleId: Id.nullable(),
  minutes: int,
  priceMinor: Minor,
  departsAt: Instant,
  problem: z.string().nullable(),
});

export const JetOption = z.object({
  vehicleId: Id.nullable(),
  name: z.string(),
  minutes: int,
  priceMinor: Minor,
  departsAt: Instant,
});

/* ---------- المركبات ---------- */

export const VehicleClassId = z.enum([
  'car',
  'suv',
  'sport',
  'luxury',
  'pickup',
  'truck',
  'yacht',
  'jet',
  'plane',
]);

export const VehicleOffer = z
  .object({
    model: z.string(),
    name: z.string(),
    about: z.string(),
    kind: VehicleClassId,
    kindName: z.string(),
    rarity: z.enum(['common', 'rare', 'limited']),
    image: z.string(),
    seats: int,
    priceMinor: Minor,
    /** رسوم التسجيل واللوحة ضمن السعر النهائي. */
    totalMinor: Minor,
    currency: Currency,
    rentMinor: Minor,
    /** null = متوفرة بلا حد. */
    left: int.nullable(),
    companyOnly: z.boolean(),
  })
  .meta({ id: 'VehicleOffer' });

export const Vehicle = z
  .object({
    id: Id,
    model: z.string(),
    name: z.string(),
    about: z.string(),
    kind: VehicleClassId,
    kindName: z.string(),
    rarity: z.enum(['common', 'rare', 'limited']),
    image: z.string(),
    seats: int,
    vin: z.string(),
    plate: z.string(),
    colour: z.string(),
    owner: z.string().nullable(),
    ownerKind: z.enum(['system', 'character', 'company']),
    mine: z.boolean(),
    city: CityRef,
    /** null لغير المالك قبل الفحص. */
    conditionPpm: int.nullable(),
    condition: z.string(),
    mileageKm: int,
    use: z.enum(['idle', 'rented', 'transit', 'trip', 'fleet']),
    busy: z.boolean(),
    insuredUntil: Instant.nullable(),
    until: Instant.nullable(),
    valueMinor: Minor,
    currency: Currency,
    costMinor: Minor,
    rentMinor: Minor,
    upkeepMinor: Minor,
  })
  .meta({ id: 'Vehicle' });

export const VehicleDetails = Vehicle.extend({
  repairMinor: Minor,
  premiumMinor: Minor,
  sellNowMinor: Minor,
  listing: z.object({ id: Id, priceMinor: Minor, currency: Currency }).nullable(),
  moves: z.array(z.object({ city: CityRef, priceMinor: Minor, minutes: int })),
  /** false = سجل الحوادث والإصلاح يظهر بعد الفحص. */
  fullHistory: z.boolean(),
  history: z.array(
    z.object({
      kind: z.string(),
      owner: z.string().nullable(),
      priceMinor: Minor.nullable(),
      detail: z.string().nullable(),
      at: Instant,
    }),
  ),
}).meta({ id: 'VehicleDetails' });

/* ---------- الحكومة ---------- */

const ServiceId = z.enum([
  'passport',
  'driving',
  'visa_gb',
  'residency_ae',
  'residency_gb',
  'support',
]);

export const OfficialDocument = z
  .object({
    id: Id,
    kind: z.enum(['passport', 'visa', 'residency', 'driving', 'flying']),
    name: z.string(),
    country: z.string(),
    number: z.string(),
    issuedAt: Instant,
    expiresAt: Instant,
    valid: z.boolean(),
  })
  .meta({ id: 'OfficialDocument', description: 'وثيقة افتراضية داخل اللعبة' });

export const ServiceRequest = z
  .object({
    id: Id,
    reference: z.string(),
    service: ServiceId,
    name: z.string(),
    status: z.enum(['draft', 'review', 'accepted', 'rejected', 'cancelled']),
    feeMinor: Minor,
    checks: z.array(Requirement),
    reason: z.string().nullable(),
    canAppeal: z.boolean(),
    appealed: z.boolean(),
    submittedAt: Instant.nullable(),
    dueAt: Instant.nullable(),
    decidedAt: Instant.nullable(),
    createdAt: Instant,
  })
  .meta({ id: 'ServiceRequest' });

export const CivicService = z
  .object({
    id: ServiceId,
    name: z.string(),
    about: z.string(),
    feeMinor: Minor,
    minutes: int,
    validDays: int.nullable(),
    amountMinor: Minor.nullable(),
    document: OfficialDocument.nullable(),
    checks: z.array(Requirement),
    eligible: z.boolean(),
    open: ServiceRequest.nullable(),
  })
  .meta({ id: 'CivicService' });

export const Fine = z
  .object({
    id: Id,
    reference: z.string(),
    kind: z.string(),
    subject: z.string(),
    amountMinor: Minor,
    status: z.enum(['open', 'paid', 'disputed', 'cancelled']),
    decision: z.string().nullable(),
    canDispute: z.boolean(),
    dueAt: Instant,
    createdAt: Instant,
    closedAt: Instant.nullable(),
  })
  .meta({ id: 'Fine' });

export const Restriction = z.object({
  id: Id,
  kind: z.enum(['travel', 'trade', 'custody']),
  reason: z.string(),
  startsAt: Instant,
  endsAt: Instant,
  /** القضية التي حكمت به، ومنها الاعتراض. */
  caseId: Id.nullable(),
});

/* ---------- خدمات المدينة ---------- */

export const Perk = z
  .object({
    id: z.string(),
    kind: z.enum(['health', 'hospitality', 'telecom']),
    name: z.string(),
    about: z.string(),
    priceMinor: Minor,
    /** التأمين الصحي من وظيفتك غطى نصف السعر، والسعر هنا بعده. */
    covered: z.boolean(),
    currency: Currency,
    hours: int,
    comfortPpm: int,
    activeUntil: Instant.nullable(),
  })
  .meta({ id: 'Perk' });

const Paid = z.object({ entryId: z.string().nullable(), balanceMinor: Minor });
const Government = z.object({
  services: z.array(CivicService),
  requests: z.array(ServiceRequest),
  documents: z.array(OfficialDocument),
  fines: z.array(Fine),
  restrictions: z.array(Restriction),
});

export const worldRoutes = {
  fxRates: route({
    method: 'GET',
    path: '/v1/fx',
    auth: 'player',
    summary: 'أسعار الصرف اليوم وتاريخها',
    response: z.object({ at: Instant, rates: z.array(FxRate), spreadBps: int, autoBps: int }),
  }),
  quoteFx: route({
    method: 'POST',
    path: '/v1/fx/quotes',
    auth: 'player',
    summary: 'عرض صرف بين حسابين لك',
    body: z.object({ fromAccountId: Id, toAccountId: Id, amountMinor: PositiveMinor }),
    response: FxQuote,
    errors: ['SAME_ACCOUNT', 'AMOUNT_TOO_SMALL'],
  }),
  confirmFx: route({
    method: 'POST',
    path: '/v1/fx/quotes/{id}/confirm',
    auth: 'player',
    idempotent: true,
    summary: 'تنفيذ الصرف بالسعر المعروض',
    params: byId,
    response: Paid,
    errors: ['QUOTE_EXPIRED', 'QUOTE_USED', 'INSUFFICIENT_FUNDS'],
  }),

  travel: route({
    method: 'GET',
    path: '/v1/travel',
    auth: 'player',
    summary: 'مدينتك ورحلاتك ومقارنة المدن',
    response: z.object({
      serverTime: Instant,
      city: CityRef,
      /** من وين ومتى تبدأ الرحلة الجاية، بعد آخر حجز مفتوح. */
      next: z.object({ city: CityRef, after: Instant }),
      open: z.array(Trip),
      past: z.array(Trip),
      cities: z.array(CityCompare),
    }),
  }),
  travelOptions: route({
    method: 'GET',
    path: '/v1/travel/options/{id}',
    auth: 'player',
    summary: 'كل طريقة توصلك لمدينة',
    params: z.object({ id: z.string().max(20) }),
    response: z.object({
      from: CityRef,
      to: CityRef,
      km: int,
      requirements: z.array(Requirement),
      flights: z.array(FlightOption),
      ground: z.array(GroundOption),
      jets: z.array(JetOption),
      refunds: z.array(z.object({ minutesBefore: int, percent: int })),
    }),
  }),
  bookTrip: route({
    method: 'POST',
    path: '/v1/travel/trips',
    auth: 'player',
    idempotent: true,
    summary: 'تأكيد حجز رحلة',
    body: z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('flight'),
        key: z.string().max(80),
        cabin: z.enum(['economy', 'business', 'first']),
        priceMinor: PositiveMinor,
        cardId: Id.optional(),
      }),
      z.object({
        kind: z.literal('ground'),
        to: z.string().max(20),
        mode: z.enum(['train', 'bus', 'car']),
        vehicleId: Id.nullable(),
        priceMinor: PositiveMinor,
      }),
      z.object({
        kind: z.literal('jet'),
        to: z.string().max(20),
        vehicleId: Id.nullable(),
        priceMinor: PositiveMinor,
      }),
    ]),
    response: Trip,
    errors: [
      'PRICE_CHANGED',
      'SOLD_OUT',
      'NOT_ELIGIBLE',
      'TRIP_OPEN',
      'TRAVEL_BANNED',
      'INSUFFICIENT_FUNDS',
      'CARD_LIMIT',
      'CARD_FROZEN',
      'STAGE_PASSED',
    ],
  }),
  trip: route({
    method: 'GET',
    path: '/v1/travel/trips/{id}',
    auth: 'player',
    summary: 'تفاصيل رحلة وتذكرتها',
    params: byId,
    response: Trip,
  }),
  cancelTrip: route({
    method: 'POST',
    path: '/v1/travel/trips/{id}/cancel',
    auth: 'player',
    idempotent: true,
    summary: 'إلغاء قبل الإقلاع واسترجاع حسب السياسة',
    params: byId,
    response: Trip,
    errors: ['STAGE_PASSED'],
  }),

  vehicleMarket: route({
    method: 'GET',
    path: '/v1/vehicles/market',
    auth: 'player',
    summary: 'وكالات المركبات في مدينتك اليوم',
    response: z.object({
      city: CityRef,
      currency: Currency,
      colours: z.array(z.string()),
      items: z.array(VehicleOffer),
    }),
  }),
  garage: route({
    method: 'GET',
    path: '/v1/vehicles',
    auth: 'player',
    summary: 'مركباتي ومركبات شركاتي',
    response: z.object({
      items: z.array(Vehicle),
      valueMinor: Minor,
      rentMinor: Minor,
      currency: Currency,
    }),
  }),
  vehicle: route({
    method: 'GET',
    path: '/v1/vehicles/{id}',
    auth: 'player',
    summary: 'مركبة بسجلها',
    params: byId,
    response: VehicleDetails,
  }),
  buyVehicle: route({
    method: 'POST',
    path: '/v1/vehicles',
    auth: 'player',
    idempotent: true,
    summary: 'شراء من الوكالة',
    body: z.object({
      model: z.string().max(30),
      colour: z.string().max(30),
      totalMinor: PositiveMinor,
      companyId: Id.optional(),
    }),
    response: VehicleDetails,
    errors: ['PRICE_CHANGED', 'SOLD_OUT', 'INSUFFICIENT_FUNDS', 'NOT_ELIGIBLE'],
  }),
  sellVehicle: route({
    method: 'POST',
    path: '/v1/vehicles/{id}/sell',
    auth: 'player',
    idempotent: true,
    summary: 'بيع فوري لمعرض المستعمل',
    params: byId,
    body: z.object({ priceMinor: PositiveMinor }),
    response: Paid,
    errors: ['PRICE_CHANGED', 'ASSET_BUSY'],
  }),
  repairVehicle: route({
    method: 'POST',
    path: '/v1/vehicles/{id}/repair',
    auth: 'player',
    idempotent: true,
    summary: 'إصلاح كامل',
    params: byId,
    body: z.object({ priceMinor: PositiveMinor }),
    response: VehicleDetails,
    errors: ['PRICE_CHANGED', 'ASSET_BUSY', 'INSUFFICIENT_FUNDS'],
  }),
  insureVehicle: route({
    method: 'POST',
    path: '/v1/vehicles/{id}/insure',
    auth: 'player',
    idempotent: true,
    summary: 'تأمين ثلاثين يوم',
    params: byId,
    body: z.object({ priceMinor: PositiveMinor }),
    response: VehicleDetails,
    errors: ['PRICE_CHANGED', 'INSUFFICIENT_FUNDS'],
  }),
  rentVehicle: route({
    method: 'POST',
    path: '/v1/vehicles/{id}/rent',
    auth: 'player',
    summary: 'تأجيرها أو إيقاف التأجير',
    params: byId,
    body: z.object({ on: z.boolean() }),
    response: VehicleDetails,
    errors: ['ASSET_BUSY'],
  }),
  moveVehicle: route({
    method: 'POST',
    path: '/v1/vehicles/{id}/move',
    auth: 'player',
    idempotent: true,
    summary: 'شحنها لمدينة ثانية',
    params: byId,
    body: z.object({ to: z.string().max(20), priceMinor: PositiveMinor }),
    response: VehicleDetails,
    errors: ['PRICE_CHANGED', 'ASSET_BUSY', 'INSUFFICIENT_FUNDS'],
  }),
  inspectVehicle: route({
    method: 'POST',
    path: '/v1/vehicles/{id}/inspect',
    auth: 'player',
    idempotent: true,
    summary: 'فحص مركبة معروضة قبل الشراء',
    params: byId,
    response: VehicleDetails,
    errors: ['INSUFFICIENT_FUNDS'],
  }),

  government: route({
    method: 'GET',
    path: '/v1/government',
    auth: 'player',
    summary: 'الخدمات والطلبات والوثائق والمخالفات',
    response: Government,
  }),
  requestService: route({
    method: 'POST',
    path: '/v1/government/requests',
    auth: 'player',
    idempotent: true,
    summary: 'طلب خدمة: مسودة أو تقديم',
    body: z.object({ service: ServiceId, submit: z.boolean() }),
    response: ServiceRequest,
    errors: ['NOT_ELIGIBLE', 'APPLIED_BEFORE', 'INSUFFICIENT_FUNDS'],
  }),
  submitRequest: route({
    method: 'POST',
    path: '/v1/government/requests/{id}/submit',
    auth: 'player',
    idempotent: true,
    summary: 'تقديم المسودة وسداد رسومها',
    params: byId,
    response: ServiceRequest,
    errors: ['NOT_ELIGIBLE', 'STAGE_PASSED', 'INSUFFICIENT_FUNDS'],
  }),
  cancelRequest: route({
    method: 'POST',
    path: '/v1/government/requests/{id}/cancel',
    auth: 'player',
    summary: 'حذف مسودة أو سحب طلب قبل القرار',
    params: byId,
    response: Ok,
    errors: ['STAGE_PASSED'],
  }),
  appealRequest: route({
    method: 'POST',
    path: '/v1/government/requests/{id}/appeal',
    auth: 'player',
    summary: 'اعتراض على الرفض مرة واحدة',
    params: byId,
    body: z.object({ note: Text(300).min(3) }),
    response: ServiceRequest,
    errors: ['STAGE_PASSED'],
  }),
  payFine: route({
    method: 'POST',
    path: '/v1/government/fines/{id}/pay',
    auth: 'player',
    idempotent: true,
    summary: 'سداد مخالفة',
    params: byId,
    response: Paid,
    errors: ['STAGE_PASSED', 'INSUFFICIENT_FUNDS'],
  }),
  disputeFine: route({
    method: 'POST',
    path: '/v1/government/fines/{id}/dispute',
    auth: 'player',
    summary: 'اعتراض على مخالفة',
    params: byId,
    body: z.object({ note: Text(300).min(3) }),
    response: Ok,
    errors: ['STAGE_PASSED'],
  }),

  perks: route({
    method: 'GET',
    path: '/v1/perks',
    auth: 'player',
    summary: 'الصحة والضيافة والاتصالات في مدينتك',
    response: z.object({
      city: CityRef,
      comfortPpm: int,
      maxComfortPpm: int,
      items: z.array(Perk),
    }),
  }),
  buyPerk: route({
    method: 'POST',
    path: '/v1/perks',
    auth: 'player',
    idempotent: true,
    summary: 'شراء خدمة بالبطاقة',
    body: z.object({ perk: z.string().max(30), priceMinor: PositiveMinor }),
    response: Paid,
    errors: ['PRICE_CHANGED', 'IN_FLIGHT', 'INSUFFICIENT_FUNDS', 'CARD_LIMIT', 'CARD_FROZEN'],
  }),
} as const;

export type FxRateDto = z.infer<typeof FxRate>;
export type FxQuoteDto = z.infer<typeof FxQuote>;
export type TripDto = z.infer<typeof Trip>;
export type CityCompareDto = z.infer<typeof CityCompare>;
export type FlightOptionDto = z.infer<typeof FlightOption>;
export type GroundOptionDto = z.infer<typeof GroundOption>;
export type JetOptionDto = z.infer<typeof JetOption>;
export type RequirementDto = z.infer<typeof Requirement>;
export type VehicleOfferDto = z.infer<typeof VehicleOffer>;
export type VehicleDto = z.infer<typeof Vehicle>;
export type VehicleDetailsDto = z.infer<typeof VehicleDetails>;
export type OfficialDocumentDto = z.infer<typeof OfficialDocument>;
export type ServiceRequestDto = z.infer<typeof ServiceRequest>;
export type CivicServiceDto = z.infer<typeof CivicService>;
export type FineDto = z.infer<typeof Fine>;
export type PerkDto = z.infer<typeof Perk>;
