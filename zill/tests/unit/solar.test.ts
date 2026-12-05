import { describe, expect, it } from 'vitest';
import * as SunCalc from 'suncalc';
import {
  detectSunCalcConvention,
  getSolarPosition,
  getSunTimes,
  normalizeDegrees,
  normalizeRawPosition,
  sunCalcConvention,
  formatRiyadhTime,
} from '@/engines/solar';
import { noaaSolarPosition } from '@/engines/solar/noaa';

const MAKKAH = { lat: 21.4225, lng: 39.8262 };
const angleDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

describe('SunCalc adapter', () => {
  it('detects the installed SunCalc 2.x convention (degrees, from north)', () => {
    expect(sunCalcConvention()).toBe('DEGREES_FROM_NORTH');
  });

  it('detects and normalises the SunCalc 1.x convention (radians, from south)', () => {
    // Emulate SunCalc ≤1.9 from the real library output.
    const v1 = (d: Date, lat: number, lng: number) => {
      const p = SunCalc.getPosition(d, lat, lng) as { altitude: number; azimuth: number };
      return { altitude: (p.altitude * Math.PI) / 180, azimuth: ((p.azimuth - 180) * Math.PI) / 180 };
    };
    expect(detectSunCalcConvention(v1)).toBe('RADIANS_FROM_SOUTH');
    const date = new Date('2026-03-20T05:00:00Z');
    const a = normalizeRawPosition(v1(date, MAKKAH.lat, MAKKAH.lng), 'RADIANS_FROM_SOUTH');
    const b = getSolarPosition(MAKKAH.lat, MAKKAH.lng, date);
    expect(a.altitudeDegrees).toBeCloseTo(b.altitudeDegrees, 9);
    expect(angleDiff(a.azimuthDegrees, b.azimuthDegrees)).toBeLessThan(1e-9);
  });

  it('converts radians to degrees and south-based to north-based', () => {
    expect(normalizeRawPosition({ altitude: Math.PI / 4, azimuth: 0 }, 'RADIANS_FROM_SOUTH')).toEqual({ altitudeDegrees: 45, azimuthDegrees: 180 });
    expect(normalizeRawPosition({ altitude: Math.PI / 6, azimuth: -Math.PI / 2 }, 'RADIANS_FROM_SOUTH').azimuthDegrees).toBeCloseTo(90, 9);
    expect(normalizeRawPosition({ altitude: 30, azimuth: 90 }, 'DEGREES_FROM_SOUTH').azimuthDegrees).toBe(270);
    expect(normalizeRawPosition({ altitude: 30, azimuth: 270 }, 'DEGREES_FROM_NORTH').azimuthDegrees).toBe(270);
    expect(normalizeDegrees(-90)).toBe(270);
    expect(normalizeDegrees(720)).toBe(0);
  });
});

