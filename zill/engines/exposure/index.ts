/**
 * ZILL Exposure Engine.
 *
 * Walks a route in order, places an evaluation sample every few metres, computes
 * the EXPECTED TIME the walker reaches each sample (departure + distance/speed,
 * with step/slope speed factors), takes the sun position AT THAT TIME and
 * classifies the sample with the Shadow Engine's exact ray cast. Shadows are
 * therefore re-evaluated along the whole trip, not frozen at departure.
 *
 * Invariant (tested): shaded + directSun + unknown + night seconds == walking time.
 */
import type {
  DataQualityClass,
  ExposureMetrics,
  ExposureReason,
  ExposureSegment,
  ExposureState,
  LngLat,
  ServicePoint,
  WeatherSnapshot,
} from '@/types/domain';
import type { XY } from '@/lib/projections/local';
import { SolarCache } from '@/engines/solar';
import { classifyPoint, sunVector, type PointClassification } from '@/engines/shadows';
import type { ObstacleIndex } from '@/engines/shadows/obstacles';
import { edgeSpeed, traversalLine, type PreparedEdge, type RoutingGraph, type Traversal } from '@/engines/routing/graph';
import { analyzeContinuousExposure } from './continuous';
import { EXPOSURE } from '@/lib/constants/engine';

export interface ExposureContext {
  graph: RoutingGraph;
  index: ObstacleIndex;
  solar: SolarCache;
  departure: Date;
  walkingSpeedMetersPerSecond: number;
  weather?: WeatherSnapshot | null;
}

export interface RestStopPlan {
  /** Rest happens after this many traversals (i.e. at the end node of traversal index-1). */
  afterTraversalCount: number;
  service: ServicePoint;
  dwellSeconds: number;
}

export interface EvaluatedSample {
  state: ExposureState;
  reason: ExposureReason;
  quality: DataQualityClass;
  /** Route distance at sample start / its length. */
  startDistance: number;
  length: number;
  startOffsetSeconds: number;
  durationSeconds: number;
  /** Local geometry of the sample interval. */
  from: XY;
  to: XY;
  isDwell: boolean;
}

export interface RouteEvaluation {
  metrics: ExposureMetrics;
  segments: ExposureSegment[];
  samples: EvaluatedSample[];
  geometry: LngLat[];
}

const ZERO_EVIDENCE = (): Record<DataQualityClass, number> => ({ MEASURED: 0, SOURCE_REPORTED: 0, ESTIMATED: 0, SIMULATED: 0, UNKNOWN: 0 });

/** Classification of a point on a given edge, honouring covered paths. */
export function classifyOnEdge(edge: PreparedEdge, xy: XY, at: Date, ctx: Pick<ExposureContext, 'index' | 'solar'>): PointClassification {
  const sun = ctx.solar.at(at);
  if (!(sun.altitudeDegrees > 0)) return { state: 'NO_DIRECT_SUN_AT_NIGHT', reason: 'NIGHT', quality: ctx.index.openSkyQuality, shadingObstacleId: null };
  if (edge.edge.coveredStatus === 'COVERED') return { state: 'SHADED', reason: 'COVERED_PATH', quality: edge.edge.dataQuality, shadingObstacleId: null };
  return classifyPoint(xy, sunVector(sun, ctx.index), ctx.index);
}

function irradianceAt(weather: WeatherSnapshot | null | undefined, at: Date): number | null {
  if (!weather?.available || weather.hourlyDirectRadiation.length === 0) return null;
  // Open-Meteo hourly radiation is the mean of the PRECEDING hour: use the hour ending at/after `at`.
  const t = at.getTime();
  let best: { timeIso: string; wm2: number } | null = null;
  for (const h of weather.hourlyDirectRadiation) {
    const ht = Date.parse(h.timeIso);
    if (ht >= t && (!best || ht < Date.parse(best.timeIso))) best = h;
  }
  return best ? best.wm2 : null;
}

