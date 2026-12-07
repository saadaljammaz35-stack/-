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

const FULL_BLEED = ['/map', '/places', '/welcome'];
/** Full-bleed pages whose map also runs under the floating tab bar. */
const UNDER_TAB_BAR = ['/places'];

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
  const underTabBar = UNDER_TAB_BAR.some((p) => isActive(path, p));
  const mode = summary?.mode ?? (datasetId.startsWith('demo') ? 'demo' : 'real');
  if (path === '/welcome')
    return (
      <>
        <div className="bg-bg px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)]">
          <ModeBanner mode={mode} />
        </div>
        {children}
      </>
    );

  return (
    <div className={cx('flex flex-col', fullBleed ? 'h-dvh min-h-[640px]' : 'min-h-dvh')}>
      <a href="#main" className="skip-link">
        {t('app.skipToContent')}
      </a>
      <div className="flex min-h-0 flex-1">
        {/* Sidebar (iPad landscape / desktop): a floating rounded panel, on the right in Arabic. */}
        <aside className="sticky top-0 hidden h-dvh w-72 shrink-0 p-3 lg:block" aria-label={t('nav.main')}>
          <div className="flex h-full flex-col rounded-[26px] bg-surface shadow-[0_1px_3px_rgba(0,0,0,0.06)] contrast-more:border contrast-more:border-line">
            <Link href="/" className="flex items-center gap-3 px-5 pb-2 pt-5" aria-label={t('nav.home')}>
              <Logo className="w-24" priority />
            </Link>
            <p className="px-5 pb-4 text-[13px] text-muted">{t('app.tagline')}</p>
            <nav className="flex-1 overflow-y-auto px-3" aria-label={t('nav.main')}>
              <ul className="space-y-0.5">
                {NAV.map((n) => {
                  const active = isActive(path, n.href);
                  const Icon = n.icon;
                  return (
                    <li key={n.href}>
                      <Link
                        href={n.href}
                        aria-current={active ? 'page' : undefined}
                        className={cx('pressable flex h-11 items-center gap-3 rounded-xl px-3 text-[15px]', active ? 'bg-tint/12 font-semibold text-tint' : 'text-fg hover:bg-fill')}
                      >
                        <Icon className="size-[19px] text-tint" aria-hidden />
                        {t(n.key)}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
            <p className="px-5 py-4 text-xs text-muted">{t('footer.rights')}</p>
          </div>
        </aside>

        <div
          className={cx(
            'flex min-w-0 flex-1 flex-col',
            underTabBar ? '' : fullBleed ? 'pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-0' : 'pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-0',
          )}
        >
          {/* Navigation bar: translucent, content scrolls under it; no hard divider. */}
          <header className="glass-bar sticky top-0 z-30 pt-[env(safe-area-inset-top)]">
            <div className="flex h-14 items-center gap-2 px-4 md:px-6">
              <Link href="/" className="pressable flex items-center lg:hidden" aria-label={t('nav.home')}>
                <Logo className="w-16" priority />
              </Link>
              <div className="flex-1" />
              <HeaderControls mode={mode} />
            </div>
            <div className="px-4 pb-3 md:px-6">
              <ModeBanner mode={mode} />
            </div>
          </header>

          <main id="main" tabIndex={-1} className={cx('flex-1', fullBleed ? 'flex min-h-0 flex-col' : 'mx-auto w-full max-w-6xl px-4 pb-6 pt-1 md:px-6 md:pb-8')}>
            {children}
          </main>
          {!fullBleed ? <Footer /> : null}
        </div>
      </div>

      {/* Tab bar (phone, iPad portrait): a floating glass capsule above the home indicator. */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-[max(calc(env(safe-area-inset-bottom)-0.625rem),0.75rem)] lg:hidden">
        <nav className="glass pointer-events-auto w-full max-w-[26rem] rounded-full p-1" aria-label={t('nav.main')}>
          <ul className="grid grid-cols-4">
            {NAV.filter((n) => n.mobile).map((n) => {
              const active = isActive(path, n.href);
              const Icon = n.icon;
              return (
                <li key={n.href}>
                  <Link
                    href={n.href}
                    aria-current={active ? 'page' : undefined}
                    className={cx(
                      'pressable flex h-[3.375rem] flex-col items-center justify-center gap-0.5 rounded-full text-[11px]',
                      active ? 'bg-fill font-semibold text-tint' : 'font-medium text-fg/75',
                    )}
                  >
                    <Icon className="size-[22px]" strokeWidth={active ? 2.4 : 2} aria-hidden />
                    {t(n.key)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </div>
  );
}
