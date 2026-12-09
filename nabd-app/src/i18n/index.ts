import { getLocales } from 'expo-localization';
import { useCallback, useMemo } from 'react';
import { I18nManager, Platform } from 'react-native';

import type { Lang } from '@/lib/money';
import { useSettings } from '@/store/settings';

import { ar } from './ar';
import { en } from './en';
import type { Dictionary, TranslationKey, TranslationParams } from './types';

export type { TranslationKey } from './types';

const dictionaries: Record<Lang, Dictionary> = { ar, en };

export function deviceLanguage(): Lang {
  const code = getLocales()[0]?.languageCode;
  return code === 'en' ? 'en' : 'ar';
}

function lookup(dictionary: Dictionary, key: string): string | undefined {
  let node: unknown = dictionary;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

export function translate(lang: Lang, key: TranslationKey, params?: TranslationParams): string {
  const template = lookup(dictionaries[lang], key) ?? lookup(dictionaries.ar, key) ?? key;
  if (!params) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

export function isRTLLanguage(lang: Lang): boolean {
  return lang === 'ar';
}

export function useLanguage(): Lang {
  const chosen = useSettings((s) => s.language);
  return chosen ?? deviceLanguage();
}

export function useI18n() {
  const lang = useLanguage();
  const t = useCallback(
    (key: TranslationKey, params?: TranslationParams) => translate(lang, key, params),
    [lang],
  );
  // On native the real layout direction is owned by I18nManager and only changes on restart.
  const isRTL = Platform.OS === 'web' ? isRTLLanguage(lang) : I18nManager.isRTL;
  return useMemo(() => ({ t, lang, isRTL }), [t, lang, isRTL]);
}

export const __dictionaries = dictionaries;
