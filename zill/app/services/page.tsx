'use client';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Crosshair, Droplets, HeartPulse, MapPin, Sofa, Toilet, Umbrella } from 'lucide-react';
import { useApp } from '@/stores/app-store';
import { useI18n } from '@/lib/localization/i18n';
import { useDatasetSummary, useServices } from '@/hooks/useData';
import { useGeolocation } from '@/hooks/useGeolocation';
import { Alert, Badge, Button, Card, PageHeader, Segmented, Spinner } from '@/components/ui/primitives';
import { inBbox } from '@/lib/client/trip';
import type { ServiceType } from '@/types/domain';
import type { MessageKey } from '@/locales/ar';

const TYPES: ServiceType[] = ['water', 'rest', 'shade', 'medical', 'toilets'];
const ICON = { water: Droplets, rest: Sofa, shade: Umbrella, medical: HeartPulse, toilets: Toilet } as const;

function ServicesView() {
  const { t, f, locale } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const initial = params.get('type');
  const [type, setType] = useState<ServiceType | 'all'>(TYPES.includes(initial as ServiceType) ? (initial as ServiceType) : 'all');
  const datasetId = useApp((s) => s.datasetId);
  const setDestination = useApp((s) => s.setDestination);
  const ds = useDatasetSummary(datasetId);
  const geo = useGeolocation();
  const [geoMsg, setGeoMsg] = useState<string | null>(null);
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);
  const { data, loading, error } = useServices(datasetId, type === 'all' ? null : type, pos);

  const sortByMe = async () => {
    setGeoMsg(null);
    const p = await geo.request();
    if (!p) return setGeoMsg(t(geo.status === 'denied' ? 'home.locationDenied' : 'home.locationUnavailable'));
    if (ds && !inBbox(p.lngLat, ds.bbox, 0.01)) return setGeoMsg(t('home.locationOutside'));
    setPos({ lat: p.lngLat[1], lng: p.lngLat[0] });
  };

  return (
    <div>
      <PageHeader title={t('services.title')} subtitle={t('services.subtitle')} icon={<MapPin className="size-6" />} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented
          label={t('services.title')}
          value={type}
          onChange={(v) => setType(v)}
          size="sm"
          options={[{ value: 'all' as const, label: t('services.all') }, ...TYPES.map((x) => ({ value: x, label: t(`service.${x}` as MessageKey) }))]}
        />
        <Button variant="secondary" size="sm" onClick={sortByMe} loading={geo.status === 'requesting'}>
          <Crosshair className="size-4" aria-hidden />
          {t('services.useMyLocation')}
        </Button>
      </div>
      {geoMsg ? <Alert tone="warning" className="mb-4">{geoMsg}</Alert> : null}
      {data?.datasetMode === 'demo' ? <Alert tone="warning" className="mb-4">{t('services.demoNote')}</Alert> : null}
      {loading && !data ? <Spinner label={t('common.loading')} /> : null}
      {error ? <Alert tone="danger">{t('common.error')}: {error.message}</Alert> : null}
      {data && data.services.length === 0 ? <p className="py-8 text-center text-muted">{t('services.none')}</p> : null}
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="services-list">
        {data?.services.map((s) => {
          const Icon = ICON[s.type];
          const name = locale === 'en' ? s.name : (s.nameAr ?? s.name);
          return (
            <li key={s.id}>
              <Card as="article" className="h-full">
                <div className="flex items-start gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-primary dark:text-zill-gold" aria-hidden>
                    <Icon className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <h2 className="font-semibold text-fg">{name}</h2>
                    <p className="flex flex-wrap gap-1.5">
                      <Badge tone="neutral">{t(`service.${s.type}` as MessageKey)}</Badge>
                      <Badge tone={s.availability === 'AVAILABLE' ? 'success' : s.availability === 'UNAVAILABLE' ? 'danger' : 'unknown'}>
                        {t(s.availability === 'AVAILABLE' ? 'services.available' : s.availability === 'UNAVAILABLE' ? 'services.unavailable' : 'services.unknown')}
                      </Badge>
                      <Badge tone="neutral">{t(s.covered === true ? 'services.covered' : s.covered === false ? 'services.notCovered' : 'services.coverUnknown')}</Badge>
                    </p>
                    {s.straightLineDistanceMeters !== null ? (
                      <p className="text-sm text-fg">
                        {t('services.distance')}: <strong>{f.distance(s.straightLineDistanceMeters)}</strong> <span className="text-xs text-muted">({t('services.straightLine')})</span>
                      </p>
                    ) : null}
                    <p className="text-xs text-muted">
                      {t(s.availabilitySource === 'ZILL_CONTROL' ? 'services.statusFromControl' : 'services.statusFromDataset')}
                      {s.controlNote ? ` — ${s.controlNote}` : ''}
                    </p>
                    <p className="text-xs text-muted">
                      {t('data.source')}: {s.source}
                    </p>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="-ms-2"
                      onClick={() => {
                        setDestination({ kind: 'mapPick', lngLat: [s.lng, s.lat] });
                        router.push('/');
                      }}
                    >
                      {t('services.routeHere')}
                    </Button>
                  </div>
                </div>
              </Card>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default function ServicesPage() {
  return (
    <Suspense fallback={null}>
      <ServicesView />
    </Suspense>
  );
}
