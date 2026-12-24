import { z } from './zod.ts';
import { byId, route } from './define.ts';
import { Currency, Id, Instant, Minor, PositiveMinor } from './schemas.ts';

/** عقود شركات الطيران ومشاريع البناء (القسمان 22 و23). */

const int = z.number().int();
const Text = (max: number) => z.string().trim().max(max);
const Place = z.object({ id: z.string(), name: z.string() });

/* ---------- شركات الطيران ---------- */

const Seats = z.object({ economy: int, business: int, first: int });
export const Fares = z.object({ economy: Minor, business: Minor, first: Minor });
const FareInput = z.object({
  economy: PositiveMinor,
  business: PositiveMinor,
  first: PositiveMinor,
});
const Layout = z.enum(['economy', 'mixed', 'full']);

export const AirlineCard = z
  .object({
    id: Id,
    code: z.string(),
    name: z.string(),
    colour: z.string(),
    companyId: Id,
    companyName: z.string(),
    reputation: int,
    planes: int,
    routes: int,
    since: Instant,
  })
  .meta({ id: 'AirlineCard' });

export const AirlinePlane = z
  .object({
    id: Id,
    registration: z.string(),
    model: z.string(),
    name: z.string(),
    seats: Seats,
    rangeKm: int,
    layout: Layout,
    layoutName: z.string(),
    /** مستأجرة من النظام، وإلا فهي ملك الشركة. */
    leased: z.boolean(),
    leaseMinor: Minor,
    depositMinor: Minor,
    nextLeaseAt: Instant.nullable(),
    conditionPpm: int,
    /** تكلفة صيانتها الحين. صفر يعني ما تحتاج. */
    serviceMinor: Minor,
    routeId: Id.nullable(),
  })
  .meta({ id: 'AirlinePlane' });

export const RouteDay = z
  .object({
    day: z.string(),
    flights: int,
    seats: int,
    passengers: int,
    /** لاعبون حقيقيون من ضمن الركاب. */
    players: int,
    revenueMinor: Minor,
    fuelMinor: Minor,
    crewMinor: Minor,
    airportMinor: Minor,
    leaseMinor: Minor,
    netMinor: Minor,
  })
  .meta({ id: 'RouteDay' });

export const AirlineRoute = z
  .object({
    id: Id,
    planeId: Id,
    planeName: z.string(),
    from: Place,
    to: Place,
    km: int,
    minutes: int,
    everyMinutes: int,
    fares: Fares,
    referenceFares: Fares,
    status: z.enum(['active', 'paused', 'closed']),
    reason: z.string().nullable(),
    next: z.array(z.object({ flightNo: z.string(), from: Place, to: Place, departsAt: Instant })),
    booked: int,
    today: RouteDay,
    week: z.array(RouteDay),
  })
  .meta({ id: 'AirlineRoute' });

export const RoutePlan = z
  .object({
    from: Place,
    to: Place,
    km: int,
    minutes: int,
    everyMinutes: int,
    shortestMinutes: int,
    longestMinutes: int,
    fares: Fares,
    referenceFares: Fares,
    minFares: Fares,
    maxFares: Fares,
    /** شركات لاعبين ثانية على نفس المسار. */
    rivals: int,
    forecast: z.object({
      flights: int,
      seats: int,
      passengers: int,
      loadPpm: int,
      breakEvenPpm: int,
      revenueMinor: Minor,
      fuelMinor: Minor,
      crewMinor: Minor,
      airportMinor: Minor,
      leaseMinor: Minor,
      netMinor: Minor,
    }),
  })
  .meta({ id: 'RoutePlan', description: 'توقع يوم بالجدول والأسعار المختارة. مو وعد بربح' });

