'use client';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { Droplets, HeartPulse, MapPin, Sofa, Toilet, Umbrella, X, type LucideIcon } from 'lucide-react';
import { useApp } from '@/stores/app-store';
import { useI18n } from '@/lib/localization/i18n';
import { useDatasetDetail, useDatasetSummary, useServices, type ServiceWithDistance } from '@/hooks/useData';
import { ZillMap, type ZillMarker } from '@/components/maps/ZillMap';
import { LAYER_KEYS, type LayerVisibility } from '@/components/maps/map-style';
import { Badge, Button, cx } from '@/components/ui/primitives';
import type { Place, ServiceType } from '@/types/domain';
import type { MessageKey } from '@/locales/ar';

const SERVICE_ICON: Record<ServiceType, LucideIcon> = { water: Droplets, rest: Sofa, shade: Umbrella, medical: HeartPulse, toilets: Toilet };
/** Pin colours per service type; white glyphs on each keep at least 3:1 contrast. */
const SERVICE_COLOR: Record<ServiceType, string> = { water: '#0a7cff', rest: '#9a7b55', shade: '#0e8fa3', medical: '#e0393e', toilets: '#5e5ce6' };
const UNAVAILABLE_COLOR = '#7c7c80';

type Selection = { kind: 'place'; id: string } | { kind: 'service'; id: string } | null;

const NOTHING: LayerVisibility = Object.fromEntries(LAYER_KEYS.map((k) => [k, false])) as LayerVisibility;

/** OSM points without a name were imported as "<type> (<osm id>)": show the service type instead. */
function serviceName(s: ServiceWithDistance, locale: string, typeLabel: string): string {
  if (locale !== 'en' && s.nameAr) return s.nameAr;
  if (s.osmId && s.name.includes(s.osmId)) return typeLabel;
  return s.name;
}

function boundsOf(points: { lng: number; lat: number }[]): [number, number, number, number] | null {
  if (points.length < 2) return null;
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of points) {
    w = Math.min(w, p.lng);
    s = Math.min(s, p.lat);
    e = Math.max(e, p.lng);
    n = Math.max(n, p.lat);
  }
  // A little room so edge pins and their labels are not cut off.
  const px = Math.max((e - w) * 0.16, 0.0004);
  const py = Math.max((n - s) * 0.12, 0.0004);
  return [w - px, s - py, e + px, n + py];
}

