'use client';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ChevronDown, ChevronUp, Info, Layers, MapPinned, Moon, Sun, X } from 'lucide-react';
import { useApp, usePlan } from '@/stores/app-store';
import { useI18n } from '@/lib/localization/i18n';
import { useDatasetSummary } from '@/hooks/useData';
import { apiFetch, useMountSnapshot } from '@/hooks/useFetch';
import { ZillMap, type MapFeatureInfo } from '@/components/maps/ZillMap';
import { LAYER_KEYS, DEFAULT_VISIBILITY, type LayerVisibility } from '@/components/maps/map-style';
import { MapLegend } from '@/components/maps/Legend';
import { fromMakkahLocalInput, inBbox, makkahDate, toMakkahLocalInput } from '@/lib/client/trip';
import { Alert, Badge, Button, Spinner, cx, inputClass } from '@/components/ui/primitives';
import type { ShadowsResponse } from '@/lib/server/app-services';
import type { LngLat } from '@/types/domain';
import type { MessageKey } from '@/locales/ar';

function makkahMinutes(iso: string): number {
  const v = toMakkahLocalInput(iso);
  return Number(v.slice(11, 13)) * 60 + Number(v.slice(14, 16));
}

function hhmm(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function MapView() {
  const { t, f, locale } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const pick = params.get('pick') === 'origin' || params.get('pick') === 'destination' ? (params.get('pick') as 'origin' | 'destination') : null;
  const datasetId = useApp((s) => s.datasetId);
  const origin = useApp((s) => s.origin);
  const destination = useApp((s) => s.destination);
  const setOrigin = useApp((s) => s.setOrigin);
  const setDestination = useApp((s) => s.setDestination);
  const plan = usePlan((s) => s.plan);
  const selectedRouteId = usePlan((s) => s.selectedRouteId);
  const ds = useDatasetSummary(datasetId);

  // Defaults come from the client clock after hydration (server and client clocks differ).
  const now = useMountSnapshot(() => new Date().toISOString());
  const [pickedDate, setDate] = useState<string | null>(null);
  const [pickedMinutes, setMinutes] = useState<number | null>(null);
  const date = pickedDate ?? (now ? makkahDate(now) : '');
  const minutes = pickedMinutes ?? (now ? Math.round(makkahMinutes(now) / 5) * 5 : 720);
  const [lastShadows, setShadows] = useState<ShadowsResponse | null>(null);
  const [doneKey, setDoneKey] = useState<string | null>(null);
  const [shadowErr, setShadowErr] = useState<{ key: string; message: string } | null>(null);
  const [layerChoice, setVisible] = useState<LayerVisibility>(DEFAULT_VISIBILITY);
  const [basemapChoice, setBasemapChoice] = useState<{ datasetId: string; on: boolean } | null>(null);
  const [is3d, setIs3d] = useState(false);
  const [feature, setFeature] = useState<MapFeatureInfo | null>(null);
  const [pickMsg, setPickMsg] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(true);

  // Demo districts are synthetic but sit at Makkah's coordinates (for solar geometry): drawing them
  // over the real street basemap could be mistaken for real buildings, so the basemap starts off
  // for a demo dataset unless the user turns it on for that dataset.
  const basemapOn = basemapChoice && basemapChoice.datasetId === datasetId ? basemapChoice.on : ds?.mode === 'real';
  const visible = useMemo<LayerVisibility>(() => ({ ...layerChoice, basemap: basemapOn }), [layerChoice, basemapOn]);

  const timeIso = useMemo(() => (date ? fromMakkahLocalInput(`${date}T${hhmm(Math.min(minutes, 1439))}`) : null), [date, minutes]);

  // Recompute shadows (debounced) whenever the time or dataset changes. Only the answer to the
  // current request is applied; "computing" is derived from which request was answered last.
  const reqKey = timeIso ? `${datasetId}|${timeIso}` : null;
  useEffect(() => {
    if (!timeIso || !reqKey) return;
    let alive = true;
    const h = setTimeout(() => {
      apiFetch<ShadowsResponse>('/api/shadows', { method: 'POST', body: JSON.stringify({ datasetId, timeIso }) })
        .then((r) => {
          if (!alive) return;
          setShadows(r);
          setShadowErr(null);
        })
        .catch((e: unknown) => {
          if (alive) setShadowErr({ key: reqKey, message: e instanceof Error ? e.message : String(e) });
        })
        .finally(() => {
          if (alive) setDoneKey(reqKey);
        });
    }, 220);
    return () => {
      alive = false;
      clearTimeout(h);
    };
  }, [datasetId, timeIso, reqKey]);
  const computing = !!reqKey && doneKey !== reqKey;
  const shadows = lastShadows && lastShadows.datasetId === datasetId ? lastShadows : null;
  const shadowError = shadowErr && shadowErr.key === reqKey ? shadowErr.message : null;

  const planRoutes = plan && plan.dataset.id === datasetId ? plan.routes : null;

  const onPick = useCallback(
    (ll: LngLat) => {
      if (!pick || !ds) return;
      if (!inBbox(ll, ds.bbox, 0)) {
        setPickMsg(t('map.pickOutside'));
        return;
      }
      (pick === 'origin' ? setOrigin : setDestination)({ kind: 'mapPick', lngLat: ll });
      router.push('/');
    },
    [pick, ds, setOrigin, setDestination, router, t],
  );

  const layerLabel = (k: (typeof LAYER_KEYS)[number]) => t(`map.layer.${k}` as MessageKey);

  return (
    <div className="relative flex h-[calc(100dvh-8.5rem)] min-h-[520px] flex-col md:h-[calc(100dvh-7rem)] lg:flex-row">
      <h1 className="sr-only">{t('map.title')}</h1>
      <div className="relative min-h-0 flex-1">
        {ds ? (
          <ZillMap
            datasetId={datasetId}
            bbox={ds.bbox}
            ariaLabel={t('map.title')}
            className="absolute! inset-0"
            visible={visible}
            is3d={is3d}
            onToggle3d={setIs3d}
            shadows={shadows ? { shadow: shadows.shadow, uncertain: shadows.uncertain } : null}
            routes={planRoutes}
            selectedRouteId={selectedRouteId}
            origin={origin?.lngLat ?? null}
            destination={destination?.lngLat ?? null}
            onMapClick={pick ? onPick : undefined}
            onFeatureClick={pick ? undefined : setFeature}
          />
        ) : (
          <div className="flex h-full items-center justify-center">
            <Spinner label={t('common.loading')} />
          </div>
        )}
        {pick ? (
          <div className="absolute inset-x-3 top-3 z-20 mx-auto max-w-md rounded-xl border border-zill-gold bg-surface p-3 shadow-lg" role="status" data-testid="pick-banner">
            <p className="flex items-center gap-2 text-sm font-semibold text-fg">
              <MapPinned className="size-4 text-accent" aria-hidden />
              {t('map.clickToSet', { which: t(pick === 'origin' ? 'map.setOrigin' : 'map.setDestination') })}
            </p>
            {pickMsg ? <p className="mt-1 text-xs text-warning-fg">{pickMsg}</p> : null}
            <Button variant="ghost" size="sm" className="mt-2" onClick={() => router.push('/')}>
              {t('map.cancelPick')}
            </Button>
          </div>
        ) : null}
      </div>

      <aside
        className={cx(
          'z-20 flex max-h-[55%] flex-col border-line bg-surface lg:max-h-none lg:w-[360px] lg:border-s',
          'border-t lg:border-t-0',
        )}
        aria-label={t('map.panel')}
      >
        <button
          type="button"
          className="flex items-center justify-between gap-2 px-4 py-3 text-start lg:cursor-default"
          onClick={() => setPanelOpen((o) => !o)}
          aria-expanded={panelOpen}
          aria-controls="map-panel-body"
        >
          <span className="text-base font-bold text-fg">{t('map.title')}</span>
          <span className="lg:hidden">{panelOpen ? <ChevronDown className="size-5" aria-hidden /> : <ChevronUp className="size-5" aria-hidden />}</span>
        </button>
        <div id="map-panel-body" className={cx('min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-5', !panelOpen && 'hidden lg:block')}>
          {ds ? (
            <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <Badge tone={ds.mode === 'demo' ? 'gold' : 'primary'}>{t(ds.mode === 'demo' ? 'mode.demo' : 'mode.real')}</Badge>
              {locale === 'en' ? ds.name.en : ds.name.ar}
            </p>
          ) : null}

          {/* Time controls */}
          <section aria-labelledby="time-h" className="space-y-3">
            <h2 id="time-h" className="text-sm font-semibold text-fg">
              {t('map.time')} <span className="text-xs font-normal text-muted">({t('sun.localTime')})</span>
            </h2>
            <div className="flex items-center gap-2">
              <label htmlFor="map-date" className="sr-only">
                {t('map.date')}
              </label>
              <input id="map-date" type="date" className={cx(inputClass, 'ltr-nums')} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} data-testid="map-date" />
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  const iso = new Date().toISOString();
                  setDate(makkahDate(iso));
                  setMinutes(makkahMinutes(iso));
                }}
              >
                {t('map.now')}
              </Button>
            </div>
            <div>
              <label htmlFor="map-time" className="mb-1 flex items-center justify-between text-xs text-muted">
                <span>{t('map.timeSliderLabel')}</span>
                <output htmlFor="map-time" className="text-base font-bold text-fg ltr-nums" data-testid="map-time-value">
                  {hhmm(minutes)}
                </output>
              </label>
              <input
                id="map-time"
                type="range"
                min={0}
                max={1435}
                step={5}
                value={minutes}
                onChange={(e) => setMinutes(Number(e.target.value))}
                className="w-full accent-[var(--color-primary)]"
                dir="ltr"
                aria-valuetext={hhmm(minutes)}
                data-testid="map-time"
              />
              <div className="flex justify-between text-[11px] text-muted ltr-nums" dir="ltr" aria-hidden>
                <span>00:00</span>
                <span>06:00</span>
                <span>12:00</span>
                <span>18:00</span>
                <span>23:55</span>
              </div>
            </div>
            <div className="rounded-lg bg-surface-2 p-3 text-sm" aria-live="polite" data-testid="shadow-status">
              {computing && !shadows ? (
                <Spinner label={t('map.computing')} />
              ) : shadowError ? (
                <span className="text-danger">{t('common.error')}: {shadowError}</span>
              ) : shadows ? (
                <div className="space-y-1">
                  {shadows.isNight ? (
                    <p className="flex items-center gap-2 font-medium text-fg">
                      <Moon className="size-4 text-night" aria-hidden />
                      {t('sun.night')}
                    </p>
                  ) : (
                    <p className="flex items-center gap-2 text-fg">
                      <Sun className="size-4 text-sun" aria-hidden />
                      {t('sun.altitude')} <strong className="ltr-nums">{f.num(shadows.sun.altitudeDegrees, 1)}°</strong> · {t('sun.azimuth')} <strong className="ltr-nums">{f.num(shadows.sun.azimuthDegrees)}°</strong>
                    </p>
                  )}
                  <p className="text-xs text-muted">
                    {t('map.shadowStats', { count: shadows.shadow.features.length + shadows.uncertain.features.length, ms: shadows.stats.computeMs })}
                    {computing ? ` · ${t('map.computing')}` : ''}
                  </p>
                </div>
              ) : null}
            </div>
          </section>

          {/* Layers */}
          <section aria-labelledby="layers-h" className="space-y-2">
            <h2 id="layers-h" className="flex items-center gap-2 text-sm font-semibold text-fg">
              <Layers className="size-4 text-accent" aria-hidden />
              {t('map.layers')}
            </h2>
            <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-1" data-testid="layer-list">
              {LAYER_KEYS.map((k) => (
                <li key={k}>
                  <label className="flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-sm text-fg hover:bg-surface-2">
                    <input type="checkbox" className="size-4 accent-[var(--color-primary)]" checked={visible[k]} onChange={(e) => (k === 'basemap' ? setBasemapChoice({ datasetId, on: e.target.checked }) : setVisible((v) => ({ ...v, [k]: e.target.checked })))} data-testid={`layer-${k}`} />
                    {layerLabel(k)}
                  </label>
                </li>
              ))}
              <li>
                <label className="flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-sm text-fg hover:bg-surface-2">
                  <input type="checkbox" className="size-4 accent-[var(--color-primary)]" checked={is3d} onChange={(e) => setIs3d(e.target.checked)} />
                  {t('map.view3d')}
                </label>
              </li>
            </ul>
          </section>

          {/* Selected feature */}
          {feature ? (
            <section aria-labelledby="feat-h" className="space-y-2 rounded-xl border border-line p-3" data-testid="feature-info">
              <div className="flex items-center justify-between">
                <h2 id="feat-h" className="flex items-center gap-2 text-sm font-semibold text-fg">
                  <Info className="size-4 text-accent" aria-hidden />
                  {t(feature.kind === 'edge' ? 'map.edgeInfo' : feature.kind === 'service' ? 'map.layer.services' : feature.kind === 'place' ? 'map.layer.places' : 'map.layer.buildings')}
                </h2>
                <button type="button" onClick={() => setFeature(null)} className="rounded p-1 text-muted hover:bg-surface-2" aria-label={t('common.close')}>
                  <X className="size-4" aria-hidden />
                </button>
              </div>
              <FeatureDetails info={feature} />
            </section>
          ) : null}

          <section aria-labelledby="legend-h" className="space-y-2">
            <h2 id="legend-h" className="text-sm font-semibold text-fg">
              {t('map.legend')}
            </h2>
            <MapLegend />
          </section>

          {ds?.mode === 'demo' ? <Alert tone="warning">{t('map.demoBasemapNote')}</Alert> : null}
          <Alert tone="info">{t('map.flatGround')}</Alert>
          {planRoutes ? null : <p className="text-xs text-muted">{t('map.noRoutesHint')}</p>}
        </div>
      </aside>
    </div>
  );
}

