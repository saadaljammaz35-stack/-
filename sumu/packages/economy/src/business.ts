/**
 * الشركات والفروع والتصنيع (الأقسام 18 و19 و20).
 *
 * كل قطاع له زبائنه ومنتجاته ومدخلاته ورخصته ووظائفه وموسمه ومخاطره، فالفرق بينها في التشغيل
 * لا في الاسم. الأرقام مقترحة للمعايرة بالمحاكاة. لا يوجد ربح مضمون: الطلب محدود لكل مدينة
 * ويتقاسمه المنافسون بالسعر والموقع والجودة والسمعة.
 */
import type { FieldId } from './careers.ts';
import { goodOf, localMinor, shopPriceMinor, wholesaleMinor } from './goods.ts';
import { dayIndex, unitOf, wave } from './noise.ts';
import { CITIES, districtOf, isCityId } from './places.ts';
import type { PropertyType } from './property.ts';

/** store يبيع من مخزونه، وfactory وfarm ينتجان بوصفات، وservice يبيع طاقة فريقه. */
export type SectorModel = 'store' | 'factory' | 'farm' | 'service';

export interface ServiceDef {
  readonly id: string;
  readonly name: string;
  readonly unit: string;
  /** السعر المرجعي بالريال قبل مستوى المدينة. */
  readonly price: number;
  readonly pool: number;
  readonly elasticity: number;
  /** ساعات عمل يحتاجها المنتج الواحد. */
  readonly labour: number;
  /** سلع تنصرف مع كل وحدة، من مخزون الفرع. */
  readonly uses?: Readonly<Record<string, number>>;
  /** تكلفة مباشرة أخرى بالمئة من السعر المرجعي. */
  readonly directPct: number;
}

const service = (
  id: string,
  name: string,
  unit: string,
  price: number,
  pool: number,
  labour: number,
  extra: { uses?: Readonly<Record<string, number>>; elasticity?: number; directPct?: number } = {},
): ServiceDef => ({
  id,
  name,
  unit,
  price,
  pool,
  labour,
  elasticity: extra.elasticity ?? 1.5,
  directPct: extra.directPct ?? 6,
  ...(extra.uses === undefined ? {} : { uses: extra.uses }),
});

export const SERVICES: readonly ServiceDef[] = [
  service('support_contract', 'عقد دعم تقني', 'عقد', 640, 2.1, 1.6),
  service('app', 'تطوير تطبيق', 'مشروع', 6_800, 0.26, 14, { elasticity: 1.3 }),
  service('delivery', 'توصيل طرد', 'طرد', 28, 52, 0.09, { uses: { fuel: 0.015 } }),
  service('freight', 'نقل بضائع', 'رحلة', 920, 1.7, 2.2, { uses: { fuel: 1.1, spares: 0.05 } }),
  service('brokerage', 'وساطة عقارية', 'صفقة', 3_400, 0.44, 7, { elasticity: 1.2 }),
  service('management', 'إدارة أملاك', 'عقد', 460, 2.4, 1.2, { uses: { spares: 0.15 } }),
  service('campaign', 'حملة إعلانية', 'حملة', 5_400, 0.36, 11, { elasticity: 1.4, directPct: 12 }),
  service('content', 'إنتاج محتوى', 'عمل', 780, 2.1, 1.9),
  service('gym', 'اشتراك نادي رياضي', 'اشتراك', 210, 9, 0.45, { directPct: 10 }),
  service('coaching', 'تدريب خاص', 'حصة', 130, 11, 0.32),
  service('clinic', 'كشف عيادة', 'زيارة', 180, 16, 0.42, {
    uses: { medical: 0.12 },
    elasticity: 1.1,
  }),
  service('lab', 'تحليل مخبري', 'فحص', 260, 8, 0.4, { uses: { medical: 0.4 }, elasticity: 1.1 }),
  service('lesson', 'درس تعليمي', 'درس', 95, 17, 0.24, { uses: { books: 0.12 } }),
  service('course_seat', 'مقعد دورة', 'مقعد', 980, 2.1, 2.2, { uses: { books: 1 } }),
  service('power', 'كهرباء صناعية', 'ميغاواط', 230, 210, 0.05, {
    uses: { fuel: 1.05, spares: 0.02 },
    elasticity: 0.6,
    directPct: 4,
  }),
  service('internet', 'اشتراك إنترنت', 'اشتراك', 230, 29, 0.09, {
    uses: { spares: 0.06 },
    elasticity: 1.7,
    directPct: 16,
  }),
  service('mobile_plan', 'باقة جوال', 'باقة', 78, 76, 0.03, { elasticity: 1.9, directPct: 18 }),
  service('room', 'ليلة فندقية', 'ليلة', 460, 13.5, 0.42, {
    uses: { linen: 0.05 },
    elasticity: 1.8,
  }),
  service('tour', 'جولة سياحية', 'جولة', 280, 9, 0.6, { uses: { fuel: 0.12 } }),
  service('advice', 'استشارة مالية', 'جلسة', 1_250, 2.6, 1.7, { elasticity: 1.2 }),
  service('policy', 'وثيقة تأمين', 'وثيقة', 690, 4.6, 0.8, { elasticity: 1.3, directPct: 22 }),
];
const SERVICE_BY_ID = new Map(SERVICES.map((item) => [item.id, item]));
export const serviceOf = (id: string): ServiceDef | undefined => SERVICE_BY_ID.get(id);

