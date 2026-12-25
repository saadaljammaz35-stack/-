/**
 * التشغيل (القسم 34): إيقاف مؤقت لوحدة معطلة، ومراجعة ثانية للقرارات الكبيرة، وصورة السوق.
 *
 * الإيقاف يمنع عمليات جديدة بس. القراءة والإيصالات والاعتراضات والإلغاء وسداد المستحق تبقى مفتوحة،
 * والمواعيد المجدولة مثل الراتب والتسوية تكمل. القضاء والبلاغات ما لها إيقاف أصلاً.
 */
import type { ModuleId } from './modules.ts';

export interface PauseArea {
  readonly name: string;
  /** أيقونات الجوال اللي تتأثر. */
  readonly modules: readonly ModuleId[];
  readonly prefixes: readonly `/v1/${string}`[];
}

export const PAUSE_AREAS = {
  transfers: {
    name: 'التحويلات والدفع',
    modules: [],
    prefixes: ['/v1/transfers', '/v1/transfer-schedules', '/v1/payment-requests', '/v1/pay'],
  },
  fx: { name: 'صرف العملات', modules: [], prefixes: ['/v1/fx'] },
  savings: { name: 'الادخار والودائع', modules: [], prefixes: ['/v1/savings'] },
  financing: {
    name: 'التمويل',
    modules: ['installments', 'credit'],
    prefixes: ['/v1/financing', '/v1/loans', '/v1/credit'],
  },
  banks: { name: 'بنوك اللاعبين', modules: ['second_bank'], prefixes: ['/v1/banks'] },
  jobs: { name: 'الوظائف', modules: ['jobs'], prefixes: ['/v1/careers'] },
  freelance: { name: 'العمل الحر', modules: ['freelance'], prefixes: ['/v1/freelance'] },
  study: { name: 'الدراسة', modules: ['study'], prefixes: ['/v1/study'] },
  market: {
    name: 'سوق المدينة وعروض اللاعبين',
    modules: ['city_market', 'groceries'],
    prefixes: ['/v1/market', '/v1/belongings', '/v1/listings', '/v1/offers', '/v1/wanted'],
  },
  property: { name: 'العقارات', modules: ['real_estate'], prefixes: ['/v1/properties'] },
  projects: { name: 'مشاريع البناء', modules: ['projects'], prefixes: ['/v1/projects'] },
  companies: {
    name: 'الشركات والمتاجر',
    modules: ['company_hub', 'storefront'],
    prefixes: [
      '/v1/companies',
      '/v1/proposals',
      '/v1/company-jobs',
      '/v1/company-employees',
      '/v1/company-applicants',
      '/v1/branches',
      '/v1/licences',
    ],
  },
  auctions: { name: 'المزادات', modules: ['auctions'], prefixes: ['/v1/auctions'] },
  stocks: {
    name: 'سوق الأسهم',
    modules: ['stocks', 'portfolio'],
    prefixes: [
      '/v1/stocks',
      '/v1/stock-orders',
      '/v1/stock-alerts',
      '/v1/stock-offers',
      '/v1/stock-subscriptions',
    ],
  },
  travel: {
    name: 'السفر والحجوزات',
    modules: ['aviation', 'booking', 'road_transport', 'rival_airline'],
    prefixes: ['/v1/travel'],
  },
  airlines: { name: 'شركات الطيران', modules: [], prefixes: ['/v1/airlines'] },
  vehicles: { name: 'المركبات', modules: ['garage'], prefixes: ['/v1/vehicles'] },
  government: {
    name: 'الخدمات الحكومية',
    modules: ['government'],
    prefixes: ['/v1/government'],
  },
  perks: {
    name: 'الصحة والضيافة والاتصالات',
    modules: ['health', 'hospitality', 'telecom'],
    prefixes: ['/v1/perks'],
  },
  contests: { name: 'الفعاليات', modules: ['contests'], prefixes: ['/v1/contests'] },
  clubs: { name: 'الأندية', modules: ['clubs'], prefixes: ['/v1/clubs', '/v1/teams'] },
  community: {
    name: 'المجتمع',
    modules: ['community'],
    prefixes: ['/v1/social', '/v1/media'],
  },
  messages: { name: 'الرسائل', modules: ['messages'], prefixes: ['/v1/messages'] },
  store: {
    name: 'الجواهر والعضوية',
    modules: ['store', 'membership'],
    prefixes: ['/v1/store', '/v1/membership', '/v1/goals', '/v1/referral'],
  },
} as const satisfies Record<string, PauseArea>;

export type PauseAreaId = keyof typeof PAUSE_AREAS;
export const PAUSE_AREA_IDS = Object.keys(PAUSE_AREAS) as [PauseAreaId, ...PauseAreaId[]];

/**
 * حقوق ما يوقفها شي: سحب وإلغاء، واعتراض، وسداد المستحق، واستلام المدفوع، ومعاينة بلا أثر.
 * اختبار العقود يتأكد أن كل اسم هنا مسار موجود داخل وحدة قابلة للإيقاف.
 */
export const NEVER_PAUSED = [
  'cancelSchedule',
  'cancelPaymentRequest',
  'closeGoal',
  'breakDeposit',
  'payLoan',
  'settleLoan',
  'rescheduleLoan',
  'disputeLoan',
  'appealCredit',
  'reviewBankRestriction',
  'closeBank',
  'declineOffer',
  'resign',
  'attend',
  'requestLeave',
  'cancelLeave',
  'objectDeduction',
  'objectReview',
  'collectFreelance',
  'cancelListing',
  'cancelOffer',
  'cancelWanted',
  'payBuildStage',
  'objectDelay',
  'cancelProject',
  'cancelDraft',
  'payClaims',
  'closeJob',
  'closeBranch',
  'cancelAuction',
  'cancelOrder',
  'cancelSubscription',
  'removeStockAlert',
  'cancelTrip',
  'closeRoute',
  'returnPlane',
  'cancelRequest',
  'appealRequest',
  'payFine',
  'disputeFine',
  'answerContest',
  'appealContest',
  'leaveClub',
  'closeClub',
  'deletePost',
  'appealPost',
  'mutePlayer',
  'stopCampaign',
  'deleteMessage',
  'leaveThread',
  'readThread',
  'refundItem',
  'cancelMembership',
  'sandboxMembership',
] as const;

/** الوحدة اللي يتبعها المسار، أو null لو ما ينوقف. */
export function pauseAreaOf(route: string, path: string): PauseAreaId | null {
  if ((NEVER_PAUSED as readonly string[]).includes(route)) return null;
  return (
    PAUSE_AREA_IDS.find((id) =>
      PAUSE_AREAS[id].prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`)),
    ) ?? null
  );
}
