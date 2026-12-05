/**
 * ZILL Research Lab engine: reproducible comparison of the fastest route (baseline)
 * against the Adaptive Engine recommendation over a deterministic set of cases.
 *
 * - Cases are generated deterministically from the dataset's places, a list of
 *   local departure times and walking speeds — no random sampling.
 * - Every result is computed by the real engines; non-improving cases are kept.
 * - Reduction % = (baseline − adaptive) / baseline × 100; null when baseline = 0
 *   (not computable); negative values are kept and shown as such.
 * - Real and demo datasets are never mixed in one summary.
 */
import type { ExposureMetrics, ResearchTestCase, ResearchTestResult, RouteRestriction, UserPreferences } from '@/types/domain';
import { planRoutes } from '@/engines/adaptive';
import type { PreparedDataset } from '@/engines/adaptive/prepared';
import { RIYADH_UTC_OFFSET } from '@/lib/constants/engine';

export const RESEARCH_LOCAL_TIMES = ['07:00', '09:00', '11:00', '13:00', '15:00', '17:00'] as const;
export const RESEARCH_SPEEDS = [1.2, 0.7] as const;

export const DEFAULT_RESEARCH_PREFS: UserPreferences = {
  walkingSpeedPreset: 'normal',
  walkingSpeedMetersPerSecond: 1.2,
  routeMode: 'adaptive',
  maxTimeIncreasePct: 20,
  wheelchair: false,
  avoidSteps: false,
  avoidSteepSlopes: false,
  includeRestStop: false,
  restDwellMinutes: 3,
};

export function pct(base: number, value: number): number | null {
  if (!(base > 0)) return null;
  return ((base - value) / base) * 100;
}

/** Deterministic case list: every origin→destination pair × local time × speed, evenly thinned to `max`. */
export function generateCases(prepared: PreparedDataset, localDate: string, max: number): ResearchTestCase[] {
  const ds = prepared.dataset;
  const origins = ds.places.filter((p) => p.kind !== 'destination');
  const dests = ds.places.filter((p) => p.kind !== 'origin');
  const all: ResearchTestCase[] = [];
  for (const speed of RESEARCH_SPEEDS)
    for (const time of RESEARCH_LOCAL_TIMES)
      for (const o of origins)
        for (const d of dests) {
          if (o.id === d.id) continue;
          all.push({
            id: `${o.id}>${d.id}@${time}/${speed}`,
            datasetId: ds.metadata.id,
            originPlaceId: o.id,
            destinationPlaceId: d.id,
            departureIso: new Date(`${localDate}T${time}:00${RIYADH_UTC_OFFSET}`).toISOString(),
            walkingSpeedMetersPerSecond: speed,
            closedEdgeIds: [],
            label: `${o.name.en} → ${d.name.en} · ${time} · ${speed} m/s`,
          });
        }
  if (all.length <= max) return all;
  // Even, deterministic thinning that keeps every time slot represented.
  const out: ResearchTestCase[] = [];
  const step = all.length / max;
  for (let i = 0; i < max; i++) out.push(all[Math.floor(i * step)] as ResearchTestCase);
  return out;
}

function restrictionsFor(c: ResearchTestCase): RouteRestriction[] {
  if (c.closedEdgeIds.length === 0) return [];
  return [
    {
      id: `research-${c.id}`,
      datasetId: c.datasetId,
      edgeIds: c.closedEdgeIds,
      status: 'CLOSED',
      reason: 'Research what-if closure',
      validFromIso: null,
      validToIso: null,
      source: 'ZILL_CONTROL_DEMO',
      createdAtIso: c.departureIso,
      updatedAtIso: c.departureIso,
    },
  ];
}