export function evaluateRoute(traversals: Traversal[], ctx: ExposureContext, rest?: RestStopPlan | null): RouteEvaluation {
  const samples: EvaluatedSample[] = [];
  const geometryLocal: XY[] = [];
  let elapsed = 0;
  let distance = 0;
  const t0 = ctx.departure.getTime();

  const addDwell = () => {
    if (!rest || rest.dwellSeconds <= 0) return;
    const xy = geometryLocal[geometryLocal.length - 1] ?? ctx.graph.projection.toLocal([rest.service.lng, rest.service.lat]);
    const mid = new Date(t0 + (elapsed + rest.dwellSeconds / 2) * 1000);
    const sun = ctx.solar.at(mid);
    let c: PointClassification;
    if (!(sun.altitudeDegrees > 0)) c = { state: 'NO_DIRECT_SUN_AT_NIGHT', reason: 'NIGHT', quality: ctx.index.openSkyQuality, shadingObstacleId: null };
    else if (rest.service.covered === true) c = { state: 'SHADED', reason: 'REST_STOP', quality: rest.service.quality, shadingObstacleId: null };
    else c = classifyPoint(xy, sunVector(sun, ctx.index), ctx.index);
    samples.push({
      state: c.state,
      reason: c.reason,
      quality: c.quality,
      startDistance: distance,
      length: 0,
      startOffsetSeconds: elapsed,
      durationSeconds: rest.dwellSeconds,
      from: xy,
      to: xy,
      isDwell: true,
    });
    elapsed += rest.dwellSeconds;
  };

  traversals.forEach((t, ti) => {
    if (rest && rest.afterTraversalCount === ti) addDwell();
    const e = ctx.graph.getEdge(t.edgeId);
    const line = traversalLine(e, t.reversed);
    if (geometryLocal.length === 0) geometryLocal.push(...line);
    else geometryLocal.push(...line.slice(1));
    const v = edgeSpeed(e, t.reversed, ctx.walkingSpeedMetersPerSecond);
    const n = e.samples.length;
    const dt = e.sampleLength / v;
    for (let k = 0; k < n; k++) {
      const s = e.samples[t.reversed ? n - 1 - k : k] as { along: number; xy: XY };
      const mid = new Date(t0 + (elapsed + dt / 2) * 1000);
      const c = classifyOnEdge(e, s.xy, mid, ctx);
      samples.push({
        state: c.state,
        reason: c.reason,
        quality: c.quality,
        startDistance: distance,
        length: e.sampleLength,
        startOffsetSeconds: elapsed,
        durationSeconds: dt,
        from: s.xy,
        to: s.xy,
        isDwell: false,
      });
      elapsed += dt;
      distance += e.sampleLength;
    }
  });
  if (rest && rest.afterTraversalCount >= traversals.length) addDwell();

  // ---- Aggregate ----------------------------------------------------------
  const byState = { SHADED: [0, 0], DIRECT_SUN: [0, 0], UNKNOWN: [0, 0], NO_DIRECT_SUN_AT_NIGHT: [0, 0] } as Record<ExposureState, [number, number]>;
  const evidence = ZERO_EVIDENCE();
  let walking = 0;
  let dwell = 0;
  let kj: number | null = ctx.weather?.available ? 0 : null;
  for (const s of samples) {
    if (s.isDwell) {
      dwell += s.durationSeconds;
      continue;
    }
    walking += s.durationSeconds;
    const acc = byState[s.state];
    acc[0] += s.durationSeconds;
    acc[1] += s.length;
    if (s.state === 'SHADED') evidence[s.quality] += s.durationSeconds;
    if (s.state === 'DIRECT_SUN' && kj !== null) {
      const irr = irradianceAt(ctx.weather, new Date(t0 + (s.startOffsetSeconds + s.durationSeconds / 2) * 1000));
      if (irr === null) kj = null;
      else kj += (irr * s.durationSeconds) / 1000;
    }
  }
  const cont = analyzeContinuousExposure(samples);
  const shaded = byState.SHADED[0];
  const sun = byState.DIRECT_SUN[0];
  const unknown = byState.UNKNOWN[0];
  const night = byState.NO_DIRECT_SUN_AT_NIGHT[0];
  const evaluated = shaded + sun;
  const metrics: ExposureMetrics = {
    departureIso: ctx.departure.toISOString(),
    arrivalIso: new Date(t0 + elapsed * 1000).toISOString(),
    totalDistanceMeters: distance,
    totalWalkingTimeSeconds: walking,
    restDwellSeconds: dwell,
    shadedDistanceMeters: byState.SHADED[1],
    shadedSeconds: shaded,
    directSunDistanceMeters: byState.DIRECT_SUN[1],
    directSunSeconds: sun,
    unknownDistanceMeters: byState.UNKNOWN[1],
    unknownSeconds: unknown,
    nightSeconds: night,
    directSunSecondsRange: [sun, sun + unknown],
    longestContinuousSunSeconds: cont.longestSeconds,
    longestContinuousSunSecondsLowerBound: cont.longestLowerBoundSeconds,
    shadedShareOfEvaluatedRatio: evaluated > 0 ? shaded / evaluated : null,
    dataCoverageRatio: walking > 0 ? (walking - unknown) / walking : 1,
    shadeEvidenceSeconds: evidence,
    estimatedSolarExposureKJPerSquareMeter: kj === null ? null : Math.round(kj * 10) / 10,
  };

  return { metrics, segments: buildSegments(samples, geometryLocal, ctx), samples, geometry: geometryLocal.map((p) => roundLL(ctx.graph.projection.toLngLat(p))) };
}

