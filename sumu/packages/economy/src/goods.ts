/**
 * كتالوج السلع (القسم 20). أسعار الجملة والتجزئة والطلب مقترحة للمعايرة بالريال قبل مستوى المدينة.
 */
import type { CurrencyCode } from './currencies.ts';
import { dayIndex, wave } from './noise.ts';
import { BASE_RATE, CITIES, type CityId, isCityId } from './places.ts';

export const GOOD_CATEGORIES = {
  food: 'أغذية ومقاضي',
  fashion: 'ملابس وعطور',
  electronics: 'إلكترونيات',
  home: 'بيت وضيافة',
  luxury: 'مقتنيات فاخرة',
  materials: 'مواد خام',
  supplies: 'مستلزمات تشغيل',
} as const;
export type GoodCategory = keyof typeof GOOD_CATEGORIES;

export interface GoodDef {
  readonly id: string;
  readonly name: string;
  readonly unit: string;
  readonly category: GoodCategory;
  /** سعر المورد المحلي وسعر المتاجر المرجعي بالريال. */
  readonly wholesale: number;
  readonly retail: number;
  /** زبائن المدينة في الساعة عند السعر المرجعي. صفر = ما تنباع بالتجزئة. */
  readonly pool: number;
  readonly elasticity: number;
  /** تكلفة شحن الوحدة بالريال. */
  readonly freight: number;
  /** يشتريها اللاعب لنفسه وتبقى في مقتنياته. */
  readonly personal: boolean;
  /** تذبذب السعر اليومي. */
  readonly swing: number;
}

type Extra = Partial<
  Pick<GoodDef, 'pool' | 'elasticity' | 'freight' | 'personal' | 'swing' | 'unit'>
>;
const good = (
  id: string,
  name: string,
  category: GoodCategory,
  wholesale: number,
  retail: number,
  extra: Extra = {},
): GoodDef => ({
  id,
  name,
  category,
  wholesale,
  retail,
  unit: extra.unit ?? 'حبة',
  pool: extra.pool ?? 0,
  elasticity: extra.elasticity ?? 1.6,
  freight: extra.freight ?? Math.max(0.5, Math.round(wholesale * 0.03 * 2) / 2),
  personal: extra.personal ?? false,
  swing: extra.swing ?? 0.08,
});

