import {
  civilAt,
  type CivilDateTime,
  CURRENCIES,
  type CurrencyCode,
  type FormatOptions,
  formatMinor,
  RIYADH,
} from '@sumu/economy';

/** علامة اتجاه غير مرئية: تبقي إشارة السالب والموجب يسار الرقم داخل نص عربي. */
const LRM = '\u200e';

export function ltr(text: string): string {
  return `${LRM}${text}${LRM}`;
}

/** رقم فقط، بلا عملة: ‎+390.00 */
export function amount(minor: string, currency: CurrencyCode, options?: FormatOptions): string {
  return ltr(formatMinor(BigInt(minor), currency, options));
}

/** رقم وعملته في نص واحد لا ينقسم بين سطرين: ‎390 ر.س */
export function money(minor: string, currency: CurrencyCode, options?: FormatOptions): string {
  return `${amount(minor, currency, { decimals: 'auto', ...options })}\u00a0${symbol(currency)}`;
}

export function symbol(currency: CurrencyCode): string {
  return CURRENCIES[currency].symbolAr;
}

/** نص ينطقه قارئ الشاشة: «36750 ريال»، بدل فواصل قد تُقرأ أرقاماً متفرقة. */
export function spokenMoney(minor: string, currency: CurrencyCode): string {
  const plain = formatMinor(BigInt(minor), currency, { decimals: 'auto' });
  const words = plain.replaceAll(',', '').replace('\u2212', 'ناقص ').replace('+', 'زائد ');
  return `${words} ${CURRENCIES[currency].nameAr}`;
}

export interface Counted {
  readonly one: string;
  readonly two: string;
  readonly few: string;
  readonly many: string;
}

/** العدد والمعدود: دقيقة، دقيقتين، 3 دقائق، 11 دقيقة، 100 دقيقة. */
export function counted(n: number, { one, two, few, many }: Counted): string {
  if (n === 1) return one;
  if (n === 2) return two;
  const rest = n % 100;
  return `${n} ${rest >= 3 && rest <= 10 ? few : many}`;
}

const MONTHS = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
] as const;
const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'] as const;

const dayIndex = ({ year, month, day }: CivilDateTime) =>
  Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
const pad = (value: number) => String(value).padStart(2, '0');

export function clock({ hour, minute }: Pick<CivilDateTime, 'hour' | 'minute'>): string {
  return `${hour % 12 === 0 ? 12 : hour % 12}:${pad(minute)} ${hour < 12 ? 'ص' : 'م'}`;
}

/** الموعد نفسه بساعة الجوال، لمن هو برا الرياض. */
export function deviceClock(iso: string): string {
  const at = new Date(iso);
  return clock({ hour: at.getHours(), minute: at.getMinutes() });
}

/** «اليوم 9:05 م»، «أمس 1:20 م»، «21 ديسمبر، 6:00 م». */
export function when(iso: string, now: Date, timeZone: string = RIYADH): string {
  const at = civilAt(new Date(iso), timeZone);
  const today = civilAt(now, timeZone);
  const days = dayIndex(today) - dayIndex(at);
  if (days === 0) return `اليوم ${clock(at)}`;
  if (days === 1) return `أمس ${clock(at)}`;
  if (days === -1) return `بكرة ${clock(at)}`;
  const year = at.year === today.year ? '' : ` ${at.year}`;
  return `${at.day} ${MONTHS[at.month - 1]}${year}، ${clock(at)}`;
}

/** عمود يوم في رسم أسبوع: «اليوم» و«أمس»، ثم رقم اليوم بشهره. اليوم مفتاحه «2026-07-01». */
export function dayLabel(day: string, now: Date): string {
  const at = civilAt(new Date(`${day}T12:00:00Z`), RIYADH);
  const days = dayIndex(civilAt(now, RIYADH)) - dayIndex(at);
  if (days === 0) return 'اليوم';
  if (days === 1) return 'أمس';
  return `${at.day}/${at.month}`;
}

