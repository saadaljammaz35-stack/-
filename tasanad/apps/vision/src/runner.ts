import { floorMinute } from '@tasanad/domain';
import { Analyzer, MinuteAggregator } from '@tasanad/vision';
import type { AgentConfig, Heartbeat } from './api.js';
import type { FrameSource } from './sources.js';
import type { Logger, Uplink } from './uplink.js';

/**
 * تشغيل كاميرا واحدة: مصدر الإطارات ← المحلل ← تجميع الدقائق ← الإرسال.
 * - نبضة كل ١٥ ثانية (حتى لو ما فيه أرقام) تقول هل البث شغال.
 * - البث يُعتبر منقطعًا إذا ما وصل إطار ٥ ثوان؛ ما نرسل أرقامًا عن وقت الانقطاع.
 * - انقطاع أطول من دقيقة ← نعيد بناء الخلفية (الإضاءة أو زاوية الكاميرا قد تغيرت).
 * - تغيير المنطقة أو الخط يسري من بداية الدقيقة التالية (كل دقيقة بإعداد واحد).
 * - إيقاف التحليل من صاحب المنشأة ← نقطع البث فورًا ونسأل كل دقيقة متى نستأنف.
 */

export type RunnerEnd = 'revoked' | 'stopped' | 'fatal';

export interface RunnerOptions {
  uplink: Uplink;
  makeSource: () => FrameSource;
  log: Logger;
  heartbeatMs?: number;
  staleMs?: number;
  resetAfterMs?: number;
  pollMs?: number;
  tickMs?: number;
  now?: () => number;
}

const sameConfig = (a: AgentConfig | null, b: AgentConfig | null) => JSON.stringify(a?.queueZone ?? null) === JSON.stringify(b?.queueZone ?? null) && JSON.stringify(a?.entryLine ?? null) === JSON.stringify(b?.entryLine ?? null);

export class CameraRunner {
  private readonly uplink: Uplink;
  private readonly makeSource: () => FrameSource;
  private readonly log: Logger;
  private readonly heartbeatMs: number;
  private readonly staleMs: number;
  private readonly resetAfterMs: number;
  private readonly pollMs: number;
  private readonly tickMs: number;
  private readonly now: () => number;
  private source: FrameSource | null = null;
  private analyzer: Analyzer | null = null;
  private agg: MinuteAggregator | null = null;
  private applied: AgentConfig | null = null;
  private pendingConfig: AgentConfig | null = null;
  private lastFrameAt = 0;
  private lastCpu = 0;
  private framesSinceHb = 0;
  private lastHbAt = 0;
  private lastPollAt = 0;
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private finish: ((end: RunnerEnd) => void) | null = null;
  readonly counters = { frames: 0, analyzed: 0, buckets: 0, resets: 0 };

  constructor(o: RunnerOptions) {
    this.uplink = o.uplink;
    this.makeSource = o.makeSource;
    this.log = o.log;
    this.heartbeatMs = o.heartbeatMs ?? 15_000;
    this.staleMs = o.staleMs ?? 5_000;
    this.resetAfterMs = o.resetAfterMs ?? 60_000;
    this.pollMs = o.pollMs ?? 60_000;
    this.tickMs = o.tickMs ?? 1_000;
    this.now = o.now ?? Date.now;
  }

  /** يبدأ ويرجع عند فك الربط أو الإيقاف أو خطأ لا يُعالج */
  async run(): Promise<RunnerEnd> {
    const state = await this.uplink.poll();
    if (state === 'REVOKED') return 'revoked';
    this.lastPollAt = this.now();
    if (state === 'RUNNING') this.startAnalysis(this.uplink.config);
    else this.log('waiting', { state });
    this.lastHbAt = this.now();
    return new Promise<RunnerEnd>((resolve) => {
      this.finish = resolve;
      this.timer = setInterval(() => void this.tick(), this.tickMs);
    });
  }

  private startAnalysis(config: AgentConfig | null): void {
    this.stopAnalysis();
    const source = this.makeSource();
    this.source = source;
    this.applied = config;
    this.pendingConfig = null;
    this.analyzer = new Analyzer({ width: source.width, height: source.height, queueZone: config?.queueZone ?? null, entryLine: config?.entryLine ?? null });
    this.agg = new MinuteAggregator({ hasZone: !!config?.queueZone, hasLine: !!config?.entryLine });
    this.lastFrameAt = 0;
    this.lastCpu = source.decodeCpuMs();
    source.start((frame, t) => this.onFrame(frame, t));
    this.log('analysis_started', { source: source.kind, width: source.width, height: source.height, fps: source.fps, zone: !!config?.queueZone, line: !!config?.entryLine });
  }

  private stopAnalysis(): void {
    this.source?.stop();
    this.source = null;
    this.analyzer = null;
    this.agg = null;
  }

