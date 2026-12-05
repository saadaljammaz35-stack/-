'use client';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, ArrowUp, CornerUpLeft, CornerUpRight, Flag, LocateFixed, LocateOff, MoveUpLeft, MoveUpRight, Navigation2, Sofa, Undo2, Umbrella } from 'lucide-react';
import { useApp, usePlan } from '@/stores/app-store';
import { useI18n } from '@/lib/localization/i18n';
import { useDatasetSummary } from '@/hooks/useData';
import { useGeolocation } from '@/hooks/useGeolocation';
import { ZillMap } from '@/components/maps/ZillMap';
import { ExposureBar, ExposureChips } from '@/components/route-cards/ExposureBar';
import { Alert, Badge, Button, Card, PageHeader, Spinner } from '@/components/ui/primitives';
import { inBbox } from '@/lib/client/trip';
import type { RouteStep } from '@/types/domain';
import type { MessageKey } from '@/locales/ar';

const TURN_ICON: Record<RouteStep['turn'], typeof ArrowUp> = {
  start: Navigation2,
  straight: ArrowUp,
  slight_left: MoveUpLeft,
  left: ArrowLeft,
  sharp_left: CornerUpLeft,
  slight_right: MoveUpRight,
  right: ArrowRight,
  sharp_right: CornerUpRight,
  u_turn: Undo2,
  arrive: Flag,
  rest: Sofa,
};

export default function NavigatePage() {
  const { t, f, locale } = useI18n();
  const hydrated = useApp((s) => s.hydrated);
  const datasetId = useApp((s) => s.datasetId);
  const plan = usePlan((s) => s.plan);
  const selectedRouteId = usePlan((s) => s.selectedRouteId);
  const ds = useDatasetSummary(datasetId);
  const geo = useGeolocation();

  if (!hydrated) return <Spinner label={t('common.loading')} />;
  const route = plan && plan.dataset.id === datasetId ? (plan.routes.find((r) => r.id === selectedRouteId) ?? plan.routes.find((r) => r.id === plan.recommendedRouteId)) : null;

  if (!plan || !route) {
    return (
      <div className="mx-auto max-w-xl py-10 text-center">
        <h1 className="text-xl font-bold text-fg">{t('navigate.title')}</h1>
        <p className="mt-2 text-muted">{t('navigate.noRoute')}</p>
        <Link href="/routes" className="mt-5 inline-flex h-11 items-center rounded-xl bg-primary px-5 font-semibold text-white">
          {t('routes.title')}
        </Link>
      </div>
    );
  }

  const outside = geo.position && ds ? !inBbox(geo.position.lngLat, ds.bbox) : false;
  const tracking = geo.status === 'ok' || geo.status === 'requesting';

  return (
    <div>
      <PageHeader
        title={t('navigate.title')}
        icon={<Navigation2 className="size-6" />}
        subtitle={`${f.durationPrecise(route.metrics.totalWalkingTimeSeconds)} · ${f.distance(route.metrics.totalDistanceMeters)} · ${t('routes.directSun')} ${f.durationPrecise(route.metrics.directSunSeconds)}`}
        actions={
          <Link href="/routes" className="inline-flex h-9 items-center rounded-xl border border-line bg-surface px-3 text-sm font-medium text-fg hover:bg-surface-2">
            {t('common.back')}
          </Link>
        }
      />
      {plan.dataset.mode === 'demo' ? <Alert tone="warning" className="mb-4">{t('warning.SIMULATION_ONLY')}</Alert> : null}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="space-y-4">
          <Card>
            <ExposureBar segments={route.segments} />
            <div className="mt-2">
              <ExposureChips />
            </div>
          </Card>
          <Card>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              {tracking ? (
                <Button variant="secondary" size="sm" onClick={geo.stop}>
                  <LocateOff className="size-4" aria-hidden />
                  {t('navigate.stopTracking')}
                </Button>
              ) : (
                <Button variant="secondary" size="sm" onClick={geo.watch} data-testid="track-me">
                  <LocateFixed className="size-4" aria-hidden />
                  {t('navigate.trackMe')}
                </Button>
              )}
              <p className="text-xs text-muted">{t('navigate.trackNote')}</p>
            </div>
            {geo.status === 'denied' ? <Alert tone="warning">{t('home.locationDenied')}</Alert> : null}
            {geo.status === 'unavailable' ? <Alert tone="warning">{t('home.locationUnavailable')}</Alert> : null}
            {outside ? <Alert tone="info">{t('navigate.outside')}</Alert> : null}
            <ol className="mt-2 divide-y divide-line" data-testid="steps-list">
              {route.steps.map((s, i) => {
                const Icon = TURN_ICON[s.turn] ?? ArrowUp;
                const name = locale === 'en' ? s.name : (s.nameAr ?? s.name);
                return (
                  <li key={i} className="flex items-start gap-3 py-3">
                    <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-2 text-primary dark:text-zill-gold" aria-hidden>
                      <Icon className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-fg">
                        {t(`navigate.turn.${s.turn}` as MessageKey)}
                        {s.turn !== 'arrive' && s.turn !== 'rest' ? <span className="font-normal text-muted"> — {name ? t('navigate.along', { name }) : t('navigate.unnamed')}</span> : null}
                      </p>
                      {s.turn !== 'arrive' ? (
                        <p className="mt-0.5 flex flex-wrap items-center gap-2 text-sm text-muted">
                          <span>{f.distance(s.distanceMeters)}</span>·<span>{f.durationPrecise(s.durationSeconds)}</span>
                          {s.covered ? (
                            <Badge tone="shade" icon={<Umbrella className="size-3" aria-hidden />}>
                              {t('navigate.covered')}
                            </Badge>
                          ) : null}
                          {s.isSteps ? <Badge tone="warning">{t('routes.steps')}</Badge> : null}
                        </p>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          </Card>
          <Alert tone="info">{t('warning.OFFICIAL_INSTRUCTIONS_PREVAIL')}</Alert>
        </div>
        <div className="lg:sticky lg:top-24 lg:self-start">
          {ds ? (
            <div className="overflow-hidden rounded-2xl border border-line">
              <ZillMap
                datasetId={datasetId}
                bbox={ds.bbox}
                ariaLabel={t('navigate.mapLabel')}
                className="h-[360px] lg:h-[calc(100dvh-12rem)]"
                routes={[route]}
                selectedRouteId={route.id}
                origin={plan.request.origin}
                destination={plan.request.destination}
                userPosition={geo.position}
                fitTo="route"
                visible={{ basemap: ds.mode === 'real', services: true, places: false, shadows: false, uncertain: false }}
              />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
