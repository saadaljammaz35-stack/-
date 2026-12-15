/**
 * الحجوزات والمواعيد: حساب الأوقات المتاحة وقواعد حالات الحجز وسياسة الإلغاء.
 *
 * - كل الأوقات لحظات (ملي ثانية منذ ١٩٧٠). التاريخ والساعة المحلية بتوقيت الرياض (UTC+3 ثابت، بلا توقيت صيفي).
 * - الفترة [بداية، نهاية): لا تشمل نهايتها، فالموعد الذي ينتهي ١٠:٠٠ لا يتعارض مع موعد يبدأ ١٠:٠٠.
 * - هذا الحساب لعرض الأوقات للعميل فقط. منع الحجز المزدوج يتم في قاعدة البيانات (قيد EXCLUDE)،
 *   فحتى لو عرضت صفحتان نفس الوقت لعميلين، واحد فقط ينجح.
 */

/** فارق توقيت الرياض عن UTC بالدقائق */
export const RIYADH_OFFSET_MIN = 180;

export const BOOKING_LIMITS = {
  /** مدة الخدمة القابلة للحجز */
  minDurationMin: 5,
  maxDurationMin: 720,
  /** الموظف يقدر يسجل حجزًا بدأ قبل هذي المدة (عميل حضر بدون موعد) */
  staffBackdateMin: 30,
  /** أبعد موعد يسجله الموظف */
  staffMaxDaysAhead: 365,
  /** الحضور والإنهاء مسموحان قبل الموعد بهذي المدة كحد أقصى (العميل جا بدري) */
  earlyArrivalMin: 120,
  /** أقصى عدد حجوزات قادمة من المتجر لنفس الجوال في المنشأة */
  maxActiveOnlinePerPhone: 3,
} as const;

export const SLOT_INTERVALS = [5, 10, 15, 20, 30, 60] as const;

export interface BookingSettings {
  onlineEnabled: boolean;
  slotIntervalMin: number;
  minLeadMin: number;
  maxDaysAhead: number;
  cancelCutoffMin: number;
  /** null = بدون تذكير */
  reminderMin: number | null;
}

export const DEFAULT_BOOKING_SETTINGS: BookingSettings = {
  onlineEnabled: true,
  slotIntervalMin: 15,
  minLeadMin: 60,
  maxDaysAhead: 60,
  cancelCutoffMin: 120,
  reminderMin: 1440,
};

export interface Interval {
  start: number;
  end: number;
}

/** فترة عمل أسبوعية: الدقائق من منتصف الليل المحلي (النهاية حتى ١٤٤٠). ٠ = الأحد. */
export interface WeeklyInterval {
  weekday: number;
  startMin: number;
  endMin: number;
}

export interface BranchDayHours {
  weekday: number;
  opensAt: string | null;
  closesAt: string | null;
  closed: boolean;
}

const MINUTE = 60_000;
const DAY_MIN = 1440;

/** هل النص تاريخ صحيح بالصيغة YYYY-MM-DD؟ */
export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** لحظة منتصف الليل بتوقيت الرياض لتاريخ محلي */
export function riyadhMidnight(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) - RIYADH_OFFSET_MIN * MINUTE;
}

/** التاريخ المحلي (الرياض) للحظة */
export function riyadhDateOf(ms: number): string {
  return new Date(ms + RIYADH_OFFSET_MIN * MINUTE).toISOString().slice(0, 10);
}

/** يوم الأسبوع (٠ = الأحد) لتاريخ محلي */
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** يضيف أيامًا لتاريخ محلي */
export function addDaysToDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MIN * MINUTE).toISOString().slice(0, 10);
}

/** "HH:MM" ← دقائق من منتصف الليل (٢٤:٠٠ = ١٤٤٠). null إذا غير صحيح. */
export function parseClock(s: string | null | undefined): number | null {
  if (!s) return null;
  const m = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(s);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59 || h > 24 || (h === 24 && min !== 0)) return null;
  return h * 60 + min;
}

/** دقائق ← "HH:MM" */
export function formatClock(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

/**
 * أوقات الفرع ← فترات أسبوعية. الفرع الذي يقفل بعد منتصف الليل (٠٧:٠٠–٠٢:٠٠) يُقسم على يومين،
 * ونفس وقت الفتح والإغلاق يعني ٢٤ ساعة.
 */
export function branchHoursToIntervals(hours: readonly BranchDayHours[]): WeeklyInterval[] {
  const out: WeeklyInterval[] = [];
  for (const h of hours) {
    if (h.closed) continue;
    const open = parseClock(h.opensAt);
    const close = parseClock(h.closesAt);
    if (open === null || close === null || h.weekday < 0 || h.weekday > 6) continue;
    if (close > open) {
      out.push({ weekday: h.weekday, startMin: open, endMin: close });
    } else {
      if (open < DAY_MIN) out.push({ weekday: h.weekday, startMin: open, endMin: DAY_MIN });
      if (close > 0) out.push({ weekday: (h.weekday + 1) % 7, startMin: 0, endMin: close });
    }
  }
  return out;
}

/** يدمج الفترات المتداخلة أو الملاصقة ويرتبها. */
export function mergeIntervals(list: readonly Interval[]): Interval[] {
  const sorted = list.filter((i) => i.end > i.start).sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const i of sorted) {
    const last = out[out.length - 1];
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
    else out.push({ start: i.start, end: i.end });
  }
  return out;
}

/** فترات العمل في تاريخ محلي محدد كلحظات (بعد الدمج). */
export function dayWindows(date: string, intervals: readonly WeeklyInterval[]): Interval[] {
  const wd = weekdayOf(date);
  const base = riyadhMidnight(date);
  return mergeIntervals(intervals.filter((i) => i.weekday === wd).map((i) => ({ start: base + i.startMin * MINUTE, end: base + i.endMin * MINUTE })));
}