export const AirlineDetails = AirlineCard.extend({
  currency: Currency,
  network: z.array(z.object({ from: Place, to: Place, everyMinutes: int, fares: Fares })),
  /** للي يدير الشركة فقط. */
  desk: z
    .object({
      canSpend: z.boolean(),
      cashMinor: Minor,
      planes: z.array(AirlinePlane),
      routes: z.array(AirlineRoute),
      /** طيارات تملكها الشركة وما دخلت الأسطول. */
      free: z.array(
        z.object({
          vehicleId: Id,
          name: z.string(),
          plate: z.string(),
          seats: int,
          conditionPpm: int,
        }),
      ),
      models: z.array(
        z.object({
          model: z.string(),
          name: z.string(),
          seats: int,
          rangeKm: int,
          leaseMinor: Minor,
          depositMinor: Minor,
          buyMinor: Minor,
        }),
      ),
      layouts: z.array(z.object({ id: Layout, name: z.string() })),
      cities: z.array(Place),
      maxPlanes: int,
    })
    .nullable(),
}).meta({ id: 'AirlineDetails' });

/* ---------- البناء ---------- */

const Kind = z.enum([
  'shop',
  'office',
  'warehouse',
  'villa',
  'building',
  'factory',
  'hotel',
  'palace',
  'tower',
  'quarter',
]);
const PlanId = z.enum(['basic', 'standard', 'luxury']);
const Supply = z.enum(['local', 'import']);

export const BuildOption = z
  .object({
    kind: Kind,
    name: z.string(),
    hours: z.number(),
    /** سبب يمنعه على هذي الأرض، أو null. */
    problem: z.string().nullable(),
    area: int,
    costMinor: Minor,
    valueMinor: Minor,
    permitMinor: Minor,
    permitMinutes: int,
  })
  .meta({ id: 'BuildOption' });

export const BuildPlanChoice = z.object({
  id: PlanId,
  name: z.string(),
  text: z.string(),
  area: int,
  development: int,
  costMinor: Minor,
  feeMinor: Minor,
  valueMinor: Minor,
});

export const BuildStage = z
  .object({
    stage: int,
    name: z.string(),
    status: z.enum(['waiting', 'running', 'delivered', 'paid']),
    minutes: int,
    amountMinor: Minor,
    startsAt: Instant.nullable(),
    endsAt: Instant.nullable(),
    delay: z
      .object({
        minutes: int,
        reason: z.string(),
        fault: z.enum(['contractor', 'owner', 'weather']),
        canObject: z.boolean(),
        /** جواب الاعتراض إن انرفع. */
        answer: z.object({ accepted: z.boolean(), text: z.string() }).nullable(),
      })
      .nullable(),
    deductionMinor: Minor,
    report: z.string().nullable(),
    paidMinor: Minor,
    paidAt: Instant.nullable(),
  })
  .meta({ id: 'BuildStage' });

export const Project = z
  .object({
    id: Id,
    reference: z.string(),
    kind: Kind,
    kindName: z.string(),
    title: z.string(),
    propertyId: Id,
    cityId: z.string(),
    cityName: z.string(),
    districtName: z.string(),
    companyId: Id.nullable(),
    companyName: z.string().nullable(),
    currency: Currency,
    status: z.enum([
      'permit',
      'plan',
      'bids',
      'contract',
      'building',
      'payment',
      'done',
      'cancelled',
    ]),
    /** المرحلة الجارية من 0 إلى 4، أو null قبل التوقيع. */
    stage: int.nullable(),
    progressPpm: int,
    /** نهاية المرحلة الجارية، أو مراجعة التصريح. */
    dueAt: Instant.nullable(),
    paidMinor: Minor,
    priceMinor: Minor.nullable(),
    createdAt: Instant,
    closedAt: Instant.nullable(),
  })
  .meta({ id: 'Project' });