function roundLL(c: LngLat): LngLat {
  return [Math.round(c[0] * 1e7) / 1e7, Math.round(c[1] * 1e7) / 1e7];
}

/** Merge consecutive samples with the same (state, reason, quality) into display segments. */
function buildSegments(samples: EvaluatedSample[], line: XY[], ctx: ExposureContext): ExposureSegment[] {
  const segs: ExposureSegment[] = [];
  const cum: number[] = [0];
  for (let i = 1; i < line.length; i++) cum.push((cum[i - 1] as number) + Math.hypot((line[i] as XY)[0] - (line[i - 1] as XY)[0], (line[i] as XY)[1] - (line[i - 1] as XY)[1]));
  const total = cum[cum.length - 1] ?? 0;
  const walked = samples.reduce((s, x) => s + x.length, 0);
  const scale = walked > 0 ? total / walked : 1;
  const pointAt = (d: number): XY => {
    let i = 1;
    while (i < cum.length - 1 && (cum[i] as number) < d) i++;
    const a = line[i - 1] as XY;
    const b = (line[i] ?? a) as XY;
    const l = (cum[i] as number) - (cum[i - 1] as number);
    const t = l === 0 ? 0 : (d - (cum[i - 1] as number)) / l;
    return [a[0] + (b[0] - a[0]) * Math.max(0, Math.min(1, t)), a[1] + (b[1] - a[1]) * Math.max(0, Math.min(1, t))];
  };
  const slice = (d0: number, d1: number): LngLat[] => {
    const pts: XY[] = [pointAt(d0)];
    for (let i = 0; i < cum.length; i++) if ((cum[i] as number) > d0 && (cum[i] as number) < d1) pts.push(line[i] as XY);
    pts.push(pointAt(d1));
    return pts.map((p) => roundLL(ctx.graph.projection.toLngLat(p)));
  };
  for (const s of samples) {
    const last = segs[segs.length - 1];
    if (last && last.state === s.state && last.reason === s.reason && last.quality === s.quality) {
      last.durationSeconds += s.durationSeconds;
      last.distanceMeters += s.length;
    } else {
      segs.push({
        state: s.state,
        reason: s.reason,
        quality: s.quality,
        startOffsetSeconds: s.startOffsetSeconds,
        durationSeconds: s.durationSeconds,
        startDistanceMeters: s.startDistance,
        distanceMeters: s.length,
        geometry: [],
      });
    }
  }
  for (const seg of segs) {
    const d0 = seg.startDistanceMeters * scale;
    const d1 = (seg.startDistanceMeters + seg.distanceMeters) * scale;
    seg.geometry = d1 > d0 ? slice(d0, d1) : slice(d0, d0);
  }
  return segs;
}

/**
 * Fast, approximate exposure of one edge for the candidate search: sun position
 * fixed at the edge entry time (sun moves ≈0.25°/min; a typical edge takes < 2 min).
 */
export function approximateEdgeExposure(
  e: PreparedEdge,
  reversed: boolean,
  entry: Date,
  speed: number,
  ctx: Pick<ExposureContext, 'index' | 'solar'>,
  stride = 2,
): { durationSeconds: number; sunSeconds: number; unknownSeconds: number } {
  const v = edgeSpeed(e, reversed, speed);
  const duration = e.lengthMeters / v;
  const sun = ctx.solar.at(new Date(entry.getTime() + (duration / 2) * 1000));
  if (!(sun.altitudeDegrees > 0)) return { durationSeconds: duration, sunSeconds: 0, unknownSeconds: 0 };
  if (e.edge.coveredStatus === 'COVERED') return { durationSeconds: duration, sunSeconds: 0, unknownSeconds: 0 };
  const sv = sunVector(sun, ctx.index);
  let sunN = 0;
  let unkN = 0;
  let n = 0;
  for (let k = 0; k < e.samples.length; k += stride) {
    const c = classifyPoint((e.samples[k] as { xy: XY }).xy, sv, ctx.index);
    n++;
    if (c.state === 'DIRECT_SUN') sunN++;
    else if (c.state === 'UNKNOWN') unkN++;
  }
  return { durationSeconds: duration, sunSeconds: (duration * sunN) / n, unknownSeconds: (duration * unkN) / n };
}

export { EXPOSURE };
