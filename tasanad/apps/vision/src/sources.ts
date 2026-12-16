import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { conditionOptions, SCENE_HEIGHT, SCENE_WIDTH, SyntheticScene, type SceneCondition } from '@tasanad/vision';
import type { Logger } from './uplink.js';

/**
 * مصادر الإطارات. كلها تعطي إطارات رمادية صغيرة (١٦٠×٩٠ افتراضيًا) في الذاكرة فقط:
 * لا كتابة على القرص، ولا حفظ مقاطع، ولا إرسال صورة لأي مكان.
 */

export type FrameSink = (frame: Uint8Array, t: number) => void;

export interface FrameSource {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly kind: 'SYNTHETIC' | 'LIVE';
  start(onFrame: FrameSink): void;
  stop(): void;
  /** عدد مرات إعادة الاتصال بالبث */
  readonly reconnects: number;
  /** إطارات ناقصة أُهملت (انقطاع في منتصف إطار) */
  readonly droppedFrames: number;
  /** وقت المعالج التراكمي لفك ترميز البث (مللي ثانية) — ٠ للمشهد الاصطناعي */
  decodeCpuMs(): number;
}

/** المشهد الاصطناعي بالوقت الحقيقي (للتطوير والعرض). cutAfterMs يحاكي انقطاع البث بعد مدة. */
export class SyntheticLiveSource implements FrameSource {
  readonly width = SCENE_WIDTH;
  readonly height = SCENE_HEIGHT;
  readonly kind = 'SYNTHETIC' as const;
  readonly reconnects = 0;
  readonly droppedFrames = 0;
  readonly fps: number;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly o: { seed?: number; condition?: SceneCondition; fps?: number; cutAfterMs?: number; now?: () => number }) {
    this.fps = o.fps ?? 5;
  }

  start(onFrame: FrameSink): void {
    const now = this.o.now ?? Date.now;
    const startAt = now();
    const scene = new SyntheticScene({ startAt, seed: this.o.seed ?? 7, fps: this.fps, ...conditionOptions(this.o.condition ?? 'normal') });
    this.timer = setInterval(() => {
      const n = now();
      while (scene.t <= n) {
        if (this.o.cutAfterMs !== undefined && scene.t - startAt >= this.o.cutAfterMs) {
          this.stop();
          return;
        }
        const f = scene.next();
        onFrame(f.frame, f.t);
      }
    }, Math.max(20, Math.floor(500 / this.fps)));
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  decodeCpuMs(): number {
    return 0;
  }
}

/** يخفي اسم المستخدم وكلمة المرور من رابط البث قبل أي تسجيل */
export function redactUrl(input: string): string {
  return input.replace(/\/\/[^/@\s]*@/, '//***@');
}

/** وسائط ffmpeg: فك الترميز وتصغير الإطار وتحويله لرمادي، والإخراج لأنبوب فقط (لا ملفات) */
export function ffmpegArgs(input: string, o: { fps: number; width: number; height: number; loop: boolean }): string[] {
  const isStream = /^(rtsps?|rtmp|https?):\/\//i.test(input);
  const inArgs = isStream ? (/^rtsps?:/i.test(input) ? ['-rtsp_transport', 'tcp', '-i', input] : ['-i', input]) : [...(o.loop ? ['-stream_loop', '-1'] : []), '-re', '-i', input];
  return [
    '-nostdin',
    '-hide_banner',
    '-loglevel',
    'error',
    ...inArgs,
    '-an',
    '-sn',
    '-dn',
    '-vf',
    `fps=${o.fps},scale=${o.width}:${o.height}:flags=area,format=gray`,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'gray',
    'pipe:1',
  ];
}

/** يقرأ وقت المعالج لعملية من /proc (لينكس) بالمللي ثانية، أو null إذا ما توفر */
export function processCpuMs(pid: number | undefined): number | null {
  if (!pid) return null;
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    // الحقول بعد اسم العملية (بين قوسين): utime الحقل ١٤ و stime الحقل ١٥ (بنبضات ١/١٠٠ ثانية)
    const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    const utime = Number(rest[11]);
    const stime = Number(rest[12]);
    if (!Number.isFinite(utime) || !Number.isFinite(stime)) return null;
    return (utime + stime) * 10;
  } catch {
    return null;
  }
}