/** يطرح الفترات المشغولة من فترات العمل. */
export function subtractIntervals(windows: readonly Interval[], busy: readonly Interval[]): Interval[] {
  let free = mergeIntervals(windows);
  for (const b of mergeIntervals(busy)) {
    const next: Interval[] = [];
    for (const f of free) {
      if (b.end <= f.start || b.start >= f.end) {
        next.push(f);
        continue;
      }
      if (b.start > f.start) next.push({ start: f.start, end: b.start });
      if (b.end < f.end) next.push({ start: b.end, end: f.end });
    }
    free = next;
  }
  return free;
}

/** هل الفترة كاملة داخل فترة عمل واحدة؟ */
export function fitsWindows(start: number, end: number, windows: readonly Interval[]): boolean {
  return mergeIntervals(windows).some((w) => start >= w.start && end <= w.end);
}

export interface SlotQuery {
  windows: readonly Interval[];
  busy: readonly Interval[];
  durationMin: number;
  stepMin: number;
  /** أبكر بداية مقبولة (الآن + أقل مدة قبل الموعد) */
  notBefore: number;
  /** نقطة المحاذاة: منتصف الليل المحلي (الأوقات ١٠:٠٠، ١٠:١٥…) */
  origin: number;
}

/** الأوقات المتاحة لمورد واحد: بدايات محاذاة للفاصل تتسع للخدمة كاملة داخل وقت فاضي. */
export function computeSlots(q: SlotQuery): number[] {
  const dur = q.durationMin * MINUTE;
  const step = q.stepMin * MINUTE;
  if (dur <= 0 || step <= 0) return [];
  const out: number[] = [];
  for (const f of subtractIntervals(q.windows, q.busy)) {
    const from = Math.max(f.start, q.notBefore);
    let t = q.origin + Math.ceil((from - q.origin) / step) * step;
    for (; t + dur <= f.end; t += step) out.push(t);
  }
  return out;
}

/** هل البداية على فاصل الأوقات المعروضة؟ */
export function isAlignedSlot(start: number, origin: number, stepMin: number): boolean {
  return (start - origin) % (stepMin * MINUTE) === 0;
}

/** يدمج أوقات عدة موارد («أي موظف»): الوقت متاح إذا فاضي عند واحد على الأقل. */
export function unionSlots(lists: readonly (readonly number[])[]): number[] {
  return [...new Set(lists.flat())].sort((a, b) => a - b);
}

// ─────────────── الحالات والإجراءات ───────────────

export type BookingStatus = 'CONFIRMED' | 'CHECKED_IN' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
export type BookingAction = 'CHECK_IN' | 'COMPLETE' | 'NO_SHOW' | 'CANCEL' | 'CUSTOMER_CANCEL' | 'RESCHEDULE';

export type BookingCheck = { ok: true } | { ok: false; code: 'BOOKING_CLOSED' | 'TOO_EARLY' | 'NOT_STARTED' | 'CANCEL_WINDOW_CLOSED' | 'ALREADY_CHECKED_IN' };

/** هل الإجراء مسموح على الحجز الآن؟ الحالات النهائية (مكتمل، ملغي، لم يحضر) لا تتغير. */
export function checkBookingAction(action: BookingAction, b: { status: BookingStatus; startsAt: number }, now: number, policy: { cancelCutoffMin: number }): BookingCheck {
  const open = b.status === 'CONFIRMED' || b.status === 'CHECKED_IN';
  if (!open) return { ok: false, code: 'BOOKING_CLOSED' };
  const early = b.startsAt - BOOKING_LIMITS.earlyArrivalMin * MINUTE;
  switch (action) {
    case 'CHECK_IN':
      if (b.status === 'CHECKED_IN') return { ok: false, code: 'ALREADY_CHECKED_IN' };
      return now >= early ? { ok: true } : { ok: false, code: 'TOO_EARLY' };
    case 'COMPLETE':
      return now >= early ? { ok: true } : { ok: false, code: 'TOO_EARLY' };
    case 'NO_SHOW':
      if (b.status === 'CHECKED_IN') return { ok: false, code: 'ALREADY_CHECKED_IN' };
      return now >= b.startsAt ? { ok: true } : { ok: false, code: 'NOT_STARTED' };
    case 'CANCEL':
      return { ok: true };
    case 'CUSTOMER_CANCEL':
      if (b.status === 'CHECKED_IN') return { ok: false, code: 'ALREADY_CHECKED_IN' };
      return now <= b.startsAt - policy.cancelCutoffMin * MINUTE ? { ok: true } : { ok: false, code: 'CANCEL_WINDOW_CLOSED' };
    case 'RESCHEDULE':
      return b.status === 'CONFIRMED' ? { ok: true } : { ok: false, code: 'ALREADY_CHECKED_IN' };
  }
}

/** موعد التذكير، أو null إذا التذكير معطل أو موعده فات (أقل من ٥ دقائق من الآن). */
export function reminderAt(startsAt: number, reminderMin: number | null, now: number): number | null {
  if (reminderMin === null) return null;
  const at = startsAt - reminderMin * MINUTE;
  return at > now + 5 * MINUTE ? at : null;
}

/** ترتيب محاولة الموظفين لحجز «أي موظف»: الأقل حجوزات في اليوم أولًا، ثم حسب ترتيب العرض. */
export function orderResourceCandidates<T extends { id: string; sort: number; dayLoad: number }>(candidates: readonly T[]): T[] {
  return [...candidates].sort((a, b) => a.dayLoad - b.dayLoad || a.sort - b.sort || a.id.localeCompare(b.id));
}
