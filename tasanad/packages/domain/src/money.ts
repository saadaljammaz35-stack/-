/**
 * المبالغ في تسنّد تُخزَّن دائمًا بالهللات كأعداد صحيحة.
 * 1 ريال = 100 هللة. لا يُسمح بالكسور العشرية في أي عملية مالية.
 */
export type Halalas = number;

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

export function assertHalalas(value: number, label = 'amount'): Halalas {
  if (!Number.isSafeInteger(value)) {
    throw new MoneyError(`${label} must be a safe integer number of halalas, got ${value}`);
  }
  return value;
}

export function assertNonNegativeHalalas(value: number, label = 'amount'): Halalas {
  assertHalalas(value, label);
  if (value < 0) throw new MoneyError(`${label} must not be negative, got ${value}`);
  return value;
}

/** يحوّل ريالات صحيحة إلى هللات. للثوابت فقط (مثل أسعار الباقات). */
export function sar(riyals: number): Halalas {
  return assertHalalas(Math.round(riyals * 100), 'sar');
}

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
const EASTERN_ARABIC_INDIC = '۰۱۲۳۴۵۶۷۸۹';

/** يحوّل الأرقام العربية الهندية إلى أرقام لاتينية ويزيل المسافات وفواصل الآلاف. */
export function normalizeDigits(input: string): string {
  let out = '';
  for (const ch of input) {
    const a = ARABIC_INDIC.indexOf(ch);
    const e = EASTERN_ARABIC_INDIC.indexOf(ch);
    if (a >= 0) out += String(a);
    else if (e >= 0) out += String(e);
    else if (ch === '٫') out += '.';
    else if (ch === '٬' || ch === ',' || ch === ' ' || ch === ' ') continue;
    else out += ch;
  }
  return out.trim();
}

/**
 * يحلّل نصًا مثل "18" أو "18.5" أو "١٨٫٥٠" إلى هللات بدون أي عمليات عشرية عائمة.
 * يرفض أكثر من خانتين عشريتين.
 */
export function parseSarToHalalas(input: string): Halalas {
  const s = normalizeDigits(String(input));
  const m = /^(-)?(\d{1,13})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) throw new MoneyError(`Invalid SAR amount: "${input}"`);
  const sign = m[1] ? -1 : 1;
  const whole = Number(m[2]);
  const frac = Number((m[3] ?? '').padEnd(2, '0'));
  return assertHalalas(sign * (whole * 100 + frac), 'parsed amount');
}

/** يعرض المبلغ كنص عشري ثابت "32.00" (يستخدم في الفواتير و QR). */
export function halalasToDecimalString(h: Halalas): string {
  assertHalalas(h);
  const sign = h < 0 ? '-' : '';
  const abs = Math.abs(h);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/**
 * نسبة بنقاط الأساس (10000 = 100%) مع تقريب نصف للأعلى.
 * مثال: percentOf(82800, 1000) = 8280 (10% من 828 ريال).
 */
export function percentOf(amount: Halalas, basisPoints: number): Halalas {
  assertHalalas(amount);
  if (!Number.isInteger(basisPoints)) throw new MoneyError('basisPoints must be an integer');
  const product = amount * basisPoints;
  if (!Number.isSafeInteger(product)) throw new MoneyError('overflow in percentOf');
  return roundDiv(product, 10000);
}

/** قسمة صحيحة مع تقريب نصف بعيدًا عن الصفر. */
export function roundDiv(numerator: number, denominator: number): number {
  if (denominator === 0) throw new MoneyError('division by zero');
  const sign = Math.sign(numerator) * Math.sign(denominator);
  const n = Math.abs(numerator);
  const d = Math.abs(denominator);
  const q = Math.floor(n / d);
  const r = n - q * d;
  return sign * (r * 2 >= d ? q + 1 : q);
}

/**
 * يوزع مبلغًا على أجزاء بحسب الأوزان باستخدام طريقة أكبر الباقي،
 * بحيث يساوي مجموع الأجزاء المبلغ الأصلي تمامًا.
 */
export function allocateProportionally(total: Halalas, weights: number[]): Halalas[] {
  assertHalalas(total);
  if (weights.length === 0) return [];
  const sumW = weights.reduce((a, b) => a + b, 0);
  if (sumW <= 0) {
    const out = weights.map(() => 0);
    out[0] = total;
    return out;
  }
  const raw = weights.map((w) => (total * w) / sumW);
  const floors = raw.map((r) => Math.floor(r));
  let remainder = total - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; remainder > 0 && k < order.length; k++, remainder--) {
    floors[order[k]!.i]! += 1;
  }
  return floors;
}

export function sum(values: readonly Halalas[]): Halalas {
  let s = 0;
  for (const v of values) s += assertHalalas(v);
  return assertHalalas(s, 'sum');
}

/** تنسيق للعرض: "٣٢٫٠٠ ر.س" أو "SAR 32.00". الأرقام لاتينية لوضوحها داخل النص العربي. */
export function formatSar(h: Halalas, locale: 'ar' | 'en' = 'ar', opts: { compact?: boolean } = {}): string {
  const value = h / 100;
  const digits = opts.compact && h % 100 === 0 ? 0 : 2;
  const num = new Intl.NumberFormat(locale === 'ar' ? 'ar-SA-u-nu-latn' : 'en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: 2,
  }).format(value);
  return locale === 'ar' ? `${num} ر.س` : `SAR ${num}`;
}