/**
 * بث الكاميرا (RTSP) أو مقطع تجريبي عبر ffmpeg. إذا انقطع: إعادة اتصال بانتظار متزايد (١ث ← ٣٠ث)
 * مع عدّ مرات إعادة الاتصال. الرابط ما يُسجل أبدًا (قد يحوي كلمة مرور الكاميرا).
 */
export class FfmpegSource implements FrameSource {
  readonly kind = 'LIVE' as const;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  reconnects = 0;
  droppedFrames = 0;
  private proc: ChildProcess | null = null;
  private stopped = false;
  private retryTimer: NodeJS.Timeout | null = null;
  private backoffMs = 1_000;
  /** وقت المعالج لعمليات فك الترميز المنتهية، وآخر قراءة للعملية الحالية */
  private cpuDone = 0;
  private cpuLive = 0;
  private cpuReadAt = 0;

  constructor(
    private readonly o: { input: string; ffmpeg?: string; fps?: number; width?: number; height?: number; loop?: boolean; log?: Logger },
  ) {
    this.width = o.width ?? 160;
    this.height = o.height ?? 90;
    this.fps = o.fps ?? 5;
  }

  start(onFrame: FrameSink): void {
    this.stopped = false;
    this.launch(onFrame);
  }

  private launch(onFrame: FrameSink): void {
    const frameSize = this.width * this.height;
    const args = ffmpegArgs(this.o.input, { fps: this.fps, width: this.width, height: this.height, loop: this.o.loop ?? true });
    const proc = spawn(this.o.ffmpeg ?? 'ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc = proc;
    let pending: Buffer = Buffer.alloc(0);
    let gotFrame = false;
    let errTail = '';
    proc.stdout!.on('data', (chunk: Buffer) => {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      while (pending.length >= frameSize) {
        // نسخة مستقلة صغيرة، والأصل يُترك فورًا
        const frame = new Uint8Array(frameSize);
        frame.set(pending.subarray(0, frameSize));
        pending = pending.subarray(frameSize);
        gotFrame = true;
        this.backoffMs = 1_000;
        onFrame(frame, Date.now());
      }
    });
    proc.stderr!.on('data', (chunk: Buffer) => {
      errTail = (errTail + chunk.toString('utf8')).slice(-600);
    });
    proc.on('error', (e) => {
      this.o.log?.('decoder_error', { message: e.message });
    });
    proc.on('close', (code) => {
      // بعد الإغلاق ما تبقى العملية في /proc: نضيف آخر قراءة لها (نفقد ثانية على الأكثر)
      this.cpuDone += this.cpuLive;
      this.cpuLive = 0;
      if (this.proc === proc) this.proc = null;
      if (pending.length) this.droppedFrames++;
      pending = Buffer.alloc(0);
      if (this.stopped) return;
      // رسالة الخطأ قد تحوي الرابط: نخفي بيانات الدخول قبل التسجيل
      this.o.log?.('stream_closed', { code, gotFrame, error: redactUrl(errTail.replaceAll(this.o.input, redactUrl(this.o.input))).trim().slice(-300) || null, retryInMs: this.backoffMs });
      this.retryTimer = setTimeout(() => {
        this.reconnects++;
        this.launch(onFrame);
      }, this.backoffMs);
      this.backoffMs = Math.min(30_000, this.backoffMs * 2);
    });
  }

  stop(): void {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.proc?.kill('SIGTERM');
    this.proc = null;
  }

  decodeCpuMs(): number {
    const now = Date.now();
    if (now - this.cpuReadAt >= 1_000) {
      this.cpuReadAt = now;
      const live = processCpuMs(this.proc?.pid);
      if (live !== null) this.cpuLive = live;
    }
    return this.cpuDone + this.cpuLive;
  }
}
