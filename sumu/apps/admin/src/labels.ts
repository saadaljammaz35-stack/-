/** أسماء عربية للرموز الداخلية. الرمز غير المعروف يظهر كما هو حتى لا يختفي شي عن المشرف. */
const LABELS: Readonly<Record<string, string>> = {
  // أدوار
  owner: 'المالك',
  finance: 'المالية',
  support: 'الدعم',
  content: 'المحتوى',
  events: 'الفعاليات',
  auditor: 'المراجع',
  // معاملات
  transfer: 'حوالة',
  task_reward: 'مكافأة مهمة',
  budget_top_up: 'تمويل ميزانية التدريب',
  compensation: 'تعويض',
  reversal: 'عكس قيد',
  opening: 'رصيد افتتاحي',
  salary: 'راتب',
  rent_income: 'إيجار',
  property_purchase: 'شراء عقار',
  // حسابات الدفتر
  customer: 'حساب لاعب',
  issuance: 'حساب الإصدار',
  treasury: 'الخزينة',
  training_budget: 'ميزانية التدريب',
  fees: 'دخل الرسوم',
  market: 'السوق',
  // مهام مجدولة
  'ledger.reconcile': 'مطابقة الدفتر',
  'demo.purge': 'تنظيف عوالم العرض',
  housekeeping: 'صيانة دورية',
  'payroll.run': 'صرف الرواتب',
  'freelance.auto': 'الجمع التلقائي',
  'freelance.full': 'تنبيه الخزنة الممتلئة',
  'study.finish': 'إنهاء الدورات',
  'savings.auto': 'الادخار التلقائي',
  'deposits.mature': 'استحقاق الودائع',
  'memberships.ended': 'انتهاء الباقات',
  'business.open': 'افتتاح الفروع',
  'business.tick': 'مبيعات الفروع',
  'business.day': 'إقفال أيام الشركات',
  'business.claims': 'متابعة الشركات المتعثرة',
  'companies.drafts': 'انتهاء عقود التأسيس',
  'companies.proposals': 'إقفال التصويت',
  'shipments.arrive': 'وصول الشحنات',
  'production.finish': 'إنهاء التصنيع',
  'property.rounds': 'جولات العقار',
  'property.restock': 'عقارات السوق',
  'market.expire': 'انتهاء العروض',
  'auctions.close': 'إقفال المزادات',
  'auctions.weekly': 'مزاد الجمعة',
  'trips.land': 'وصول الرحلات',
  'government.decide': 'قرارات الخدمات',
  'vehicles.rounds': 'جولات المركبات',
  'loans.collect': 'تحصيل الأقساط',
  'credit.watch': 'متابعة السجل الائتماني',
  'banks.day': 'إقفال يوم البنوك',
  'banks.watch': 'رقابة البنوك',
  'banks.payouts': 'صرف ضمان الودائع',
  'exchange.tick': 'جولات الأسهم',
  'exchange.offers': 'إقفال الاكتتابات',
  'exchange.index': 'مؤشرات الأسواق',
  'exchange.watch': 'رقابة التداول',
  queued: 'بالانتظار',
  running: 'تشتغل',
  done: 'خلصت',
  dead: 'متوقفة',
  // لاعبون
  active: 'فعّال',
  suspended: 'موقوف',
  deleted: 'محذوف',
  play: 'عالم اللعب',
  player: 'لاعب',
  dev: 'حساب تطوير',
  // إعدادات
  approved: 'معتمد',
  proposed: 'مقترح',
  // سجل الإدارة
  'admin.create': 'إنشاء مشرف',
  'admin.login': 'دخول مشرف',
  'player.suspended': 'إيقاف لاعب',
  'player.active': 'تفعيل لاعب',
  'player.compensate': 'تعويض لاعب',
  'job.retry': 'إعادة مهمة',
  'ledger.check': 'فحص الدفتر',
  'setting.change': 'تغيير إعداد',
  'bank.restrict': 'تقييد نشاط بنك',
  'bank.lift': 'رفع قيد بنك',
  'bank.liquidate': 'تصفية بنك',
  'stock.halt': 'إيقاف تداول سهم',
  'stock.resume': 'استئناف تداول سهم',
  'stock_flag.cleared': 'بلاغ تداول سليم',
  'stock_flag.confirmed': 'بلاغ تداول مؤكد',
  // البنوك
  system: 'بنك النظام',
  private: 'بنك خاص',
  open: 'مفتوح',
  restricted: 'عليه قيد',
  closed: 'مقفل',
  lending: 'التمويل',
  deposits: 'الودائع',
  accounts: 'فتح الحسابات',
  // الأسهم
  'market.riyadh': 'الرياض',
  'market.dubai': 'دبي',
  'market.london': 'لندن',
  'stock.offering': 'اكتتاب',
  'stock.listed': 'يتداول',
  'stock.halted': 'موقوف',
  'stock.delisted': 'منشطب',
  circular: 'تداول دائري',
  linked: 'أطراف مرتبطة',
  'flag.open': 'ينتظر مراجعة',
  'flag.cleared': 'سليم',
  'flag.confirmed': 'مؤكد',
};

export const label = (code: string) => LABELS[code] ?? code;

/** أسماء حقول الإعدادات المركبة. */
export const FIELD: Readonly<Record<string, string>> = {
  flatMinor: 'رسم ثابت',
  bps: 'نسبة (بالعشرة آلاف)',
  minMinor: 'أقل حوالة',
  perTransferMinor: 'حد الحوالة',
  perDayMinor: 'حد اليوم',
};

/** أثر التغيير بلغة واضحة، يقرؤه المشرف قبل ما يأكد. */
const IMPACT: Readonly<Record<string, string>> = {
  'transfer.quote_ttl_seconds':
    'يطبّق على العروض الجديدة. العروض المفتوحة تكمل بمدتها، والقيمة القصيرة تزيد طلبات إعادة الموافقة.',
  'transfer.limits':
    'يطبّق على كل تحويل جديد لكل اللاعبين. الحوالات المنفّذة ما تتغير، واللي تعدّى الحد الجديد يوقف لين بداية يومه.',
  'task.training_budget_top_up_minor':
    'مقدار الدفعة الجديدة من حساب الإصدار إلى ميزانية المهام إذا خلصت. يدخل في العرض النقدي.',
  'auth.session_days': 'يطبّق على الجلسات الجديدة فقط. الأجهزة المسجلة تكمل بمدتها.',
  'auth.admin_session_hours': 'يطبّق على دخول المشرفين القادم.',
  'demo.world_hours': 'يطبّق على عوالم العرض الجديدة. ما له علاقة بأموال اللاعبين.',
};

export const impactOf = (key: string) =>
  IMPACT[key] ?? 'يسري على العمليات الجديدة من موعده فقط، وما يغيّر أي قيد سابق.';
