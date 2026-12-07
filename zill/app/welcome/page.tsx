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
    <main id="main" className="flex min-h-[calc(100dvh-3rem)] flex-col bg-bg text-fg">
      <div className="mx-auto flex w-full max-w-lg flex-1 flex-col px-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-6">
        <div className="flex items-center justify-between">
          <div className="flex gap-0.5 rounded-full bg-fill p-[3px]" role="radiogroup" aria-label={t('header.language')}>
            {SUPPORTED_LOCALES.map((l) => (
              <button
                key={l}
                type="button"
                role="radio"
                aria-checked={locale === l}
                onClick={() => setLocale(l)}
                className={`pressable rounded-full px-3 py-1.5 text-xs font-medium ${locale === l ? 'bg-white font-semibold text-black shadow-[0_3px_8px_rgba(0,0,0,0.12)] dark:bg-[#636366] dark:text-white' : 'text-fg/80'}`}
              >
                {t(`lang.${l}` as MessageKey)}
              </button>
            ))}
          </div>
          <Link href="/" className="pressable text-[15px] text-tint">
            {t('welcome.skip')}
          </Link>
        </div>
        <div className="mt-10 flex justify-center">
          <Image src="/brand/zill-logo.png" alt="ظِلّ ZILL" width={895} height={497} priority className="h-auto w-44 dark:hidden" />
          <Image src="/brand/zill-logo-dark.png" alt="" width={895} height={497} priority className="hidden h-auto w-44 dark:block" />
        </div>
        <h1 className="large-title mt-8 text-center">{t('welcome.title')}</h1>
        <p className="mt-3 text-center text-[17px] leading-relaxed text-muted">{t('welcome.body')}</p>
        <ul className="mt-9 space-y-6">
          {[
            { icon: Sun, key: 'welcome.point1' as const },
            { icon: EyeOff, key: 'welcome.point2' as const },
            { icon: ShieldCheck, key: 'welcome.point3' as const },
          ].map(({ icon: Icon, key }) => (
            <li key={key} className="flex items-start gap-4">
              <Icon className="mt-0.5 size-7 shrink-0 text-tint" aria-hidden />
              <span className="text-[15px] leading-relaxed text-fg">{t(key)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-auto pt-10">
          <p className="mb-4 text-center text-xs leading-relaxed text-muted">{t('welcome.disclaimer')}</p>
          <Link href="/" className="pressable flex h-[3.25rem] w-full items-center justify-center rounded-full bg-primary text-[17px] font-semibold text-primary-fg" data-testid="welcome-start">
            {t('welcome.start')}
          </Link>
        </div>
      </div>
    </main>
  );
}
