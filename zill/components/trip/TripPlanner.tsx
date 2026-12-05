'use client';
import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowDownUp, Clock, Crosshair, MapPin, MapPinned, Navigation2, Search } from 'lucide-react';
import { useApp, type PointSelection } from '@/stores/app-store';
import { useI18n } from '@/lib/localization/i18n';
import { useDatasetDetail } from '@/hooks/useData';
import { useGeolocation } from '@/hooks/useGeolocation';
import { fromMakkahLocalInput, inBbox, toMakkahLocalInput, pointLabel } from '@/lib/client/trip';
import { Alert, Button, Card, Segmented, cx, inputClass } from '@/components/ui/primitives';

function PointPicker({ which }: { which: 'origin' | 'destination' }) {
  const { t, locale } = useI18n();
  const id = useId();
  const router = useRouter();
  const datasetId = useApp((s) => s.datasetId);
  const value = useApp((s) => (which === 'origin' ? s.origin : s.destination));
  const set = useApp((s) => (which === 'origin' ? s.setOrigin : s.setDestination));
  const { data } = useDatasetDetail(datasetId);
  const geo = useGeolocation();
  const [geoMsg, setGeoMsg] = useState<string | null>(null);
  const places = (data?.places ?? []).filter((p) => (which === 'origin' ? p.kind !== 'destination' : p.kind !== 'origin'));

  const onSelect = (v: string) => {
    if (!v) return set(null);
    const p = data?.places.find((x) => x.id === v);
    if (p) set({ kind: 'place', placeId: p.id, name: p.name, lngLat: [p.lng, p.lat] });
  };

  const useMine = async () => {
    setGeoMsg(null);
    const pos = await geo.request();
    if (!pos) {
      setGeoMsg(t(geo.status === 'denied' ? 'home.locationDenied' : 'home.locationUnavailable'));
      return;
    }
    if (data && !inBbox(pos.lngLat, data.metadata.bbox)) {
      setGeoMsg(t('home.locationOutside'));
      return;
    }
    set({ kind: 'myLocation', lngLat: pos.lngLat, accuracyMeters: pos.accuracy });
  };

  const label = t(which === 'origin' ? 'home.origin' : 'home.destination');
  const selectValue = value?.kind === 'place' ? value.placeId : '';
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="flex items-center gap-2 text-sm font-medium text-fg">
        {which === 'origin' ? <Navigation2 className="size-4 text-shade" aria-hidden /> : <MapPin className="size-4 text-sun" aria-hidden />}
        {label}
      </label>
      <select id={id} className={inputClass} value={selectValue} onChange={(e) => onSelect(e.target.value)} data-testid={`${which}-select`}>
        <option value="">{value && value.kind !== 'place' ? pointLabel(value, locale, t) : t('home.choosePlace')}</option>
        {places.map((p) => (
          <option key={p.id} value={p.id}>
            {locale === 'en' ? p.name.en : p.name.ar}
          </option>
        ))}
      </select>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={useMine} loading={geo.status === 'requesting'}>
          <Crosshair className="size-4" aria-hidden />
          {t('home.myLocation')}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => router.push(`/map?pick=${which}`)}>
          <MapPinned className="size-4" aria-hidden />
          {t('home.pickOnMap')}
        </Button>
      </div>
      {geoMsg ? <p className="text-xs text-warning-fg" role="status">{geoMsg}</p> : null}
    </div>
  );
}

export function TripPlanner({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const origin = useApp((s) => s.origin);
  const destination = useApp((s) => s.destination);
  const swap = useApp((s) => s.swap);
  const departure = useApp((s) => s.departure);
  const setDeparture = useApp((s) => s.setDeparture);
  const [missing, setMissing] = useState(false);
  const timeId = useId();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!origin || !destination) {
      setMissing(true);
      return;
    }
    setMissing(false);
    router.push('/routes');
  };

  const localValue = departure.kind === 'at' ? toMakkahLocalInput(departure.iso) : toMakkahLocalInput(new Date().toISOString());

  return (
    <Card className={cx('shadow-sm', compact && 'p-3 md:p-4')} as="section" aria-labelledby="trip-title">
      <h2 id="trip-title" className="sr-only">
        {t('home.heroTitle')}
      </h2>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="grid gap-4 md:grid-cols-[1fr_auto_1fr] md:items-start">
          <PointPicker which="origin" />
          <div className="flex justify-center md:pt-8">
            <button type="button" onClick={swap} className="inline-flex size-10 items-center justify-center rounded-full border border-line bg-surface-2 text-fg hover:bg-surface" aria-label={t('home.swap')}>
              <ArrowDownUp className="size-4" aria-hidden />
            </button>
          </div>
          <PointPicker which="destination" />
        </div>

        <fieldset className="space-y-2">
          <legend className="mb-2 flex items-center gap-2 text-sm font-medium text-fg">
            <Clock className="size-4 text-accent" aria-hidden />
            {t('home.departure')} <span className="text-xs font-normal text-muted">({t('sun.localTime')})</span>
          </legend>
          <div className="grid gap-2 md:grid-cols-2">
            <Segmented
              label={t('home.departure')}
              value={departure.kind}
              onChange={(k) => setDeparture(k === 'now' ? { kind: 'now' } : { kind: 'at', iso: fromMakkahLocalInput(localValue) ?? new Date().toISOString() })}
              options={[
                { value: 'now', label: t('home.departNow') },
                { value: 'at', label: t('home.departAt') },
              ]}
            />
            {departure.kind === 'at' ? (
              <>
                <label htmlFor={timeId} className="sr-only">
                  {t('home.departAt')}
                </label>
                <input
                  id={timeId}
                  type="datetime-local"
                  className={cx(inputClass, 'ltr-nums')}
                  value={localValue}
                  onChange={(e) => {
                    const iso = fromMakkahLocalInput(e.target.value);
                    if (iso) setDeparture({ kind: 'at', iso });
                  }}
                  data-testid="departure-input"
                />
              </>
            ) : null}
          </div>
        </fieldset>

        {missing ? <Alert tone="warning">{t('home.selectBoth')}</Alert> : null}
        <Button type="submit" size="lg" className="w-full" data-testid="find-route">
          <Search className="size-5" aria-hidden />
          {t('home.findRoute')}
        </Button>
        <p className="text-center text-xs text-muted">{t('home.locationPermissionNote')}</p>
      </form>
    </Card>
  );
}

export type { PointSelection };
