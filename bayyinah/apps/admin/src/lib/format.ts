import type { Locale } from "@bayyinah/localization";

const tag = (l: Locale) => (l === "ar" ? "ar-SA-u-nu-latn-ca-gregory" : "en-GB");

export function formatDate(iso: string | null | undefined, locale: Locale): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat(tag(locale), { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

export function formatBytes(n: number, locale: Locale): string {
  const units = locale === "ar" ? ["بايت", "ك.ب", "م.ب", "غ.ب"] : ["B", "KB", "MB", "GB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatSeconds(s: number | null | undefined): string {
  if (s === null || s === undefined) return "—";
  const m = Math.floor(s / 60);
  const r = Math.round(s % 60);
  return m ? `${m}:${String(r).padStart(2, "0")}` : `${s.toFixed(1)}`;
}

export const pct100 = (v: number | null | undefined) => (v === null || v === undefined ? "—" : String(Math.round(v * 100)));
