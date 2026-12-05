'use client';
import type { LngLat, UserPreferences } from '@/types/domain';
import type { Departure, PointSelection } from '@/stores/app-store';
import type { TFn } from '@/lib/localization/i18n';
import type { Locale } from '@/locales/ar-najdi';

/** ISO instant → "YYYY-MM-DDTHH:mm" in Makkah time (for <input type="datetime-local">). */
export function toMakkahLocalInput(iso: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(iso));
  const p = (t: string) => parts.find((x) => x.type === t)?.value ?? '00';
  const hour = p('hour') === '24' ? '00' : p('hour');
  return `${p('year')}-${p('month')}-${p('day')}T${hour}:${p('minute')}`;
}

/** "YYYY-MM-DDTHH:mm" interpreted as Makkah time (UTC+3, no DST) → ISO instant. */
export function fromMakkahLocalInput(v: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  const d = new Date(`${v}:00+03:00`);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

export function makkahDate(iso: string): string {
  return toMakkahLocalInput(iso).slice(0, 10);
}

export function resolveDeparture(d: Departure, now: Date = new Date()): string {
  return d.kind === 'now' ? new Date(Math.floor(now.getTime() / 60_000) * 60_000).toISOString() : d.iso;
}

export function pointLabel(p: PointSelection | null, locale: Locale, t: TFn): string {
  if (!p) return '';
  if (p.kind === 'place') return locale === 'en' ? p.name.en : p.name.ar;
  if (p.kind === 'myLocation') return t('home.myLocation');
  return `${p.lngLat[1].toFixed(5)}, ${p.lngLat[0].toFixed(5)}`;
}

export function pointRef(p: PointSelection): { placeId: string } | { lngLat: LngLat } {
  return p.kind === 'place' ? { placeId: p.placeId } : { lngLat: p.lngLat };
}

export function buildRoutesRequest(datasetId: string, origin: PointSelection, destination: PointSelection, departureIso: string, preferences: UserPreferences) {
  return { datasetId, origin: pointRef(origin), destination: pointRef(destination), departureIso, preferences, includeWeather: true };
}

export function inBbox(lngLat: LngLat, bbox: [number, number, number, number], marginDeg = 0.002): boolean {
  return lngLat[0] >= bbox[0] - marginDeg && lngLat[0] <= bbox[2] + marginDeg && lngLat[1] >= bbox[1] - marginDeg && lngLat[1] <= bbox[3] + marginDeg;
}