export type SectorId =
  | 'food'
  | 'trade'
  | 'industry'
  | 'tech'
  | 'transport'
  | 'real_estate'
  | 'media'
  | 'sports'
  | 'health'
  | 'education'
  | 'energy'
  | 'agriculture'
  | 'telecom'
  | 'tourism'
  | 'finance';

export interface SectorDef {
  readonly id: SectorId;
  readonly name: string;
  readonly model: SectorModel;
  readonly customers: string;
  /** سلع أو خدمات يبيعها. المصنع والمزرعة يبيعان إنتاجهما بالجملة. */
  readonly products: readonly string[];
  readonly licence: string;
  readonly licenceFee: number;
  /** تجهيز أول فرع بالريال، ويتكرر مع كل فرع. */
  readonly equipment: number;
  readonly premises: PropertyType;
  /** مساحة المقر المستأجر بالمتر. */
  readonly area: number;
  readonly field: FieldId;
  readonly roles: readonly string[];
  readonly wage: number;
  readonly baseStaff: number;
  readonly hours: readonly [number, number];
  /** خدمات ومرافق باليوم للمستوى الواحد. */
  readonly utilities: number;
  /** أثر عطلة نهاية الأسبوع على الطلب. */
  readonly weekend: number;
  /** أشهر الموسم وقوته. */
  readonly season: { readonly months: readonly number[]; readonly factor: number };
  readonly risk: { readonly name: string; readonly effect: string };
  readonly kpis: readonly string[];
}

