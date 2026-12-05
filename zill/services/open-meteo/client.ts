/**
 * Open-Meteo weather client (free, no API key; data CC BY 4.0 — attribution shown in the UI).
 *
 * - Optional: the engines work without weather. On any failure the snapshot says
 *   `available: false` with the reason, and the UI shows «بيانات الطقس غير متاحة».
 *   No value is ever hard-coded or invented.
 * - Results are cached in memory (success 15 min, failure 2 min) to respect the
 *   provider's fair-use limits.
 */
import type { WeatherSnapshot } from '@/types/domain';

export const OPEN_METEO_SOURCE = 'Open-Meteo (open-meteo.com) — CC BY 4.0';
const DEFAULT_URL = 'https://api.open-meteo.com/v1/forecast';
const CURRENT_VARS = ['temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'wind_speed_10m', 'cloud_cover', 'uv_index', 'direct_radiation', 'shortwave_radiation'];

interface OpenMeteoResponse {
  current?: Record<string, number | null> & { time?: number };
  hourly?: { time?: number[]; direct_radiation?: (number | null)[] };
}

const g = globalThis as unknown as { __zillWeather?: Map<string, { at: number; ttl: number; value: WeatherSnapshot }> };
const cache = (g.__zillWeather ??= new Map());

/** Environment variable, or undefined where there is no `process` (on-device build). */
const env = (name: string): string | undefined => (typeof process !== 'undefined' ? process.env?.[name] : undefined);

export function weatherEnabled(): boolean {
  return env('ZILL_WEATHER_ENABLED') !== 'false';
}

function unavailable(lat: number, lng: number, url: string, error: string): WeatherSnapshot {
  return {
    available: false,
    source: OPEN_METEO_SOURCE,
    sourceUrl: url,
    fetchedAtIso: new Date().toISOString(),
    observationTimeIso: null,
    lat,
    lng,
    temperatureC: null,
    apparentTemperatureC: null,
    relativeHumidityPct: null,
    windSpeedKmh: null,
    directRadiationWm2: null,
    shortwaveRadiationWm2: null,
    cloudCoverPct: null,
    uvIndex: null,
    hourlyDirectRadiation: [],
    error,
    note: 'Weather data unavailable — exposure is reported in time units only.',
  };
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Fetch current conditions and the hourly direct radiation of `date` (UTC day of the trip).
 * Days outside the provider's window (≈ −92 … +15 days) return current conditions only.
 */
export async function getWeather(lat: number, lng: number, date: Date = new Date(), opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Promise<WeatherSnapshot> {
  const base = env('ZILL_OPEN_METEO_URL') || DEFAULT_URL;
  const day = date.toISOString().slice(0, 10);
  const key = `${lat.toFixed(3)},${lng.toFixed(3)},${day}`;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < hit.ttl) return hit.value;

  if (!weatherEnabled()) return unavailable(lat, lng, base, 'DISABLED');

  const daysAway = (Date.parse(`${day}T00:00:00Z`) - Date.parse(`${new Date(now).toISOString().slice(0, 10)}T00:00:00Z`)) / 86_400_000;
  const withHourly = daysAway >= -90 && daysAway <= 15;
  const params = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lng.toFixed(4),
    current: CURRENT_VARS.join(','),
    timezone: 'GMT',
    timeformat: 'unixtime',
    wind_speed_unit: 'kmh',
  });
  if (withHourly) {
    params.set('hourly', 'direct_radiation');
    params.set('start_date', day);
    params.set('end_date', day);
  }
  const url = `${base}?${params.toString()}`;
  let value: WeatherSnapshot;
  try {
    const res = await (opts.fetchImpl ?? fetch)(url, { signal: AbortSignal.timeout(opts.timeoutMs ?? 6000), headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP_${res.status}`);
    const body = (await res.json()) as OpenMeteoResponse;
    const c = body.current ?? {};
    const times = body.hourly?.time ?? [];
    const rad = body.hourly?.direct_radiation ?? [];
    const hourly: { timeIso: string; wm2: number }[] = [];
    times.forEach((t, i) => {
      const v = num(rad[i]);
      if (typeof t === 'number' && v !== null) hourly.push({ timeIso: new Date(t * 1000).toISOString(), wm2: v });
    });
    value = {
      available: true,
      source: OPEN_METEO_SOURCE,
      sourceUrl: 'https://open-meteo.com/',
      fetchedAtIso: new Date().toISOString(),
      observationTimeIso: typeof c.time === 'number' ? new Date(c.time * 1000).toISOString() : null,
      lat,
      lng,
      temperatureC: num(c.temperature_2m),
      apparentTemperatureC: num(c.apparent_temperature),
      relativeHumidityPct: num(c.relative_humidity_2m),
      windSpeedKmh: num(c.wind_speed_10m),
      directRadiationWm2: num(c.direct_radiation),
      shortwaveRadiationWm2: num(c.shortwave_radiation),
      cloudCoverPct: num(c.cloud_cover),
      uvIndex: num(c.uv_index),
      hourlyDirectRadiation: hourly,
      error: null,
      note: withHourly ? 'Model data (forecast/analysis), not a ground measurement.' : 'Trip date outside the provider window: current conditions only, no hourly radiation.',
    };
    cache.set(key, { at: now, ttl: 15 * 60_000, value });
  } catch (e) {
    const reason = e instanceof Error ? (e.name === 'TimeoutError' ? 'TIMEOUT' : e.message.slice(0, 80)) : 'FETCH_FAILED';
    value = unavailable(lat, lng, base, reason);
    cache.set(key, { at: now, ttl: 2 * 60_000, value });
  }
  return value;
}

export function clearWeatherCache(): void {
  cache.clear();
}
