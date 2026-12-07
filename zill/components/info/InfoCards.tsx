'use client';
import Link from 'next/link';
import { CloudSun, Database, Droplets, HeartPulse, Sofa, Sun, Sunrise, Sunset, Toilet, Umbrella } from 'lucide-react';
import { useI18n } from '@/lib/localization/i18n';
import { useApp } from '@/stores/app-store';
import { useDatasetSummary, useSolar, useWeather, type DatasetSummary } from '@/hooks/useData';
import { Badge, Card, CardTitle, Spinner } from '@/components/ui/primitives';

export function WeatherCard() {
  const { t, f } = useI18n();
  const datasetId = useApp((s) => s.datasetId);
  const ds = useDatasetSummary(datasetId);
  const lat = ds?.origin[1] ?? null;
  const lng = ds?.origin[0] ?? null;
  const { data, loading } = useWeather(lat, lng);
  return (
    <Card aria-live="polite" data-testid="weather-card">
      <CardTitle icon={<CloudSun className="size-5" />}>{t('home.weatherTitle')}</CardTitle>
      {loading || !ds ? (
        <Spinner label={t('weather.loading')} />
      ) : !data || !data.available ? (
        <div className="space-y-1">
          <p className="font-semibold text-fg">{t('weather.unavailable')}</p>
          {data?.error ? <p className="text-xs text-muted ltr-nums">{data.error}</p> : null}
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-[34px] font-semibold leading-none tracking-tight text-fg ltr-nums">{data.temperatureC !== null ? `${f.num(data.temperatureC, 1)}°C` : t('common.notAvailable')}</p>
          <dl className="grid grid-cols-2 gap-2 text-sm">
            {[
              [t('weather.feelsLike'), data.apparentTemperatureC !== null ? `${f.num(data.apparentTemperatureC, 1)}°C` : '—'],
              [t('weather.humidity'), data.relativeHumidityPct !== null ? `${f.num(data.relativeHumidityPct)}%` : '—'],
              [t('weather.wind'), data.windSpeedKmh !== null ? `${f.num(data.windSpeedKmh, 1)} ${t('unit.kmh')}` : '—'],
              [t('weather.uv'), data.uvIndex !== null ? f.num(data.uvIndex, 1) : '—'],
              [t('weather.radiation'), data.directRadiationWm2 !== null ? `${f.num(data.directRadiationWm2)} ${t('unit.wm2')}` : '—'],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-surface-2 px-2.5 py-2">
                <dt className="text-xs text-muted">{k}</dt>
                <dd className="font-semibold ltr-nums">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted">
            {t('weather.source')}: {data.source}
            {data.observationTimeIso ? ` · ${t('weather.updated')}: ${f.dateTime(data.observationTimeIso)}` : ''}
          </p>
          <p className="text-xs text-muted">{t('weather.modelNote')}</p>
        </div>
      )}
    </Card>
  );
}

export function SunCard() {
  const { t, f } = useI18n();
  const datasetId = useApp((s) => s.datasetId);
  const ds = useDatasetSummary(datasetId);
  const { data } = useSolar(ds?.origin[1] ?? null, ds?.origin[0] ?? null, null);
  return (
    <Card data-testid="sun-card">
      <CardTitle icon={<Sun className="size-5" />}>{t('sun.title')}</CardTitle>
      {!data ? (
        <Spinner label={t('common.loading')} />
      ) : (
        <div className="space-y-2 text-sm">
          {data.position.isDaylight ? (
            <p className="text-fg">
              {t('sun.altitude')}: <strong className="ltr-nums">{f.num(data.position.altitudeDegrees, 1)}°</strong> · {t('sun.azimuth')}:{' '}
              <strong className="ltr-nums">{f.num(data.position.azimuthDegrees)}°</strong>
            </p>
          ) : (
            <p className="font-semibold text-fg">{t('sun.night')}</p>
          )}
          <p className="flex flex-wrap gap-3 text-muted">
            <span className="inline-flex items-center gap-1">
              <Sunrise className="size-4" aria-hidden /> {t('sun.sunrise')} <span className="ltr-nums">{data.local.sunrise ?? '—'}</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <Sunset className="size-4" aria-hidden /> {t('sun.sunset')} <span className="ltr-nums">{data.local.sunset ?? '—'}</span>
            </span>
          </p>
          <p className="text-xs text-muted">
            {t('sun.localTime')} · <span className="ltr-nums">{data.local.time}</span>
          </p>
        </div>
      )}
    </Card>
  );
}

export function QuickServices() {
  const { t } = useI18n();
  const items = [
    { type: 'water', icon: Droplets, key: 'service.water' as const },
    { type: 'rest', icon: Sofa, key: 'service.rest' as const },
    { type: 'shade', icon: Umbrella, key: 'service.shade' as const },
    { type: 'medical', icon: HeartPulse, key: 'service.medical' as const },
    { type: 'toilets', icon: Toilet, key: 'service.toilets' as const },
  ];
  return (
    <Card>
      <CardTitle>{t('home.quickServices')}</CardTitle>
      <ul className="grid grid-cols-5 gap-1">
        {items.map((i) => {
          const Icon = i.icon;
          return (
            <li key={i.type}>
              <Link href={`/services?type=${i.type}`} className="pressable flex flex-col items-center gap-1.5 rounded-2xl py-1 text-center text-[12px] font-medium leading-tight text-fg">
                <span className="flex size-12 items-center justify-center rounded-full bg-tint/12 text-tint" aria-hidden>
                  <Icon className="size-[22px]" />
                </span>
                {t(i.key)}
              </Link>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export function DatasetFacts({ ds }: { ds: DatasetSummary }) {
  const { t, f, locale } = useI18n();
  const total = ds.counts.buildings || 1;
  return (
    <div className="space-y-3 text-sm">
      <p className="font-semibold text-fg">{locale === 'en' ? ds.name.en : ds.name.ar}</p>
      <dl className="grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-surface-2 px-2.5 py-2">
          <dt className="text-xs text-muted">{t('data.buildings')}</dt>
          <dd className="font-semibold ltr-nums">{f.num(ds.counts.buildings)}</dd>
        </div>
        <div className="rounded-xl bg-surface-2 px-2.5 py-2">
          <dt className="text-xs text-muted">{t('data.network')}</dt>
          <dd className="font-semibold">{f.distance(ds.coverage.networkLengthMeters)}</dd>
        </div>
        <div className="rounded-xl bg-surface-2 px-2.5 py-2">
          <dt className="text-xs text-muted">{t('data.heightsKnown')}</dt>
          <dd className="font-semibold">{f.pct(ds.heights.known / total)}</dd>
        </div>
        <div className="rounded-xl bg-surface-2 px-2.5 py-2">
          <dt className="text-xs text-muted">{t('data.heightsUnknown')}</dt>
          <dd className="font-semibold">{f.pct(ds.heights.unknown / total)}</dd>
        </div>
      </dl>
      <p className="text-xs text-muted">
        {t('data.source')}: {ds.source} · {t('data.license')}: {ds.license}
      </p>
      <p className="text-xs text-muted">
        {t('data.imported')}: <span className="ltr-nums">{f.dateTime(ds.importedAtIso)}</span>
        {ds.sourceTimestampIso ? (
          <>
            {' '}
            · {t('data.snapshot')}: <span className="ltr-nums">{f.dateTime(ds.sourceTimestampIso)}</span>
          </>
        ) : null}
      </p>
    </div>
  );
}

export function DataStatusCard() {
  const { t, locale } = useI18n();
  const datasetId = useApp((s) => s.datasetId);
  const ds = useDatasetSummary(datasetId);
  return (
    <Card data-testid="data-status-card">
      <CardTitle icon={<Database className="size-5" />}>
        {t('header.dataStatus')}{' '}
        {ds ? <Badge tone={ds.mode === 'demo' ? 'gold' : 'primary'}>{t(ds.mode === 'demo' ? 'mode.demo' : 'mode.real')}</Badge> : null}
      </CardTitle>
      {!ds ? (
        <Spinner label={t('common.loading')} />
      ) : (
        <>
          <DatasetFacts ds={ds} />
          {ds.limitations[locale === 'en' ? 'en' : 'ar'].length ? (
            <details className="mt-3 text-sm">
              <summary className="cursor-pointer font-medium text-fg">{t('data.limitations')}</summary>
              <ul className="mt-2 list-disc space-y-1 ps-5 text-muted">
                {ds.limitations[locale === 'en' ? 'en' : 'ar'].map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </>
      )}
    </Card>
  );
}
