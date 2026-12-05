'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowRightLeft, Info, ListChecks, RefreshCw, Route as RouteIcon } from 'lucide-react';
import { useApp, usePlan } from '@/stores/app-store';
import { useI18n } from '@/lib/localization/i18n';
import { useDatasetSummary } from '@/hooks/useData';
import { HttpError, apiFetch, useMountSnapshot } from '@/hooks/useFetch';
import { buildRoutesRequest, pointLabel, resolveDeparture } from '@/lib/client/trip';
import { ZillMap } from '@/components/maps/ZillMap';
import { ExposureLegend } from '@/components/maps/Legend';
import { RouteCard, roleLabelKey } from '@/components/route-cards/RouteCard';
import { ExposureChips } from '@/components/route-cards/ExposureBar';
import { Alert, Badge, Button, Card, CardTitle, PageHeader, Spinner } from '@/components/ui/primitives';
import type { RoutesResponse } from '@/lib/server/app-services';
import type { MessageKey } from '@/locales/ar';

type Failure = { key: string; kind: 'rate' } | { key: string; kind: 'error'; message: string };

export default function RoutesPage() {
  const { t, f, locale } = useI18n();
  const hydrated = useApp((s) => s.hydrated);
  const datasetId = useApp((s) => s.datasetId);
  const origin = useApp((s) => s.origin);
  const destination = useApp((s) => s.destination);
  const departure = useApp((s) => s.departure);
  const preferences = useApp((s) => s.preferences);
  const plan = usePlan((s) => s.plan);
  const planKey = usePlan((s) => s.planKey);
  const setPlan = usePlan((s) => s.setPlan);
  const selectedRouteId = usePlan((s) => s.selectedRouteId);
  const selectRoute = usePlan((s) => s.selectRoute);
  const ds = useDatasetSummary(datasetId);
  const [failureState, setFailure] = useState<Failure | null>(null);
  const [forcing, setForcing] = useState(false);
  const [nonce, setNonce] = useState(0);
  const handledNonce = useRef(0);
  // "Depart now" is resolved once per visit (and on "recalculate") so the request and its cache
  // key are stable while the page is open.
  const visitNow = useMountSnapshot(() => resolveDeparture({ kind: 'now' }));
  const [recalcNow, setRecalcNow] = useState<string | null>(null);

  const request = useMemo(() => {
    if (!hydrated || !origin || !destination) return null;
    const dep = departure.kind === 'now' ? (recalcNow ?? visitNow) : departure.iso;
    if (!dep) return null;
    return buildRoutesRequest(datasetId, origin, destination, dep, preferences);
  }, [hydrated, datasetId, origin, destination, departure, preferences, recalcNow, visitNow]);
  const key = request ? JSON.stringify({ ...request, kind: departure.kind }) : null;

  useEffect(() => {
    if (!request || !key) return;
    const forced = nonce !== handledNonce.current;
    handledNonce.current = nonce;
    const cached = usePlan.getState();
    if (!forced && cached.plan && cached.planKey === key) return;
    let alive = true;
    apiFetch<RoutesResponse>('/api/routes', { method: 'POST', body: JSON.stringify(request) })
      .then((res) => {
        if (alive) setPlan(res, key);
      })
      .catch((e: unknown) => {
        if (!alive) return;
        if (e instanceof HttpError && e.status === 429) setFailure({ key, kind: 'rate' });
        else setFailure({ key, kind: 'error', message: e instanceof Error ? e.message : String(e) });
      })
      .finally(() => {
        if (alive) setForcing(false);
      });
    return () => {
      alive = false;
    };
  }, [request, key, nonce, setPlan]);

  const failure = failureState && failureState.key === key ? failureState : null;
  const loading = forcing || (!!key && planKey !== key && !failure);

  const recalc = () => {
    if (departure.kind === 'now') setRecalcNow(resolveDeparture(departure));
    setFailure(null);
    setForcing(true);
    setNonce((n) => n + 1);
  };

  if (!hydrated) return <Spinner label={t('common.loading')} />;

  if (!origin || !destination) {
    return (
      <div className="mx-auto max-w-xl py-10 text-center">
        <RouteIcon className="mx-auto mb-3 size-10 text-accent" aria-hidden />
        <h1 className="text-xl font-bold text-fg">{t('routes.title')}</h1>
        <p className="mt-2 text-muted">{t('routes.noPlan')}</p>
        <Link href="/" className="mt-5 inline-flex h-11 items-center rounded-xl bg-primary px-5 font-semibold text-white">
          {t('routes.goHome')}
        </Link>
      </div>
    );
  }

  const current = plan && planKey === key ? plan : null;
  const routes = current?.routes ?? [];
  const fastest = routes.find((r) => r.id === current?.fastestRouteId) ?? null;
  const selected = routes.find((r) => r.id === selectedRouteId) ?? routes.find((r) => r.id === current?.recommendedRouteId) ?? null;
  // Recommended first, then by walking time.
  const ordered = [...routes].sort((a, b) => (a.id === current?.recommendedRouteId ? -1 : b.id === current?.recommendedRouteId ? 1 : a.metrics.totalWalkingTimeSeconds - b.metrics.totalWalkingTimeSeconds));

  return (
    <div>
      <PageHeader
        title={t('routes.title')}
        icon={<ArrowRightLeft className="size-6" />}
        subtitle={`${pointLabel(origin, locale, t)} ← ${pointLabel(destination, locale, t)}`.replace('←', locale === 'en' ? '→' : '←')}
        actions={
          <>
            <Link href="/" className="inline-flex h-9 items-center rounded-xl border border-line bg-surface px-3 text-sm font-medium text-fg hover:bg-surface-2">
              {t('routes.editTrip')}
            </Link>
            <Button variant="secondary" size="sm" onClick={recalc} loading={loading} data-testid="recalculate">
              <RefreshCw className="size-4" aria-hidden />
              {t('routes.recalculate')}
            </Button>
          </>
        }
      />

      {failure ? (
        <Alert tone="danger" title={t(failure.kind === 'rate' ? 'status.RATE_LIMITED' : 'status.ERROR')} action={<Button size="sm" variant="secondary" onClick={recalc}>{t('common.retry')}</Button>}>
          {failure.kind === 'rate' ? t('status.RATE_LIMITED.body') : `${t('status.ERROR.body')} (${failure.message})`}
        </Alert>
      ) : null}

      {!current && loading ? (
        <div className="py-16">
          <Spinner label={t('routes.planning')} />
        </div>
      ) : null}

      {current && current.status !== 'OK' ? (
        <Alert tone="warning" title={t(`status.${current.status}` as MessageKey)} className="mb-4">
          <span data-testid="plan-status">{t(`status.${current.status}.body` as MessageKey)}</span>
        </Alert>
      ) : null}

      {current && current.status === 'OK' ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
          <div className="space-y-4" aria-busy={loading}>
            {current.dataset.mode === 'demo' ? <Alert tone="warning">{t('warning.SIMULATION_ONLY')}</Alert> : null}

            <Card>
              <CardTitle icon={<Info className="size-5" />}>{t('routes.why')}</CardTitle>
              <ul className="space-y-1.5 text-sm text-fg" data-testid="explanations">
                {current.explanation.map((e, i) => (
                  <li key={i} className="flex gap-2">
                    <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />
                    {t(`explain.${e.code}` as MessageKey, e.values)}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-muted">{t('routes.notOptimal')}</p>
            </Card>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-fg">
                  {t('routes.candidates')}: <span className="ltr-nums">{f.num(current.candidatesEvaluated)}</span>
                </h2>
                <ExposureChips />
              </div>
              {ordered.map((r) => (
                <RouteCard key={r.id} name={routeName(r, ordered, t)} route={r} fastest={fastest} recommended={r.id === current.recommendedRouteId} selected={r.id === selected?.id} onSelect={() => selectRoute(r.id)} />
              ))}
            </div>

            <Card>
              <CardTitle icon={<ListChecks className="size-5" />}>{t('routes.compareTable')}</CardTitle>
              <div className="overflow-x-auto">
                <table className="w-full text-sm" data-testid="compare-table">
                  <caption className="sr-only">{t('routes.compareTable')}</caption>
                  <thead>
                    <tr className="border-b border-line text-start text-xs text-muted">
                      <th scope="col" className="py-2 text-start font-medium">{t('routes.col.route')}</th>
                      <th scope="col" className="py-2 text-start font-medium">{t('routes.walkingTime')} <span className="font-normal">(m:s)</span></th>
                      <th scope="col" className="py-2 text-start font-medium">{t('routes.directSun')}</th>
                      <th scope="col" className="py-2 text-start font-medium">{t('routes.longestSun')}</th>
                      <th scope="col" className="py-2 text-start font-medium">{t('routes.extraTime')}</th>
                      <th scope="col" className="py-2 text-start font-medium">{t('routes.score')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ordered.map((r) => (
                      <tr key={r.id} className="border-b border-line/60 last:border-0">
                        <th scope="row" className="py-2 text-start font-medium text-fg">
                          {routeName(r, ordered, t)}
                          {r.id === current.recommendedRouteId ? <Badge tone="gold" className="ms-1">{t('routes.recommended')}</Badge> : null}
                        </th>
                        <td className="py-2 ltr-nums">{f.mmss(r.metrics.totalWalkingTimeSeconds)}</td>
                        <td className="py-2 ltr-nums">{f.mmss(r.metrics.directSunSeconds)}</td>
                        <td className="py-2 ltr-nums">{f.mmss(r.metrics.longestContinuousSunSeconds)}</td>
                        <td className="py-2 ltr-nums">{f.pct(r.timeIncreaseOverFastestRatio)}</td>
                        <td className="py-2 ltr-nums">{f.num(r.score, 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            {current.warnings.length ? (
              <Card>
                <CardTitle icon={<AlertTriangle className="size-5" />}>{t('routes.warnings')}</CardTitle>
                <ul className="space-y-1.5 text-sm text-fg" data-testid="warnings">
                  {current.warnings.map((w) => (
                    <li key={w}>{t(`warning.${w}` as MessageKey)}</li>
                  ))}
                </ul>
              </Card>
            ) : null}

            <Card>
              <CardTitle>{t('routes.constraints')}</CardTitle>
              <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-2">
                <Row k={t('routes.mode')} v={t(`settings.mode.${current.constraintsApplied.mode}` as MessageKey)} />
                <Row k={t('routes.maxIncrease')} v={`${f.num(current.constraintsApplied.maxTimeIncreasePct)}%`} />
                <Row k={t('routes.closedSegments')} v={f.num(current.constraintsApplied.closedByRestrictionEdgeIds.length)} />
                <Row k={t('routes.activeRestrictions')} v={f.num(current.constraintsApplied.activeRestrictionCount)} />
                <Row k={t('routes.accessNeeds')} v={accessText(current, t)} />
                <Row k={t('routes.departure')} v={current.request.departureLocal} />
                <Row k={t('routes.calcTime')} v={`${f.num(current.calculationTimeMs, 1)} ms`} />
                <Row k={t('routes.datasetVersion')} v={current.dataset.version} />
                <Row k={t('routes.weather')} v={current.weather?.available ? current.weather.source : t('routes.weatherNone')} />
              </dl>
              <p className="mt-3 text-xs text-muted">
                {current.dataset.attribution} · {current.dataset.license}
              </p>
            </Card>
            <Alert tone="info">{t('warning.OFFICIAL_INSTRUCTIONS_PREVAIL')}</Alert>
          </div>

          <div className="lg:sticky lg:top-24 lg:self-start">
            <div className="overflow-hidden rounded-2xl border border-line">
              {ds ? (
                <ZillMap
                  datasetId={datasetId}
                  bbox={ds.bbox}
                  ariaLabel={t('routes.mapLabel')}
                  className="h-[340px] md:h-[460px] lg:h-[calc(100dvh-12rem)]"
                  routes={routes}
                  selectedRouteId={selected?.id ?? null}
                  origin={current.request.origin}
                  destination={current.request.destination}
                  fitTo="route"
                  visible={{ basemap: ds.mode === 'real', network: true, services: false, places: false, uncertain: false, shadows: false }}
                  onRouteClick={(id) => selectRoute(id)}
                />
              ) : null}
            </div>
            <div className="mt-3 rounded-xl border border-line bg-surface p-3">
              <ExposureLegend compact />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Role names, or "Alternative 1/2/…" for routes without a role. */
function routeName(r: RoutesResponse['routes'][number], all: RoutesResponse['routes'], t: (k: MessageKey) => string): string {
  if (r.roles.length) return r.roles.map((x) => t(roleLabelKey(x))).join(' · ');
  const alts = all.filter((x) => !x.roles.length);
  return `${t('routes.role.alternative')} ${alts.indexOf(r) + 1}`;
}

function accessText(p: RoutesResponse, t: (k: MessageKey) => string): string {
  const a = p.constraintsApplied.accessNeeds;
  const out: string[] = [];
  if (a.wheelchair) out.push(t('settings.wheelchair'));
  if (a.avoidSteps) out.push(t('settings.avoidSteps'));
  if (a.avoidSteepSlopes) out.push(t('settings.avoidSteep'));
  return out.length ? out.join('، ') : t('routes.none');
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted">{k}</dt>
      <dd className="text-end font-medium text-fg">{v}</dd>
    </div>
  );
}