export const SECTORS: Readonly<Record<SectorId, SectorDef>> = {
  food: {
    id: 'food',
    name: 'الأغذية',
    model: 'store',
    customers: 'أهل الحي والمارّة كل يوم',
    products: ['coffee', 'dates', 'rice', 'chicken', 'water', 'chocolate', 'honey', 'vegetables'],
    licence: 'رخصة نشاط غذائي',
    licenceFee: 1_500,
    equipment: 14_000,
    premises: 'shop',
    area: 45,
    field: 'hospitality',
    roles: ['كاشير', 'باريستا', 'مشرف فرع'],
    wage: 230,
    baseStaff: 2,
    hours: [7, 23],
    utilities: 90,
    weekend: 1.25,
    season: { months: [2, 3], factor: 1.2 },
    risk: { name: 'تلف المخزون', effect: 'الخضار والدجاج يتلف منها 4% كل يوم لو ما انباعت' },
    kpis: ['هامش الربح', 'دوران المخزون', 'الطلب الضايع'],
  },
  trade: {
    id: 'trade',
    name: 'التجارة',
    model: 'store',
    customers: 'متسوقون يقارنون الأسعار',
    products: [
      'perfume',
      'oud',
      'thobe',
      'abaya',
      'shoes',
      'headphones',
      'phone',
      'laptop',
      'tv',
      'coffee_set',
      'sofa',
      'carpet',
      'watch',
    ],
    licence: 'رخصة تجارية',
    licenceFee: 2_000,
    equipment: 26_000,
    premises: 'shop',
    area: 70,
    field: 'retail',
    roles: ['بائع', 'أمين صندوق', 'مشرف متجر'],
    wage: 260,
    baseStaff: 2,
    hours: [9, 23],
    utilities: 120,
    weekend: 1.4,
    season: { months: [3, 11], factor: 1.3 },
    risk: { name: 'تقلب الأسعار', effect: 'سعر الإلكترونيات ينزل ويطلع، والمخزون يبقى بتكلفته' },
    kpis: ['متوسط الفاتورة', 'هامش الربح', 'عمر المخزون'],
  },
  industry: {
    id: 'industry',
    name: 'الصناعة',
    model: 'factory',
    customers: 'متاجر وشركات تشتري بالجملة',
    products: [
      'chocolate',
      'thobe',
      'abaya',
      'shoes',
      'coffee_set',
      'sofa',
      'headphones',
      'phone',
      'tv',
    ],
    licence: 'رخصة صناعية',
    licenceFee: 12_000,
    equipment: 160_000,
    premises: 'factory',
    area: 1_200,
    field: 'engineering',
    roles: ['مشغّل خط', 'فني صيانة', 'مدير إنتاج'],
    wage: 420,
    baseStaff: 4,
    hours: [0, 24],
    utilities: 450,
    weekend: 1,
    season: { months: [], factor: 1 },
    risk: { name: 'الهالك والأعطال', effect: 'جزء من الدفعة يطلع هالك، ويزيد إذا نقصت الجودة' },
    kpis: ['تكلفة الوحدة', 'نسبة الهالك', 'تشغيل الخط'],
  },
  tech: {
    id: 'tech',
    name: 'التقنية',
    model: 'service',
    customers: 'منشآت تبي أنظمة ودعم',
    products: ['support_contract', 'app'],
    licence: 'سجل خدمات تقنية',
    licenceFee: 3_000,
    equipment: 48_000,
    premises: 'office',
    area: 80,
    field: 'tech',
    roles: ['مطور', 'دعم فني', 'مدير منتج'],
    wage: 720,
    baseStaff: 3,
    hours: [8, 20],
    utilities: 160,
    weekend: 0.55,
    season: { months: [1, 9], factor: 1.15 },
    risk: { name: 'تأخر المشاريع', effect: 'نقص الفريق يقلل العقود اللي تقدر تنجزها' },
    kpis: ['إيراد الموظف', 'استغلال الفريق', 'رضا العملاء'],
  },
  transport: {
    id: 'transport',
    name: 'النقل',
    model: 'service',
    customers: 'متاجر ومصانع وأفراد',
    products: ['delivery', 'freight'],
    licence: 'رخصة نقل',
    licenceFee: 5_000,
    equipment: 85_000,
    premises: 'warehouse',
    area: 350,
    field: 'logistics',
    roles: ['سائق', 'منسق شحن', 'مدير أسطول'],
    wage: 280,
    baseStaff: 4,
    hours: [6, 24],
    utilities: 180,
    weekend: 1.1,
    season: { months: [11, 12], factor: 1.2 },
    risk: { name: 'سعر الوقود', effect: 'الديزل يغيّر تكلفة كل رحلة' },
    kpis: ['تكلفة الرحلة', 'رحلات السائق', 'استهلاك الوقود'],
  },
  real_estate: {
    id: 'real_estate',
    name: 'العقارات',
    model: 'service',
    customers: 'ملاك ومستأجرون ومشترون',
    products: ['brokerage', 'management'],
    licence: 'رخصة وساطة عقارية',
    licenceFee: 6_000,
    equipment: 40_000,
    premises: 'office',
    area: 90,
    field: 'management',
    roles: ['وسيط', 'مدير أملاك', 'مقيّم'],
    wage: 520,
    baseStaff: 3,
    hours: [9, 21],
    utilities: 140,
    weekend: 0.9,
    season: { months: [6, 7, 8], factor: 1.2 },
    risk: { name: 'ركود السوق', effect: 'صفقات الوساطة تقل إذا نزل مؤشر عقار المدينة' },
    kpis: ['عدد الصفقات', 'عقود الإدارة', 'إيراد الموظف'],
  },
  media: {
    id: 'media',
    name: 'الإعلام',
    model: 'service',
    customers: 'شركات تبي توصل للناس',
    products: ['campaign', 'content'],
    licence: 'ترخيص إعلامي',
    licenceFee: 4_000,
    equipment: 55_000,
    premises: 'office',
    area: 110,
    field: 'media',
    roles: ['مصمم', 'كاتب محتوى', 'مدير حملات'],
    wage: 470,
    baseStaff: 3,
    hours: [9, 22],
    utilities: 150,
    weekend: 0.8,
    season: { months: [3, 9, 11], factor: 1.25 },
    risk: { name: 'سمعة العمل', effect: 'الجودة الضعيفة تنقص السمعة والطلب بعدها' },
    kpis: ['قيمة الحملة', 'استغلال الفريق', 'السمعة'],
  },
  sports: {
    id: 'sports',
    name: 'الرياضة',
    model: 'service',
    customers: 'أعضاء النادي ومتدربون',
    products: ['gym', 'coaching'],
    licence: 'رخصة منشأة رياضية',
    licenceFee: 4_500,
    equipment: 95_000,
    premises: 'building',
    area: 420,
    field: 'health',
    roles: ['مدرب', 'استقبال', 'مدير نادي'],
    wage: 340,
    baseStaff: 3,
    hours: [6, 24],
    utilities: 260,
    weekend: 0.9,
    season: { months: [1, 9], factor: 1.35 },
    risk: { name: 'إلغاء الاشتراكات', effect: 'السعر العالي يطفّش الأعضاء بسرعة' },
    kpis: ['الأعضاء', 'حصص المدرب', 'إيراد المتر'],
  },
  health: {
    id: 'health',
    name: 'الصحة',
    model: 'service',
    customers: 'مراجعون من أهل المدينة',
    products: ['clinic', 'lab'],
    licence: 'ترخيص منشأة صحية',
    licenceFee: 15_000,
    equipment: 180_000,
    premises: 'office',
    area: 220,
    field: 'health',
    roles: ['طبيب', 'ممرض', 'فني مختبر'],
    wage: 820,
    baseStaff: 4,
    hours: [8, 24],
    utilities: 320,
    weekend: 0.85,
    season: { months: [11, 12, 1], factor: 1.25 },
    risk: { name: 'نقص المستلزمات', effect: 'إذا خلصت المستلزمات يوقف الكشف والتحليل' },
    kpis: ['زيارات الطبيب', 'تكلفة الزيارة', 'المستلزمات الباقية'],
  },
  education: {
    id: 'education',
    name: 'التعليم',
    model: 'service',
    customers: 'طلاب وموظفون يطورون أنفسهم',
    products: ['lesson', 'course_seat'],
    licence: 'ترخيص تعليمي',
    licenceFee: 6_000,
    equipment: 70_000,
    premises: 'building',
    area: 360,
    field: 'education',
    roles: ['معلم', 'مدرب', 'مشرف تعليمي'],
    wage: 520,
    baseStaff: 3,
    hours: [7, 21],
    utilities: 190,
    weekend: 0.35,
    season: { months: [9, 10, 1, 2], factor: 1.3 },
    risk: { name: 'الإجازات', effect: 'الطلب ينزل في عطلة نهاية الأسبوع والصيف' },
    kpis: ['إشغال المقاعد', 'دروس المعلم', 'إيراد الطالب'],
  },
  energy: {
    id: 'energy',
    name: 'الطاقة',
    model: 'service',
    customers: 'مصانع ومدن تستهلك طول اليوم',
    products: ['power'],
    licence: 'ترخيص توليد',
    licenceFee: 120_000,
    equipment: 1_900_000,
    premises: 'factory',
    area: 3_000,
    field: 'engineering',
    roles: ['مشغّل محطة', 'مسؤول سلامة', 'مهندس طاقة'],
    wage: 760,
    baseStaff: 8,
    hours: [0, 24],
    utilities: 2_400,
    weekend: 0.92,
    season: { months: [6, 7, 8, 9], factor: 1.35 },
    risk: { name: 'الصيانة والسلامة', effect: 'قطع الغيار الناقصة توقف التوليد' },
    kpis: ['ساعات التشغيل', 'تكلفة الميغاواط', 'استهلاك الوقود'],
  },
  agriculture: {
    id: 'agriculture',
    name: 'الزراعة',
    model: 'farm',
    customers: 'متاجر أغذية ومصانع',
    products: ['dates', 'vegetables', 'wheat', 'honey', 'cotton'],
    licence: 'سجل زراعي',
    licenceFee: 2_500,
    equipment: 62_000,
    premises: 'farm',
    area: 8_000,
    field: 'logistics',
    roles: ['مزارع', 'فني ري', 'مشرف مزرعة'],
    wage: 220,
    baseStaff: 3,
    hours: [0, 24],
    utilities: 140,
    weekend: 1,
    season: { months: [10, 11, 12, 1, 2, 3], factor: 1.15 },
    risk: { name: 'الجو', effect: 'المحصول يزيد وينقص حسب أيام النمو' },
    kpis: ['إنتاج الدفعة', 'نسبة التلف', 'تكلفة الوحدة'],
  },
  telecom: {
    id: 'telecom',
    name: 'الاتصالات',
    model: 'service',
    customers: 'مشتركون يدورون سعر وتغطية',
    products: ['internet', 'mobile_plan'],
    licence: 'رخصة اتصالات',
    licenceFee: 60_000,
    equipment: 760_000,
    premises: 'building',
    area: 900,
    field: 'tech',
    roles: ['مهندس شبكات', 'خدمة عملاء', 'مدير تشغيل'],
    wage: 640,
    baseStaff: 6,
    hours: [0, 24],
    utilities: 1_300,
    weekend: 1.05,
    season: { months: [6, 7, 9], factor: 1.12 },
    risk: { name: 'حرب الأسعار', effect: 'المشترك ينتقل بسرعة للأرخص' },
    kpis: ['اشتراكات اليوم', 'تكلفة المشترك', 'أعطال الشبكة'],
  },
  tourism: {
    id: 'tourism',
    name: 'السياحة',
    model: 'service',
    customers: 'زوار ومسافرون',
    products: ['room', 'tour'],
    licence: 'ترخيص إيواء سياحي',
    licenceFee: 25_000,
    equipment: 390_000,
    premises: 'hotel',
    area: 1_900,
    field: 'hospitality',
    roles: ['موظف استقبال', 'مرشد', 'مدير فندق'],
    wage: 380,
    baseStaff: 6,
    hours: [0, 24],
    utilities: 950,
    weekend: 1.6,
    season: { months: [7, 8, 12, 1], factor: 1.4 },
    risk: { name: 'الموسم', effect: 'الطلب عالي بالمواسم والويكند وهادي في غيرها' },
    kpis: ['نسبة الإشغال', 'سعر الليلة', 'تكلفة الضيف'],
  },
  finance: {
    id: 'finance',
    name: 'المالية',
    model: 'service',
    customers: 'أفراد ومنشآت يخططون لفلوسهم',
    products: ['advice', 'policy'],
    licence: 'ترخيص خدمات مالية',
    licenceFee: 30_000,
    equipment: 120_000,
    premises: 'office',
    area: 160,
    field: 'finance',
    roles: ['مستشار مالي', 'محلل', 'مدير مخاطر'],
    wage: 780,
    baseStaff: 4,
    hours: [9, 19],
    utilities: 230,
    weekend: 0.3,
    season: { months: [1, 4, 7, 10], factor: 1.2 },
    risk: { name: 'الثقة', effect: 'السمعة تؤثر على الطلب أكثر من أي قطاع' },
    kpis: ['جلسات المستشار', 'وثائق اليوم', 'السمعة'],
  },
};
export const SECTOR_IDS = Object.keys(SECTORS) as SectorId[];
export const isSectorId = (value: string): value is SectorId => Object.hasOwn(SECTORS, value);

