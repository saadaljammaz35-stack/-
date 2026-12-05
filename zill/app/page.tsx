'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Route, ShieldCheck, Sun } from 'lucide-react';
import { useI18n } from '@/lib/localization/i18n';
import { TripPlanner } from '@/components/trip/TripPlanner';
import { DatasetSwitch } from '@/components/trip/DatasetSwitch';
import { DataStatusCard, QuickServices, SunCard, WeatherCard } from '@/components/info/InfoCards';
import { Card, CardTitle } from '@/components/ui/primitives';
import { DEVICE_BUILD } from '@/lib/client/api-transport';

/**
 * iOS build: the app's asset handler answers every extension-less path (e.g. `/status` after the
 * web view reloads) with this page's HTML. Hand such a URL back to the client router.
 */
function useDeviceDeepLink(): void {
  const router = useRouter();
  useEffect(() => {
    if (!DEVICE_BUILD || window.location.pathname === '/') return;
    router.replace(`${window.location.pathname}${window.location.search}${window.location.hash}`);
  }, [router]);
}

export default function HomePage() {
  const { t } = useI18n();
  useDeviceDeepLink();
  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-3xl bg-zill-primary px-5 py-8 text-white md:px-10 md:py-12" aria-labelledby="hero-title">
        <div aria-hidden className="pointer-events-none absolute -end-16 -top-24 size-72 rounded-full bg-gradient-to-br from-zill-gold/70 to-zill-gold/10 blur-[2px]" />
        <div aria-hidden className="pointer-events-none absolute -bottom-20 -start-10 h-40 w-[140%] rotate-[-4deg] bg-zill-secondary/40" />
        <div className="relative max-w-2xl">
          <p className="text-sm font-medium text-zill-gold">{t('app.tagline')}</p>
          <h1 id="hero-title" className="mt-2 text-3xl font-bold leading-tight md:text-5xl">
            {t('home.heroTitle')}
          </h1>
          <p className="mt-3 text-lg text-white/85 md:text-xl">{t('home.heroSubtitle')}</p>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <section aria-labelledby="mode-title" className="space-y-2">
            <h2 id="mode-title" className="text-sm font-semibold text-muted">
              {t('mode.switch')}
            </h2>
            <DatasetSwitch />
          </section>
          <TripPlanner />
          <QuickServices />
          <Card>
            <CardTitle>{t('home.howItWorks')}</CardTitle>
            <ol className="grid gap-3 md:grid-cols-3">
              {[
                { icon: Sun, key: 'home.step1' as const },
                { icon: ShieldCheck, key: 'home.step2' as const },
                { icon: Route, key: 'home.step3' as const },
              ].map((s, i) => {
                const Icon = s.icon;
                return (
                  <li key={s.key} className="rounded-xl bg-surface-2 p-3 text-sm text-fg">
                    <span className="mb-2 flex items-center gap-2 font-semibold text-accent">
                      <Icon className="size-4" aria-hidden />
                      <span className="ltr-nums">{i + 1}</span>
                    </span>
                    {t(s.key)}
                  </li>
                );
              })}
            </ol>
          </Card>
        </div>
        <aside className="space-y-6">
          <WeatherCard />
          <SunCard />
          <DataStatusCard />
        </aside>
      </div>
    </div>
  );
}
