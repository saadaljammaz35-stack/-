import { Analyzer, type FrameResult } from './analyzer.js';
import { MinuteAggregator, type MinuteBucket } from './aggregator.js';
import { conditionOptions, SCENE_ENTRY_LINE, SCENE_HEIGHT, SCENE_QUEUE_ZONE, SCENE_WIDTH, SyntheticScene, type SceneCondition, type SceneOptions } from './scene.js';

/**
 * قياس دقة المحلل على المشهد الاصطناعي: نفس الإطارات تُحلل، والحقيقة تُجمع بنفس طريقة التجميع،
 * ثم نقارن دقيقة بدقيقة. مدة الانتظار الحقيقية = متوسط مدة بقاء من خرجوا من منطقة الطابور
 * في آخر ٥ دقائق (لا قانون ليتل)، حتى يكون القياس صادقًا.
 *
 * تنبيه: الدقة هنا على مشهد اصطناعي فقط، ولا تعني دقة مماثلة في محل حقيقي.
 */

export interface EvaluationOptions {
  condition: SceneCondition;
  minutes: number;
  seed?: number;
  startAt?: number;
  scene?: Partial<SceneOptions>;
}

export interface EvaluationResult {
  condition: SceneCondition;
  minutes: number;
  comparedMinutes: number;
  frames: number;
  people: { truthAvg: number; measuredAvg: number; mae: number; maePct: number };
  entries: { truth: number; measured: number; errorPct: number };
  queue: { truthAvg: number; measuredAvg: number; mae: number };
  wait: { comparedMinutes: number; truthAvgSec: number | null; measuredAvgSec: number | null; maeSec: number | null };
  cpu: { msPerFrame: number; p95MsPerFrame: number };
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export function evaluate(o: EvaluationOptions): EvaluationResult {
  const startAt = o.startAt ?? Date.UTC(2026, 11, 1, 6, 0, 0);
  const scene = new SyntheticScene({ startAt, seed: o.seed ?? 11, ...conditionOptions(o.condition), ...o.scene });
  const analyzer = new Analyzer({ width: SCENE_WIDTH, height: SCENE_HEIGHT, queueZone: SCENE_QUEUE_ZONE, entryLine: SCENE_ENTRY_LINE });
  const measuredAgg = new MinuteAggregator({ hasZone: true, hasLine: true });
  const truthAgg = new MinuteAggregator({ hasZone: true, hasLine: true });
  const measured = new Map<number, MinuteBucket>();
  const truth = new Map<number, MinuteBucket>();
  const dwell: { t: number; ms: number }[] = [];
  const times: number[] = [];
  const total = o.minutes * 60 * scene.fps;
  for (let i = 0; i < total; i++) {
    const { frame, t, truth: tr } = scene.next();
    const t0 = performance.now();
    const res = analyzer.process(frame, t);
    const ms = performance.now() - t0;
    if (res) {
      times.push(ms);
      for (const b of measuredAgg.push(res, ms)) measured.set(b.start, b);
    }
    const truthFrame: FrameResult = { t, people: tr.people, queue: tr.queue, entries: tr.entries, arrivals: 0, departures: tr.departures.length };
    for (const b of truthAgg.push(truthFrame)) truth.set(b.start, b);
    for (const d of tr.departures) dwell.push({ t, ms: d });
  }
  const end = startAt + o.minutes * 60_000;
  for (const b of measuredAgg.flush(end)) measured.set(b.start, b);
  for (const b of truthAgg.flush(end)) truth.set(b.start, b);

  const peopleErr: number[] = [];
  const queueErr: number[] = [];
  const truthPeople: number[] = [];
  const measPeople: number[] = [];
  const truthQueue: number[] = [];
  const measQueue: number[] = [];
  const waitPairs: [number, number][] = [];
  let entriesTruth = 0;
  let entriesMeasured = 0;
  for (const [start, m] of measured) {
    const t = truth.get(start);
    if (!t) continue;
    peopleErr.push(Math.abs(m.peopleAvg - t.peopleAvg));
    truthPeople.push(t.peopleAvg);
    measPeople.push(m.peopleAvg);
    queueErr.push(Math.abs((m.queueAvg ?? 0) - (t.queueAvg ?? 0)));
    truthQueue.push(t.queueAvg ?? 0);
    measQueue.push(m.queueAvg ?? 0);
    entriesTruth += t.entries ?? 0;
    entriesMeasured += m.entries ?? 0;
    // الحقيقة: متوسط مدة البقاء في المنطقة لمن خرجوا خلال آخر ٥ دقائق (حتى نهاية هذي الدقيقة)
    const win = dwell.filter((d) => d.t >= start - 4 * 60_000 && d.t < start + 60_000);
    if (m.waitSeconds !== null && win.length >= 3) waitPairs.push([mean(win.map((d) => d.ms)) / 1000, m.waitSeconds]);
  }
  const truthAvgPeople = mean(truthPeople);
  const sorted = [...times].sort((a, b) => a - b);
  return {
    condition: o.condition,
    minutes: o.minutes,
    comparedMinutes: peopleErr.length,
    frames: total,
    people: { truthAvg: r2(truthAvgPeople), measuredAvg: r2(mean(measPeople)), mae: r2(mean(peopleErr)), maePct: truthAvgPeople ? r2((mean(peopleErr) / truthAvgPeople) * 100) : 0 },
    entries: { truth: entriesTruth, measured: entriesMeasured, errorPct: entriesTruth ? r2(((entriesMeasured - entriesTruth) / entriesTruth) * 100) : 0 },
    queue: { truthAvg: r2(mean(truthQueue)), measuredAvg: r2(mean(measQueue)), mae: r2(mean(queueErr)) },
    wait: {
      comparedMinutes: waitPairs.length,
      truthAvgSec: waitPairs.length ? r2(mean(waitPairs.map((p) => p[0]))) : null,
      measuredAvgSec: waitPairs.length ? r2(mean(waitPairs.map((p) => p[1]))) : null,
      maeSec: waitPairs.length ? r2(mean(waitPairs.map(([a, b]) => Math.abs(a - b)))) : null,
    },
    cpu: { msPerFrame: Math.round(mean(times) * 1000) / 1000, p95MsPerFrame: Math.round((sorted[Math.floor(sorted.length * 0.95)] ?? 0) * 1000) / 1000 },
  };
}

/**
 * زمن المعالج للمحلل وحده: إطارات مولدة مسبقًا (حتى لا يدخل وقت توليد المشهد) تُحلل عدة مرات.
 */
export function benchAnalyzer(o: { frames?: number; passes?: number; seed?: number } = {}): { frames: number; msPerFrame: number; p95MsPerFrame: number } {
  const n = o.frames ?? 1500;
  const scene = new SyntheticScene({ startAt: Date.UTC(2026, 11, 1, 6, 0, 0), seed: o.seed ?? 5, ...conditionOptions('normal'), emptyStartSeconds: 20 });
  const frames: { f: Uint8Array; t: number }[] = [];
  for (let i = 0; i < n; i++) {
    const x = scene.next();
    frames.push({ f: x.frame, t: x.t });
  }
  const times: number[] = [];
  for (let p = 0; p < (o.passes ?? 3); p++) {
    const a = new Analyzer({ width: SCENE_WIDTH, height: SCENE_HEIGHT, queueZone: SCENE_QUEUE_ZONE, entryLine: SCENE_ENTRY_LINE });
    for (const { f, t } of frames) {
      const t0 = performance.now();
      const r = a.process(f, t);
      const ms = performance.now() - t0;
      if (r && p > 0) times.push(ms);
    }
  }
  const sorted = [...times].sort((a, b) => a - b);
  return {
    frames: times.length,
    msPerFrame: Math.round(mean(times) * 1000) / 1000,
    p95MsPerFrame: Math.round((sorted[Math.floor(sorted.length * 0.95)] ?? 0) * 1000) / 1000,
  };
}