/* ---------- المنتج: سلعة أو خدمة ---------- */

export interface ProductView {
  readonly id: string;
  readonly name: string;
  readonly unit: string;
  readonly kind: 'good' | 'service';
  readonly pool: number;
  readonly elasticity: number;
  readonly labour: number;
  readonly uses: Readonly<Record<string, number>>;
}

/** زمن بيع القطعة بالساعات. القطعة الأعلى ربحاً تاخذ وقتاً أطول، فالغالي ما يبيع نفسه بالكم. */
const goodLabour = (margin: number) => 0.03 + Math.max(1, margin) ** 0.85 / 95;

export function productOf(id: string): ProductView | undefined {
  const item = goodOf(id);
  if (item !== undefined) {
    return {
      id,
      name: item.name,
      unit: item.unit,
      kind: 'good',
      pool: item.pool,
      elasticity: item.elasticity,
      labour: goodLabour(item.retail - item.wholesale),
      uses: {},
    };
  }
  const offered = serviceOf(id);
  if (offered === undefined) return undefined;
  return {
    id,
    name: offered.name,
    unit: offered.unit,
    kind: 'service',
    pool: offered.pool,
    elasticity: offered.elasticity,
    labour: offered.labour,
    uses: offered.uses ?? {},
  };
}

export const productName = (id: string): string => productOf(id)?.name ?? id;

