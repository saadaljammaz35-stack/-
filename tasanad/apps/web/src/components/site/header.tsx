'use client';

import Link from 'next/link';
import { useI18n } from '@/i18n';
import { useMe, usePublicConfig } from '@/lib/session';
import { Logo } from '../brand';
import { Prefs } from '../prefs';
import { ButtonLink } from '../ui';

export function SiteHeader() {
  const { t } = useI18n();
  const me = useMe();
  const user = me.data;
  const home = user?.user.platformRole ? '/os' : '/app';
  return (
    <header className="sticky top-0 z-30 border-b border-border/70 bg-bg/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4">
        <div className="flex items-center gap-6">
          <Logo height={30} />
          <nav className="hidden items-center gap-1 text-sm font-semibold sm:flex" aria-label={t('القائمة الرئيسية', 'Main menu')}>
            <Link href="/pricing" className="rounded-lg px-3 py-2 hover:bg-surface-2">
              {t('الأسعار', 'Pricing')}
            </Link>
            <Link href="/#how" className="rounded-lg px-3 py-2 hover:bg-surface-2">
              {t('كيف نشتغل', 'How it works')}
            </Link>
            <Link href="/partners" className="rounded-lg px-3 py-2 hover:bg-surface-2">
              {t('شركاء تسنّد', 'Partners')}
            </Link>
            <Link href="/policies" className="rounded-lg px-3 py-2 hover:bg-surface-2">
              {t('السياسات', 'Policies')}
            </Link>
          </nav>
        </div>
        <div className="flex items-center gap-2">
          <Prefs compact />
          {user ? (
            <ButtonLink href={home} size="sm">
              {t('لوحتي', 'My dashboard')}
            </ButtonLink>
          ) : (
            <>
              <ButtonLink href="/login" variant="ghost" size="sm">
                {t('دخول', 'Log in')}
              </ButtonLink>
              <ButtonLink href="/signup" size="sm">
                {t('ابدأ الحين', 'Get started')}
              </ButtonLink>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  const { t } = useI18n();
  return (
    <footer className="mt-20 border-t border-border">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-10 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <Logo height={26} />
          <p className="text-sm text-muted">{t('تجارتك لها سند.', 'Your business has backing.')}</p>
        </div>
        <SupportContacts />
        <nav className="flex flex-col gap-2 text-sm" aria-label={t('روابط', 'Links')}>
          <Link href="/pricing" className="hover:underline">{t('الأسعار', 'Pricing')}</Link>
          <Link href="/partners" className="hover:underline">{t('شركاء تسنّد', 'Tasanad Partners')}</Link>
          <Link href="/policies" className="hover:underline">{t('ملخص السياسات', 'Policy summary')}</Link>
          <Link href="/login" className="hover:underline">{t('دخول', 'Log in')}</Link>
        </nav>
      </div>
    </footer>
  );
}


/** وسائل التواصل تأتي من إعدادات المؤسس. إذا لم تُضبط بعد لا نعرض أرقامًا مخترعة. */
export function SupportContacts() {
  const { t } = useI18n();
  const cfg = usePublicConfig();
  const s = cfg.data?.support;
  if (!s || (!s.whatsapp && !s.email)) {
    return <p className="text-sm text-muted">{t('وسائل التواصل تُضاف قريبًا.', 'Contact details coming soon.')}</p>;
  }
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="font-bold">{t('تواصل معنا', 'Contact us')}</p>
      {s.whatsapp && (
        <a className="hover:underline" href={`https://wa.me/${s.whatsapp.replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer">
          {t('واتساب', 'WhatsApp')}: <bdi className="num">{s.whatsapp}</bdi>
        </a>
      )}
      {s.email && (
        <a className="hover:underline" href={`mailto:${s.email}`}>
          {t('البريد', 'Email')}: <bdi className="num">{s.email}</bdi>
        </a>
      )}
    </div>
  );
}
