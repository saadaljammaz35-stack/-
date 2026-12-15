'use client';

import { useMemo } from 'react';
import { RIYADH_OFFSET_MIN, riyadhMidnight, type BookingStatus } from '@tasanad/domain';
import { useI18n } from '@/i18n';

export type { BookingStatus } from '@tasanad/domain';

/** حجز كما يرجعه الخادم للوحة التاجر */
export interface Booking {
  id: string;
  bookingNo: string;
  status: BookingStatus;
  source: 'ONLINE' | 'STAFF';
  branchId: string;
  branchName: string;
  serviceId: string;
  serviceNameAr: string;
  serviceNameEn: string | null;
  durationMinutes: number;
  price: number;
  resourceId: string;
  resourceNameAr: string;
  resourceNameEn: string | null;
  anyResource: boolean;
  customerName: string;
  customerPhone: string | null;
  notes: string | null;
  internalNote: string | null;
  startsAt: string;
  endsAt: string;
  outsideHours: boolean;
  rescheduledCount: number;
  checkedInAt: string | null;
  completedAt: string | null;
  noShowAt: string | null;
  cancelledAt: string | null;
  cancelledByType: 'CUSTOMER' | 'STAFF' | null;
  cancelReason: string | null;
  createdAt: string;
  /** في عرض الحجز الواحد فقط: رابط العميل (يُرسل يدويًا حتى يُربط مزود الرسائل) */
  manageUrl?: string;
}

export interface BookableService {
  id: string;
  nameAr: string;
  nameEn: string | null;
  durationMinutes: number;
  price: number;
}

export interface DayResource {
  id: string;
  nameAr: string;
  nameEn: string | null;
  active: boolean;
  onlineBookable: boolean;
  windows: { startsAt: string; endsAt: string }[];
  serviceIds: string[];
}

export interface DayBlock {
  id: string;
  resourceId: string;
  startsAt: string;
  endsAt: string;
  reason: string | null;
}

export interface DayView {
  date: string;
  branch: { id: string; nameAr: string };
  resources: DayResource[];
  bookings: Booking[];
  blocks: DayBlock[];
  services: BookableService[];
}

export interface Slots {
  date: string;
  slots: string[];
  durationMinutes: number;
}

/** الحجوزات التي تشغل وقت الموظف (الملغي ولم يحضر لا يشغلانه) */
export const ACTIVE_STATUSES: readonly BookingStatus[] = ['CONFIRMED', 'CHECKED_IN', 'COMPLETED'];

export const STATUS_TONE: Record<BookingStatus, 'info' | 'success' | 'neutral' | 'danger' | 'warning'> = {
  CONFIRMED: 'info',
  CHECKED_IN: 'warning',
  COMPLETED: 'success',
  CANCELLED: 'neutral',
  NO_SHOW: 'danger',
};

/** دقائق اللحظة من منتصف ليل يوم محلي بالرياض (قد تتجاوز ١٤٤٠ لموعد يعبر منتصف الليل) */
export function minutesFrom(date: string, iso: string): number {
  return Math.round((new Date(iso).getTime() - riyadhMidnight(date)) / 60_000);
}

/** لحظة بتوقيت الرياض من تاريخ وساعة محليين (مثل 2026-12-20 و 10:30) */
export function riyadhIso(date: string, clock: string): string {
  const h = Math.floor(RIYADH_OFFSET_MIN / 60);
  return `${date}T${clock}:00+${String(h).padStart(2, '0')}:00`;
}

/** قيمة حقل datetime-local بتوقيت الرياض للحظة معينة */
export function riyadhLocalInput(ms: number): string {
  return new Date(ms + RIYADH_OFFSET_MIN * 60_000).toISOString().slice(0, 16);
}

/** صيغ الوقت والتاريخ بتوقيت الرياض بلغة الواجهة */
export function useBookingFormat() {
  const { locale } = useI18n();
  return useMemo(() => {
    const intl = locale === 'ar' ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB';
    const clockFmt = new Intl.DateTimeFormat(intl, { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Riyadh' });
    const dayFmt = new Intl.DateTimeFormat(intl, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' });
    const weekdayFmt = new Intl.DateTimeFormat(intl, { weekday: locale === 'ar' ? 'long' : 'short', timeZone: 'Asia/Riyadh' });
    const dayMonthFmt = new Intl.DateTimeFormat(intl, { day: 'numeric', month: 'short', timeZone: 'Asia/Riyadh' });
    // منتصف النهار المحلي: يتجنب أي التباس في حدود اليوم
    const noon = (date: string) => riyadhMidnight(date) + 12 * 3600_000;
    return {
      clock: (v: string | number) => clockFmt.format(typeof v === 'number' ? v : new Date(v)),
      range: (from: string, to: string) => `${clockFmt.format(new Date(from))} – ${clockFmt.format(new Date(to))}`,
      day: (date: string) => dayFmt.format(noon(date)),
      /** اسم اليوم وحده («الأربعاء»، «Wed») ثم اليوم والشهر («16 ديسمبر»): لأزرار الأيام المختصرة */
      weekday: (date: string) => weekdayFmt.format(noon(date)),
      dayMonth: (date: string) => dayMonthFmt.format(noon(date)),
      /** ساعة على المحور (دقائق من منتصف الليل) */
      axis: (min: number) => clockFmt.format(Date.UTC(2000, 0, 1, 0, min) - RIYADH_OFFSET_MIN * 60_000),
    };
  }, [locale]);
}

/** مدة بالدقائق كنص: «ساعتين»، «٣ ساعات»، «١٥ دقيقة»، «يوم» (العدد العربي: مفرد، مثنى، ٣–١٠ جمع، ١١+ مفرد) */
export function durationText(min: number, locale: 'ar' | 'en', num: (n: number) => string = String): string {
  const ar = (n: number, one: string, two: string, few: string, many: string) => (n === 1 ? one : n === 2 ? two : `${num(n)} ${n <= 10 ? few : many}`);
  const en = (n: number, unit: string) => `${num(n)} ${unit}${n === 1 ? '' : 's'}`;
  if (min === 0) return locale === 'ar' ? 'بدون' : 'None';
  if (min % 1440 === 0) return locale === 'ar' ? ar(min / 1440, 'يوم', 'يومين', 'أيام', 'يوم') : en(min / 1440, 'day');
  if (min % 60 === 0) return locale === 'ar' ? ar(min / 60, 'ساعة', 'ساعتين', 'ساعات', 'ساعة') : en(min / 60, 'hour');
  return locale === 'ar' ? ar(min, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة') : en(min, 'minute');
}

export function serviceName(locale: 'ar' | 'en', s: { nameAr: string; nameEn: string | null } | { serviceNameAr: string; serviceNameEn: string | null }): string {
  if ('nameAr' in s) return locale === 'ar' ? s.nameAr : s.nameEn ?? s.nameAr;
  return locale === 'ar' ? s.serviceNameAr : s.serviceNameEn ?? s.serviceNameAr;
}

export function staffName(locale: 'ar' | 'en', r: { nameAr: string; nameEn: string | null } | { resourceNameAr: string; resourceNameEn: string | null }): string {
  if ('nameAr' in r) return locale === 'ar' ? r.nameAr : r.nameEn ?? r.nameAr;
  return locale === 'ar' ? r.resourceNameAr : r.resourceNameEn ?? r.resourceNameAr;
}