/** السعر المرجعي في المدينة اليوم: ما يتوقعه الزبون. */
export function referencePriceMinor(productId: string, cityId: string, at: Date): bigint {
  const item = goodOf(productId);
  if (item !== undefined) return shopPriceMinor(item, cityId, at);
  const offered = serviceOf(productId);
  if (offered === undefined) throw new Error(`unknown product ${productId}`);
  return localMinor(
    offered.price * (1 + 0.05 * wave(`service:${productId}`, dayIndex(at), 11)),
    cityId,
  );
}

/** تكلفة مباشرة لوحدة الخدمة غير السلع: برمجيات، عمولات، تشغيل. */
export function directCostMinor(productId: string, cityId: string, at: Date): bigint {
  const offered = serviceOf(productId);
  if (offered === undefined) return 0n;
  return (referencePriceMinor(productId, cityId, at) * BigInt(offered.directPct)) / 100n;
}

/* ---------- الطلب ---------- */

export const MAX_LEVEL = 10;
/** جاذبية المنافسين التابعين للنظام في كل مدينة، ثابتة حتى لا يستحوذ أحد على السوق كله. */
const SYSTEM_APPEAL = 3;
/** كل منافس جديد يوسّع السوق 18% من حجمه الأصلي، أقل من نصيبه، فالزحمة تنقص حصة الجميع. */
const MARKET_GROWTH = 0.18;

export interface AppealInput {
  readonly priceMinor: bigint;
  readonly referenceMinor: bigint;
  readonly elasticity: number;
  readonly districtId: string;
  readonly level: number;
  /** السمعة والجودة من 0 إلى 100. */
  readonly reputation: number;
  readonly quality: number;
}

/** جاذبية عرض واحد. السعر فوق ضعف المرجع ما يجذب أحد. */
export function appealOf(input: AppealInput): number {
  const ratio = Number(input.priceMinor) / Number(input.referenceMinor);
  if (ratio >= 2.2) return 0;
  const price = Math.min(2.2, ratio <= 0.05 ? 2.2 : ratio ** -input.elasticity);
  const place = 0.55 + 0.75 * (districtOf(input.districtId)?.score ?? 0.5);
  const size = 1 + 0.55 * (input.level - 1);
  const name = 0.7 + (0.6 * input.reputation) / 100;
  const quality = 0.75 + (0.5 * input.quality) / 100;
  return price * place * size * name * quality;
}

export interface HourInput {
  readonly productId: string;
  readonly sector: SectorDef;
  readonly cityId: string;
  readonly hourStart: Date;
}

/** كل زبائن المدينة لهذا المنتج في ساعة واحدة قبل تقسيمهم. */
export function cityDemand({ productId, sector, cityId, hourStart }: HourInput): number {
  const product = productOf(productId);
  if (product === undefined || product.pool === 0) return 0;
  const city = isCityId(cityId) ? CITIES[cityId] : CITIES.riyadh;
  const day = dayIndex(hourStart);
  const weekday = (day + 4) % 7;
  const month = new Date(hourStart.getTime() + 3 * 3_600_000).getUTCMonth() + 1;
  const weekend = city.weekend.includes(weekday) ? sector.weekend : 1;
  const season = sector.season.months.includes(month) ? sector.season.factor : 1;
  const mood = 1 + 0.12 * wave(`demand:${productId}:${cityId}`, day, 3);
  const hourly = 0.85 + 0.3 * unitOf(`${productId}:${cityId}:${hourStart.getTime()}`);
  return product.pool * city.size * weekend * season * mood * hourly;
}

/** نصيب عرض من زبائن المدينة، والباقي يروح لمنافسين تابعين للنظام. */
export function shareOf(own: number, rivals: number, sellers: number): number {
  if (own <= 0) return 0;
  const market = 1 + MARKET_GROWTH * Math.max(0, sellers - 1);
  return (market * own) / (own + rivals + SYSTEM_APPEAL);
}

