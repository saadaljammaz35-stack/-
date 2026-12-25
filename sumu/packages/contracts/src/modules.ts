/**
 * سجل وحدات الجوال: معرّف الوظيفة مفصول عن الاسم والرسم (القسم 6).
 *
 * الترتيب هنا هو الترتيب المعتمد من اليمين إلى اليسار. أسماء التطبيقات السعودية في الصورة 03
 * تعيين مواضع فقط، والأسماء المعروضة أدناه أصلية. جدول المطابقة في docs/DESIGN.md.
 *
 * `live` لا يصير true إلا لوحدة لها مسار يعمل من البداية للنهاية ومختبر.
 */
export type Placement = 'featured' | 'grid' | 'other' | 'system';

export interface ModuleDef {
  readonly id: ModuleId;
  readonly name: string;
  readonly placement: Placement;
  /** المرحلة التي يُبنى فيها المسار الكامل. */
  readonly phase: 1 | 2 | 3 | 4 | 5;
  readonly live: boolean;
  /** لا يجوز إخفاؤها من الجوال (القسم 5). */
  readonly pinned?: true;
}

export const MODULE_IDS = [
  'city_market',
  'real_estate',
  'aviation',
  'main_bank',
  'identity',
  'contracts',
  'documents',
  'stocks',
  'storefront',
  'company_hub',
  'shipments',
  'second_bank',
  'health',
  'news',
  'hospitality',
  'booking',
  'road_transport',
  'rival_airline',
  'telecom',
  'delivery',
  'groceries',
  'extra_account',
  'portfolio',
  'installments',
  'tasks',
  'jobs',
  'study',
  'freelance',
  'projects',
  'auctions',
  'garage',
  'government',
  'courts',
  'contests',
  'leaders',
  'community',
  'messages',
  'clubs',
  'membership',
  'store',
  'credit',
  'trader_tools',
  'notes',
  'games',
  'transactions',
  'notifications',
  'settings',
] as const;

export type ModuleId = (typeof MODULE_IDS)[number];

function mod(
  id: ModuleId,
  name: string,
  placement: Placement,
  phase: ModuleDef['phase'],
  extra: { live?: boolean; pinned?: true } = {},
): ModuleDef {
  return {
    id,
    name,
    placement,
    phase,
    live: extra.live ?? false,
    ...(extra.pinned ? { pinned: true } : {}),
  };
}

export const MODULES: readonly ModuleDef[] = [
  mod('city_market', 'سوق المدينة', 'featured', 3, { live: true }),
  mod('real_estate', 'العقارات', 'featured', 3, { live: true }),
  mod('aviation', 'الطيران', 'featured', 4, { live: true }),

  mod('main_bank', 'بنك سمو', 'grid', 1, { live: true, pinned: true }),
  mod('identity', 'هويتي', 'grid', 1, { live: true, pinned: true }),
  mod('contracts', 'توقيع العقود', 'grid', 2, { live: true }),
  mod('documents', 'وثائقي', 'grid', 2, { live: true }),
  mod('stocks', 'سوق الأسهم', 'grid', 4, { live: true }),
  mod('storefront', 'متجري', 'grid', 3, { live: true }),
  mod('company_hub', 'منشآتي', 'grid', 3, { live: true }),
  mod('shipments', 'الشحنات', 'grid', 3, { live: true }),
  mod('second_bank', 'بنك المدى', 'grid', 4, { live: true }),
  mod('health', 'الصحة', 'grid', 4, { live: true }),
  mod('news', 'الأخبار', 'grid', 5, { live: true }),
  mod('hospitality', 'الضيافة', 'grid', 4, { live: true }),

  mod('booking', 'الحجوزات', 'other', 4, { live: true }),
  mod('road_transport', 'النقل', 'other', 4, { live: true }),
  mod('rival_airline', 'طيران الأفق', 'other', 4, { live: true }),
  mod('telecom', 'الاتصالات', 'other', 4, { live: true }),
  mod('delivery', 'التوصيل', 'other', 3, { live: true }),
  mod('groceries', 'المقاضي', 'other', 3, { live: true }),
  mod('extra_account', 'حساب إضافي', 'other', 2, { live: true }),
  mod('portfolio', 'محفظتي', 'other', 4, { live: true }),
  mod('installments', 'الأقساط', 'other', 4, { live: true }),

  mod('jobs', 'الوظائف', 'system', 2, { live: true }),
  mod('freelance', 'العمل الحر', 'system', 2, { live: true }),
  mod('study', 'الدراسة', 'system', 2, { live: true }),
  mod('projects', 'المشاريع', 'system', 4, { live: true }),
  mod('auctions', 'المزادات', 'system', 3, { live: true }),
  mod('garage', 'المركبات', 'system', 4, { live: true }),
  mod('government', 'الخدمات الحكومية', 'system', 4, { live: true }),
  mod('courts', 'المحاكم', 'system', 4, { live: true }),
  mod('contests', 'الفعاليات', 'system', 5, { live: true }),
  mod('leaders', 'الصدارة', 'system', 5, { live: true }),
  mod('community', 'المجتمع', 'system', 5, { live: true }),
  mod('messages', 'الرسائل', 'system', 5, { live: true }),
  mod('clubs', 'الأندية', 'system', 5, { live: true }),
  mod('membership', 'العضوية', 'system', 5, { live: true }),
  mod('store', 'الجواهر', 'system', 5, { live: true }),
  mod('credit', 'الائتمان', 'system', 4, { live: true }),
  mod('trader_tools', 'أدوات التاجر', 'system', 3, { live: true }),
  mod('games', 'الألعاب', 'system', 5, { live: true }),
  mod('notes', 'الملاحظات', 'system', 5, { live: true }),
  mod('tasks', 'المهام', 'system', 1, { live: true }),
  mod('transactions', 'العمليات', 'system', 1, { live: true }),
  mod('notifications', 'التنبيهات', 'system', 1, { live: true }),
  mod('settings', 'الإعدادات', 'system', 1, { live: true, pinned: true }),
];

