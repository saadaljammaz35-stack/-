/**
 * ZILL Adaptive Engine.
 *
 * 1. Safety Engine builds the edge policy (closures, access constraints) FIRST.
 * 2. Candidate generation over the allowed graph:
 *      - fastest (A* on walking time), shortest (Dijkstra on distance),
 *      - Yen's K-shortest loopless paths on walking time,
 *      - time-dependent shade-aware searches for several sun-penalty multipliers,
 *      - optional routes through a rest/water point (with a dwell stop).
 * 3. Every candidate is evaluated EXACTLY by the Exposure Engine (sun position at
 *    the expected arrival time of each sample).
 * 4. Candidates are re-validated by the Safety Engine, scored, de-duplicated and
 *    ranked. The recommendation is the best candidate in a FINITE candidate set —
 *    not a proven global optimum.
 *
 * Score (seconds):  T_walk + w1·T_sun + w2·T_longestContinuousSun + w3·T_unknown + penalties
 */
import type {
  LngLat,
  Route,
  RouteMode,
  RouteRestriction,
  RouteRole,
  RouteStep,
  ScoreWeights,
  ServicePoint,
  UserPreferences,
  WeatherSnapshot,
} from '@/types/domain';
import type { XY } from '@/lib/projections/local';
import { SolarCache } from '@/engines/solar';
import { buildEdgePolicy, validateRoute, type AccessNeeds, type EdgePolicy } from '@/engines/safety';
import { approximateEdgeExposure, evaluateRoute, type RestStopPlan, type RouteEvaluation } from '@/engines/exposure';
import {
  DESTINATION_NODE,
  ORIGIN_NODE,
  edgeSpeed,
  snapToGraph,
  traversalLine,
  withVirtualPoints,
  type PreparedEdge,
  type RoutingGraph,
  type SnapResult,
  type Traversal,
} from '@/engines/routing/graph';
import { shortestPath, timeDependentSearch, yenKShortest, type Path } from '@/engines/routing/search';
import { planarBearing } from '@/lib/geo/planar';
import { EXPOSURE, ROUTING, SCORE_WEIGHTS } from '@/lib/constants/engine';
import type { PreparedDataset } from './prepared';

export interface PlanRequest {
  prepared: PreparedDataset;
  origin: LngLat;
  destination: LngLat;
  departure: Date;
  preferences: UserPreferences;
  restrictions: RouteRestriction[];
  services?: ServicePoint[];
  weather?: WeatherSnapshot | null;
}

export type PlanStatus = 'OK' | 'NO_ROUTE' | 'ORIGIN_TOO_FAR' | 'DESTINATION_TOO_FAR' | 'SAME_POINT';

export interface Explanation {
  code: string;
  values: Record<string, number | string>;
}

export interface PlanResult {
  status: PlanStatus;
  routes: Route[];
  recommendedRouteId: string | null;
  fastestRouteId: string | null;
  explanation: Explanation[];
  constraintsApplied: {
    excludedEdgeIds: string[];
    closedByRestrictionEdgeIds: string[];
    accessNeeds: AccessNeeds;
    maxTimeIncreasePct: number;
    activeRestrictionCount: number;
    mode: RouteMode;
    weights: ScoreWeights;
  };
  snap: { origin: { distanceMeters: number; edgeId: string } | null; destination: { distanceMeters: number; edgeId: string } | null };
  candidatesGenerated: number;
  candidatesEvaluated: number;
  calculationTimeMs: number;
  warnings: string[];
}

export function weightsFor(mode: RouteMode, override?: ScoreWeights): ScoreWeights {
  if (override) return override;
  if (mode === 'shade') return { ...SCORE_WEIGHTS.shade };
  if (mode === 'adaptive') return { ...SCORE_WEIGHTS.adaptive };
  return { directSun: 0, longestContinuousSun: 0, unknownExposure: 0 };
}

function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

interface Candidate {
  generator: string;
  traversals: Traversal[];
  graph: RoutingGraph;
  rest: (RestStopPlan & { service: ServicePoint }) | null;
}

interface Evaluated extends Candidate {
  evaluation: RouteEvaluation;
  parentSignature: string;
  parentEdgeIds: string[];
}

/** Signature on dataset (parent) edges, merging consecutive pieces of the same edge. */
function parentSequence(graph: RoutingGraph, trs: Traversal[]): string[] {
  const out: string[] = [];
  for (const t of trs) {
    const p = graph.getEdge(t.edgeId).parentEdgeId;
    if (out[out.length - 1] !== p) out.push(p);
  }
  return out;
}

