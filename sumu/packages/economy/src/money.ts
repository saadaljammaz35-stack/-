/**
 * النقود أعداد صحيحة من أصغر وحدة (bigint). لا تدخل الفاصلة العائمة في أي مبلغ.
 *
 * القاعدة العامة لكل ما في هذا الملف:
 *   - التخزين والحساب بـ bigint من الوحدة الصغرى.
 *   - النقل بين الخادم والعميل نص عشري صحيح (JSON لا يعرف bigint).
 *   - العرض نص مُنسَّق بالأرقام اللاتينية كما في التصميم المعتمد.
 */
import { CURRENCIES, type CurrencyCode } from './currencies.ts';

/** أكبر مبلغ تقبله حقول الإدخال (90 تريليون ريال)؛ أقل بكثير من سعة bigint في PostgreSQL. */
export const MAX_INPUT_MINOR = 9_000_000_000_000_000n;

export type RoundingMode = 'DOWN' | 'UP' | 'HALF_UP' | 'HALF_EVEN';

/** قسمة صحيحة مع قاعدة تقريب صريحة. */
export function divideRounded(numerator: bigint, denominator: bigint, mode: RoundingMode): bigint {
  if (denominator === 0n) throw new RangeError('division by zero');
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const quotient = n / d;
  const remainder = n % d;
  let magnitude = quotient;
  if (remainder !== 0n) {
    const twice = remainder * 2n;
    const away =
      mode === 'UP' ||
      (mode === 'HALF_UP' && twice >= d) ||
      (mode === 'HALF_EVEN' && (twice > d || (twice === d && quotient % 2n === 1n)));
    if (away) magnitude += 1n;
  }
  return negative ? -magnitude : magnitude;
}

/**
 * توزيع مبلغ حسب أوزان بطريقة أكبر البواقي: يُحسب الجزء الصحيح لكل حصة، ثم توزَّع
 * الوحدات المتبقية على أكبر البواقي الكسرية، وعند التساوي يُقدَّم الأسبق ترتيباً.
 * مجموع الناتج يساوي المبلغ الأصلي دائماً.
 */
export function allocateByWeights(total: bigint, weights: readonly bigint[]): bigint[] {
  if (total < 0n) throw new RangeError('total must not be negative');
  if (weights.length === 0) throw new RangeError('at least one weight is required');
  let sum = 0n;
  for (const weight of weights) {
    if (weight < 0n) throw new RangeError('weights must not be negative');
    sum += weight;
  }
  if (sum === 0n) throw new RangeError('weights must not all be zero');

  const shares: bigint[] = [];
  const remainders: { index: number; remainder: bigint }[] = [];
  let assigned = 0n;
  weights.forEach((weight, index) => {
    const product = total * weight;
    const share = product / sum;
    shares.push(share);
    assigned += share;
    remainders.push({ index, remainder: product % sum });
  });

  remainders.sort((a, b) =>
    a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
  );
  let left = total - assigned;
  for (const { index } of remainders) {
    if (left === 0n) break;
    shares[index] = (shares[index] ?? 0n) + 1n;
    left -= 1n;
  }
  return shares;
}

export interface FormatOptions {
  /** `always`: 390.00، `auto`: 390 إذا لم توجد هللات. */
  readonly decimals?: 'always' | 'auto';
  /** `always` يضيف علامة + للموجب، `never` يحذف الإشارة. */
  readonly sign?: 'auto' | 'always' | 'never';
}

