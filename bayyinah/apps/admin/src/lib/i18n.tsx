"use client";

import { type Dictionary, type Locale, dir, engineMessage, translate } from "@bayyinah/localization";
import { createContext, type ReactNode, useCallback, useContext, useMemo } from "react";

type Ctx = { locale: Locale; dict: Dictionary; dir: "rtl" | "ltr" };
const I18nContext = createContext<Ctx | null>(null);

export function I18nProvider({ locale, dict, children }: { locale: Locale; dict: Dictionary; children: ReactNode }) {
  const value = useMemo(() => ({ locale, dict, dir: dir(locale) }), [locale, dict]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("I18nProvider missing");
  const t = useCallback((key: string, params?: Record<string, string | number>) => translate(ctx.dict, key, params), [ctx.dict]);
  const em = useCallback((code: string, params?: Record<string, unknown>) => engineMessage(code, ctx.locale, params), [ctx.locale]);
  /** pick the right side of a {ar, en} object */
  const pick = useCallback((b: { ar: string; en: string } | null | undefined) => (b ? b[ctx.locale] : ""), [ctx.locale]);
  const href = useCallback((path: string) => `/${ctx.locale}${path === "/" ? "" : path}`, [ctx.locale]);
  return { ...ctx, t, em, pick, href };
}
