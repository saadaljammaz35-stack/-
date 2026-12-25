/**
 * المواعيد المدنية. اللحظات تُخزَّن UTC، والمواعيد تُحسب باسم المنطقة الزمنية.
 * لا يُستعمل توقيت جهاز اللاعب في أي قرار: كل دالة هنا تستقبل اللحظة من ساعة الخادم.
 */
export const RIYADH = 'Asia/Riyadh';

export interface CivilDateTime {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      calendar: 'gregory',
      numberingSystem: 'latn',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** قراءة لحظة كوقت مدني في منطقة معينة. */
export function civilAt(instant: Date, timeZone: string): CivilDateTime {
  // نقرأ الأرقام بترتيب en-US الثابت (شهر، يوم، سنة، ساعة، دقيقة، ثانية) بدل formatToParts،
  // لأن محركات الجوال تختلف في دعمها.
  const [month = 0, day = 0, year = 0, hour = 0, minute = 0, second = 0] = (
    formatterFor(timeZone).format(instant).match(/\d+/g) ?? []
  ).map(Number);
  // بعض المحركات تعيد 24 لمنتصف الليل رغم h23.
  return { year, month, day, hour: hour % 24, minute, second };
}

function asUtcMillis(civil: CivilDateTime): number {
  return Date.UTC(civil.year, civil.month - 1, civil.day, civil.hour, civil.minute, civil.second);
}

/**
 * يحوّل وقتاً مدنياً في منطقة إلى لحظة UTC.
 * عند تكرار الساعة (نهاية التوقيت الصيفي) نأخذ الأولى، وعند قفزها نأخذ ما بعد القفزة مباشرة.
 */
export function instantOf(civil: CivilDateTime, timeZone: string): Date {
  const target = asUtcMillis(civil);
  const offsetAt = (millis: number) =>
    asUtcMillis(civilAt(new Date(millis), timeZone)) - Math.floor(millis / 1000) * 1000;
  const candidates = [offsetAt(target - 86_400_000), offsetAt(target + 86_400_000)]
    .map((offset) => target - offset)
    .sort((a, b) => a - b);
  for (const candidate of candidates) {
    if (asUtcMillis(civilAt(new Date(candidate), timeZone)) === target) return new Date(candidate);
  }
  // وقت لا وجود له: نتقدم إلى ما بعد القفزة.
  return new Date(candidates[candidates.length - 1] ?? target);
}

export type LocalTime = `${number}:${number}`;

function parseLocalTime(time: string): { hour: number; minute: number } {
  const match = /^(\d{2}):(\d{2})/.exec(time);
  if (match === null) throw new RangeError(`invalid local time: ${time}`);
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function shiftDate(civil: CivilDateTime, days: number): CivilDateTime {
  const moved = new Date(Date.UTC(civil.year, civil.month - 1, civil.day + days));
  return {
    ...civil,
    year: moved.getUTCFullYear(),
    month: moved.getUTCMonth() + 1,
    day: moved.getUTCDate(),
  };
}

/** آخر موعد يومي حلّ عند اللحظة أو قبلها. */
export function lastDailyOccurrence(now: Date, time: string, timeZone: string): Date {
  const { hour, minute } = parseLocalTime(time);
  const today = { ...civilAt(now, timeZone), hour, minute, second: 0 };
  const occurrence = instantOf(today, timeZone);
  return occurrence.getTime() <= now.getTime()
    ? occurrence
    : instantOf(shiftDate(today, -1), timeZone);
}

/** الموعد اليومي التالي بعد اللحظة (تماماً، لا يشملها). */
export function nextDailyOccurrence(now: Date, time: string, timeZone: string): Date {
  const { hour, minute } = parseLocalTime(time);
  const today = { ...civilAt(now, timeZone), hour, minute, second: 0 };
  const occurrence = instantOf(today, timeZone);
  return occurrence.getTime() > now.getTime()
    ? occurrence
    : instantOf(shiftDate(today, 1), timeZone);
}

/** الموعد التالي لعمل دوري بنفس الساعة. الشهري يثبت على يوم البداية، وآخر الشهر لو كان أقصر منه. */
export function repeatAfter(
  at: Date,
  every: 'daily' | 'weekly' | 'monthly',
  firstAt: Date,
  timeZone: string,
): Date {
  const civil = civilAt(at, timeZone);
  if (every !== 'monthly') {
    return instantOf(shiftDate(civil, every === 'daily' ? 1 : 7), timeZone);
  }
  const next = new Date(Date.UTC(civil.year, civil.month, 1));
  const year = next.getUTCFullYear();
  const month = next.getUTCMonth() + 1;
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return instantOf(
    { ...civil, year, month, day: Math.min(civilAt(firstAt, timeZone).day, length) },
    timeZone,
  );
}

/** تاريخ مدني بصيغة YYYY-MM-DD في منطقة معينة. */
export function civilDateKey(instant: Date, timeZone: string): string {
  const { year, month, day } = civilAt(instant, timeZone);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * فترة الاستحقاق اليومية نصف المفتوحة: من التاسعة السابقة (تشملها) إلى ما قبل التاسعة الحالية.
 * المفتاح تاريخ الصرف في منطقة الرواتب، وهو ما يمنع صرف الفترة مرتين.
 */
export interface DailyPeriod {
  readonly key: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
}

export function periodEndingAt(cutoff: Date, time: string, timeZone: string): DailyPeriod {
  const previous = lastDailyOccurrence(new Date(cutoff.getTime() - 1), time, timeZone);
  return { key: civilDateKey(cutoff, timeZone), startsAt: previous, endsAt: cutoff };
}

/** رقم يوم اللاعب في عالمه: يوم الدخول هو اليوم 1، ويزيد عند منتصف الليل بتوقيت المنطقة. */
export function dayNumber(startedAt: Date, now: Date, timeZone: string): number {
  const from = civilAt(startedAt, timeZone);
  const to = civilAt(now, timeZone);
  const days = Math.round(
    (Date.UTC(to.year, to.month - 1, to.day) - Date.UTC(from.year, from.month - 1, from.day)) /
      86_400_000,
  );
  return Math.max(1, days + 1);
}