/** ينسّق مبلغاً بالوحدة الصغرى مثل 3675000n إلى "36,750.00". السالب بعلامة ناقص حقيقية (U+2212). */
export function formatMinor(
  minor: bigint,
  currency: CurrencyCode = 'SAR',
  { decimals = 'always', sign = 'auto' }: FormatOptions = {},
): string {
  const { exponent } = CURRENCIES[currency];
  const negative = minor < 0n;
  const digits = (negative ? -minor : minor).toString().padStart(exponent + 1, '0');
  const whole = digits.slice(0, digits.length - exponent);
  const fraction = exponent === 0 ? '' : digits.slice(-exponent);
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const showFraction = exponent > 0 && (decimals === 'always' || /[1-9]/.test(fraction));
  const body = showFraction ? `${grouped}.${fraction}` : grouped;
  if (sign === 'never') return body;
  if (negative) return `\u2212${body}`;
  return sign === 'always' && minor > 0n ? `+${body}` : body;
}

export type AmountRejection =
  'empty' | 'negative' | 'zero' | 'ambiguous' | 'too_many_decimals' | 'invalid' | 'too_large';

export type AmountParse =
  | { readonly ok: true; readonly minor: bigint }
  | { readonly ok: false; readonly reason: AmountRejection };

const BIDI_CONTROLS = /[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g;
const ARABIC_INDIC = /[\u0660-\u0669]/g;
const PERSIAN = /[\u06f0-\u06f9]/g;

/** يحوّل الأرقام العربية والفارسية إلى لاتينية ولا يلمس غيرها. */
export function toLatinDigits(text: string): string {
  return text
    .replace(ARABIC_INDIC, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(PERSIAN, (ch) => String(ch.charCodeAt(0) - 0x06f0));
}

/**
 * يقرأ مبلغاً كتبه اللاعب. ‎١٬٠٠٠٫٠٠ و1,000.00 لهما القيمة نفسها.
 *
 * نرفض بدل أن نخمّن: خلط نظامي أرقام، وفاصلة آلاف في غير موضعها، والفاصلة العربية «،» لأنها
 * قد تعني الآلاف أو الكسور، وأي كسور أدق من أصغر وحدة.
 */
export function parseAmountInput(text: string, currency: CurrencyCode = 'SAR'): AmountParse {
  const { exponent } = CURRENCIES[currency];
  const cleaned = text.replace(BIDI_CONTROLS, '').trim();
  if (cleaned === '') return { ok: false, reason: 'empty' };
  if (/^[-\u2212\ufe63\uff0d(]/.test(cleaned) || /[-\u2212\ufe63\uff0d)]$/.test(cleaned)) {
    return { ok: false, reason: 'negative' };
  }

  const systems = [/[0-9]/, /[\u0660-\u0669]/, /[\u06f0-\u06f9]/].filter((re) => re.test(cleaned));
  if (systems.length > 1) return { ok: false, reason: 'ambiguous' };

  const normalized = toLatinDigits(cleaned).replaceAll('\u066c', ',').replaceAll('\u066b', '.');
  if (!/^[\d.,\u060c\s]+$/.test(normalized) || !/\d/.test(normalized)) {
    return { ok: false, reason: 'invalid' };
  }
  if (/[\u060c\s]/.test(normalized)) return { ok: false, reason: 'ambiguous' };

  const match = /^(\d{1,3}(?:,\d{3})+|\d*)(?:\.(\d*))?$/.exec(normalized);
  if (match === null) return { ok: false, reason: 'ambiguous' };

  const whole = (match[1] ?? '').replaceAll(',', '');
  const fraction = match[2] ?? '';
  if (fraction.length > exponent) return { ok: false, reason: 'too_many_decimals' };
  if (whole.length > 20) return { ok: false, reason: 'too_large' };

  const minor = BigInt((whole === '' ? '0' : whole) + fraction.padEnd(exponent, '0'));
  if (minor === 0n) return { ok: false, reason: 'zero' };
  if (minor > MAX_INPUT_MINOR) return { ok: false, reason: 'too_large' };
  return { ok: true, minor };
}

/** نسبة بالنقاط الأساسية (1% = 100 نقطة) بتقريب صريح إلى أقرب وحدة صغرى. */
export function basisPoints(amount: bigint, bps: bigint): bigint {
  return divideRounded(amount * bps, 10_000n, 'HALF_UP');
}
