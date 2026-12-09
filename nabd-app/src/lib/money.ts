import { toLatinDigits } from './digits';

/**
 * Money is always an integer number of minor units (halalas for SAR).
 * Never store, add or compare amounts as floating-point riyals.
 */
export type Minor = number;

export type CurrencyCode = 'SAR';
export type Lang = 'ar' | 'en';

const EXPONENT: Record<CurrencyCode, number> = { SAR: 2 };
const SYMBOL: Record<CurrencyCode, Record<Lang, string>> = {
  SAR: { ar: 'ر.س', en: 'SAR' },
};

/** Largest amount the app will ever accept from user input: 10,000,000.00 SAR. */
export const MAX_INPUT_MINOR: Minor = 1_000_000_000;

export function assertMinor(value: number): asserts value is Minor {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`Amount must be an integer of minor units, got ${value}`);
  }
}

/**
 * Parses user-typed text into minor units without ever going through a float.
 * Accepts Arabic-Indic digits, thousands separators and up to two decimals.
 * Returns null for anything that is not a valid, non-negative amount.
 */
export function parseAmount(input: string, currency: CurrencyCode = 'SAR'): Minor | null {
  const exponent = EXPONENT[currency];
  const text = toLatinDigits(input).trim().replace(/[,\s]/g, '');
  if (text === '' || text === '.') return null;
  const match = /^(\d*)(?:\.(\d*))?$/.exec(text);
  if (!match) return null;
  const whole = match[1] ?? '';
  const fraction = match[2] ?? '';
  if (fraction.length > exponent) return null;
  if (whole.length > 12) return null;
  const minor =
    Number(whole === '' ? '0' : whole) * 10 ** exponent +
    Number(fraction.padEnd(exponent, '0') || '0');
  if (!Number.isSafeInteger(minor) || minor > MAX_INPUT_MINOR) return null;
  return minor;
}

/** "123450" halalas -> "1234.50". Exact, no float maths. */
export function toMajorString(minor: Minor, currency: CurrencyCode = 'SAR'): string {
  assertMinor(minor);
  const exponent = EXPONENT[currency];
  const negative = minor < 0;
  const digits = String(Math.abs(minor)).padStart(exponent + 1, '0');
  const whole = digits.slice(0, digits.length - exponent);
  const fraction = digits.slice(digits.length - exponent);
  return `${negative ? '-' : ''}${whole}${exponent > 0 ? `.${fraction}` : ''}`;
}

function groupThousands(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export interface FormatMoneyOptions {
  lang: Lang;
  currency?: CurrencyCode;
  /** Prefix + for positive amounts (used for credits). */
  signed?: boolean;
  /** Omit the currency symbol. */
  bare?: boolean;
  /** Drop ".00" when the amount is a whole number. */
  trimZeroFraction?: boolean;
}

/**
 * Formats with Latin digits in both languages (the convention of Saudi banking apps)
 * and a fixed currency label, so output is identical on iOS, Android, web and Node.
 */
export function formatMoney(minor: Minor, options: FormatMoneyOptions): string {
  const currency = options.currency ?? 'SAR';
  const major = toMajorString(Math.abs(minor), currency);
  const [whole = '0', fraction] = major.split('.');
  let number = groupThousands(whole);
  if (fraction !== undefined && !(options.trimZeroFraction && /^0+$/.test(fraction))) {
    number += `.${fraction}`;
  }
  const sign = minor < 0 ? '-' : options.signed && minor > 0 ? '+' : '';
  const signedNumber = `${sign}${number}`;
  if (options.bare) return signedNumber;
  const symbol = SYMBOL[currency][options.lang];
  // U+2066/U+2069 isolate the number so the sign stays attached inside RTL text.
  return options.lang === 'ar'
    ? `⁦${signedNumber}⁩ ${symbol}`
    : `${symbol} ${signedNumber}`;
}

export function currencySymbol(lang: Lang, currency: CurrencyCode = 'SAR'): string {
  return SYMBOL[currency][lang];
}

/**
 * Applies one keypad press to the amount being typed, keeping it a valid amount string.
 * Returns the previous value unchanged when the key would make it invalid.
 */
export function applyAmountKey(current: string, key: string, currency: CurrencyCode = 'SAR'): string {
  const exponent = EXPONENT[currency];
  if (key === 'backspace') return current.slice(0, -1);
  if (key === '.') {
    if (exponent === 0 || current.includes('.')) return current;
    return current === '' ? '0.' : `${current}.`;
  }
  if (!/^\d$/.test(key)) return current;
  const next = current === '0' ? key : current + key;
  const [, fraction = ''] = next.split('.');
  if (next.includes('.') && fraction.length > exponent) return current;
  const parsed = parseAmount(next, currency);
  if (parsed === null) return current;
  return next;
}

/** Shows a half-typed amount as the user types it: "1234.5" -> "1,234.5", "1234." -> "1,234.". */
export function formatTypedAmount(text: string): string {
  if (text === '') return '0';
  const [whole = '0', fraction] = text.split('.');
  const grouped = groupThousands(whole === '' ? '0' : whole);
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}
