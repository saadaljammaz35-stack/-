'use client';
import Link from 'next/link';
import { useI18n } from '@/lib/localization/i18n';

export function Footer() {
  const { t } = useI18n();
  const links: { href: string; label: string }[] = [
    { href: '/about', label: t('nav.about') },
    { href: '/about#sources', label: t('about.sourcesTitle') },
    { href: '/about#privacy', label: t('about.privacyTitle') },
    { href: '/status', label: t('nav.status') },
    { href: '/about#licenses', label: t('about.licensesTitle') },
    { href: '/about#disclaimer', label: t('about.disclaimerTitle') },
  ];
  return (
    <footer className="border-t border-line bg-surface/60 pb-20 lg:pb-0">
      <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-6 text-sm text-muted md:flex-row md:items-center md:justify-between md:px-6">
        <nav aria-label={t('nav.about')}>
          <ul className="flex flex-wrap gap-x-4 gap-y-2">
            {links.map((l) => (
              <li key={l.href}>
                <Link className="hover:text-fg hover:underline" href={l.href}>
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="space-y-1 text-xs md:text-end">
          <p>{t('footer.rights')}</p>
          <p>{t('footer.osm')}</p>
        </div>
      </div>
    </footer>
  );
}