export type ModuleStatus = 'live' | 'preview' | 'hidden';

/** عالم اللعب يخفي غير المبني، وعالم العرض يظهره في موضعه المعتمد مع بيان أنه لم يُبنَ بعد. */
export function moduleStatus(module: ModuleDef, worldKind: 'play' | 'demo'): ModuleStatus {
  if (module.live) return 'live';
  if (worldKind === 'demo' && module.placement !== 'system') return 'preview';
  return 'hidden';
}

export interface PhoneLayout {
  readonly apps: readonly ModuleId[];
  readonly other: readonly ModuleId[];
}

/** الترتيب الافتراضي المعتمد. في عالم اللعب تنضم الوحدات النظامية المبنية لشبكة «تطبيقاتي». */
export function defaultLayout(worldKind: 'play' | 'demo'): PhoneLayout {
  const visible = MODULES.filter((module) => moduleStatus(module, worldKind) !== 'hidden');
  const ids = (placement: Placement) =>
    visible.filter((module) => module.placement === placement).map((module) => module.id);
  return {
    apps: worldKind === 'demo' ? ids('grid') : [...ids('grid'), ...ids('system')],
    other: ids('other'),
  };
}

/**
 * يدمج ترتيب اللاعب المحفوظ مع الوحدات المتاحة الآن: يحذف ما اختفى، ويلحق الجديد بآخر مجموعته،
 * ويعيد المثبّت إن سقط لأي سبب. لذلك لا يخسر اللاعب ترتيبه عند إضافة وحدات في تحديث لاحق.
 */
export function resolveLayout(
  worldKind: 'play' | 'demo',
  saved: (PhoneLayout & { readonly removed?: readonly ModuleId[] }) | null,
): PhoneLayout {
  const base = defaultLayout(worldKind);
  if (saved === null) return base;
  const available = new Set<ModuleId>([
    ...base.apps,
    ...base.other,
    ...MODULES.filter(
      (module) => module.placement === 'system' && moduleStatus(module, worldKind) === 'live',
    ).map((module) => module.id),
  ]);
  const seen = new Set<ModuleId>();
  const keep = (list: readonly ModuleId[]) =>
    list.filter((id) => available.has(id) && !seen.has(id) && seen.add(id) !== undefined);
  const apps = keep(saved.apps);
  const other = keep(saved.other);
  const removed = new Set(saved.removed ?? []);
  const isPinned = (id: ModuleId) => MODULES.find((module) => module.id === id)?.pinned === true;
  const missing = (list: readonly ModuleId[]) =>
    list.filter((id) => !seen.has(id) && (!removed.has(id) || isPinned(id)));
  return { apps: [...apps, ...missing(base.apps)], other: [...other, ...missing(base.other)] };
}