export const GOODS: readonly GoodDef[] = [
  good('coffee', 'قهوة سعودية', 'food', 20, 35, { unit: 'كيس', pool: 40, personal: true }),
  good('dates', 'تمر سكري', 'food', 25, 42, { unit: 'علبة', pool: 30, personal: true }),
  good('rice', 'رز بسمتي', 'food', 38, 55, { unit: 'كيس', pool: 26, personal: true }),
  good('chicken', 'دجاج مبرد', 'food', 14, 21, { pool: 45, elasticity: 1.8 }),
  good('water', 'مياه شرب', 'food', 7, 12, { unit: 'شدة', pool: 60, elasticity: 1.4 }),
  good('chocolate', 'شوكولاتة فاخرة', 'food', 45, 80, { unit: 'علبة', pool: 14, personal: true }),
  good('honey', 'عسل سدر', 'food', 90, 160, { unit: 'برطمان', pool: 8, personal: true }),
  good('vegetables', 'خضار طازجة', 'food', 22, 38, { unit: 'صندوق', pool: 34, swing: 0.16 }),

  good('perfume', 'عطر شرقي', 'fashion', 120, 230, { pool: 9, personal: true }),
  good('oud', 'عود معتّق', 'fashion', 400, 780, { unit: 'أوقية', pool: 3, personal: true }),
  good('thobe', 'ثوب رجالي', 'fashion', 85, 170, { pool: 11, personal: true }),
  good('abaya', 'عباية', 'fashion', 110, 220, { pool: 11, personal: true }),
  good('shoes', 'حذاء رياضي', 'fashion', 160, 310, { unit: 'زوج', pool: 8, personal: true }),

  good('headphones', 'سماعات لاسلكية', 'electronics', 210, 390, { pool: 6, personal: true }),
  good('phone', 'جوال ذكي', 'electronics', 2_100, 2_900, {
    pool: 3.2,
    elasticity: 2.2,
    personal: true,
  }),
  good('laptop', 'لابتوب', 'electronics', 2_900, 3_950, {
    pool: 1.8,
    elasticity: 2.2,
    personal: true,
  }),
  good('tv', 'شاشة ذكية', 'electronics', 1_400, 2_050, { pool: 1.6, personal: true, freight: 45 }),

  good('coffee_set', 'طقم ضيافة', 'home', 130, 260, { unit: 'طقم', pool: 6, personal: true }),
  good('sofa', 'كنب مجلس', 'home', 1_800, 3_100, {
    unit: 'طقم',
    pool: 1.1,
    personal: true,
    freight: 120,
  }),
  good('carpet', 'سجادة منسوجة', 'home', 900, 1_750, { pool: 1.3, personal: true, freight: 30 }),

  good('watch', 'ساعة كلاسيكية', 'luxury', 6_500, 9_800, {
    pool: 0.4,
    personal: true,
    swing: 0.12,
  }),
  good('gold_bar', 'سبيكة ذهب 100 جم', 'luxury', 32_000, 33_500, { personal: true, swing: 0.1 }),
  good('painting', 'لوحة فنية', 'luxury', 21_000, 26_000, { personal: true, swing: 0.2 }),
  good('dagger', 'خنجر أثري', 'luxury', 33_000, 41_000, { personal: true, swing: 0.18 }),
  good('falcon', 'صقر حر', 'luxury', 55_000, 68_000, { personal: true, swing: 0.2 }),
  good('diamond', 'خاتم ألماس', 'luxury', 92_000, 110_000, { personal: true, swing: 0.14 }),
  good('camel', 'ناقة مزاين', 'luxury', 210_000, 260_000, { personal: true, swing: 0.22 }),

  good('seeds', 'بذور', 'materials', 45, 60, { unit: 'كيس' }),
  good('wheat', 'قمح', 'materials', 60, 82, { unit: 'شوال' }),
  good('cocoa', 'كاكاو', 'materials', 150, 200, { unit: 'كيس', swing: 0.14 }),
  good('cotton', 'قطن', 'materials', 240, 320, { unit: 'بالة', swing: 0.12 }),
  good('leather', 'جلد طبيعي', 'materials', 60, 84, { unit: 'قطعة' }),
  good('wood', 'خشب', 'materials', 75, 110, { unit: 'لوح', freight: 6 }),
  good('plastic', 'حبيبات بلاستيك', 'materials', 95, 125, { unit: 'كيس' }),
  good('glass', 'زجاج', 'materials', 110, 150, { unit: 'لوح', freight: 9 }),
  good('chips', 'شرائح إلكترونية', 'materials', 620, 800, { unit: 'علبة', swing: 0.16 }),
  good('steel', 'حديد', 'materials', 2_400, 3_000, { unit: 'طن', freight: 90, swing: 0.12 }),
  good('cement', 'أسمنت', 'materials', 14, 19, { unit: 'كيس', freight: 1 }),

  good('fuel', 'ديزل', 'supplies', 95, 120, { unit: 'برميل', freight: 3, swing: 0.12 }),
  good('medical', 'مستلزمات طبية', 'supplies', 130, 175, { unit: 'صندوق' }),
  good('books', 'كتب تعليمية', 'supplies', 28, 45, { unit: 'نسخة' }),
  good('linen', 'بياضات فندقية', 'supplies', 90, 130, { unit: 'طقم' }),
  good('spares', 'قطع غيار', 'supplies', 140, 195, { unit: 'قطعة' }),
];

const BY_ID = new Map(GOODS.map((item) => [item.id, item]));
export const goodOf = (id: string): GoodDef | undefined => BY_ID.get(id);

/** يحوّل قيمة بالريال إلى أصغر وحدة من عملة المدينة بمستوى أسعارها. */
export function localMinor(riyals: number, cityId: string): bigint {
  const city = isCityId(cityId) ? CITIES[cityId] : CITIES.riyadh;
  return BigInt(
    Math.max(1, Math.round((riyals * city.priceLevel * 100) / BASE_RATE[city.currency])),
  );
}

/** معامل سعر السلعة في مدينة ويوم، حول 1. */
export function goodIndex(item: GoodDef, cityId: string, at: Date): number {
  const day = dayIndex(at);
  return (
    1 +
    item.swing * 0.7 * wave(`good:${item.id}`, day, 9) +
    item.swing * 0.3 * wave(`good:${item.id}:${cityId}`, day, 4)
  );
}

/** سعر متاجر المدينة اليوم: يُباع به فعلاً، ومنه يُرسم تاريخ السعر. */
export const shopPriceMinor = (item: GoodDef, cityId: string, at: Date): bigint =>
  localMinor(item.retail * goodIndex(item, cityId, at), cityId);

/** سعر المورد المحلي اليوم. */
export const wholesaleMinor = (item: GoodDef, cityId: string, at: Date): bigint =>
  localMinor(item.wholesale * goodIndex(item, cityId, at), cityId);

export const cityCurrency = (cityId: string): CurrencyCode =>
  isCityId(cityId) ? CITIES[cityId as CityId].currency : 'SAR';