export const ProjectDetails = Project.extend({
  canSpend: z.boolean(),
  land: z.object({ area: int, valueMinor: Minor }),
  /** المبنى المتوقع بعد التسليم بقيمة اليوم. */
  result: z.object({ area: int, development: int, valueMinor: Minor }).nullable(),
  permitMinor: Minor,
  plans: z.array(BuildPlanChoice),
  plan: PlanId.nullable(),
  offers: z.array(
    z.object({
      contractorId: z.string(),
      name: z.string(),
      text: z.string(),
      reliabilityPercent: int,
      qualityPercent: int,
      priceMinor: Minor,
      hours: z.number(),
    }),
  ),
  supplies: z.array(z.object({ id: Supply, name: z.string(), text: z.string() })),
  contract: z
    .object({
      version: int,
      contractorId: z.string(),
      contractor: z.string(),
      supply: Supply,
      supplyName: z.string(),
      priceMinor: Minor,
      hours: z.number(),
      terms: z.array(z.string()),
      signedAt: Instant.nullable(),
    })
    .nullable(),
  autoPay: z.boolean(),
  stages: z.array(BuildStage),
  /** ما ينطلب لو أنهى المالك العقد الحين. null = ما ينفع الإنهاء. */
  cancelMinor: Minor.nullable(),
  reason: z.string().nullable(),
}).meta({ id: 'ProjectDetails' });

const airline = z.object({ airlineId: Id });
const ByPlane = airline.extend({ planeId: Id });
const ByRoute = airline.extend({ routeId: Id });

