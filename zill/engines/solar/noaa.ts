/**
 * Independent solar-position implementation (NOAA General Solar Position
 * spreadsheet algorithm). Used only to cross-validate the SunCalc adapter in
 * tests and in the /api/health self-check — the engine itself uses SunCalc.
 */
const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export interface NoaaPosition {
  /** Geometric elevation (no refraction), degrees. */
  elevationDegrees: number;
  /** Elevation including NOAA's atmospheric refraction approximation, degrees. */
  apparentElevationDegrees: number;
  /** Clockwise from true north, degrees. */
  azimuthDegrees: number;
}

export function noaaSolarPosition(date: Date, lat: number, lng: number): NoaaPosition {
  const jd = date.getTime() / 86400000 + 2440587.5;
  const jc = (jd - 2451545) / 36525;
  const L = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360;
  const M = 357.52911 + jc * (35999.05029 - 0.0001537 * jc);
  const e = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc);
  const C =
    Math.sin(rad(M)) * (1.914602 - jc * (0.004817 + 0.000014 * jc)) +
    Math.sin(rad(2 * M)) * (0.019993 - 0.000101 * jc) +
    Math.sin(rad(3 * M)) * 0.000289;
  const trueLong = L + C;
  const appLong = trueLong - 0.00569 - 0.00478 * Math.sin(rad(125.04 - 1934.136 * jc));
  const meanObliq = 23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60;
  const obliq = meanObliq + 0.00256 * Math.cos(rad(125.04 - 1934.136 * jc));
  const decl = deg(Math.asin(Math.sin(rad(obliq)) * Math.sin(rad(appLong))));
  const y = Math.tan(rad(obliq / 2)) ** 2;
  const eqTime =
    4 *
    deg(
      y * Math.sin(2 * rad(L)) -
        2 * e * Math.sin(rad(M)) +
        4 * e * y * Math.sin(rad(M)) * Math.cos(2 * rad(L)) -
        0.5 * y * y * Math.sin(4 * rad(L)) -
        1.25 * e * e * Math.sin(2 * rad(M)),
    );
  const minutesUtc = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60 + date.getUTCMilliseconds() / 60000;
  const tst = (((minutesUtc + eqTime + 4 * lng) % 1440) + 1440) % 1440;
  const ha = tst / 4 < 0 ? tst / 4 + 180 : tst / 4 - 180;
  const cosZ = Math.sin(rad(lat)) * Math.sin(rad(decl)) + Math.cos(rad(lat)) * Math.cos(rad(decl)) * Math.cos(rad(ha));
  const zenith = deg(Math.acos(Math.max(-1, Math.min(1, cosZ))));
  const elevation = 90 - zenith;
  const azNum = Math.sin(rad(lat)) * Math.cos(rad(zenith)) - Math.sin(rad(decl));
  const azDen = Math.cos(rad(lat)) * Math.sin(rad(zenith));
  const azAcos = deg(Math.acos(Math.max(-1, Math.min(1, azNum / azDen))));
  const azimuth = ha > 0 ? (azAcos + 180) % 360 : (540 - azAcos) % 360;

  let refraction = 0;
  if (elevation <= 85) {
    const te = Math.tan(rad(elevation));
    if (elevation > 5) refraction = 58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5;
    else if (elevation > -0.575)
      refraction = 1735 + elevation * (-518.2 + elevation * (103.4 + elevation * (-12.79 + elevation * 0.711)));
    else refraction = -20.772 / te;
    refraction /= 3600;
  }
  return { elevationDegrees: elevation, apparentElevationDegrees: elevation + refraction, azimuthDegrees: azimuth };
}