export default function PlacesMapPage() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const datasetId = useApp((s) => s.datasetId);
  const setOrigin = useApp((s) => s.setOrigin);
  const setDestination = useApp((s) => s.setDestination);
  const summary = useDatasetSummary(datasetId);
  const detail = useDatasetDetail(datasetId);
  const svc = useServices(datasetId, null, null);
  const [selection, setSelection] = useState<Selection>(null);
  const [basemapOk, setBasemapOk] = useState(true);

  const places = useMemo(() => detail.data?.places ?? [], [detail.data]);
  const services = useMemo(() => (svc.data?.datasetId === datasetId ? svc.data.services : []), [svc.data, datasetId]);
  const placeName = (p: Place) => (locale === 'en' ? p.name.en : p.name.ar);

  // Only the places: no shade, routes or network layers. Demo districts are synthetic, so the street
  // basemap stays off for them (as on the shade map) and their own buildings give context instead.
  const demo = summary?.mode === 'demo';
  const visible = useMemo<LayerVisibility>(() => ({ ...NOTHING, basemap: !demo, buildings: demo || !basemapOk }), [demo, basemapOk]);
  // Frame the pins once both lists have answered (an error falls back to the dataset's own bounds).
  const settled = !!(detail.data || detail.error) && !!(svc.data || svc.error);
  const bbox = useMemo(() => (settled ? (boundsOf([...places, ...services]) ?? summary?.bbox ?? null) : null), [settled, places, services, summary]);
  const loadError = detail.error ?? svc.error;

  const selectedPlace = selection?.kind === 'place' ? places.find((p) => p.id === selection.id) : undefined;
  const selectedService = selection?.kind === 'service' ? services.find((s) => s.id === selection.id) : undefined;

  useEffect(() => {
    if (!selection) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelection(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection]);

  const markers = useMemo<ZillMarker[]>(() => {
    const isSel = (kind: 'place' | 'service', id: string) => selection?.kind === kind && selection.id === id;
    const placePins = places.map((p): ZillMarker & { sel: boolean } => {
      const sel = isSel('place', p.id);
      const name = locale === 'en' ? p.name.en : p.name.ar;
      return {
        id: `place:${p.id}`,
        lngLat: [p.lng, p.lat],
        sel,
        content: (
          <Pin
            selected={sel}
            color="var(--primary)"
            icon={MapPin}
            label={name}
            ariaLabel={`${name}، ${t(`places.kind.${p.kind}` as MessageKey)}`}
            testId="place-pin"
            onClick={() => setSelection({ kind: 'place', id: p.id })}
          />
        ),
      };
    });
    const servicePins = services.map((s): ZillMarker & { sel: boolean } => {
      const sel = isSel('service', s.id);
      const type = t(`service.${s.type}` as MessageKey);
      const name = serviceName(s, locale, type);
      return {
        id: `service:${s.id}`,
        lngLat: [s.lng, s.lat],
        sel,
        content: (
          <Pin
            small
            selected={sel}
            color={s.availability === 'UNAVAILABLE' ? UNAVAILABLE_COLOR : SERVICE_COLOR[s.type]}
            icon={SERVICE_ICON[s.type]}
            label={sel ? name : undefined}
            ariaLabel={name === type ? type : `${name}، ${type}`}
            testId="service-pin"
            onClick={() => setSelection({ kind: 'service', id: s.id })}
          />
        ),
      };
    });
    // Priority for labels and stacking: the chosen pin, then places, then services.
    return [...placePins, ...servicePins].sort((a, b) => Number(b.sel) - Number(a.sel));
  }, [places, services, selection, locale, t]);

  const go = (which: 'origin' | 'destination') => {
    if (selectedPlace) {
      const point = { kind: 'place' as const, placeId: selectedPlace.id, name: selectedPlace.name, lngLat: [selectedPlace.lng, selectedPlace.lat] as [number, number] };
      if (which === 'origin') setOrigin(point);
      else setDestination(point);
    } else if (selectedService) {
      const point = { kind: 'mapPick' as const, lngLat: [selectedService.lng, selectedService.lat] as [number, number] };
      if (which === 'origin') setOrigin(point);
      else setDestination(point);
    }
    router.push('/');
  };

  const empty = !!detail.data && !!svc.data && places.length === 0 && services.length === 0;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col [--map-bottom:max(calc(env(safe-area-inset-bottom)+4rem),5rem)] lg:[--map-bottom:0px]">
      <h1 className="sr-only">{t('places.title')}</h1>
      {bbox ? (
        <ZillMap
          datasetId={datasetId}
          bbox={bbox}
          ariaLabel={t('places.mapLabel')}
          visible={visible}
          markers={markers}
          onBackgroundClick={() => setSelection(null)}
          onBasemapStatus={setBasemapOk}
          className="min-h-0 flex-1"
        />
      ) : (
        <div className="min-h-0 flex-1 bg-surface-2" aria-busy="true" />
      )}

      {loadError ? (
        <p role="alert" className="absolute inset-x-4 top-4 z-20 mx-auto max-w-sm rounded-2xl bg-danger px-4 py-2.5 text-center text-sm text-white">
          {t('common.error')}: {loadError.message}
        </p>
      ) : null}
      {empty ? (
        <p role="status" className="glass absolute inset-x-4 top-20 z-20 mx-auto max-w-sm rounded-2xl px-4 py-3 text-center text-sm text-fg">
          {t('places.none')}
        </p>
      ) : null}

      <div aria-live="polite" className="pointer-events-none absolute inset-x-0 bottom-[calc(var(--map-bottom)+0.75rem)] z-20 flex justify-center px-3">
        {selectedPlace || selectedService ? (
          <section
            key={selection?.id}
            aria-labelledby="place-card-title"
            data-testid="place-card"
            className="glass sheet-in pointer-events-auto w-full max-w-[26rem] rounded-[1.75rem] p-4"
          >
            <div className="flex items-start gap-3">
              {selectedPlace ? (
                <PinGlyph color="var(--primary)" icon={MapPin} />
              ) : selectedService ? (
                <PinGlyph color={selectedService.availability === 'UNAVAILABLE' ? UNAVAILABLE_COLOR : SERVICE_COLOR[selectedService.type]} icon={SERVICE_ICON[selectedService.type]} />
              ) : null}
              <div className="min-w-0 flex-1">
                <h2 id="place-card-title" className="line-clamp-2 text-[17px] font-semibold leading-snug text-fg">
                  {selectedPlace ? placeName(selectedPlace) : selectedService ? serviceName(selectedService, locale, t(`service.${selectedService.type}` as MessageKey)) : null}
                </h2>
                <p className="mt-0.5 text-[13px] text-muted">
                  {selectedPlace ? t(`places.kind.${selectedPlace.kind}` as MessageKey) : selectedService ? t(`service.${selectedService.type}` as MessageKey) : null}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelection(null)}
                className="pressable -me-1 -mt-1 flex size-8 shrink-0 items-center justify-center rounded-full bg-fill text-muted"
                aria-label={t('common.close')}
                data-testid="place-close"
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>

            {selectedService ? (
              <p className="mt-3 flex flex-wrap gap-1.5">
                <Badge tone={selectedService.availability === 'AVAILABLE' ? 'success' : selectedService.availability === 'UNAVAILABLE' ? 'danger' : 'unknown'}>
                  {t(selectedService.availability === 'AVAILABLE' ? 'services.available' : selectedService.availability === 'UNAVAILABLE' ? 'services.unavailable' : 'services.unknown')}
                </Badge>
                <Badge tone="neutral">{t(selectedService.covered === true ? 'services.covered' : selectedService.covered === false ? 'services.notCovered' : 'services.coverUnknown')}</Badge>
              </p>
            ) : null}

            {(() => {
              const canStart = !!selectedPlace && selectedPlace.kind !== 'destination';
              const canGo = !selectedPlace || selectedPlace.kind !== 'origin';
              return (
                <div className={cx('mt-4 grid gap-2', canStart && canGo ? 'grid-cols-2' : 'grid-cols-1')}>
                  {canStart ? (
                    <Button variant={canGo ? 'secondary' : 'primary'} onClick={() => go('origin')} data-testid="place-start">
                      {t('places.startHere')}
                    </Button>
                  ) : null}
                  {canGo ? (
                    <Button onClick={() => go('destination')} data-testid="place-go">
                      {t('places.goHere')}
                    </Button>
                  ) : null}
                </div>
              );
            })()}

            <p className="mt-3 truncate text-[11px] text-muted">
              {t('data.source')}: {selectedPlace?.source ?? selectedService?.source}
            </p>
          </section>
        ) : null}
      </div>
    </div>
  );
}

