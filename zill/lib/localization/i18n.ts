'use client';
import { useMemo } from 'react';
import { ar, type MessageKey, type Messages } from '@/locales/ar';
import { en } from '@/locales/en';
import { arNajdi, type Locale } from '@/locales/ar-najdi';
import { useApp } from '@/stores/app-store';

const DICTIONARIES: Record<Locale, Messages> = {
  ar,
  en,
  'ar-najdi': { ...ar, ...arNajdi },
};

export const DIR: Record<Locale, 'rtl' | 'ltr'> = { ar: 'rtl', 'ar-najdi': 'rtl', en: 'ltr' };
export const HTML_LANG: Record<Locale, string> = { ar: 'ar', 'ar-najdi': 'ar-SA', en: 'en' };

export type TFn = (key: MessageKey, vars?: Record<string, string | number>) => string;

export function translate(locale: Locale, key: MessageKey, vars?: Record<string, string | number>): string {
  let s: string = DICTIONARIES[locale][key] ?? ar[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

export interface Formatters {
  num: (n: number, digits?: number) => string;
  duration: (seconds: number) => string;
  durationPrecise: (seconds: number) => string;
  /** m:ss, always Latin digits (for dense tables). */
  mmss: (seconds: number) => string;
  distance: (meters: number) => string;
  pct: (ratio01: number, digits?: number) => string;
  time: (iso: string) => string;
  dateTime: (iso: string) => string;
}

export function makeFormatters(locale: Locale, t: TFn): Formatters {
  const tag = locale === 'en' ? 'en-GB' : 'ar-SA-u-nu-latn';
  const nf = (d: number) => new Intl.NumberFormat(tag, { maximumFractionDigits: d, minimumFractionDigits: 0 });
  const tf = new Intl.DateTimeFormat(tag, { timeZone: 'Asia/Riyadh', hour: '2-digit', minute: '2-digit', hour12: false });
  const dtf = new Intl.DateTimeFormat(tag, { timeZone: 'Asia/Riyadh', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  return {
    num: (n, d = 0) => nf(d).format(n),
    duration: (s) => (s < 90 ? `${nf(0).format(Math.round(s))} ${t('unit.sec')}` : `${nf(0).format(Math.round(s / 60))} ${t('unit.min')}`),
    durationPrecise: (s) => {
      const m = Math.floor(Math.round(s) / 60);
      const sec = Math.round(s) % 60;
      return m > 0 ? `${nf(0).format(m)} ${t('unit.min')} ${nf(0).format(sec)} ${t('unit.sec')}` : `${nf(0).format(sec)} ${t('unit.sec')}`;
    },
    mmss: (s) => {
      const r = Math.max(0, Math.round(s));
      return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`;
    },
    distance: (m) => (m >= 1000 ? `${nf(2).format(m / 1000)} ${t('unit.km')}` : `${nf(0).format(Math.round(m))} ${t('unit.m')}`),
    pct: (r, d = 0) => `${nf(d).format(r * 100)}%`,
    time: (iso) => tf.format(new Date(iso)),
    dateTime: (iso) => dtf.format(new Date(iso)),
  };
}

export function useI18n() {
  const locale = useApp((s) => s.locale);
  return useMemo(() => {
    const t: TFn = (key, vars) => translate(locale, key, vars);
    return { locale, t, dir: DIR[locale], lang: HTML_LANG[locale], isRtl: DIR[locale] === 'rtl', isEn: locale === 'en', f: makeFormatters(locale, t) };
  }, [locale]);
}
