import { CURRENCIES, type CurrencyCode, formatMinor, isCurrencyCode, RIYADH } from '@sumu/economy';

const LRM = '\u200e';

export function money(minor: string, currency: string = 'SAR'): string {
  const code: CurrencyCode = isCurrencyCode(currency) ? currency : 'SAR';
  const number = formatMinor(BigInt(minor), code, { decimals: 'auto' });
  return `${LRM}${number}${LRM}\u00a0${CURRENCIES[code].symbolAr}`;
}

const stamp = new Intl.DateTimeFormat('ar-SA-u-nu-latn-ca-gregory', {
  timeZone: RIYADH,
  dateStyle: 'medium',
  timeStyle: 'medium',
});

/** كل أوقات اللوحة بتوقيت الرياض، كما هي في الدفتر والرواتب. */
export const at = (iso: string) => stamp.format(new Date(iso));

/** الإصدار الأول من كل إعداد يسري من بداية الزمن، وتاريخه الرقمي ما يفيد أحداً. */
export const effective = (iso: string) => (new Date(iso).getTime() === 0 ? 'من البداية' : at(iso));

export function age(seconds: number): string {
  if (seconds < 60) return `${Math.max(0, Math.round(seconds))} ث`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} د`;
  if (seconds < 86_400)
    return `${Math.floor(seconds / 3600)} س ${Math.floor((seconds % 3600) / 60)} د`;
  return `${Math.floor(seconds / 86_400)} يوم`;
}

export const since = (iso: string, now: string | number = Date.now()) =>
  age((new Date(now).getTime() - new Date(iso).getTime()) / 1000);

export const count = (value: number) => value.toLocaleString('en-US');
