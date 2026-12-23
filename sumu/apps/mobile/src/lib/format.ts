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

export function clock({ hour, minute }: CivilDateTime): string {
  return `${hour % 12 === 0 ? 12 : hour % 12}:${pad(minute)} ${hour < 12 ? 'ص' : 'م'}`;
}

/** «اليوم 9:05 م»، «أمس 1:20 م»، «21 ديسمبر، 6:00 م». */
export function when(iso: string, now: Date, timeZone: string = RIYADH): string {
  const at = civilAt(new Date(iso), timeZone);
  const today = civilAt(now, timeZone);
  const days = dayIndex(today) - dayIndex(at);
  if (days === 0) return `اليوم ${clock(at)}`;
  if (days === 1) return `أمس ${clock(at)}`;
  const year = at.year === today.year ? '' : ` ${at.year}`;
  return `${at.day} ${MONTHS[at.month - 1]}${year}، ${clock(at)}`;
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
