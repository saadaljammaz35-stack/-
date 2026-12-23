/**
 * العملات المعروفة في عوالم سُمُوّ. كلها افتراضية داخل اللعبة.
 * `exponent` هو عدد الخانات العشرية لأصغر وحدة (الهللة = 2).
 */
export interface CurrencyDef {
  readonly code: CurrencyCode;
  readonly exponent: number;
  readonly nameAr: string;
  readonly symbolAr: string;
  readonly minorNameAr: string;
}

export type CurrencyCode = 'SAR' | 'AED' | 'GBP';

export const CURRENCIES: Readonly<Record<CurrencyCode, CurrencyDef>> = {
  SAR: { code: 'SAR', exponent: 2, nameAr: 'ريال', symbolAr: 'ر.س', minorNameAr: 'هللة' },
  AED: { code: 'AED', exponent: 2, nameAr: 'درهم', symbolAr: 'د.إ', minorNameAr: 'فلس' },
  GBP: { code: 'GBP', exponent: 2, nameAr: 'جنيه', symbolAr: 'ج.إ', minorNameAr: 'بنس' },
};

export function isCurrencyCode(value: string): value is CurrencyCode {
  return Object.hasOwn(CURRENCIES, value);
}