function FeatureDetails({ info }: { info: MapFeatureInfo }) {
  const { t, f, locale } = useI18n();
  const p = info.properties;
  const rows: [string, string][] = [];
  const s = (v: unknown) => (v === null || v === undefined || v === 'null' ? '—' : String(v));
  if (info.kind === 'edge') {
    const name = locale === 'en' ? p.name : (p.nameAr ?? p.name);
    rows.push([t('map.edge.name'), name && name !== 'null' ? String(name) : t('navigate.unnamed')]);
    rows.push([t('map.edge.length'), f.distance(Number(p.lengthMeters) || 0)]);
    rows.push([t('map.edge.covered'), t(`value.covered.${s(p.covered)}` as MessageKey)]);
    rows.push([t('map.edge.wheelchair'), t(`value.wheelchair.${s(p.wheelchair)}` as MessageKey)]);
    rows.push([t('map.edge.steps'), p.steps === true || p.steps === 'true' ? t('common.yes') : t('common.no')]);
    rows.push([t('map.edge.restriction'), p.restriction && p.restriction !== 'null' ? t(`control.status.${String(p.restriction)}` as MessageKey) : t('map.edge.noRestriction')]);
    rows.push([t('map.edge.quality'), t(`data.quality.${s(p.quality)}` as MessageKey)]);
    rows.push([t('map.edge.id'), s(p.id)]);
  } else if (info.kind === 'service') {
    rows.push([t('map.edge.name'), s(locale === 'en' ? p.name : (p.nameAr ?? p.name))]);
    rows.push([t('map.service.type'), t(`service.${s(p.type)}` as MessageKey)]);
    rows.push([t('map.service.availability'), t(p.availability === 'AVAILABLE' ? 'services.available' : p.availability === 'UNAVAILABLE' ? 'services.unavailable' : 'services.unknown')]);
    rows.push([t('data.source'), s(p.source)]);
  } else if (info.kind === 'place') {
    rows.push([t('map.edge.name'), s(locale === 'en' ? p.nameEn : p.nameAr)]);
  } else {
    rows.push([t('map.building.height'), p.height !== null && p.height !== undefined && p.height !== 'null' ? `${f.num(Number(p.height), 1)} ${t('unit.m')}` : t('state.UNKNOWN')]);
    rows.push([t('map.building.heightQuality'), t(`data.quality.${s(p.heightQuality)}` as MessageKey)]);
    rows.push([t('map.building.heightSource'), s(p.heightSource)]);
    if (p.levels !== null && p.levels !== undefined && p.levels !== 'null') rows.push([t('map.building.levels'), s(p.levels)]);
  }
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="break-words font-medium text-fg">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function MapPage() {
  return (
    <Suspense fallback={null}>
      <MapView />
    </Suspense>
  );
}