function buildSteps(graph: RoutingGraph, trs: Traversal[], speed: number, restAfter: number | null): RouteStep[] {
  const steps: RouteStep[] = [];
  let prevEndBearing: number | null = null;
  trs.forEach((t, i) => {
    if (restAfter !== null && i === restAfter) steps.push({ name: null, nameAr: null, distanceMeters: 0, durationSeconds: 0, bearingDegrees: prevEndBearing ?? 0, turn: 'rest', isSteps: false, covered: false });
    const e = graph.getEdge(t.edgeId);
    const line = traversalLine(e, t.reversed);
    const startBearing = planarBearing(line[0] as XY, line[Math.min(1, line.length - 1)] as XY);
    const endBearing = planarBearing(line[Math.max(0, line.length - 2)] as XY, line[line.length - 1] as XY);
    const name = e.edge.name ?? null;
    const nameAr = e.edge.nameAr ?? null;
    const dur = e.lengthMeters / edgeSpeed(e, t.reversed, speed);
    const last = steps[steps.length - 1];
    const covered = e.edge.coveredStatus === 'COVERED';
    let turn: RouteStep['turn'] = 'straight';
    if (prevEndBearing === null) turn = 'start';
    else {
      const d = ((startBearing - prevEndBearing + 540) % 360) - 180;
      const a = Math.abs(d);
      if (a < 20) turn = 'straight';
      else if (a < 50) turn = d > 0 ? 'slight_right' : 'slight_left';
      else if (a < 135) turn = d > 0 ? 'right' : 'left';
      else if (a < 170) turn = d > 0 ? 'sharp_right' : 'sharp_left';
      else turn = 'u_turn';
    }
    if (last && last.turn !== 'rest' && (turn === 'straight' || e.lengthMeters < 3) && last.name === name && last.isSteps === e.edge.isSteps && last.covered === covered) {
      last.distanceMeters += e.lengthMeters;
      last.durationSeconds += dur;
    } else {
      steps.push({ name, nameAr, distanceMeters: e.lengthMeters, durationSeconds: dur, bearingDegrees: startBearing, turn, isSteps: e.edge.isSteps, covered });
    }
    prevEndBearing = endBearing;
  });
  steps.push({ name: null, nameAr: null, distanceMeters: 0, durationSeconds: 0, bearingDegrees: prevEndBearing ?? 0, turn: 'arrive', isSteps: false, covered: false });
  return steps;
}

export function scoreOf(m: RouteEvaluation['metrics'], w: ScoreWeights, penalties: number) {
  const sunTerm = w.directSun * m.directSunSeconds;
  const continuousTerm = w.longestContinuousSun * m.longestContinuousSunSeconds;
  const unknownTerm = w.unknownExposure * m.unknownSeconds;
  return {
    score: m.totalWalkingTimeSeconds + sunTerm + continuousTerm + unknownTerm + penalties,
    breakdown: { walkingSeconds: m.totalWalkingTimeSeconds, sunTerm, continuousTerm, unknownTerm, penalties },
  };
}