export const venturesRoutes = {
  airlines: route({
    method: 'GET',
    path: '/v1/airlines',
    auth: 'player',
    summary: 'شركات طيران اللاعبين، وشركاتي المؤهلة للتأسيس',
    response: z.object({
      items: z.array(AirlineCard),
      mine: z.array(Id),
      founding: z.object({
        feeRiyalMinor: Minor,
        sectors: z.array(z.string()),
        companies: z.array(
          z.object({ id: Id, name: z.string(), currency: Currency, feeMinor: Minor }),
        ),
      }),
    }),
  }),
  foundAirline: route({
    method: 'POST',
    path: '/v1/airlines',
    auth: 'player',
    summary: 'تأسيس شركة طيران تابعة لشركة قائمة',
    idempotent: true,
    body: z.object({
      companyId: Id,
      name: Text(40).min(2),
      code: z.string().regex(/^[A-Z]{2}$/),
      colour: z.string().regex(/^#[0-9A-F]{6}$/i),
      feeMinor: Minor,
    }),
    response: AirlineDetails,
    errors: [
      'NAME_TAKEN',
      'NAME_NOT_ALLOWED',
      'NOT_SUITABLE',
      'PRICE_CHANGED',
      'INSUFFICIENT_FUNDS',
      'COMPANY_BLOCKED',
      'LIMIT_REACHED',
    ],
  }),
  airline: route({
    method: 'GET',
    path: '/v1/airlines/{id}',
    auth: 'player',
    summary: 'شركة طيران: شبكتها، ومكتب الإدارة لمن يديرها',
    params: byId,
    response: AirlineDetails,
    errors: ['NOT_FOUND'],
  }),
  addPlane: route({
    method: 'POST',
    path: '/v1/airlines/{airlineId}/planes',
    auth: 'player',
    summary: 'إضافة طيارة مملوكة للأسطول أو استئجار طيارة',
    idempotent: true,
    params: airline,
    body: z.union([
      z.object({ vehicleId: Id, layout: Layout }),
      z.object({ model: z.string().max(40), layout: Layout, priceMinor: PositiveMinor }),
    ]),
    response: AirlineDetails,
    errors: ['NOT_FOUND', 'ASSET_BUSY', 'NOT_SUITABLE', 'PRICE_CHANGED', 'INSUFFICIENT_FUNDS'],
  }),
  returnPlane: route({
    method: 'DELETE',
    path: '/v1/airlines/{airlineId}/planes/{planeId}',
    auth: 'player',
    summary: 'إخراج طيارة من الأسطول. المستأجرة يرجع تأمينها',
    idempotent: true,
    params: ByPlane,
    response: AirlineDetails,
    errors: ['NOT_FOUND', 'ASSET_BUSY'],
  }),
  servicePlane: route({
    method: 'POST',
    path: '/v1/airlines/{airlineId}/planes/{planeId}/service',
    auth: 'player',
    summary: 'صيانة طيارة مملوكة',
    idempotent: true,
    params: ByPlane,
    body: z.object({ priceMinor: PositiveMinor }),
    response: AirlineDetails,
    errors: ['NOT_FOUND', 'PRICE_CHANGED', 'STAGE_PASSED', 'INSUFFICIENT_FUNDS'],
  }),
  previewRoute: route({
    method: 'POST',
    path: '/v1/airlines/{airlineId}/plan',
    auth: 'player',
    summary: 'توقع مسار بطيارة وجدول وأسعار. ما يغيّر شيئاً',
    params: airline,
    body: z.object({
      planeId: Id,
      from: z.string(),
      to: z.string(),
      everyMinutes: int.min(1).optional(),
      fares: FareInput.optional(),
    }),
    response: RoutePlan,
    errors: ['NOT_FOUND', 'OUT_OF_RANGE', 'VALIDATION'],
  }),
  openRoute: route({
    method: 'POST',
    path: '/v1/airlines/{airlineId}/routes',
    auth: 'player',
    summary: 'فتح مسار ذهاباً وإياباً بطيارة من الأسطول',
    idempotent: true,
    params: airline,
    body: z.object({
      planeId: Id,
      from: z.string(),
      to: z.string(),
      everyMinutes: int.min(1),
      fares: FareInput,
    }),
    response: AirlineDetails,
    errors: ['NOT_FOUND', 'ASSET_BUSY', 'OUT_OF_RANGE', 'FARE_OUT_OF_RANGE', 'COMPANY_BLOCKED'],
  }),
  editRoute: route({
    method: 'PATCH',
    path: '/v1/airlines/{airlineId}/routes/{routeId}',
    auth: 'player',
    summary: 'أسعار المسار، أو إيقافه وتشغيله. الإيقاف يرجّع فلوس الحجوزات كاملة',
    idempotent: true,
    params: ByRoute,
    body: z.object({
      fares: FareInput.optional(),
      status: z.enum(['active', 'paused']).optional(),
    }),
    response: AirlineDetails,
    errors: ['NOT_FOUND', 'FARE_OUT_OF_RANGE', 'STAGE_PASSED', 'COMPANY_BLOCKED'],
  }),
  closeRoute: route({
    method: 'DELETE',
    path: '/v1/airlines/{airlineId}/routes/{routeId}',
    auth: 'player',
    summary: 'إقفال مسار. الحجوزات اللي ما أقلعت ترجع فلوسها كاملة',
    idempotent: true,
    params: ByRoute,
    response: AirlineDetails,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),

  projects: route({
    method: 'GET',
    path: '/v1/projects',
    auth: 'player',
    summary: 'مشاريع البناء لي ولشركاتي، والأراضي الجاهزة للبناء',
    response: z.object({
      items: z.array(Project),
      lands: z.array(
        z.object({
          id: Id,
          title: z.string(),
          cityId: z.string(),
          cityName: z.string(),
          area: int,
          valueMinor: Minor,
          currency: Currency,
          companyName: z.string().nullable(),
        }),
      ),
    }),
  }),
  buildOptions: route({
    method: 'GET',
    path: '/v1/properties/{id}/build',
    auth: 'player',
    summary: 'وش ينفع يتبنى على الأرض، وتكلفته ومدته',
    params: byId,
    response: z.object({
      items: z.array(BuildOption),
      currency: Currency,
      area: int,
      cityId: z.string(),
    }),
    errors: ['NOT_FOUND', 'NOT_SUITABLE'],
  }),
  startProject: route({
    method: 'POST',
    path: '/v1/properties/{id}/build',
    auth: 'player',
    summary: 'طلب تصريح بناء ودفع رسومه',
    idempotent: true,
    params: byId,
    body: z.object({ kind: Kind, permitMinor: PositiveMinor }),
    response: ProjectDetails,
    errors: ['NOT_FOUND', 'NOT_SUITABLE', 'ASSET_BUSY', 'PRICE_CHANGED', 'INSUFFICIENT_FUNDS'],
  }),
  project: route({
    method: 'GET',
    path: '/v1/projects/{id}',
    auth: 'player',
    summary: 'مشروع بناء بمراحله وعقده',
    params: byId,
    response: ProjectDetails,
    errors: ['NOT_FOUND'],
  }),
  chooseBuildPlan: route({
    method: 'POST',
    path: '/v1/projects/{id}/plan',
    auth: 'player',
    summary: 'اختيار المخطط ودفع رسوم التصميم، وبعدها توصل عروض المقاولين',
    idempotent: true,
    params: byId,
    body: z.object({ plan: PlanId, feeMinor: PositiveMinor }),
    response: ProjectDetails,
    errors: ['NOT_FOUND', 'STAGE_PASSED', 'PRICE_CHANGED', 'INSUFFICIENT_FUNDS'],
  }),
  chooseContractor: route({
    method: 'POST',
    path: '/v1/projects/{id}/offer',
    auth: 'player',
    summary: 'اختيار المقاول والمواد. ينشئ نسخة عقد جديدة للمراجعة',
    idempotent: true,
    params: byId,
    body: z.object({ contractorId: z.string().max(20), supply: Supply }),
    response: ProjectDetails,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),
  signBuild: route({
    method: 'POST',
    path: '/v1/projects/{id}/sign',
    auth: 'player',
    summary: 'توقيع نسخة محددة من العقد وبدء التنفيذ',
    idempotent: true,
    params: byId,
    body: z.object({ version: int, autoPay: z.boolean() }),
    response: ProjectDetails,
    errors: ['NOT_FOUND', 'STAGE_PASSED', 'CONTRACT_CHANGED'],
  }),
  payBuildStage: route({
    method: 'POST',
    path: '/v1/projects/{id}/pay',
    auth: 'player',
    summary: 'دفعة مرحلة مكتملة وموثقة',
    idempotent: true,
    params: byId,
    body: z.object({ stage: int, amountMinor: PositiveMinor }),
    response: ProjectDetails,
    errors: ['NOT_FOUND', 'STAGE_PASSED', 'PRICE_CHANGED', 'INSUFFICIENT_FUNDS'],
  }),
  setBuildAutoPay: route({
    method: 'PATCH',
    path: '/v1/projects/{id}',
    auth: 'player',
    summary: 'الدفع التلقائي لدفعات المراحل بعد توثيقها',
    idempotent: true,
    params: byId,
    body: z.object({ autoPay: z.boolean() }),
    response: ProjectDetails,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),
  objectDelay: route({
    method: 'POST',
    path: '/v1/projects/{id}/objection',
    auth: 'player',
    summary: 'اعتراض على تأخير مرحلة. الجواب مسبب من سجل الموقع والعقد',
    idempotent: true,
    params: byId,
    body: z.object({ stage: int, note: Text(300) }),
    response: ProjectDetails,
    errors: ['NOT_FOUND', 'STAGE_PASSED'],
  }),
  cancelProject: route({
    method: 'DELETE',
    path: '/v1/projects/{id}',
    auth: 'player',
    summary: 'إنهاء المشروع. بعد التوقيع يُدفع العمل المنجز وتعويض المقاول',
    idempotent: true,
    params: byId,
    query: z.object({ amountMinor: Minor }),
    response: ProjectDetails,
    errors: ['NOT_FOUND', 'STAGE_PASSED', 'PRICE_CHANGED', 'INSUFFICIENT_FUNDS'],
  }),
};

export type AirlineCardDto = z.output<typeof AirlineCard>;
export type AirlinePlaneDto = z.output<typeof AirlinePlane>;
export type AirlineRouteDto = z.output<typeof AirlineRoute>;
export type AirlineDetailsDto = z.output<typeof AirlineDetails>;
export type RouteDayDto = z.output<typeof RouteDay>;
export type RoutePlanDto = z.output<typeof RoutePlan>;
export type FaresDto = z.output<typeof Fares>;
export type BuildOptionDto = z.output<typeof BuildOption>;
export type BuildStageDto = z.output<typeof BuildStage>;
export type ProjectDto = z.output<typeof Project>;
export type ProjectDetailsDto = z.output<typeof ProjectDetails>;