/** سلع تتلف كل يوم لو ما انباعت، ونسبتها. */
export const PERISHABLE: ReadonlySet<string> = new Set(['chicken', 'vegetables']);
export const SPOILAGE_PCT = 4;

/* ---------- الفريق والتكاليف ---------- */

/** إنتاجية موظف النظام ثابتة، وموظف اللاعب من 30% إلى 100%. */
export const SYSTEM_STAFF_PPM = 550_000;
export const MIN_DAILY_WAGE = 180;
export const staffNeeded = (sector: SectorDef, level: number): number =>
  Math.ceil(sector.baseStaff * (1 + 0.6 * (level - 1)));
export const maxStaff = (sector: SectorDef, level: number): number =>
  staffNeeded(sector, level) * 3;

export const upgradeCost = (sector: SectorDef, level: number): number =>
  Math.round(sector.equipment * 0.75 * 1.55 ** (level - 1));

/** كل مدير يدير ثلاثة فروع، والمؤسس اثنين. الزيادة بلا مدير تنقص كفاءة كل الفروع. */
export function managementFactor(branches: number, managers: number): number {
  const capacity = 2 + managers * 3;
  return branches <= capacity ? 1 : Math.max(0.4, capacity / branches);
}
export const managerWage = (sector: SectorDef): number => Math.round(sector.wage * 1.9);

/** صيانة تجهيزات الفرع في اليوم: اثنان بالألف من قيمتها. */
export const equipmentUpkeepMinor = (equipmentMinor: bigint): bigint => equipmentMinor / 500n;

/** إيجار مقر الفرع باليوم بالريال قبل العملة. */
export function premisesRentMinor(sector: SectorDef, districtId: string, level: number): bigint {
  const place = districtOf(districtId);
  if (place === undefined) return 0n;
  const area = sector.area * (1 + 0.45 * (level - 1));
  const perDay = sector.premises === 'farm' ? 0.00025 : 0.0066;
  return BigInt(Math.max(1, Math.round(area * place.perMeter * perDay))) * 100n;
}

/* ---------- المورّدون ---------- */

export type SupplySource = 'local' | 'international';

export interface SupplyQuote {
  readonly source: SupplySource;
  readonly unitMinor: bigint;
  readonly goodsMinor: bigint;
  readonly shippingMinor: bigint;
  readonly dutiesMinor: bigint;
  readonly insuranceMinor: bigint;
  readonly totalMinor: bigint;
  /** تكلفة الوحدة عند باب الفرع. */
  readonly landedMinor: bigint;
  readonly minutes: number;
}

/** المحلي أسرع وأغلى. الدولي أرخص 26% وعليه شحن وجمارك ومخاطر تأخير وتلف. */
export function supplyQuote(input: {
  readonly goodId: string;
  readonly quantity: number;
  readonly source: SupplySource;
  readonly cityId: string;
  readonly insured: boolean;
  readonly at: Date;
}): SupplyQuote {
  const item = goodOf(input.goodId);
  if (item === undefined) throw new Error(`unknown good ${input.goodId}`);
  const quantity = BigInt(input.quantity);
  const local = wholesaleMinor(item, input.cityId, input.at);
  const foreign = input.source === 'international';
  // خصم كمية حتى 8% للطلبات الكبيرة.
  const bulk = Math.min(8, Math.floor(Math.log10(Math.max(1, input.quantity)) * 2.5));
  const unitMinor = (local * BigInt(foreign ? 74 : 100 - bulk)) / 100n;
  const goodsMinor = unitMinor * quantity;
  const freight = localMinor(item.freight * (foreign ? 2.2 : 0.6), input.cityId);
  const base = localMinor(foreign ? 260 : 40, input.cityId);
  const shippingMinor = base + freight * quantity;
  const dutiesMinor = foreign ? (goodsMinor * 5n) / 100n : 0n;
  const insuranceMinor = input.insured ? goodsMinor / 50n + 100n : 0n;
  const totalMinor = goodsMinor + shippingMinor + dutiesMinor + insuranceMinor;
  return {
    source: input.source,
    unitMinor,
    goodsMinor,
    shippingMinor,
    dutiesMinor,
    insuranceMinor,
    totalMinor,
    landedMinor: (totalMinor + quantity / 2n) / quantity,
    minutes: foreign ? 360 : 30,
  };
}

/** ما يحصل في الطريق. يُحسب مرة من معرّف الشحنة، فإعادة المعالجة تعطي النتيجة نفسها. */
export function shipmentFate(
  id: string,
  source: SupplySource | 'player',
  quantity: number,
): { delayMinutes: number; damaged: number } {
  if (source !== 'international') return { delayMinutes: 0, damaged: 0 };
  const delay = unitOf(`delay:${id}`);
  const damage = unitOf(`damage:${id}`);
  return {
    delayMinutes: delay > 0.82 ? 60 + Math.round((delay - 0.82) * 900) : 0,
    damaged: damage > 0.86 ? Math.max(1, Math.floor(quantity * (damage - 0.86) * 0.7)) : 0,
  };
}

/* ---------- التصنيع ---------- */

