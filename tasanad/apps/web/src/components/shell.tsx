'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { Logo } from './brand';
import { Prefs } from './prefs';
import { cx } from './ui';

export interface NavItem {
  href: string;
  ar: string;
  en: string;
  /** يطابق المسار بالضبط بدل البادئة (للصفحة الرئيسية). */
  exact?: boolean;
}

export function useLogout() {
  const qc = useQueryClient();
  const router = useRouter();
  return async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } finally {
      qc.clear();
      router.replace('/login');
    }
  };
}

export function Shell({ nav, title, headerExtra, banner, children }: { nav: NavItem[]; title: ReactNode; headerExtra?: ReactNode; banner?: ReactNode; children: ReactNode }) {
  const { t } = useI18n();
  const path = usePathname();
  const logout = useLogout();
  const [open, setOpen] = useState(false);
  const isActive = (n: NavItem) => (n.exact ? path === n.href : path === n.href || path.startsWith(`${n.href}/`));
  // «حسابي» صفحة مشتركة لكل الأدوار (تاجر، شريك، فريق تسنّد)؛ الرجوع لنفس الصفحة اللي فتحها منها
  const accountHref = `/account?back=${encodeURIComponent(path)}`;

  const links = (
    <nav className="flex flex-col gap-1" aria-label={t('القائمة', 'Menu')}>
      {nav.map((n) => (
        <Link
          key={n.href}
          href={n.href}
          onClick={() => setOpen(false)}
          aria-current={isActive(n) ? 'page' : undefined}
          className={cx('rounded-xl px-3 py-2.5 text-sm font-semibold transition', isActive(n) ? 'bg-primary text-on-primary' : 'hover:bg-surface-2')}
        >
          {t(n.ar, n.en)}
        </Link>
      ))}
    </nav>
  );

  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col gap-6 overflow-y-auto border-e border-border bg-surface p-4 lg:flex">
        <Logo height={30} href={nav[0]?.href ?? '/'} />
        <div className="text-sm font-bold text-muted">{title}</div>
        {links}
        <div className="mt-auto flex flex-col gap-1">
          <Link href={accountHref} className="rounded-xl px-3 py-2.5 text-sm font-semibold hover:bg-surface-2" data-testid="account-link">
            {t('حسابي', 'My account')}
          </Link>
          <button type="button" onClick={logout} className="w-full rounded-xl px-3 py-2.5 text-start text-sm font-semibold hover:bg-surface-2" data-testid="logout">
            {t('تسجيل الخروج', 'Log out')}
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-border bg-bg/90 px-4 backdrop-blur">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button type="button" className="shrink-0 rounded-lg px-2 py-1 text-xl lg:hidden" onClick={() => setOpen(true)} aria-label={t('فتح القائمة', 'Open menu')}>
              ☰
            </button>
            <div className="shrink-0 lg:hidden">
              <Logo height={24} href={nav[0]?.href ?? '/'} />
            </div>
            {headerExtra}
          </div>
          <div className="shrink-0">
            <Prefs compact />
          </div>
        </header>
        {banner}
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">{children}</main>
      </div>

      {open && (
        <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={() => setOpen(false)}>
          <div className="h-full w-72 max-w-[85%] overflow-y-auto bg-surface p-4" onClick={(e) => e.stopPropagation()}>
            <div className="mb-6 flex items-center justify-between">
              <Logo height={26} href={null} />
              <button type="button" onClick={() => setOpen(false)} aria-label={t('إغلاق', 'Close')} className="rounded-lg px-2 py-1">
                ✕
              </button>
            </div>
            {links}
            <Link href={accountHref} onClick={() => setOpen(false)} className="mt-6 block rounded-xl px-3 py-2.5 text-sm font-semibold hover:bg-surface-2">
              {t('حسابي', 'My account')}
            </Link>
            <button type="button" onClick={logout} className="w-full rounded-xl px-3 py-2.5 text-start text-sm font-semibold hover:bg-surface-2">
              {t('تسجيل الخروج', 'Log out')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function Forbidden({ children }: { children?: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-md px-4 py-24 text-center" data-testid="forbidden">
      <p className="num text-5xl font-bold text-muted">403</p>
      <h1 className="mt-4 text-xl font-bold">{t('ما عندك صلاحية لهذي الصفحة', 'You do not have access to this page')}</h1>
      {children && <div className="mt-4 text-sm text-muted">{children}</div>}
      <Link href="/" className="mt-6 inline-block font-semibold underline">
        {t('الرئيسية', 'Home')}
      </Link>
    </div>
  );
}
