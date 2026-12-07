'use client';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useShellPathname } from '@/hooks/useShellPathname';
import {
  ChevronLeft,
  ChevronRight,
  Database,
  Ellipsis,
  Languages,
  Moon,
  Sun,
  X,
} from 'lucide-react';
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

  const Chevron = locale === 'en' ? ChevronRight : ChevronLeft;
  return (
    <div className="flex items-center gap-2">
      <Link
        href="/status"
        className="pressable hidden sm:inline-flex"
        aria-label={`${t('header.dataStatus')}: ${t(mode === 'demo' ? 'mode.demo' : 'mode.real')}`}
      >
        <Badge
          tone={mode === 'demo' ? 'gold' : 'primary'}
          className="h-8 px-3"
          icon={<Database className="size-3.5" aria-hidden />}
        >
          {t(mode === 'demo' ? 'mode.demo' : 'mode.real')}
        </Badge>
      </Link>

      {/* Toolbar button: the native picker opens over it (the select itself is transparent). */}
      <label className="glass pressable relative inline-flex size-10 items-center justify-center rounded-full text-fg focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-[var(--focus)]">
        <span className="sr-only">{t('header.language')}</span>
        <Languages className="pointer-events-none size-[18px]" aria-hidden />
        <select
          value={locale}
          onChange={(e) => setLocale(e.target.value as Locale)}
          className="absolute inset-0 size-full cursor-pointer appearance-none rounded-full bg-transparent text-transparent opacity-0 focus-visible:outline-none"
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
        className="glass pressable inline-flex size-10 items-center justify-center rounded-full text-fg"
        aria-label={`${t('header.theme')}: ${t(theme === 'dark' ? 'header.themeLight' : 'header.themeDark')}`}
        aria-pressed={theme === 'dark'}
        data-testid="theme-toggle"
      >
        {theme === 'dark' ? (
          <Sun className="size-[18px]" aria-hidden />
        ) : (
          <Moon className="size-[18px]" aria-hidden />
        )}
      </button>

      <button
        type="button"
        className="glass pressable inline-flex size-10 items-center justify-center rounded-full text-fg lg:hidden"
        aria-label={t('nav.menu')}
        aria-expanded={menuOpen}
        aria-controls="mobile-menu"
        onClick={() => setMenuOpen(true)}
      >
        <Ellipsis className="size-5" aria-hidden />
      </button>

      {/* Portalled to <body>: the nav bar's backdrop-filter would otherwise contain a fixed element. */}
      {menuOpen
        ? createPortal(
            <div
              className="fixed inset-0 z-50 lg:hidden"
              role="dialog"
              aria-modal="true"
              aria-label={t('nav.menu')}
              id="mobile-menu"
            >
              <button
                type="button"
                className="sheet-scrim absolute inset-0 bg-black/30"
                aria-label={t('common.close')}
                onClick={() => setMenuOpen(false)}
                tabIndex={-1}
              />
              {/* Bottom sheet with a grouped list, as on iOS. */}
              <div className="sheet-in absolute inset-x-2 bottom-2 mx-auto flex max-h-[85dvh] max-w-lg flex-col rounded-[2rem] bg-bg p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl">
                <div aria-hidden className="mx-auto mb-3 h-1.5 w-9 rounded-full bg-fg/20" />
                <div className="mb-3 flex items-center justify-between px-1">
                  <p className="text-[20px] font-bold">{t('nav.menu')}</p>
                  <button
                    ref={closeRef}
                    type="button"
                    className="pressable inline-flex size-9 items-center justify-center rounded-full bg-fill text-muted"
                    aria-label={t('common.close')}
                    onClick={() => setMenuOpen(false)}
                  >
                    <X className="size-[18px]" aria-hidden />
                  </button>
                </div>
                <ul className="divide-y divide-line overflow-y-auto rounded-[1.375rem] bg-surface">
                  {NAV.map((n) => {
                    const Icon = n.icon;
                    const active = isActive(path, n.href);
                    return (
                      <li key={n.href}>
                        <Link
                          href={n.href}
                          aria-current={active ? 'page' : undefined}
                          className="pressable flex h-12 items-center gap-3 px-4 text-[16px] text-fg active:bg-fill"
                        >
                          <span
                            className={cx(
                              'flex size-7 items-center justify-center rounded-lg',
                              active
                                ? 'bg-primary text-primary-fg'
                                : 'bg-tint/12 text-tint',
                            )}
                            aria-hidden
                          >
                            <Icon className="size-4" />
                          </span>
                          <span className={cx('flex-1', active && 'font-semibold')}>
                            {t(n.key)}
                          </span>
                          <Chevron className="size-4 text-muted/70" aria-hidden />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
