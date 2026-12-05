/**
 * ZILL Solar Engine.
 *
 * Wraps SunCalc behind an adapter that normalises every supported SunCalc
 * convention to ONE internal standard:
 *   altitude: degrees above the horizon (apparent, refraction-corrected)
 *   azimuth:  degrees clockwise from TRUE north (0 = N, 90 = E, 180 = S, 270 = W)
 *
 * SunCalc ≤ 1.9 returns radians with azimuth measured from SOUTH towards west;
 * SunCalc 2.x returns degrees from NORTH. The convention of the installed
 * version is detected at runtime by probing a known instant, so swapping the
 * library version cannot silently rotate every shadow by 180°.
 *
 * All instants are UTC `Date`s; the device timezone never enters a calculation.
 */
import * as SunCalc from 'suncalc';
import type { SolarPosition } from '@/types/domain';
import { RIYADH_TIMEZONE } from '@/lib/constants/engine';

export type SunCalcConvention = 'DEGREES_FROM_NORTH' | 'RADIANS_FROM_SOUTH' | 'DEGREES_FROM_SOUTH' | 'RADIANS_FROM_NORTH';

interface RawPosition {
  altitude: number;
  azimuth: number;
}

type GetPosition = (date: Date, lat: number, lng: number) => RawPosition;

/** Probe: Makkah, 2024-12-21 09:25 UTC ≈ local solar noon, sun due south at ~45° altitude. */
const PROBE = { date: new Date('2024-12-21T09:25:00Z'), lat: 21.4225, lng: 39.8262 };

export function detectSunCalcConvention(getPosition: GetPosition): SunCalcConvention {
  const raw = getPosition(PROBE.date, PROBE.lat, PROBE.lng);
  const degreesUnit = Math.abs(raw.altitude) > Math.PI / 2 + 0.01;
  const az = degreesUnit ? raw.azimuth : (raw.azimuth * 180) / Math.PI;
  const azNorm = ((az % 360) + 360) % 360;
  const nearSouthIfNorthBased = Math.abs(azNorm - 180) < 30;
  const nearZeroIfSouthBased = azNorm < 30 || azNorm > 330;
  if (degreesUnit && nearSouthIfNorthBased) return 'DEGREES_FROM_NORTH';
  if (degreesUnit && nearZeroIfSouthBased) return 'DEGREES_FROM_SOUTH';
  if (!degreesUnit && nearZeroIfSouthBased) return 'RADIANS_FROM_SOUTH';
  if (!degreesUnit && nearSouthIfNorthBased) return 'RADIANS_FROM_NORTH';
  throw new Error(`Unrecognised SunCalc convention (probe altitude=${raw.altitude}, azimuth=${raw.azimuth})`);
}

export function normalizeRawPosition(raw: RawPosition, convention: SunCalcConvention): { altitudeDegrees: number; azimuthDegrees: number } {
  const toDeg = (v: number) => (v * 180) / Math.PI;
  let altitudeDegrees: number;
  let azimuthDegrees: number;
  switch (convention) {
    case 'DEGREES_FROM_NORTH':
      altitudeDegrees = raw.altitude;
      azimuthDegrees = raw.azimuth;
      break;
    case 'DEGREES_FROM_SOUTH':
      altitudeDegrees = raw.altitude;
      azimuthDegrees = raw.azimuth + 180;
      break;
    case 'RADIANS_FROM_SOUTH':
      altitudeDegrees = toDeg(raw.altitude);
      azimuthDegrees = toDeg(raw.azimuth) + 180;
      break;
    case 'RADIANS_FROM_NORTH':
      altitudeDegrees = toDeg(raw.altitude);
      azimuthDegrees = toDeg(raw.azimuth);
      break;
  }
  return { altitudeDegrees, azimuthDegrees: normalizeDegrees(azimuthDegrees) };
}

export function normalizeDegrees(d: number): number {
  const r = ((d % 360) + 360) % 360;
  return r === 360 ? 0 : r;
}

const getPositionImpl: GetPosition = (date, lat, lng) => SunCalc.getPosition(date, lat, lng) as RawPosition;
let detected: SunCalcConvention | null = null;

export function sunCalcConvention(): SunCalcConvention {
  if (!detected) detected = detectSunCalcConvention(getPositionImpl);
  return detected;
}

export function validateCoordinates(lat: number, lng: number): void {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw new RangeError(`latitude out of range: ${lat}`);
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) throw new RangeError(`longitude out of range: ${lng}`);
}

export function getSolarPosition(lat: number, lng: number, date: Date): SolarPosition {
  validateCoordinates(lat, lng);
  if (!Number.isFinite(date.getTime())) throw new RangeError('invalid timestamp');
  const { altitudeDegrees, azimuthDegrees } = normalizeRawPosition(getPositionImpl(date, lat, lng), sunCalcConvention());
  return {
    timestampIso: date.toISOString(),
    lat,
    lng,
    altitudeDegrees,
    azimuthDegrees,
    shadowBearingDegrees: normalizeDegrees(azimuthDegrees + 180),
    isDaylight: altitudeDegrees > 0,
  };
}

/** Memoised solar position by time bucket (the sun moves ≈0.25°/min). */
export class SolarCache {
  private readonly map = new Map<number, SolarPosition>();
  constructor(
    private readonly lat: number,
    private readonly lng: number,
    private readonly bucketSeconds: number,
  ) {}
  at(date: Date): SolarPosition {
    const bucket = Math.round(date.getTime() / 1000 / this.bucketSeconds);
    let v = this.map.get(bucket);
    if (!v) {
      v = getSolarPosition(this.lat, this.lng, new Date(bucket * this.bucketSeconds * 1000));
      if (this.map.size > 20000) this.map.clear();
      this.map.set(bucket, v);
    }
    return v;
  }
}

export interface SunTimes {
  sunriseIso: string | null;
  sunsetIso: string | null;
  solarNoonIso: string;
}

/**
 * Sunrise / sunset for the civil day (in Asia/Riyadh, UTC+3, no DST) containing `date`.
 * SunCalc 2 accepts a UTC offset in minutes to select the civil day.
 */
export function getSunTimes(lat: number, lng: number, date: Date): SunTimes {
  validateCoordinates(lat, lng);
  const t = (SunCalc.getTimes as (d: Date, la: number, ln: number, h?: number, off?: number) => Record<string, Date | null | boolean>)(
    date,
    lat,
    lng,
    0,
    180,
  );
  const iso = (v: unknown) => (v instanceof Date && Number.isFinite(v.getTime()) ? v.toISOString() : null);
  return { sunriseIso: iso(t.sunrise), sunsetIso: iso(t.sunset), solarNoonIso: iso(t.solarNoon) ?? date.toISOString() };
}

/** Format an instant in Makkah local time regardless of the device timezone. */
export function formatRiyadhTime(iso: string, locale = 'en-GB'): string {
  return new Intl.DateTimeFormat(locale, { timeZone: RIYADH_TIMEZONE, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
}
