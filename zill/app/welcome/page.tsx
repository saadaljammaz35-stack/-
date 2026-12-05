'use client';
import Image from 'next/image';
import Link from 'next/link';
import { EyeOff, ShieldCheck, Sun } from 'lucide-react';
import { useI18n } from '@/lib/localization/i18n';
import { useApp } from '@/stores/app-store';
import { SUPPORTED_LOCALES } from '@/locales/ar-najdi';
import type { MessageKey } from '@/locales/ar';

export default function WelcomePage() {
  const { t } = useI18n();
  const locale = useApp((s) => s.locale);
  const setLocale = useApp((s) => s.setLocale);
  return (
    <main id="main" className="relative flex min-h-[calc(100dvh-2.5rem)] flex-col overflow-hidden bg-zill-primary text-white">
      <div aria-hidden className="pointer-events-none absolute -end-24 -top-24 size-96 rounded-full bg-gradient-to-br from-zill-gold/70 to-zill-gold/5" />
      <div aria-hidden className="pointer-events-none absolute -bottom-24 -start-16 h-64 w-[160%] -rotate-6 bg-zill-secondary/40" />
      <div className="relative mx-auto flex w-full max-w-lg flex-1 flex-col px-6 pb-10 pt-8">
        <div className="flex items-center justify-between">
          <div className="flex gap-1 rounded-full bg-white/10 p-1" role="radiogroup" aria-label={t('header.language')}>
            {SUPPORTED_LOCALES.map((l) => (
              <button key={l} type="button" role="radio" aria-checked={locale === l} onClick={() => setLocale(l)} className={`rounded-full px-3 py-1 text-xs font-medium ${locale === l ? 'bg-white text-zill-primary' : 'text-white/85 hover:bg-white/10'}`}>
                {t(`lang.${l}` as MessageKey)}
              </button>
            ))}
          </div>
          <Link href="/" className="text-sm text-white/80 underline-offset-4 hover:underline">
            {t('welcome.skip')}
          </Link>
        </div>
        <div className="mt-12 flex justify-center">
          <Image src="/brand/zill-logo-dark.png" alt="ظِلّ ZILL" width={895} height={497} priority className="h-auto w-56" />
        </div>
        <p className="mt-4 text-center text-sm font-medium text-zill-gold">{t('app.tagline')}</p>
        <h1 className="mt-8 text-3xl font-bold">{t('welcome.title')}</h1>
        <p className="mt-3 text-lg text-white/85">{t('welcome.body')}</p>
        <ul className="mt-8 space-y-4">
          {[
            { icon: Sun, key: 'welcome.point1' as const },
            { icon: EyeOff, key: 'welcome.point2' as const },
            { icon: ShieldCheck, key: 'welcome.point3' as const },
          ].map(({ icon: Icon, key }) => (
            <li key={key} className="flex gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-zill-gold" aria-hidden>
                <Icon className="size-4" />
              </span>
              <span className="pt-1.5 text-[15px] text-white/90">{t(key)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-auto pt-10">
          <Link href="/" className="flex h-12 w-full items-center justify-center rounded-xl bg-zill-gold text-base font-bold text-zill-dark hover:brightness-95" data-testid="welcome-start">
            {t('welcome.start')}
          </Link>
          <p className="mt-4 text-center text-xs text-white/70">{t('welcome.disclaimer')}</p>
        </div>
      </div>
    </main>
  );
}
