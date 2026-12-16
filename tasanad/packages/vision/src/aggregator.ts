import { CAMERA_BUCKET_MS, CAMERA_LIMITS, floorMinute, type CameraBucket } from '@tasanad/domain';
import type { FrameResult } from './analyzer.js';

/** أرقام دقيقة كما تُرسل للخادم: نفس حقول CameraBucket + وقت المعالج المستهلك */
export interface MinuteBucket extends CameraBucket {
  cpuMs: number;
}

/** الحقول المسموح خروجها من خدمة التحليل — لا شيء غيرها */
export const BUCKET_KEYS = ['start', 'frames', 'peopleAvg', 'peopleMax', 'queueAvg', 'queueMax', 'entries', 'waitSeconds', 'cpuMs'] as const;

interface Acc {
  start: number;
  hasZone: boolean;
  hasLine: boolean;
  frames: number;
  firstT: number;
  lastT: number;
  peopleSum: number;
  peopleMax: number;
  queueSum: number;
  queueMax: number;
  entries: number;
  arrivals: number;
  departures: number;
  cpuMs: number;
}

interface WindowMinute {
  start: number;
  queueSum: number;
  frames: number;
  coveredMs: number;
  arrivals: number;
  departures: number;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * يجمع نتائج الإطارات في دقائق. دقيقة بدون أي إطار محلل ما تنتج شيئًا (لا صفر ولا تقدير).
 *
 * وقت الانتظار بقانون ليتل على آخر ٥ دقائق فيها أرقام: متوسط الطابور ÷ معدل المرور بمنطقته.
 * المعدل = الأكبر من (الداخلين للمنطقة، الخارجين منها): التتبع يفقد بعض الحركات عند تلاصق الناس
 * فالأكبر أقرب للحقيقة. إذا ما مر أحد في النافذة: null (ما نقدّر من فراغ).
 */
export class MinuteAggregator {
  private cur: Acc | null = null;
  private window: WindowMinute[] = [];
  private hasZone: boolean;
  private hasLine: boolean;
  private readonly windowMinutes: number;

  constructor(o: { hasZone: boolean; hasLine: boolean; windowMinutes?: number }) {
    this.hasZone = o.hasZone;
    this.hasLine = o.hasLine;
    this.windowMinutes = o.windowMinutes ?? 5;
  }

  /** الإعدادات الجديدة تسري من الدقيقة التالية */
  setConfig(c: { hasZone: boolean; hasLine: boolean }): void {
    if (c.hasZone !== this.hasZone) this.window = [];
    this.hasZone = c.hasZone;
    this.hasLine = c.hasLine;
  }

  get current(): { start: number; frames: number } | null {
    return this.cur ? { start: this.cur.start, frames: this.cur.frames } : null;
  }

  /** يضيف نتيجة إطار؛ يرجع الدقيقة السابقة إذا انتهت بهذا الإطار */
  push(r: FrameResult, cpuMs = 0): MinuteBucket[] {
    const start = floorMinute(r.t);
    const out: MinuteBucket[] = [];
    if (this.cur && start !== this.cur.start) {
      if (start < this.cur.start) return out; // إطار متأخر عن دقيقة أُغلقت: يُتجاهل
      out.push(this.finalize(this.cur));
      this.cur = null;
    }
    const c = (this.cur ??= {
      start,
      hasZone: this.hasZone,
      hasLine: this.hasLine,
      frames: 0,
      firstT: r.t,
      lastT: r.t,
      peopleSum: 0,
      peopleMax: 0,
      queueSum: 0,
      queueMax: 0,
      entries: 0,
      arrivals: 0,
      departures: 0,
      cpuMs: 0,
    });
    c.frames++;
    c.lastT = r.t;
    c.peopleSum += r.people;
    c.peopleMax = Math.max(c.peopleMax, r.people);
    if (c.hasZone && r.queue !== null) {
      c.queueSum += r.queue;
      c.queueMax = Math.max(c.queueMax, r.queue);
    }
    c.entries += r.entries;
    c.arrivals += r.arrivals;
    c.departures += r.departures;
    c.cpuMs += cpuMs;
    return out;
  }

  /** يغلق الدقيقة الحالية إذا انتهى وقتها (يُستدعى دوريًا حتى لو انقطع البث) */
  flush(now: number): MinuteBucket[] {
    if (!this.cur || now < this.cur.start + CAMERA_BUCKET_MS) return [];
    const b = this.finalize(this.cur);
    this.cur = null;
    return [b];
  }

  private finalize(c: Acc): MinuteBucket {
    const frames = Math.min(c.frames, CAMERA_LIMITS.maxFramesPerMinute);
    const interval = c.frames > 1 ? (c.lastT - c.firstT) / (c.frames - 1) : 200;
    this.window.push({ start: c.start, queueSum: c.queueSum, frames: c.frames, coveredMs: c.lastT - c.firstT + interval, arrivals: c.arrivals, departures: c.departures });
    this.window = this.window.filter((w) => w.start > c.start - this.windowMinutes * CAMERA_BUCKET_MS);
    const peopleAvg = round2(c.peopleSum / c.frames);
    return {
      start: c.start,
      frames,
      peopleAvg: Math.min(peopleAvg, c.peopleMax),
      peopleMax: c.peopleMax,
      queueAvg: c.hasZone ? Math.min(round2(c.queueSum / c.frames), c.queueMax) : null,
      queueMax: c.hasZone ? c.queueMax : null,
      entries: c.hasLine ? Math.min(c.entries, CAMERA_LIMITS.maxEntriesPerMinute) : null,
      waitSeconds: c.hasZone ? this.littleWait() : null,
      cpuMs: Math.min(Math.round(c.cpuMs), CAMERA_LIMITS.maxCpuMsPerMinute),
    };
  }

  private littleWait(): number | null {
    let q = 0;
    let frames = 0;
    let covered = 0;
    let arrived = 0;
    let departed = 0;
    for (const w of this.window) {
      q += w.queueSum;
      frames += w.frames;
      covered += w.coveredMs;
      arrived += w.arrivals;
      departed += w.departures;
    }
    const passed = Math.max(arrived, departed);
    if (!passed || !frames || covered <= 0) return null;
    const avgQueue = q / frames;
    const ratePerSec = passed / (covered / 1000);
    return Math.min(Math.round(avgQueue / ratePerSec), CAMERA_LIMITS.maxWaitSeconds);
  }
}