export interface RecipeDef {
  /** معرّف الوصفة هو السلعة الناتجة. */
  readonly output: string;
  readonly units: number;
  readonly inputs: Readonly<Record<string, number>>;
  readonly minutes: number;
  /** طاقة وتشغيل آلات بالريال للدفعة. */
  readonly running: number;
  readonly wastePct: number;
  readonly model: 'factory' | 'farm';
}

export const RECIPES: readonly RecipeDef[] = [
  {
    output: 'chocolate',
    units: 40,
    inputs: { cocoa: 5 },
    minutes: 100,
    running: 180,
    wastePct: 4,
    model: 'factory',
  },
  {
    output: 'thobe',
    units: 24,
    inputs: { cotton: 4 },
    minutes: 140,
    running: 240,
    wastePct: 5,
    model: 'factory',
  },
  {
    output: 'abaya',
    units: 24,
    inputs: { cotton: 5 },
    minutes: 150,
    running: 300,
    wastePct: 5,
    model: 'factory',
  },
  {
    output: 'shoes',
    units: 30,
    inputs: { leather: 30, plastic: 6 },
    minutes: 150,
    running: 340,
    wastePct: 6,
    model: 'factory',
  },
  {
    output: 'coffee_set',
    units: 30,
    inputs: { glass: 12, steel: 0.2 },
    minutes: 150,
    running: 320,
    wastePct: 8,
    model: 'factory',
  },
  {
    output: 'sofa',
    units: 6,
    inputs: { wood: 48, cotton: 5, leather: 20 },
    minutes: 260,
    running: 520,
    wastePct: 3,
    model: 'factory',
  },
  {
    output: 'headphones',
    units: 40,
    inputs: { chips: 5, plastic: 9 },
    minutes: 170,
    running: 420,
    wastePct: 5,
    model: 'factory',
  },
  {
    output: 'phone',
    units: 20,
    inputs: { chips: 36, glass: 14, plastic: 5 },
    minutes: 310,
    running: 1_300,
    wastePct: 6,
    model: 'factory',
  },
  {
    output: 'tv',
    units: 16,
    inputs: { chips: 15, glass: 34, plastic: 10 },
    minutes: 310,
    running: 1_000,
    wastePct: 6,
    model: 'factory',
  },
  {
    output: 'vegetables',
    units: 120,
    inputs: { seeds: 12, fuel: 2 },
    minutes: 360,
    running: 160,
    wastePct: 9,
    model: 'farm',
  },
  {
    output: 'wheat',
    units: 110,
    inputs: { seeds: 26, fuel: 5 },
    minutes: 720,
    running: 320,
    wastePct: 7,
    model: 'farm',
  },
  {
    output: 'dates',
    units: 190,
    inputs: { seeds: 14, fuel: 4 },
    minutes: 720,
    running: 420,
    wastePct: 6,
    model: 'farm',
  },
  {
    output: 'honey',
    units: 40,
    inputs: { seeds: 8, spares: 2 },
    minutes: 540,
    running: 380,
    wastePct: 4,
    model: 'farm',
  },
  {
    output: 'cotton',
    units: 26,
    inputs: { seeds: 24, fuel: 6 },
    minutes: 960,
    running: 520,
    wastePct: 8,
    model: 'farm',
  },
];
const RECIPE_BY_ID = new Map(RECIPES.map((item) => [item.output, item]));
export const recipeOf = (id: string): RecipeDef | undefined => RECIPE_BY_ID.get(id);

export const MAX_RESEARCH = 5;
export const researchCost = (recipe: RecipeDef, level: number): number => {
  const item = goodOf(recipe.output);
  return Math.round((item?.wholesale ?? 100) * recipe.units * 3 * 1.8 ** level);
};
/** كل مستوى تطوير ينقص الهالك 15% ويرفع الجودة 8 نقاط. */
export const wasteAfterResearch = (recipe: RecipeDef, level: number): number =>
  recipe.wastePct * 0.85 ** level;
export const qualityAfterResearch = (level: number): number => 55 + level * 8;

/** ناتج دفعات بعد الهالك وأثر الجو، محسوب من معرّف التشغيل فقط. */
export function runYield(
  recipe: RecipeDef,
  batches: number,
  research: number,
  id: string,
): { good: number; waste: number } {
  const total = recipe.units * batches;
  const luck = 0.6 + 0.8 * unitOf(`run:${id}`);
  const weather = recipe.model === 'farm' ? 1 + 0.35 * (unitOf(`weather:${id}`) - 0.5) : 1;
  const pct = Math.min(60, wasteAfterResearch(recipe, research) * luck);
  const grown = Math.max(1, Math.round(total * weather));
  const waste = Math.round((grown * pct) / 100);
  return { good: grown - waste, waste };
}

/* ---------- التوقع قبل القرار ---------- */

export interface BranchForecast {
  readonly revenueMinor: bigint;
  readonly costOfSalesMinor: bigint;
  readonly wagesMinor: bigint;
  readonly rentMinor: bigint;
  readonly utilitiesMinor: bigint;
  readonly profitMinor: bigint;
  /** مبيعات اليوم اللازمة لتغطية المصاريف الثابتة. */
  readonly breakEvenMinor: bigint;
  /** الربح لو كانت المبيعات 60% من المتوقع. */
  readonly weakMinor: bigint;
  readonly setupMinor: bigint;
}