export function planRoutes(req: PlanRequest): PlanResult {
  const t0 = performance.now();
  const { prepared, preferences } = req;
  const ds = prepared.dataset;
  const speed = preferences.walkingSpeedMetersPerSecond;
  const needs: AccessNeeds = { wheelchair: preferences.wheelchair, avoidSteps: preferences.avoidSteps, avoidSteepSlopes: preferences.avoidSteepSlopes };
  const policy: EdgePolicy = buildEdgePolicy(ds.edges, req.restrictions, req.departure, needs);
  const mode = preferences.routeMode;
  const weights = weightsFor(mode === 'fastest' || mode === 'shortest' ? 'adaptive' : mode, preferences.weights);
  const base: Omit<PlanResult, 'status' | 'calculationTimeMs'> = {
    routes: [],
    recommendedRouteId: null,
    fastestRouteId: null,
    explanation: [],
    constraintsApplied: {
      excludedEdgeIds: policy.excludedEdgeIds,
      closedByRestrictionEdgeIds: policy.activeRestrictions.filter((r) => r.status === 'CLOSED').flatMap((r) => r.edgeIds),
      accessNeeds: needs,
      maxTimeIncreasePct: preferences.maxTimeIncreasePct,
      activeRestrictionCount: policy.activeRestrictions.length,
      mode,
      weights,
    },
    snap: { origin: null, destination: null },
    candidatesGenerated: 0,
    candidatesEvaluated: 0,
    warnings: [],
  };
  const done = (status: PlanStatus, extra: Partial<PlanResult> = {}): PlanResult => ({ ...base, ...extra, status, calculationTimeMs: Math.round((performance.now() - t0) * 10) / 10 });

  const proj = prepared.graph.projection;
  const oXY = proj.toLocal(req.origin);
  const dXY = proj.toLocal(req.destination);
  const oSnap = snapToGraph(prepared.graph, oXY, ROUTING.maxSnapDistanceMeters, policy.isAllowed);
  const dSnap = snapToGraph(prepared.graph, dXY, ROUTING.maxSnapDistanceMeters, policy.isAllowed);
  base.snap = {
    origin: oSnap ? { distanceMeters: oSnap.distanceMeters, edgeId: oSnap.edgeId } : null,
    destination: dSnap ? { distanceMeters: dSnap.distanceMeters, edgeId: dSnap.edgeId } : null,
  };
  if (!oSnap) return done('ORIGIN_TOO_FAR');
  if (!dSnap) return done('DESTINATION_TOO_FAR');
  if (oSnap.edgeId === dSnap.edgeId && Math.abs(oSnap.along - dSnap.along) < 1) return done('SAME_POINT');

  const graph = withVirtualPoints(prepared.graph, [
    { id: ORIGIN_NODE, snap: oSnap },
    { id: DESTINATION_NODE, snap: dSnap },
  ]);
  const allowed = (e: PreparedEdge) => policy.isAllowed(e.parentEdgeId);
  const timeCost = (e: PreparedEdge, rev: boolean) => (allowed(e) ? e.lengthMeters / edgeSpeed(e, rev, speed) : null);
  const distCost = (e: PreparedEdge) => (allowed(e) ? e.lengthMeters : null);
  const vmax = speed * 1.2; // Tobler downhill maximum factor ≈ 1.19 → admissible heuristic
  const hTime = (target: string, g: RoutingGraph) => (n: string) => {
    const a = g.nodeXY(n);
    const b = g.nodeXY(target);
    return Math.hypot(a[0] - b[0], a[1] - b[1]) / vmax;
  };

  const solar = new SolarCache(ds.metadata.origin[1], ds.metadata.origin[0], EXPOSURE.solarCacheBucketSeconds);
  const ctxBase = { index: prepared.index, solar };
  const candidates: Candidate[] = [];

  const fastest = shortestPath(graph, ORIGIN_NODE, DESTINATION_NODE, { edgeCost: timeCost, heuristic: hTime(DESTINATION_NODE, graph) });
  if (!fastest) return done('NO_ROUTE');
  candidates.push({ generator: 'astar-time', traversals: fastest.traversals, graph, rest: null });
  const shortest = shortestPath(graph, ORIGIN_NODE, DESTINATION_NODE, { edgeCost: distCost });
  if (shortest) candidates.push({ generator: 'dijkstra-distance', traversals: shortest.traversals, graph, rest: null });
  for (const p of yenKShortest(graph, ORIGIN_NODE, DESTINATION_NODE, ROUTING.yenK, { edgeCost: timeCost }).slice(1))
    candidates.push({ generator: 'yen-k-time', traversals: p.traversals, graph, rest: null });

  // Time-dependent shade-aware candidates (shared exposure memo across multipliers).
  const memo = new Map<string, { durationSeconds: number; sunSeconds: number; unknownSeconds: number }>();
  const edgeExposure = (e: PreparedEdge, rev: boolean, entryOffset: number) => {
    const bucket = Math.round(entryOffset / ROUTING.edgeExposureBucketSeconds);
    const k = `${e.id}|${rev ? 1 : 0}|${bucket}`;
    let v = memo.get(k);
    if (!v) {
      v = approximateEdgeExposure(e, rev, new Date(req.departure.getTime() + bucket * ROUTING.edgeExposureBucketSeconds * 1000), speed, ctxBase);
      memo.set(k, v);
    }
    return v;
  };
  const shadeSearch = (g: RoutingGraph, from: string, to: string, lambda: number, quadratic = 0, startOffset = 0): Path | null =>
    timeDependentSearch(g, from, to, {
      heuristic: hTime(to, g),
      edge: (e, rev, off) => {
        if (!allowed(e)) return null;
        const x = edgeExposure(e, rev, startOffset + off);
        return { cost: x.durationSeconds + lambda * x.sunSeconds + (lambda / 2) * x.unknownSeconds + (quadratic * x.sunSeconds * x.sunSeconds) / 60, durationSeconds: x.durationSeconds };
      },
    });
  for (const lambda of ROUTING.shadeLambdas) {
    const p = shadeSearch(graph, ORIGIN_NODE, DESTINATION_NODE, lambda);
    if (p) candidates.push({ generator: `td-shade-λ${lambda}`, traversals: p.traversals, graph, rest: null });
  }
  const pq = shadeSearch(graph, ORIGIN_NODE, DESTINATION_NODE, 2, 1);
  if (pq) candidates.push({ generator: 'td-shade-streak', traversals: pq.traversals, graph, rest: null });

  // Rest-stop candidates.
  if (preferences.includeRestStop) {
    const services = (req.services ?? ds.services).filter((s) => (s.type === 'rest' || s.type === 'water' || s.type === 'shade') && s.availability !== 'UNAVAILABLE');
    const straight = Math.hypot(dXY[0] - oXY[0], dXY[1] - oXY[1]);
    const ranked = services
      .map((s) => {
        const xy = proj.toLocal([s.lng, s.lat]);
        return { s, xy, detour: Math.hypot(xy[0] - oXY[0], xy[1] - oXY[1]) + Math.hypot(dXY[0] - xy[0], dXY[1] - xy[1]) };
      })
      .filter((x) => x.detour <= Math.max(straight * (1.3 + preferences.maxTimeIncreasePct / 100), straight + 120))
      .sort((a, b) => a.detour - b.detour || a.s.id.localeCompare(b.s.id))
      .slice(0, ROUTING.maxRestCandidates);
    const dwell = Math.max(0, preferences.restDwellMinutes) * 60;
    for (const r of ranked) {
      const rSnap: SnapResult | null = snapToGraph(prepared.graph, r.xy, 60, policy.isAllowed);
      if (!rSnap) continue;
      const REST = '@rest';
      const g3 = withVirtualPoints(prepared.graph, [
        { id: ORIGIN_NODE, snap: oSnap },
        { id: DESTINATION_NODE, snap: dSnap },
        { id: REST, snap: rSnap },
      ]);
      const leg1 = shortestPath(g3, ORIGIN_NODE, REST, { edgeCost: timeCost, heuristic: hTime(REST, g3) });
      if (!leg1) continue;
      const leg1Duration = leg1.traversals.reduce((s, t) => {
        const e = g3.getEdge(t.edgeId);
        return s + e.lengthMeters / edgeSpeed(e, t.reversed, speed);
      }, 0);
      const leg2a = shortestPath(g3, REST, DESTINATION_NODE, { edgeCost: timeCost, heuristic: hTime(DESTINATION_NODE, g3) });
      const leg2b = shadeSearch(g3, REST, DESTINATION_NODE, 2, 0, leg1Duration + dwell);
      for (const [tag, leg2] of [
        ['fast', leg2a],
        ['shade', leg2b],
      ] as const) {
        if (!leg2) continue;
        candidates.push({
          generator: `rest-${tag}:${r.s.id}`,
          traversals: [...leg1.traversals, ...leg2.traversals],
          graph: g3,
          rest: { afterTraversalCount: leg1.traversals.length, service: r.s, dwellSeconds: dwell },
        });
      }
    }
  }
  base.candidatesGenerated = candidates.length;

  // ---- Exact evaluation ------------------------------------------------------
  const evaluated: Evaluated[] = [];
  const seen = new Map<string, Evaluated>();
  for (const c of candidates) {
    const seq = parentSequence(c.graph, c.traversals);
    const sig = seq.join('>') + (c.rest ? `@${c.rest.service.id}` : '');
    const prior = seen.get(sig);
    if (prior) {
      prior.generator += `,${c.generator}`;
      continue;
    }
    const evaluation = evaluateRoute(c.traversals, { graph: c.graph, index: prepared.index, solar, departure: req.departure, walkingSpeedMetersPerSecond: speed, weather: req.weather }, c.rest);
    const ev: Evaluated = { ...c, evaluation, parentSignature: sig, parentEdgeIds: seq };
    seen.set(sig, ev);
    evaluated.push(ev);
  }
  base.candidatesEvaluated = evaluated.length;

  // ---- Safety re-validation -------------------------------------------------
  const valid = evaluated.filter((e) => validateRoute(e.parentEdgeIds, prepared.edgesById, policy, needs, ds.metadata.mode).valid);
  if (valid.length === 0) return done('NO_ROUTE');

  // ---- Scoring ---------------------------------------------------------------
  const fastestEval = valid.reduce((a, b) => (b.evaluation.metrics.totalWalkingTimeSeconds < a.evaluation.metrics.totalWalkingTimeSeconds - 1e-9 ? b : a));
  const tFast = fastestEval.evaluation.metrics.totalWalkingTimeSeconds;
  const limit = tFast * (1 + preferences.maxTimeIncreasePct / 100) + 1e-6;
  const shortestEval = valid.reduce((a, b) => (b.evaluation.metrics.totalDistanceMeters < a.evaluation.metrics.totalDistanceMeters - 1e-9 ? b : a));

  const penaltiesFor = (e: Evaluated): number => {
    if (!needs.wheelchair) return 0;
    let unknownSec = 0;
    for (const t of e.traversals) {
      const pe = e.graph.getEdge(t.edgeId);
      if (pe.edge.wheelchairStatus === 'UNKNOWN' || pe.edge.wheelchairStatus === 'LIMITED') unknownSec += pe.lengthMeters / speed;
    }
    return 0.25 * unknownSec;
  };
  const shadeW = weightsFor('shade', preferences.weights);
  const adaptW = weightsFor('adaptive', preferences.weights);
  const within = valid.filter((e) => e.evaluation.metrics.totalWalkingTimeSeconds <= limit);
  const best = (list: Evaluated[], w: ScoreWeights) =>
    list.reduce((a, b) => {
      const sa = scoreOf(a.evaluation.metrics, w, penaltiesFor(a)).score;
      const sb = scoreOf(b.evaluation.metrics, w, penaltiesFor(b)).score;
      return sb < sa - 1e-9 ? b : a;
    });
  const shadeBest = best(within.length ? within : [fastestEval], shadeW);
  const adaptiveBest = best(within.length ? within : [fastestEval], adaptW);

  const roleMap = new Map<Evaluated, Set<RouteRole>>();
  const addRole = (e: Evaluated, r: RouteRole) => (roleMap.get(e) ?? roleMap.set(e, new Set()).get(e))?.add(r);
  addRole(fastestEval, 'fastest');
  addRole(shortestEval, 'shortest');
  addRole(shadeBest, 'shade');
  addRole(adaptiveBest, 'adaptive');
  // Up to two further alternatives within the limit, by adaptive score.
  const alts = within
    .filter((e) => !roleMap.has(e))
    .sort((a, b) => scoreOf(a.evaluation.metrics, adaptW, penaltiesFor(a)).score - scoreOf(b.evaluation.metrics, adaptW, penaltiesFor(b)).score)
    .slice(0, 2);
  for (const a of alts) addRole(a, 'alternative');

  const recommendedEval = mode === 'fastest' ? fastestEval : mode === 'shortest' ? shortestEval : mode === 'shade' ? shadeBest : adaptiveBest;
  const scoreWeights = mode === 'shade' ? shadeW : adaptW;

  const toRoute = (e: Evaluated, roles: RouteRole[]): Route => {
    const m = e.evaluation.metrics;
    const s = scoreOf(m, scoreWeights, penaltiesFor(e));
    let stepsCount = 0;
    let wVer = 0;
    let wUnk = 0;
    let wLim = 0;
    for (const t of e.traversals) {
      const pe = e.graph.getEdge(t.edgeId);
      if (pe.edge.isSteps) stepsCount++;
      if (pe.edge.wheelchairStatus === 'YES') wVer += pe.lengthMeters;
      else if (pe.edge.wheelchairStatus === 'LIMITED') wLim += pe.lengthMeters;
      else if (pe.edge.wheelchairStatus === 'UNKNOWN') wUnk += pe.lengthMeters;
    }
    const validation = validateRoute(e.parentEdgeIds, prepared.edgesById, policy, needs, ds.metadata.mode);
    const warnings = [...validation.warnings];
    if (m.unknownSeconds > 0) warnings.push('UNKNOWN_EXPOSURE_PRESENT');
    if (m.nightSeconds > 0) warnings.push('NIGHT_SEGMENTS');
    return {
      id: `r-${fnv1a(e.parentSignature)}`,
      roles,
      generator: e.generator,
      edgeIds: e.parentEdgeIds,
      geometry: e.evaluation.geometry,
      segments: e.evaluation.segments,
      metrics: m,
      score: Math.round(s.score * 10) / 10,
      scoreBreakdown: s.breakdown,
      withinTimeLimit: m.totalWalkingTimeSeconds <= limit,
      timeIncreaseOverFastestRatio: tFast > 0 ? m.totalWalkingTimeSeconds / tFast - 1 : 0,
      restStop: e.rest?.service ?? null,
      accessibility: { stepsCount, wheelchairVerifiedMeters: wVer, wheelchairUnknownMeters: wUnk, wheelchairLimitedMeters: wLim },
      regulatoryStatus: ds.metadata.mode === 'real' ? 'UNVERIFIED' : 'SIMULATED',
      steps: buildSteps(e.graph, e.traversals, speed, e.rest ? e.rest.afterTraversalCount : null),
      warnings,
    };
  };

  const order: RouteRole[] = ['adaptive', 'shade', 'fastest', 'shortest', 'alternative'];
  const routes = [...roleMap.entries()]
    .map(([e, roles]) => toRoute(e, order.filter((r) => roles.has(r))))
    .sort((a, b) => (a.id === `r-${fnv1a(recommendedEval.parentSignature)}` ? -1 : b.id === `r-${fnv1a(recommendedEval.parentSignature)}` ? 1 : a.score - b.score));
  const recommended = routes.find((r) => r.id === `r-${fnv1a(recommendedEval.parentSignature)}`) as Route;
  const fastestRoute = routes.find((r) => r.roles.includes('fastest')) as Route;

  return done('OK', {
    routes,
    recommendedRouteId: recommended.id,
    fastestRouteId: fastestRoute.id,
    explanation: explain(recommended, fastestRoute, mode, preferences.maxTimeIncreasePct, within.length > 1),
    warnings: [...new Set(routes.flatMap((r) => r.warnings))],
  });
}