export function runCase(prepared: PreparedDataset, c: ResearchTestCase, base: Partial<UserPreferences> = {}, persistentRestrictions: RouteRestriction[] = []): ResearchTestResult {
  const ds = prepared.dataset;
  const place = (id: string) => ds.places.find((p) => p.id === id);
  const o = place(c.originPlaceId);
  const d = place(c.destinationPlaceId);
  const head = {
    caseId: c.id,
    datasetId: ds.metadata.id,
    datasetMode: ds.metadata.mode,
    label: c.label,
    originPlaceId: c.originPlaceId,
    destinationPlaceId: c.destinationPlaceId,
    departureIso: c.departureIso,
    walkingSpeedMetersPerSecond: c.walkingSpeedMetersPerSecond,
    closedEdgeIds: c.closedEdgeIds,
  };
  const failed = (status: 'NO_ROUTE' | 'ERROR', error: string, ms = 0, n = 0): ResearchTestResult => ({
    ...head,
    status,
    error,
    baseline: null,
    adaptive: null,
    adaptiveIsBaseline: false,
    sunReductionPct: null,
    timeIncreasePct: null,
    continuousReductionPct: null,
    closedEdgesAvoided: null,
    candidatesEvaluated: n,
    calculationTimeMs: ms,
  });
  if (!o || !d) return failed('ERROR', 'UNKNOWN_PLACE');
  const prefs: UserPreferences = { ...DEFAULT_RESEARCH_PREFS, ...base, walkingSpeedMetersPerSecond: c.walkingSpeedMetersPerSecond, routeMode: 'adaptive', walkingSpeedPreset: 'custom' };
  try {
    const r = planRoutes({
      prepared,
      origin: [o.lng, o.lat],
      destination: [d.lng, d.lat],
      departure: new Date(c.departureIso),
      preferences: prefs,
      restrictions: [...persistentRestrictions.filter((x) => x.datasetId === ds.metadata.id), ...restrictionsFor(c)],
    });
    if (r.status !== 'OK') return failed('NO_ROUTE', r.status, r.calculationTimeMs, r.candidatesEvaluated);
    const rec = r.routes.find((x) => x.id === r.recommendedRouteId);
    const fast = r.routes.find((x) => x.id === r.fastestRouteId);
    if (!rec || !fast) return failed('ERROR', 'MISSING_ROUTE', r.calculationTimeMs, r.candidatesEvaluated);
    const b: ExposureMetrics = fast.metrics;
    const a: ExposureMetrics = rec.metrics;
    const closed = new Set(c.closedEdgeIds);
    return {
      ...head,
      status: 'OK',
      error: null,
      baseline: b,
      adaptive: a,
      adaptiveIsBaseline: rec.id === fast.id,
      sunReductionPct: pct(b.directSunSeconds, a.directSunSeconds),
      timeIncreasePct: b.totalWalkingTimeSeconds > 0 ? ((a.totalWalkingTimeSeconds - b.totalWalkingTimeSeconds) / b.totalWalkingTimeSeconds) * 100 : null,
      continuousReductionPct: pct(b.longestContinuousSunSeconds, a.longestContinuousSunSeconds),
      closedEdgesAvoided: closed.size ? r.routes.every((route) => route.edgeIds.every((id) => !closed.has(id))) : null,
      candidatesEvaluated: r.candidatesEvaluated,
      calculationTimeMs: r.calculationTimeMs,
    };
  } catch (e) {
    return failed('ERROR', e instanceof Error ? e.message.slice(0, 120) : 'ERROR');
  }
}

/**
 * Adds what-if closure cases: for every 5th generated case, close the middle
 * dataset edge of its unconstrained fastest route and re-run.
 */
export function withClosureCases(prepared: PreparedDataset, cases: ResearchTestCase[], base: Partial<UserPreferences> = {}): ResearchTestCase[] {
  const out = [...cases];
  cases.forEach((c, i) => {
    if (i % 5 !== 0) return;
    const r = runCase(prepared, c, base);
    if (r.status !== 'OK') return;
    const ds = prepared.dataset;
    const o = ds.places.find((p) => p.id === c.originPlaceId);
    const d = ds.places.find((p) => p.id === c.destinationPlaceId);
    if (!o || !d) return;
    const plan = planRoutes({
      prepared,
      origin: [o.lng, o.lat],
      destination: [d.lng, d.lat],
      departure: new Date(c.departureIso),
      preferences: { ...DEFAULT_RESEARCH_PREFS, ...base, walkingSpeedMetersPerSecond: c.walkingSpeedMetersPerSecond, routeMode: 'fastest' },
      restrictions: [],
    });
    const f = plan.routes.find((x) => x.id === plan.fastestRouteId);
    const mid = f?.edgeIds[Math.floor(f.edgeIds.length / 2)];
    if (!mid || f.edgeIds.length < 3) return;
    out.push({ ...c, id: `${c.id}+closed:${mid}`, closedEdgeIds: [mid], label: `${c.label} · closure ${mid}` });
  });
  return out;
}

export interface ResearchSummary {
  datasetId: string;
  datasetMode: 'real' | 'demo';
  cases: number;
  ok: number;
  noRoute: number;
  errors: number;
  adaptiveDiffersFromBaseline: number;
  sunReductionComputable: number;
  sunReductionMeanPct: number | null;
  sunReductionMedianPct: number | null;
  sunReductionMinPct: number | null;
  sunReductionMaxPct: number | null;
  casesWithReduction: number;
  casesWithIncrease: number;
  casesUnchanged: number;
  timeIncreaseMeanPct: number | null;
  timeIncreaseMaxPct: number | null;
  continuousReductionMeanPct: number | null;
  unknownShareMeanPct: number | null;
  closureCases: number;
  closureCasesAvoided: number;
  calculationTimeMeanMs: number | null;
  calculationTimeMaxMs: number | null;
}

