'use client';
import { useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useShellPathname } from '@/hooks/useShellPathname';
import { useApp, usePlan } from '@/stores/app-store';
import { useI18n, DIR, HTML_LANG } from '@/lib/localization/i18n';
import { useDatasetSummary } from '@/hooks/useData';
import { cx } from '@/components/ui/primitives';
import { HeaderControls } from './HeaderControls';
import { ModeBanner } from './ModeBanner';
import { Footer } from './Footer';
import { NAV, isActive } from './nav';

const FULL_BLEED = ['/map', '/welcome'];

export function Logo({ className, priority }: { className?: string; priority?: boolean }) {
  return (
    <>
      <Image src="/brand/zill-logo.png" alt="ظِلّ ZILL" width={895} height={497} priority={priority} className={cx('h-auto dark:hidden', className)} />
      <Image src="/brand/zill-logo-dark.png" alt="ظِلّ ZILL" width={895} height={497} priority={priority} className={cx('hidden h-auto dark:block', className)} />
    </>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const path = useShellPathname();
  const { t } = useI18n();
  const locale = useApp((s) => s.locale);
  const theme = useApp((s) => s.theme);
  const hydrated = useApp((s) => s.hydrated);
  const datasetId = useApp((s) => s.datasetId);
  const summary = useDatasetSummary(datasetId);

  // Load persisted client state after mount (keeps SSR and first client render identical).
  useEffect(() => {
    const hadStored = typeof window !== 'undefined' && localStorage.getItem('zill.preferences.v1') !== null;
    void Promise.resolve(useApp.persist.rehydrate()).then(() => {
      if (!hadStored) useApp.setState({ theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light' });
    });
    void usePlan.persist.rehydrate();
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const el = document.documentElement;
    el.lang = HTML_LANG[locale];
    el.dir = DIR[locale];
    el.dataset.theme = theme;
  }, [locale, theme, hydrated]);

  const fullBleed = FULL_BLEED.some((p) => isActive(path, p));
  const mode = summary?.mode ?? (datasetId.startsWith('demo') ? 'demo' : 'real');
  if (path === '/welcome')
    return (
      <>
        <ModeBanner mode={mode} />
        {children}
      </>
    );

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="skip-link">
        {t('app.skipToContent')}
      </a>
      <div className="flex min-h-dvh flex-1">
        {/* Desktop sidebar: on the right in Arabic (inline-start), on the left in English. */}
        <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col border-e border-line bg-surface lg:flex" aria-label={t('nav.main')}>
          <Link href="/" className="flex items-center gap-3 px-5 pb-4 pt-5" aria-label={t('nav.home')}>
            <Logo className="w-28" priority />
          </Link>
          <p className="px-5 pb-4 text-xs font-medium text-accent">{t('app.tagline')}</p>
          <nav className="flex-1 overflow-y-auto px-3" aria-label={t('nav.main')}>
            <ul className="space-y-1">
              {NAV.map((n) => {
                const active = isActive(path, n.href);
                const Icon = n.icon;
                return (
                  <li key={n.href}>
                    <Link
                      href={n.href}
                      aria-current={active ? 'page' : undefined}
                      className={cx(
                        'flex h-11 items-center gap-3 rounded-xl px-3 text-[15px] font-medium transition',
                        active ? 'bg-primary text-primary-fg' : 'text-muted hover:bg-surface-2 hover:text-fg',
                      )}
                    >
                      <Icon className="size-[18px]" aria-hidden />
                      {t(n.key)}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
          <div className="border-t border-line p-4 text-xs text-muted">{t('footer.rights')}</div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 border-b border-line bg-bg/90 pt-[env(safe-area-inset-top)] backdrop-blur supports-[backdrop-filter]:bg-bg/75">
            <div className="flex h-16 items-center gap-3 px-4 md:px-6">
              <Link href="/" className="flex items-center lg:hidden" aria-label={t('nav.home')}>
                <Logo className="w-20" priority />
              </Link>
              <div className="flex-1" />
              <HeaderControls mode={mode} />
            </div>
            <ModeBanner mode={mode} />
          </header>

          <main id="main" tabIndex={-1} className={cx('flex-1 pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-0', fullBleed ? '' : 'mx-auto w-full max-w-7xl px-4 py-6 md:px-6 md:py-8')}>
            {children}
          </main>
          {!fullBleed ? <Footer /> : null}
        </div>
      </div>

      {/* Mobile bottom navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden" aria-label={t('nav.main')}>
        <ul className="mx-auto grid max-w-md grid-cols-4">
          {NAV.filter((n) => n.mobile).map((n) => {
            const active = isActive(path, n.href);
            const Icon = n.icon;
            return (
              <li key={n.href}>
                <Link
                  href={n.href}
                  aria-current={active ? 'page' : undefined}
                  className={cx('flex h-16 flex-col items-center justify-center gap-1 text-xs font-medium', active ? 'text-primary dark:text-zill-gold' : 'text-muted')}
                >
                  <Icon className="size-5" aria-hidden />
                  {t(n.key)}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