  private onFrame(frame: Uint8Array, t: number): void {
    const analyzer = this.analyzer;
    const agg = this.agg;
    const source = this.source;
    if (!analyzer || !agg || !source) return;
    const wall = this.now();
    this.counters.frames++;
    this.framesSinceHb++;
    let a = analyzer;
    if (this.lastFrameAt && wall - this.lastFrameAt > this.resetAfterMs) {
      // انقطاع طويل: خلفية جديدة (ولا أرقام لين تنبني)
      a = new Analyzer({ width: source.width, height: source.height, queueZone: this.applied?.queueZone ?? null, entryLine: this.applied?.entryLine ?? null });
      this.analyzer = a;
      this.counters.resets++;
      this.log('background_reset', { gapMs: wall - this.lastFrameAt });
    }
    this.lastFrameAt = wall;
    const cur = agg.current;
    if (this.pendingConfig && (!cur || floorMinute(t) !== cur.start)) {
      a.setConfig({ queueZone: this.pendingConfig.queueZone, entryLine: this.pendingConfig.entryLine });
      agg.setConfig({ hasZone: !!this.pendingConfig.queueZone, hasLine: !!this.pendingConfig.entryLine });
      this.applied = this.pendingConfig;
      this.pendingConfig = null;
      this.log('config_applied', { zone: !!this.applied.queueZone, line: !!this.applied.entryLine });
    }
    const t0 = performance.now();
    const r = a.process(frame, t);
    const ms = performance.now() - t0;
    if (!r) return;
    this.counters.analyzed++;
    const cpu = source.decodeCpuMs();
    const decode = Math.max(0, cpu - this.lastCpu);
    this.lastCpu = cpu;
    const done = agg.push(r, ms + decode);
    if (done.length) {
      this.counters.buckets += done.length;
      this.uplink.enqueue(done);
    }
  }

  private heartbeat(now: number): Heartbeat {
    const running = this.source !== null;
    const elapsed = Math.max(1, now - this.lastHbAt) / 1000;
    const fps = running ? Math.min(60, Math.round((this.framesSinceHb / elapsed) * 100) / 100) : null;
    return {
      at: now,
      streamUp: running && this.lastFrameAt > 0 && now - this.lastFrameAt < this.staleMs,
      fps,
      latencyMs: this.uplink.lastRttMs,
      droppedFrames: this.source?.droppedFrames ?? 0,
      reconnects: this.source?.reconnects ?? 0,
    };
  }

  /** خطوة واحدة يدويًا (للاختبارات) */
  tickNow(): Promise<void> {
    return this.tick();
  }

  private async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const now = this.now();
      if (this.agg) {
        const done = this.agg.flush(now);
        if (done.length) {
          this.counters.buckets += done.length;
          this.uplink.enqueue(done);
        }
      }
      const state = this.uplink.state;
      if (state === 'PAUSED' || state === 'INACTIVE') {
        if (this.source) {
          this.stopAnalysis();
          this.log('analysis_stopped', { state });
        }
        if (now - this.lastPollAt >= this.pollMs) {
          this.lastPollAt = now;
          const s = await this.uplink.poll();
          if (s === 'RUNNING') this.startAnalysis(this.uplink.config);
          else if (s === 'REVOKED') return this.end('revoked');
        }
        return;
      }
      if (now - this.lastHbAt < this.heartbeatMs) return;
      // نبضة، ثم تفريغ ما تراكم بعد انقطاع الشبكة (حد الخادم ٣٠ طلبًا بالدقيقة)
      for (let i = 0; i < 8; i++) {
        const hb = this.heartbeat(this.now());
        const out = await this.uplink.send(hb);
        if (i === 0 || out.kind === 'sent') {
          this.lastHbAt = hb.at;
          this.framesSinceHb = 0;
        }
        if (out.kind === 'revoked') return this.end('revoked');
        if (out.kind === 'fatal') {
          this.log('fatal', { reason: out.reason });
          return this.end('fatal');
        }
        if (out.kind === 'paused' || out.kind === 'inactive') {
          this.stopAnalysis();
          this.lastPollAt = now;
          this.log('analysis_stopped', { state: this.uplink.state });
          return;
        }
        if (out.kind === 'sent' && !sameConfig(out.config, this.pendingConfig ?? this.applied)) {
          this.pendingConfig = out.config;
          this.log('config_changed', { zone: !!out.config.queueZone, line: !!out.config.entryLine });
        }
        if (out.kind !== 'sent' || out.sent === 0 || out.remaining === 0) break;
      }
    } finally {
      this.ticking = false;
    }
  }

  /** إيقاف نظيف: نبضة أخيرة تقول إن البث متوقف (حتى ما تظهر الكاميرا متصلة وهي لا) */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const hadSource = this.source !== null;
    this.stopAnalysis();
    if (hadSource && this.uplink.state === 'RUNNING') {
      const hb: Heartbeat = { at: this.now(), streamUp: false, fps: null, latencyMs: this.uplink.lastRttMs, droppedFrames: 0, reconnects: 0 };
      await this.uplink.send(hb).catch(() => undefined);
    }
    this.end('stopped');
  }

  private end(e: RunnerEnd): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.stopAnalysis();
    const f = this.finish;
    this.finish = null;
    f?.(e);
  }
}
