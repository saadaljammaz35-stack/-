'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useI18n } from '@/lib/localization/i18n';
import { TripPlanner } from '@/components/trip/TripPlanner';
import { DatasetSwitch } from '@/components/trip/DatasetSwitch';
import { DataStatusCard, QuickServices, SunCard, WeatherCard } from '@/components/info/InfoCards';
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
      <header className="pt-2" aria-labelledby="hero-title">
        <p className="text-[13px] font-semibold text-tint">{t('app.tagline')}</p>
        <h1 id="hero-title" className="large-title mt-1 text-fg">
          {t('home.heroTitle')}
        </h1>
        <p className="mt-1.5 text-[17px] text-muted">{t('home.heroSubtitle')}</p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-6">
          <TripPlanner />
          <QuickServices />
          <section aria-labelledby="mode-title">
            <h2 id="mode-title" className="mb-2 px-4 text-[13px] font-medium text-muted">
              {t('mode.switch')}
            </h2>
            <DatasetSwitch />
          </section>
        </div>
        <aside className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-1">
            <WeatherCard />
            <SunCard />
          </div>
          <DataStatusCard />
        </aside>
      </div>
    </div>
  );
}