const mean = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const median = (a: number[]) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
};

export function summarize(results: ResearchTestResult[]): ResearchSummary {
  const first = results[0];
  const modes = new Set(results.map((r) => r.datasetMode));
  if (modes.size > 1) throw new Error('Real and demo results must not be summarised together');
  const ok = results.filter((r) => r.status === 'OK');
  const red = ok.map((r) => r.sunReductionPct).filter((x): x is number => x !== null);
  const time = ok.map((r) => r.timeIncreasePct).filter((x): x is number => x !== null);
  const cont = ok.map((r) => r.continuousReductionPct).filter((x): x is number => x !== null);
  const unk = ok.map((r) => (r.adaptive && r.adaptive.totalWalkingTimeSeconds > 0 ? (r.adaptive.unknownSeconds / r.adaptive.totalWalkingTimeSeconds) * 100 : 0));
  const ms = results.map((r) => r.calculationTimeMs);
  const closure = results.filter((r) => r.closedEdgeIds.length > 0);
  return {
    datasetId: first?.datasetId ?? '',
    datasetMode: first?.datasetMode ?? 'demo',
    cases: results.length,
    ok: ok.length,
    noRoute: results.filter((r) => r.status === 'NO_ROUTE').length,
    errors: results.filter((r) => r.status === 'ERROR').length,
    adaptiveDiffersFromBaseline: ok.filter((r) => !r.adaptiveIsBaseline).length,
    sunReductionComputable: red.length,
    sunReductionMeanPct: mean(red),
    sunReductionMedianPct: median(red),
    sunReductionMinPct: red.length ? Math.min(...red) : null,
    sunReductionMaxPct: red.length ? Math.max(...red) : null,
    casesWithReduction: red.filter((x) => x > 0.05).length,
    casesWithIncrease: red.filter((x) => x < -0.05).length,
    casesUnchanged: red.filter((x) => Math.abs(x) <= 0.05).length,
    timeIncreaseMeanPct: mean(time),
    timeIncreaseMaxPct: time.length ? Math.max(...time) : null,
    continuousReductionMeanPct: mean(cont),
    unknownShareMeanPct: mean(unk),
    closureCases: closure.length,
    closureCasesAvoided: closure.filter((r) => r.closedEdgesAvoided === true).length,
    calculationTimeMeanMs: mean(ms),
    calculationTimeMaxMs: ms.length ? Math.max(...ms) : null,
  };
}

const CSV_COLUMNS = [
  'caseId',
  'datasetId',
  'datasetMode',
  'origin',
  'destination',
  'departureIso',
  'speedMps',
  'closedEdgeIds',
  'status',
  'adaptiveIsBaseline',
  'baselineTimeS',
  'adaptiveTimeS',
  'baselineDistanceM',
  'adaptiveDistanceM',
  'baselineDirectSunS',
  'adaptiveDirectSunS',
  'adaptiveDirectSunUpperS',
  'baselineLongestSunS',
  'adaptiveLongestSunS',
  'adaptiveUnknownS',
  'sunReductionPct',
  'timeIncreasePct',
  'continuousReductionPct',
  'closedEdgesAvoided',
  'candidatesEvaluated',
  'calculationTimeMs',
  'error',
] as const;

const cell = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(3)) : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(results: ResearchTestResult[]): string {
  const rows = results.map((r) =>
    [
      r.caseId,
      r.datasetId,
      r.datasetMode,
      r.originPlaceId,
      r.destinationPlaceId,
      r.departureIso,
      r.walkingSpeedMetersPerSecond,
      r.closedEdgeIds.join(' '),
      r.status,
      r.adaptiveIsBaseline,
      r.baseline?.totalWalkingTimeSeconds,
      r.adaptive?.totalWalkingTimeSeconds,
      r.baseline?.totalDistanceMeters,
      r.adaptive?.totalDistanceMeters,
      r.baseline?.directSunSeconds,
      r.adaptive?.directSunSeconds,
      r.adaptive?.directSunSecondsRange[1],
      r.baseline?.longestContinuousSunSeconds,
      r.adaptive?.longestContinuousSunSeconds,
      r.adaptive?.unknownSeconds,
      r.sunReductionPct,
      r.timeIncreasePct,
      r.continuousReductionPct,
      r.closedEdgesAvoided,
      r.candidatesEvaluated,
      r.calculationTimeMs,
      r.error,
    ]
      .map(cell)
      .join(','),
  );
  return [CSV_COLUMNS.join(','), ...rows].join('\n') + '\n';
}
