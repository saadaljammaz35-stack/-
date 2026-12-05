'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useShellPathname } from '@/hooks/useShellPathname';
import { Database, Languages, Menu, Moon, Sun, X } from 'lucide-react';
import { useApp } from '@/stores/app-store';
import { useI18n } from '@/lib/localization/i18n';
import { SUPPORTED_LOCALES, type Locale } from '@/locales/ar-najdi';
import { Badge, cx } from '@/components/ui/primitives';
import { NAV, isActive } from './nav';

export function HeaderControls({ mode }: { mode: 'demo' | 'real' }) {
  const { t } = useI18n();
  const locale = useApp((s) => s.locale);
  const setLocale = useApp((s) => s.setLocale);
  const theme = useApp((s) => s.theme);
  const setTheme = useApp((s) => s.setTheme);
  const path = useShellPathname();
  // The menu belongs to the page it was opened on: navigating closes it without an effect.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const menuOpen = openOn === path;
  const setMenuOpen = (open: boolean) => setOpenOn(open ? path : null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpenOn(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  return (
    <div className="flex items-center gap-2">
      <Link href="/status" className="hidden sm:inline-flex" aria-label={`${t('header.dataStatus')}: ${t(mode === 'demo' ? 'mode.demo' : 'mode.real')}`}>
        <Badge tone={mode === 'demo' ? 'gold' : 'primary'} icon={<Database className="size-3.5" aria-hidden />}>
          {t(mode === 'demo' ? 'mode.demo' : 'mode.real')}
        </Badge>
      </Link>

      <label className="relative inline-flex items-center">
        <span className="sr-only">{t('header.language')}</span>
        <Languages className="pointer-events-none absolute start-2.5 size-4 text-muted" aria-hidden />
        <select
          value={locale}
          onChange={(e) => setLocale(e.target.value as Locale)}
          className="h-10 rounded-xl border border-line bg-surface ps-8 pe-3 text-sm text-fg"
          data-testid="language-select"
        >
          {SUPPORTED_LOCALES.map((l) => (
            <option key={l} value={l}>
              {t(`lang.${l}`)}
            </option>
          ))}
        </select>
      </label>

      <button
        type="button"
        onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        className="inline-flex size-10 items-center justify-center rounded-xl border border-line bg-surface text-fg hover:bg-surface-2"
        aria-label={`${t('header.theme')}: ${t(theme === 'dark' ? 'header.themeLight' : 'header.themeDark')}`}
        aria-pressed={theme === 'dark'}
        data-testid="theme-toggle"
      >
        {theme === 'dark' ? <Sun className="size-[18px]" aria-hidden /> : <Moon className="size-[18px]" aria-hidden />}
      </button>

      <button
        type="button"
        className="inline-flex size-10 items-center justify-center rounded-xl border border-line bg-surface text-fg lg:hidden"
        aria-label={t('nav.menu')}
        aria-expanded={menuOpen}
        aria-controls="mobile-menu"
        onClick={() => setMenuOpen(true)}
      >
        <Menu className="size-5" aria-hidden />
      </button>

      {menuOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label={t('nav.menu')} id="mobile-menu">
          <button type="button" className="absolute inset-0 bg-black/40" aria-label={t('common.close')} onClick={() => setMenuOpen(false)} tabIndex={-1} />
          <div className="absolute inset-y-0 end-0 flex w-72 max-w-[85vw] flex-col bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-[calc(1rem+env(safe-area-inset-top))] shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <p className="font-semibold">{t('nav.menu')}</p>
              <button ref={closeRef} type="button" className="inline-flex size-10 items-center justify-center rounded-xl hover:bg-surface-2" aria-label={t('common.close')} onClick={() => setMenuOpen(false)}>
                <X className="size-5" aria-hidden />
              </button>
            </div>
            <ul className="space-y-1">
              {NAV.map((n) => {
                const Icon = n.icon;
                const active = isActive(path, n.href);
                return (
                  <li key={n.href}>
                    <Link href={n.href} aria-current={active ? 'page' : undefined} className={cx('flex h-11 items-center gap-3 rounded-xl px-3 font-medium', active ? 'bg-primary text-primary-fg' : 'text-fg hover:bg-surface-2')}>
                      <Icon className="size-[18px]" aria-hidden />
                      {t(n.key)}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  );
}
