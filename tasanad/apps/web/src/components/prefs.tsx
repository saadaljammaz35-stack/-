'use client';

import { useI18n, type ThemePref } from '@/i18n';

/** تبديل اللغة والوضع الليلي. يُحفظ في كوكي فيظهر صحيحًا من أول تحميل بدون وميض. */
export function Prefs({ compact }: { compact?: boolean }) {
  const { locale, setLocale, theme, setTheme, t } = useI18n();
  const next: Record<ThemePref, ThemePref> = { system: 'dark', dark: 'light', light: 'system' };
  const themeLabel: Record<ThemePref, string> = {
    system: t('حسب الجهاز', 'System'),
    dark: t('ليلي', 'Dark'),
    light: t('نهاري', 'Light'),
  };
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
        className="h-9 rounded-lg px-2.5 text-sm font-semibold hover:bg-surface-2"
        data-testid="toggle-locale"
        lang={locale === 'ar' ? 'en' : 'ar'}
      >
        {locale === 'ar' ? 'English' : 'العربية'}
      </button>
      <button
        type="button"
        onClick={() => setTheme(next[theme])}
        className="h-9 rounded-lg px-2.5 text-sm font-semibold hover:bg-surface-2"
        data-testid="toggle-theme"
        aria-label={t('تغيير المظهر', 'Change theme')}
        title={t('تغيير المظهر', 'Change theme')}
      >
        {theme === 'dark' ? '☾' : theme === 'light' ? '☀' : '◐'}
        {!compact && <span className="ms-1">{themeLabel[theme]}</span>}
      </button>
    </div>
  );
}