describe('Solar Engine directions (Makkah)', () => {
  it('morning sun is in the east', () => {
    const p = getSolarPosition(MAKKAH.lat, MAKKAH.lng, new Date('2026-03-20T04:00:00Z')); // 07:00 local, equinox
    expect(p.isDaylight).toBe(true);
    expect(angleDiff(p.azimuthDegrees, 90)).toBeLessThan(15);
    expect(angleDiff(p.shadowBearingDegrees, 270)).toBeLessThan(15);
  });

  it('afternoon sun is in the west', () => {
    const p = getSolarPosition(MAKKAH.lat, MAKKAH.lng, new Date('2026-03-20T14:00:00Z')); // 17:00 local
    expect(angleDiff(p.azimuthDegrees, 270)).toBeLessThan(15); // ~262° at 17:00 on the equinox
    expect(angleDiff(p.shadowBearingDegrees, 90)).toBeLessThan(15);
  });

  it('winter solar noon: sun due south at ~45°, shadow points north', () => {
    const noon = new Date(getSunTimes(MAKKAH.lat, MAKKAH.lng, new Date('2026-12-21T09:00:00Z')).solarNoonIso);
    const p = getSolarPosition(MAKKAH.lat, MAKKAH.lng, noon);
    expect(angleDiff(p.azimuthDegrees, 180)).toBeLessThan(1);
    expect(p.altitudeDegrees).toBeGreaterThan(44);
    expect(p.altitudeDegrees).toBeLessThan(46);
    expect(angleDiff(p.shadowBearingDegrees, 0)).toBeLessThan(1);
  });

  it('June solar noon: Makkah is south of the subsolar point, so the sun is NORTH of zenith', () => {
    const noon = new Date(getSunTimes(MAKKAH.lat, MAKKAH.lng, new Date('2026-06-21T09:00:00Z')).solarNoonIso);
    const p = getSolarPosition(MAKKAH.lat, MAKKAH.lng, noon);
    expect(p.altitudeDegrees).toBeGreaterThan(87);
    expect(angleDiff(p.azimuthDegrees, 0)).toBeLessThan(5);
    expect(angleDiff(p.shadowBearingDegrees, 180)).toBeLessThan(5);
  });

  it('shadow bearing is always azimuth + 180°', () => {
    for (let h = 0; h < 24; h++) {
      const p = getSolarPosition(MAKKAH.lat, MAKKAH.lng, new Date(Date.UTC(2026, 9, 1, h)));
      expect(angleDiff(p.shadowBearingDegrees, p.azimuthDegrees + 180)).toBeLessThan(1e-9);
    }
  });

  it('reports night correctly', () => {
    const p = getSolarPosition(MAKKAH.lat, MAKKAH.lng, new Date('2026-12-05T20:00:00Z')); // 23:00 local
    expect(p.isDaylight).toBe(false);
    expect(p.altitudeDegrees).toBeLessThan(0);
  });

  it('sunrise in Makkah on 5 Dec is between 06:30 and 07:00 local time', () => {
    const t = getSunTimes(MAKKAH.lat, MAKKAH.lng, new Date('2026-12-05T12:00:00Z'));
    expect(t.sunriseIso).not.toBeNull();
    const local = formatRiyadhTime(t.sunriseIso as string);
    expect(local >= '06:30' && local <= '07:00').toBe(true);
  });

  it('rejects invalid input', () => {
    expect(() => getSolarPosition(95, 0, new Date())).toThrow(RangeError);
    expect(() => getSolarPosition(0, 0, new Date('nope'))).toThrow(RangeError);
  });
});

describe('device timezone independence', () => {
  it('runs under a non-Riyadh device timezone in this test suite', () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).not.toBe('Asia/Riyadh');
  });

  it('gives identical results for the same instant expressed in different offsets', () => {
    const a = getSolarPosition(MAKKAH.lat, MAKKAH.lng, new Date('2026-12-05T12:00:00+03:00'));
    const b = getSolarPosition(MAKKAH.lat, MAKKAH.lng, new Date('2026-12-05T09:00:00Z'));
    const c = getSolarPosition(MAKKAH.lat, MAKKAH.lng, new Date('2026-12-05T01:00:00-08:00'));
    expect(a).toEqual(b);
    expect(b).toEqual(c);
    expect(formatRiyadhTime(b.timestampIso)).toBe('12:00');
  });
});

describe('cross-validation against an independent NOAA implementation', () => {
  it('agrees within 0.3° altitude / 0.5° azimuth over a year of samples', () => {
    let n = 0;
    for (let day = 0; day < 365; day += 7) {
      for (let h = 3; h <= 15; h += 0.5) {
        const d = new Date(Date.UTC(2026, 0, 1) + day * 86400000 + h * 3600000);
        const z = getSolarPosition(MAKKAH.lat, MAKKAH.lng, d);
        const r = noaaSolarPosition(d, MAKKAH.lat, MAKKAH.lng);
        if (r.elevationDegrees < 5) continue;
        expect(Math.abs(z.altitudeDegrees - r.apparentElevationDegrees)).toBeLessThan(0.3);
        if (r.elevationDegrees < 85) expect(angleDiff(z.azimuthDegrees, r.azimuthDegrees)).toBeLessThan(0.5);
        n++;
      }
    }
    expect(n).toBeGreaterThan(800);
  });
});
