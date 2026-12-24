/**
 * مدن سُمُوّ وأحياؤها (القسمان 22 و23). الأسعار والدرجات مقترحة للمعايرة، وأسماء الأحياء جغرافية عامة.
 * `x` و`y` موضع الحي على خريطة المدينة المبسطة من 0 إلى 100.
 */
import type { CurrencyCode } from './currencies.ts';
import { dayIndex, wave } from './noise.ts';

export type CityId = 'riyadh' | 'jeddah' | 'dammam' | 'dubai' | 'london';
export const CITY_IDS: readonly CityId[] = ['riyadh', 'jeddah', 'dammam', 'dubai', 'london'];

export interface CityDef {
  readonly id: CityId;
  readonly name: string;
  readonly currency: CurrencyCode;
  /** مستوى الأسعار مقارنة بالرياض، بعد تحويل العملة. */
  readonly priceLevel: number;
  /** حجم الطلب مقارنة بالرياض. */
  readonly size: number;
  readonly weekend: readonly number[];
}

/** ريالات مقابل وحدة عملة واحدة، أساس الصرف داخل اللعبة. */
export const BASE_RATE: Readonly<Record<CurrencyCode, number>> = { SAR: 1, AED: 1.02, GBP: 4.75 };

export const CITIES: Readonly<Record<CityId, CityDef>> = {
  riyadh: {
    id: 'riyadh',
    name: 'الرياض',
    currency: 'SAR',
    priceLevel: 1,
    size: 1,
    weekend: [5, 6],
  },
  jeddah: {
    id: 'jeddah',
    name: 'جدة',
    currency: 'SAR',
    priceLevel: 0.96,
    size: 0.8,
    weekend: [5, 6],
  },
  dammam: {
    id: 'dammam',
    name: 'الدمام',
    currency: 'SAR',
    priceLevel: 0.92,
    size: 0.55,
    weekend: [5, 6],
  },
  dubai: {
    id: 'dubai',
    name: 'دبي',
    currency: 'AED',
    priceLevel: 1.35,
    size: 0.9,
    weekend: [6, 0],
  },
  london: {
    id: 'london',
    name: 'لندن',
    currency: 'GBP',
    priceLevel: 1.6,
    size: 1.1,
    weekend: [6, 0],
  },
};

/** توقيت المدينة المحلي. */
export const CITY_ZONES: Readonly<Record<CityId, string>> = {
  riyadh: 'Asia/Riyadh',
  jeddah: 'Asia/Riyadh',
  dammam: 'Asia/Riyadh',
  dubai: 'Asia/Dubai',
  london: 'Europe/London',
};

export const isCityId = (value: string): value is CityId => Object.hasOwn(CITIES, value);

export interface DistrictDef {
  readonly id: string;
  readonly cityId: CityId;
  readonly name: string;
  /** جاذبية الموقع من 0 إلى 1. */
  readonly score: number;
  /** سعر المتر بوحدة عملة المدينة. */
  readonly perMeter: number;
  readonly industrial?: true;
  readonly x: number;
  readonly y: number;
}

const district = (
  cityId: CityId,
  id: string,
  name: string,
  score: number,
  perMeter: number,
  x: number,
  y: number,
  industrial?: true,
): DistrictDef => ({
  id: `${cityId}_${id}`,
  cityId,
  name,
  score,
  perMeter,
  x,
  y,
  ...(industrial === undefined ? {} : { industrial }),
});

export const DISTRICTS: readonly DistrictDef[] = [
  district('riyadh', 'olaya', 'العليا', 0.95, 4_600, 52, 46),
  district('riyadh', 'malqa', 'الملقا', 0.85, 3_500, 36, 20),
  district('riyadh', 'yasmin', 'الياسمين', 0.75, 2_700, 58, 16),
  district('riyadh', 'narjis', 'النرجس', 0.7, 2_300, 76, 22),
  district('riyadh', 'malaz', 'الملز', 0.5, 1_600, 68, 58),
  district('riyadh', 'sulay', 'السلي', 0.3, 800, 82, 80, true),
  district('jeddah', 'shati', 'الشاطئ', 0.92, 4_200, 26, 34),
  district('jeddah', 'rawdah', 'الروضة', 0.78, 2_900, 50, 40),
  district('jeddah', 'obhur', 'أبحر', 0.7, 2_300, 30, 12),
  district('jeddah', 'balad', 'البلد', 0.55, 1_600, 44, 66),
  district('jeddah', 'khumrah', 'الخمرة', 0.28, 700, 62, 88, true),
  district('dammam', 'corniche', 'الكورنيش', 0.85, 2_700, 66, 22),
  district('dammam', 'rakah', 'الراكة', 0.7, 2_000, 74, 48),
  district('dammam', 'faisaliah', 'الفيصلية', 0.65, 1_800, 40, 40),
  district('dammam', 'khalidiyah', 'الخالدية', 0.5, 1_300, 52, 66),
  district('dammam', 'industrial', 'الصناعية الثانية', 0.3, 620, 22, 82, true),
  district('dubai', 'downtown', 'وسط المدينة', 0.97, 10_500, 58, 40),
  district('dubai', 'marina', 'المارينا', 0.9, 8_200, 22, 46),
  district('dubai', 'bay', 'الخليج التجاري', 0.85, 7_400, 50, 58),
  district('dubai', 'deira', 'ديرة', 0.6, 3_600, 80, 24),
  district('dubai', 'jebel_ali', 'جبل علي', 0.35, 1_950, 12, 76, true),
  district('london', 'mayfair', 'مايفير', 1, 9_600, 44, 48),
  district('london', 'kensington', 'كينزنغتون', 0.92, 7_300, 28, 54),
  district('london', 'canary', 'كناري وارف', 0.85, 5_400, 78, 46),
  district('london', 'camden', 'كامدن', 0.7, 4_100, 46, 20),
  district('london', 'croydon', 'كرويدون', 0.4, 2_300, 56, 88, true),
];

const BY_ID = new Map(DISTRICTS.map((item) => [item.id, item]));
export const districtOf = (id: string): DistrictDef | undefined => BY_ID.get(id);
export const districtsIn = (cityId: string): readonly DistrictDef[] =>
  DISTRICTS.filter((item) => item.cityId === cityId);

/** مؤشر العقار اليومي للمدينة حول 1، بمدى ±9% وموجتين بلا اتجاه مضمون. */
export function propertyIndex(cityId: string, at: Date): number {
  const day = dayIndex(at);
  return (
    1 + 0.06 * wave(`property:${cityId}`, day, 21) + 0.03 * wave(`property-week:${cityId}`, day, 5)
  );
}