function explain(rec: Route, fast: Route, mode: RouteMode, limitPct: number, hadAlternatives: boolean): Explanation[] {
  const out: Explanation[] = [];
  const rm = rec.metrics;
  const fm = fast.metrics;
  if (rec.id === fast.id) {
    out.push({ code: 'RECOMMENDED_IS_FASTEST', values: {} });
    if (mode === 'shade' || mode === 'adaptive')
      out.push({ code: hadAlternatives ? 'NO_BETTER_ALTERNATIVE_WITHIN_LIMIT' : 'NO_ALTERNATIVE_WITHIN_LIMIT', values: { limitPct } });
  } else {
    const dSun = fm.directSunSeconds - rm.directSunSeconds;
    if (dSun > 0) out.push({ code: 'LESS_DIRECT_SUN', values: { seconds: Math.round(dSun), pct: fm.directSunSeconds > 0 ? Math.round((dSun / fm.directSunSeconds) * 100) : 0 } });
    else if (dSun < 0) out.push({ code: 'MORE_DIRECT_SUN', values: { seconds: Math.round(-dSun) } });
    const dCont = fm.longestContinuousSunSeconds - rm.longestContinuousSunSeconds;
    if (dCont > 1) out.push({ code: 'SHORTER_CONTINUOUS_SUN', values: { fromSeconds: Math.round(fm.longestContinuousSunSeconds), toSeconds: Math.round(rm.longestContinuousSunSeconds) } });
    const dT = rm.totalWalkingTimeSeconds - fm.totalWalkingTimeSeconds;
    out.push({ code: 'EXTRA_WALKING_TIME', values: { seconds: Math.round(dT), pct: Math.round((dT / Math.max(1, fm.totalWalkingTimeSeconds)) * 100) } });
    out.push({ code: 'WITHIN_TIME_LIMIT', values: { limitPct } });
  }
  if (rec.restStop) out.push({ code: 'INCLUDES_REST_STOP', values: { name: rec.restStop.name, minutes: Math.round(rm.restDwellSeconds / 60) } });
  if (rm.unknownSeconds > 0) out.push({ code: 'UNKNOWN_EXPOSURE_PRESENT', values: { seconds: Math.round(rm.unknownSeconds) } });
  return out;
}