/** منافسون حاليون على منتج في المدينة: مجموع جاذبيتهم وعددهم. */
export interface Rivals {
  readonly appeal: number;
  readonly sellers: number;
}

/**
 * توقع يوم عادي لفرع بالأسعار المرجعية ومورد محلي وفريق من النظام.
 * يدخل فيه المنافسون الحاليون في المدينة، ومنهم فروع اللاعب نفسه، وكفاءة إدارته بعد الفتح.
 */
export function forecastBranch(input: {
  readonly sector: SectorDef;
  readonly districtId: string;
  readonly level: number;
  readonly owned: boolean;
  readonly at: Date;
  readonly rivals?: (productId: string) => Rivals;
  readonly efficiency?: number;
}): BranchForecast {
  const { sector, level, at } = input;
  const place = districtOf(input.districtId);
  if (place === undefined) throw new Error(`unknown district ${input.districtId}`);
  const { cityId } = place;
  const staff = staffNeeded(sector, level);
  const hours = sector.hours[1] - sector.hours[0];
  const efficiency = input.efficiency ?? 1;
  let labour = staff * (SYSTEM_STAFF_PPM / 1_000_000) * hours * efficiency;
  let revenue = 0n;
  let cost = 0n;
  if (sector.model === 'store' || sector.model === 'service') {
    const lines = sector.products
      .map((id) => ({ id, product: productOf(id) }))
      .flatMap(({ id, product }) => (product === undefined ? [] : [{ id, product }]))
      .map(({ id, product }) => {
        const price = referencePriceMinor(id, cityId, at);
        const item = goodOf(id);
        const unitCost =
          item === undefined
            ? Object.entries(product.uses).reduce(
                (sum, [good, need]) => {
                  const used = goodOf(good);
                  return used === undefined
                    ? sum
                    : sum + BigInt(Math.round(Number(wholesaleMinor(used, cityId, at)) * need));
                },
                directCostMinor(id, cityId, at),
              )
            : (wholesaleMinor(item, cityId, at) * 104n) / 100n;
        const own = appealOf({
          priceMinor: price,
          referenceMinor: price,
          elasticity: product.elasticity,
          districtId: input.districtId,
          level,
          reputation: 50,
          quality: 60,
        });
        const others = input.rivals?.(id) ?? { appeal: 0, sellers: 0 };
        const share = shareOf(own, others.appeal, others.sellers + 1);
        const units = product.pool * CITIES[cityId].size * hours * share;
        return { units, price, unitCost, labour: product.labour };
      })
      // الفريق يخدم الأربح لكل ساعة عمل أولاً.
      .sort(
        (a, b) => Number(b.price - b.unitCost) / b.labour - Number(a.price - a.unitCost) / a.labour,
      )
      .slice(0, sector.model === 'store' ? 4 : 2);
    for (const line of lines) {
      const served = Math.min(line.units, labour / line.labour);
      labour -= served * line.labour;
      revenue += BigInt(Math.round(served * Number(line.price)));
      cost += BigInt(Math.round(served * Number(line.unitCost)));
    }
  } else {
    const best = RECIPES.filter((recipe) => recipe.model === sector.model)
      .map((recipe) => {
        const runs = ((24 * 60) / recipe.minutes) * efficiency;
        const item = goodOf(recipe.output);
        const value =
          item === undefined
            ? 0n
            : (wholesaleMinor(item, cityId, at) *
                BigInt(Math.round(recipe.units * (1 - recipe.wastePct / 100) * runs * level))) /
              1n;
        const inputs = Object.entries(recipe.inputs).reduce(
          (sum, [good, need]) => {
            const used = goodOf(good);
            return used === undefined
              ? sum
              : sum + BigInt(Math.round(Number(wholesaleMinor(used, cityId, at)) * need));
          },
          localMinor(recipe.running, cityId),
        );
        return { value, cost: BigInt(Math.round(Number(inputs) * runs * level)) };
      })
      .sort((a, b) => Number(b.value - b.cost - (a.value - a.cost)));
    // متوسط الوصفات الثلاث الأوسط ربحاً، لأن أعلى وصفة تحتاج رأس مال تشغيل كبير.
    const typical = best.slice(Math.floor(best.length / 3), Math.floor(best.length / 3) + 3);
    for (const line of typical) {
      revenue += line.value / BigInt(typical.length);
      cost += line.cost / BigInt(typical.length);
    }
  }
  const wages = localMinor(sector.wage, cityId) * BigInt(staff);
  const rent = input.owned ? 0n : premisesRentMinor(sector, input.districtId, level);
  const utilities = localMinor(sector.utilities * level, cityId);
  const fixed = wages + rent + utilities;
  const margin = revenue - cost;
  return {
    revenueMinor: revenue,
    costOfSalesMinor: cost,
    wagesMinor: wages,
    rentMinor: rent,
    utilitiesMinor: utilities,
    profitMinor: margin - fixed,
    breakEvenMinor: margin <= 0n ? 0n : (fixed * revenue) / margin,
    weakMinor: (margin * 60n) / 100n - fixed,
    setupMinor: localMinor(sector.equipment, cityId),
  };
}
