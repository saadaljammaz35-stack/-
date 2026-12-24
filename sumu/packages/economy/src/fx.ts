/**
 * الصرف (القسمان 10 و31): سعر واحد لكل عملة طوال اليوم بتوقيت الرياض، وكل تحويل يمر بحساب تسوية
 * لكل عملة. التقريب ضد العميل بأصغر وحدة: اللي يوصله ينزل، واللي ينخصم منه يطلع.
 */
import type { CurrencyCode } from './currencies.ts';
import { dayIndex, dayOfIndex, wave } from './noise.ts';
import { BASE_RATE } from './places.ts';

const SCALE = 1_000_000n;
const SWING: Readonly<Record<CurrencyCode, number>> = { SAR: 0, AED: 0.004, GBP: 0.035 };

/** ريالات مقابل وحدة واحدة، بجزء من المليون. */
export function fxRatePpm(currency: CurrencyCode, at: Date): bigint {
  const day = dayIndex(at);
  const move = 0.7 * wave(`fx:${currency}`, day, 12) + 0.3 * wave(`fx-short:${currency}`, day, 3);
  return BigInt(Math.round(BASE_RATE[currency] * (1 + SWING[currency] * move) * 1_000_000));
}

/** ما يصل بعملة `to` عند بيع مبلغ بعملة `from`. */
export function convertMinor(
  amountMinor: bigint,
  from: CurrencyCode,
  to: CurrencyCode,
  at: Date,
  spreadBps = 0,
): bigint {
  if (from === to) return amountMinor;
  return (
    (amountMinor * fxRatePpm(from, at) * BigInt(10_000 - spreadBps)) / (fxRatePpm(to, at) * 10_000n)
  );
}

/** ما ينخصم بعملة `from` حتى يصل المبلغ المطلوب كاملاً بعملة `to`. */
export function costMinor(
  targetMinor: bigint,
  from: CurrencyCode,
  to: CurrencyCode,
  at: Date,
  spreadBps = 0,
): bigint {
  if (from === to) return targetMinor;
  const top = targetMinor * fxRatePpm(to, at) * BigInt(10_000 + spreadBps);
  const bottom = fxRatePpm(from, at) * 10_000n;
  return (top + bottom - 1n) / bottom;
}

export const toRiyals = (amountMinor: bigint, currency: CurrencyCode, at: Date): bigint =>
  currency === 'SAR' ? amountMinor : (amountMinor * fxRatePpm(currency, at)) / SCALE;

/** أسعار أيام سابقة كما سرت فعلاً، للرسم. */
export function fxHistory(currency: CurrencyCode, at: Date, days: number) {
  const today = dayIndex(at);
  return Array.from({ length: days }, (_, index) => {
    const day = dayOfIndex(today - days + 1 + index);
    return { at: day, ratePpm: fxRatePpm(currency, new Date(day.getTime() + 1)) };
  });
}
