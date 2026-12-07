import type { Messages } from './ar';

/**
 * Light Najdi overrides for casual interface copy only. Everything not listed
 * falls back to Modern Standard Arabic. Safety, data-quality, legal and warning
 * messages are deliberately NOT overridden: they stay in clear Fusha.
 */
export const arNajdi: Partial<Messages> = {
  'welcome.title': 'يا هلا بك في ظِلّ',
  'welcome.start': 'يلا نبدأ',
  'home.heroTitle': 'وين وجهتك؟',
  'places.goHere': 'ودّني هنا',
  'home.heroSubtitle': 'خلّنا نلقى لك طريق أكثر ظل',
  'home.findRoute': 'دوّر لي طريق مظلل',
  'home.weatherTitle': 'الجو الحين',
  'home.myLocation': 'موقعي الحين',
  'home.quickServices': 'خدمات قريبة منك',
  'home.selectBoth': 'حدد من وين وعلى وين أول.',
  'service.water': 'مويه',
  'services.title': 'أقرب الخدمات لك',
  'routes.planning': 'لحظة، نحسب لك الطرق…',
  'routes.why': 'ليش هالطريق؟',
  'routes.start': 'يلا نمشي',
  'status.NO_ROUTE': 'ما لقينا مسار مناسب',
  'map.now': 'الحين',
  'common.retry': 'جرّب مرة ثانية',
};

/** Supported locales. Further languages (ur, id, tr, fr, bn) are added as files here only once translated AND reviewed — see locales/README.md. */
export const SUPPORTED_LOCALES = ['ar', 'ar-najdi', 'en'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