/** تاريخ كامل بالثواني للإيصال وتفاصيل العملية. */
export function fullDate(iso: string, timeZone: string = RIYADH): string {
  const at = civilAt(new Date(iso), timeZone);
  const weekday = WEEKDAYS[(((dayIndex(at) + 4) % 7) + 7) % 7];
  const time = `${at.hour % 12 === 0 ? 12 : at.hour % 12}:${pad(at.minute)}:${pad(at.second)}`;
  return `${weekday} ${at.day} ${MONTHS[at.month - 1]} ${at.year}، ${time} ${at.hour < 12 ? 'ص' : 'م'}`;
}

export function dateOnly(iso: string, timeZone: string = RIYADH): string {
  const at = civilAt(new Date(iso), timeZone);
  return `${at.day} ${MONTHS[at.month - 1]} ${at.year}`;
}

/** عنوان مجموعة اليوم في كشف الحساب. */
export function dayTitle(iso: string, now: Date, timeZone: string = RIYADH): string {
  const at = civilAt(new Date(iso), timeZone);
  const days = dayIndex(civilAt(now, timeZone)) - dayIndex(at);
  if (days === 0) return 'اليوم';
  if (days === 1) return 'أمس';
  return dateOnly(iso, timeZone);
}

const MINUTES = { one: 'دقيقة', two: 'دقيقتين', few: 'دقائق', many: 'دقيقة' };
const HOURS = { one: 'ساعة', two: 'ساعتين', few: 'ساعات', many: 'ساعة' };
const DAYS = { one: 'يوم', two: 'يومين', few: 'أيام', many: 'يوم' };

export function ago(at: number | Date, now: Date): string {
  const minutes = Math.floor((now.getTime() - new Date(at).getTime()) / 60_000);
  if (minutes < 1) return 'الحين';
  if (minutes < 60) return `قبل ${counted(minutes, MINUTES)}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `قبل ${counted(hours, HOURS)}`;
  return `قبل ${counted(Math.floor(hours / 24), DAYS)}`;
}

/** المدة الباقية حتى موعد: «5 ساعات و12 دقيقة». */
export function until(iso: string, now: Date): string {
  const minutes = Math.max(0, Math.ceil((new Date(iso).getTime() - now.getTime()) / 60_000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return counted(Math.max(1, rest), MINUTES);
  return rest === 0 ? counted(hours, HOURS) : `${counted(hours, HOURS)} و${counted(rest, MINUTES)}`;
}

/** عدّاد حي: ‎11:28:40 أو ‎32:10. */
export function countdown(iso: string, now: Date): string {
  const total = Math.max(0, Math.ceil((new Date(iso).getTime() - now.getTime()) / 1_000));
  const hours = Math.floor(total / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const rest = pad(total % 60);
  return ltr(hours > 0 ? `${hours}:${pad(minutes)}:${rest}` : `${minutes}:${rest}`);
}

/** مدة بالكلام من ثوانٍ: «20 دقيقة»، «4 ساعات و30 دقيقة»، «يومين». */
export function duration(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return 'أقل من دقيقة';
  const days = Math.floor(minutes / 1_440);
  const hours = Math.floor((minutes % 1_440) / 60);
  const rest = minutes % 60;
  const parts = [
    days === 0 ? null : counted(days, DAYS),
    hours === 0 ? null : counted(hours, HOURS),
    rest === 0 || days > 0 ? null : counted(rest, MINUTES),
  ].filter((part) => part !== null);
  return parts.join(' و');
}

const trimmed = (value: number, digits: number) => String(Number(value.toFixed(digits)));

/** من جزء بالمليون إلى نسبة: ‎87%. */
export const percent = (ppm: number, digits = 0): string =>
  ltr(`${trimmed(ppm / 10_000, digits)}%`);

/** من نقاط الأساس إلى نسبة: 50 ← ‎0.5%. */
export const bps = (value: number): string => percent(value * 100, 2);

/** معامل مضاعفة: ‎×1.99. */
export const factor = (ppm: number): string => ltr(`×${trimmed(ppm / 1_000_000, 2)}`);

/** ساعة من اليوم: «9 ص». */
export const hourOf = (hour: number): string =>
  `${hour % 12 === 0 ? 12 : hour % 12} ${hour % 24 < 12 ? 'ص' : 'م'}`;

/** أيام معدودة: «يوم»، «يومين»، «5 أيام». */
export const days = (value: number): string => counted(value, DAYS);
