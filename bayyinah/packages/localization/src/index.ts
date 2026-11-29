import ar from "./ar.json";
import en from "./en.json";
import engine from "./engine-messages.json";

export type Locale = "ar" | "en";
export const LOCALES: Locale[] = ["ar", "en"];
export const DEFAULT_LOCALE: Locale = "ar";
export type Dictionary = typeof ar;

const dictionaries: Record<Locale, Dictionary> = { ar, en: en as unknown as Dictionary };

export function isLocale(v: string | undefined | null): v is Locale {
  return v === "ar" || v === "en";
}

export function dir(locale: Locale): "rtl" | "ltr" {
  return locale === "ar" ? "rtl" : "ltr";
}

export function getDictionary(locale: Locale): Dictionary {
  return dictionaries[locale];
}

/** Resolve "a.b.c" in a dictionary and interpolate {params}. Missing keys return the key itself. */
export function translate(dict: unknown, key: string, params?: Record<string, string | number>): string {
  const value = key.split(".").reduce<unknown>((acc, part) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[part] : undefined), dict);
  if (typeof value !== "string") return key;
  return params ? value.replace(/\{(\w+)\}/g, (_, k: string) => (k in params ? String(params[k]) : `{${k}}`)) : value;
}

type EngineCatalog = { messages: Record<string, { ar: string; en: string }>; nli_labels: Record<string, { ar: string; en: string }> };
const catalog = engine as unknown as EngineCatalog;

/** Render an engine evidence/reason/action code in the given language, filling {params} from evidence detail. */
export function engineMessage(code: string, locale: Locale, params: Record<string, unknown> = {}): string {
  const entry = catalog.messages[code];
  const template = entry ? entry[locale] : code;
  return template.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = params[k];
    if (k === "label" && typeof v === "string" && catalog.nli_labels[v]) return catalog.nli_labels[v][locale];
    return v === undefined || v === null ? "—" : String(v);
  });
}

export function hasEngineMessage(code: string): boolean {
  return code in catalog.messages;
}
