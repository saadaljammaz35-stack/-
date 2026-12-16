import { floorMinute } from '@tasanad/domain';
import { Analyzer, conditionOptions, MinuteAggregator, SCENE_HEIGHT, SCENE_WIDTH, SyntheticScene, type MinuteBucket, type SceneCondition } from '@tasanad/vision';
import type { Heartbeat } from './api.js';
import type { Logger, Uplink } from './uplink.js';

/**
 * إعادة تشغيل مشهد اصطناعي بوقت افتراضي سريع: آخر N دقيقة (تنتهي عند آخر دقيقة مكتملة) تُحلل في ثوان
 * وتُرسل للخادم كأرقام «تجريبية». للاختبار والعرض فقط — الخادم يرفض المصدر الاصطناعي في الإنتاج.
 * cutAfterMinutes يحاكي انقطاع البث: لا إطارات بعدها، والنبضة الأخيرة تقول إن البث متوقف.
 */

export interface ReplayOptions {
  uplink: Uplink;
  minutes: number;
  cutAfterMinutes?: number;
  seed?: number;
  condition?: SceneCondition;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  log: Logger;
}

export interface ReplaySummary {
  frames: number;
  buckets: number;
  accepted: number;
  duplicates: number;
  rejected: number;
  dropped: number;
  streamUp: boolean;
  end: 'done' | 'revoked' | 'paused' | 'inactive' | 'fatal';
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function replay(o: ReplayOptions): Promise<ReplaySummary> {
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? wait;
  const uplink = o.uplink;
  const base = { accepted: uplink.stats.accepted, duplicates: uplink.stats.duplicates, rejected: uplink.stats.rejected, dropped: uplink.stats.dropped };
  const summary = (frames: number, buckets: number, streamUp: boolean, end: ReplaySummary['end']): ReplaySummary => ({
    frames,
    buckets,
    accepted: uplink.stats.accepted - base.accepted,
    duplicates: uplink.stats.duplicates - base.duplicates,
    rejected: uplink.stats.rejected - base.rejected,
    dropped: uplink.stats.dropped - base.dropped,
    streamUp,
    end,
  });
  const state = await uplink.poll();
  if (state !== 'RUNNING') return summary(0, 0, false, state === 'REVOKED' ? 'revoked' : state === 'PAUSED' ? 'paused' : 'inactive');
  const cfg = uplink.config;
  const end = floorMinute(now());
  const start = end - o.minutes * 60_000;
  const cut = o.cutAfterMinutes;
  const stopAt = cut === undefined ? end : Math.min(end, start + cut * 60_000);
  const scene = new SyntheticScene({ startAt: start, seed: o.seed ?? 7, ...conditionOptions(o.condition ?? 'normal') });
  const analyzer = new Analyzer({ width: SCENE_WIDTH, height: SCENE_HEIGHT, queueZone: cfg?.queueZone ?? null, entryLine: cfg?.entryLine ?? null });
  const agg = new MinuteAggregator({ hasZone: !!cfg?.queueZone, hasLine: !!cfg?.entryLine });
  const buckets: MinuteBucket[] = [];
  let frames = 0;
  while (scene.t < stopAt) {
    const f = scene.next();
    frames++;
    const t0 = performance.now();
    const r = analyzer.process(f.frame, f.t);
    const ms = performance.now() - t0;
    if (r) buckets.push(...agg.push(r, ms));
  }
  buckets.push(...agg.flush(end));
  uplink.enqueue(buckets);
  o.log('replay_analyzed', { minutes: o.minutes, frames, buckets: buckets.length, cutAfterMinutes: cut ?? null });

  const streamUp = cut === undefined;
  const hb = (up: boolean): Heartbeat => ({ at: now(), streamUp: up, fps: up ? scene.fps : null, latencyMs: uplink.lastRttMs, droppedFrames: 0, reconnects: 0 });
  for (let guard = 0; guard < 200 && uplink.pending > 0; guard++) {
    const out = await uplink.send(hb(true));
    if (out.kind === 'waiting' || out.kind === 'retry') {
      await sleep(Math.max(0, out.until - now()));
      continue;
    }
    if (out.kind === 'revoked' || out.kind === 'paused' || out.kind === 'inactive') return summary(frames, buckets.length, false, out.kind);
    if (out.kind === 'fatal') return summary(frames, buckets.length, false, 'fatal');
  }
  // النبضة الأخيرة بحالة البث الفعلية في نهاية المشهد
  const last = await uplink.send(hb(streamUp));
  if (last.kind === 'fatal') return summary(frames, buckets.length, streamUp, 'fatal');
  return summary(frames, buckets.length, streamUp, 'done');
}
