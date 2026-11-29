import { type Dictionary, type Locale, getDictionary, isLocale } from "@bayyinah/localization";
import { notFound } from "next/navigation";

export async function pageDict(params: Promise<{ locale: string }>): Promise<{ locale: Locale; d: Dictionary }> {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return { locale, d: getDictionary(locale) };
}