function PinGlyph({ color, icon: Icon }: { color: string; icon: LucideIcon }) {
  return (
    <span className="flex size-11 shrink-0 items-center justify-center rounded-full text-white" style={{ background: color }} aria-hidden>
      <Icon className="size-[22px]" />
    </span>
  );
}

/** A round map pin with a white glyph; the name label sits under it and may be hidden on collision. */
function Pin(props: { selected: boolean; small?: boolean; color: string; icon: LucideIcon; label?: string; ariaLabel: string; testId: string; onClick: () => void }) {
  const Icon = props.icon;
  const size = props.selected ? (props.small ? 'size-9' : 'size-10') : props.small ? 'size-7' : 'size-8';
  return (
    <button
      type="button"
      onClick={props.onClick}
      aria-label={props.ariaLabel}
      aria-pressed={props.selected}
      data-testid={props.testId}
      className={cx(
        'pressable relative flex cursor-pointer items-center justify-center rounded-full text-white shadow-[0_2px_8px_rgba(0,0,0,0.28)] ring-2 ring-white transition-[width,height] duration-200 focus-visible:outline-offset-4 dark:ring-[#1c1c1e]',
        size,
      )}
      style={{ background: props.color } as CSSProperties}
    >
      <Icon className={props.selected ? 'size-5' : props.small ? 'size-[15px]' : 'size-4'} strokeWidth={2.25} aria-hidden />
      {props.label ? (
        <span
          data-pin-label
          className="pointer-events-none absolute left-1/2 top-full mt-1 line-clamp-2 w-max max-w-[8.5rem] -translate-x-1/2 text-center text-[12px] font-semibold leading-tight text-fg [text-shadow:0_0_2px_var(--bg),0_0_2px_var(--bg),0_0_4px_var(--bg)]"
          aria-hidden
        >
          {props.label}
        </span>
      ) : null}
    </button>
  );
}
