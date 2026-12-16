import type { CameraLine, CameraZone } from '@tasanad/domain';
import { exponential, gaussianTable, mulberry32 } from './random.js';
import { crossesSegment, inZone, lineSide, lineToPixels, zoneToPixels, type PixelLine, type PixelZone } from './geometry.js';

/**
 * مشهد اصطناعي لمقهى صغير من كاميرا علوية (١٦٠×٩٠ رمادي): الباب يسار، الكاونتر يمين، طاولات أعلى الصورة.
 * يستخدم للتطوير والاختبار بدل تسجيلات حقيقية (لا أشخاص حقيقيون ولا وجوه): أشكال داكنة تتحرك
 * وتصطف وتُخدم وتجلس وتخرج، مع ضوضاء كاميرا وتغير إضاءة. يعطي مع كل إطار «الحقيقة» (العدد الفعلي
 * والطابور والداخلين ومدة الانتظار) لقياس دقة المحلل.
 */

export const SCENE_WIDTH = 160;
export const SCENE_HEIGHT = 90;
/** إعدادات الكاميرا المطابقة للمشهد: منطقة الطابور أمام الكاونتر، وخط الدخول عند الباب (الداخل يمينه) */
export const SCENE_QUEUE_ZONE: CameraZone = { x: 35, y: 25, w: 60, h: 50 };
export const SCENE_ENTRY_LINE: CameraLine = { x1: 15, y1: 90, x2: 15, y2: 10 };

export type SceneCondition = 'normal' | 'noisy' | 'lighting' | 'crowded' | 'hard';
export const SCENE_CONDITIONS: readonly SceneCondition[] = ['normal', 'noisy', 'lighting', 'crowded', 'hard'];

export interface SceneOptions {
  /** بداية الساعة الافتراضية للمشهد (مللي ثانية) */
  startAt: number;
  seed?: number;
  fps?: number;
  /** انحراف ضوضاء الحساس (مستويات رمادي) */
  noise?: number;
  /** steady: إضاءة ثابتة؛ drift: تذبذب ±٢٠٪ وخفض الإضاءة ٢٠٪ لفترات */
  lighting?: 'steady' | 'drift';
  /** معدل الوصول بالدقيقة (رقم ثابت أو دالة في الوقت). الافتراضي حسب ساعات اليوم بتوقيت الرياض */
  arrivalsPerMinute?: number | ((t: number) => number);
  /** ثوان بدون أحد في البداية (افتتاح المحل) */
  emptyStartSeconds?: number;
  queueCapacity?: number;
  /** نسبة من لبسهم قريب من لون الأرضية (تباين ضعيف يصعّب رؤيتهم) */
  lowContrastShare?: number;
  /** نسبة من يدخلون مع مرافق يمشي ملاصقًا لهم (كتلتان تندمجان) */
  groupShare?: number;
  /** false = محاكاة الحركة فقط بدون رسم إطارات (أسرع بكثير؛ لتوليد بيانات عرض من «الحقيقة») */
  render?: boolean;
}

export function conditionOptions(c: SceneCondition): Partial<SceneOptions> {
  switch (c) {
    case 'normal':
      return { noise: 4, lighting: 'steady', arrivalsPerMinute: 1.2 };
    case 'noisy':
      return { noise: 10, lighting: 'steady', arrivalsPerMinute: 1.2 };
    case 'lighting':
      return { noise: 4, lighting: 'drift', arrivalsPerMinute: 1.2 };
    case 'crowded':
      return { noise: 5, lighting: 'steady', arrivalsPerMinute: 2.6 };
    case 'hard':
      // الأصعب: تباين ضعيف لربع الناس، مجموعات متلاصقة، ضوضاء وتغير إضاءة
      return { noise: 6, lighting: 'drift', arrivalsPerMinute: 2.0, lowContrastShare: 0.25, groupShare: 0.3 };
  }
}

/** معدل وصول نموذجي حسب الساعة (بتوقيت الرياض): هدوء الفجر، ذروة الصباح، الظهر، والمساء */
export function dailyArrivals(t: number): number {
  const h = new Date(t + 3 * 3_600_000).getUTCHours();
  if (h < 6) return 0.05;
  if (h < 7) return 0.4;
  if (h < 10) return 1.6;
  if (h < 12) return 0.8;
  if (h < 14) return 1.4;
  if (h < 17) return 0.7;
  if (h < 22) return 1.8;
  return 0.6;
}

/** الحقيقة لإطار واحد (للقياس فقط — المحلل لا يراها) */
export interface SceneTruth {
  t: number;
  people: number;
  queue: number;
  entries: number;
  /** مدد بقاء من خرجوا من منطقة الطابور في هذا الإطار (مللي ثانية) */
  departures: number[];
}

type Phase = 'enter' | 'queue' | 'service' | 'toSeat' | 'seated' | 'exit' | 'balk';
interface Point {
  x: number;
  y: number;
}
interface Person {
  x: number;
  y: number;
  speed: number;
  intensity: number;
  rx: number;
  ry: number;
  phase: Phase;
  path: Point[];
  until: number;
  seat: number;
  zoneSince: number | null;
}

const NO_FRAME = new Uint8Array(0);
const SLOT_X0 = 138;
const SLOT_GAP = 12;
const QUEUE_Y = 45;
const EXIT_Y = 78;
const SEATS_X = [48, 68, 88, 108, 128];
const SEAT_Y = 11;

export class SyntheticScene {
  readonly width = SCENE_WIDTH;
  readonly height = SCENE_HEIGHT;
  readonly fps: number;
  /** الوقت الافتراضي للإطار التالي */
  t: number;
  private readonly start: number;
  private readonly rand: () => number;
  private readonly gauss: Float32Array;
  private readonly bg: Float32Array;
  private readonly buf: Float32Array;
  private readonly opts: Required<Omit<SceneOptions, 'arrivalsPerMinute' | 'seed'>> & { arrivals: (t: number) => number };
  private readonly people: Person[] = [];
  private readonly queue: Person[] = [];
  private readonly seats: (Person | null)[] = SEATS_X.map(() => null);
  private readonly zone: PixelZone;
  private readonly line: PixelLine;

  constructor(options: SceneOptions) {
    this.fps = options.fps ?? 5;
    this.start = options.startAt;
    this.t = options.startAt;
    this.rand = mulberry32(options.seed ?? 7);
    this.gauss = gaussianTable(mulberry32((options.seed ?? 7) ^ 0x5bd1e995));
    const a = options.arrivalsPerMinute ?? dailyArrivals;
    this.opts = {
      startAt: options.startAt,
      fps: this.fps,
      noise: options.noise ?? 4,
      lighting: options.lighting ?? 'steady',
      emptyStartSeconds: options.emptyStartSeconds ?? 30,
      queueCapacity: options.queueCapacity ?? 7,
      lowContrastShare: options.lowContrastShare ?? 0,
      groupShare: options.groupShare ?? 0,
      render: options.render ?? true,
      arrivals: typeof a === 'number' ? () => a : a,
    };
    this.zone = zoneToPixels(SCENE_QUEUE_ZONE, this.width, this.height);
    this.line = lineToPixels(SCENE_ENTRY_LINE, this.width, this.height);
    this.bg = this.paintBackground();
    this.buf = new Float32Array(this.width * this.height);
  }

  /** أرضية ثابتة: بلاط بخطوط، كاونتر يمين، طاولات أعلى، ودعاسة عند الباب */
  private paintBackground(): Float32Array {
    const { width: W, height: H } = this;
    const bg = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let v = 166 + 6 * Math.sin(x * 0.37) * Math.cos(y * 0.29);
        if (x % 16 === 0 || y % 16 === 0) v -= 9;
        if (x >= 150) v = 118;
        if (x < 9 && y >= 28 && y < 62) v = 140;
        for (const sx of SEATS_X) if (Math.abs(x - sx) <= 6 && y >= 2 && y <= 6) v = 132;
        bg[y * W + x] = v;
      }
    }
    return bg;
  }

  private gain(t: number): number {
    if (this.opts.lighting === 'steady') return 1;
    const m = (t - this.start) / 60_000;
    const dimmed = m % 30 >= 9 && m % 30 < 21;
    return (1 + 0.2 * Math.sin((2 * Math.PI * m) / 12)) * (dimmed ? 0.8 : 1);
  }

  private slotPos(k: number): Point {
    return { x: SLOT_X0 - SLOT_GAP * k, y: QUEUE_Y };
  }

  private spawn(t: number, leader?: Person): Person {
    const r = this.rand;
    const rx = 3.6 + r() * 1.0;
    // الاحتمالات الإضافية ما تُسحب إلا إذا كان الخيار مفعلًا (حتى تبقى المشاهد الأخرى كما هي بنفس البذرة)
    const low = this.opts.lowContrastShare > 0 && r() < this.opts.lowContrastShare;
    const p: Person = {
      x: leader ? leader.x - 5 : -8,
      y: leader ? leader.y + 7 : 34 + r() * 8,
      speed: leader ? leader.speed : 20 + r() * 10,
      intensity: low ? 125 + r() * 20 : 30 + r() * 55,
      rx,
      ry: rx * 1.4,
      phase: 'enter',
      path: [],
      until: 0,
      seat: -1,
      zoneSince: null,
    };
    if (this.queue.length < this.opts.queueCapacity) {
      this.queue.push(p);
      p.path = [{ x: 30, y: p.y }, this.slotPos(this.queue.length - 1)];
    } else {
      // الطابور ممتلئ: يدخل يشوف ويطلع
      p.phase = 'balk';
      p.path = [{ x: 40, y: p.y }, { x: 34, y: EXIT_Y }, { x: -10, y: EXIT_Y }];
    }
    this.people.push(p);
    void t;
    return p;
  }

  private move(p: Person, dt: number): void {
    let budget = p.speed * dt;
    while (budget > 0 && p.path.length) {
      const target = p.path[0]!;
      const dx = target.x - p.x;
      const dy = target.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d <= budget) {
        p.x = target.x;
        p.y = target.y;
        budget -= d;
        p.path.shift();
      } else {
        p.x += (dx / d) * budget;
        p.y += (dy / d) * budget;
        budget = 0;
      }
    }
  }

  private exitPath(p: Person): Point[] {
    return [{ x: p.x, y: EXIT_Y }, { x: -10, y: EXIT_Y }];
  }

  /** تقدّم المحاكاة خطوة إطار واحد */
  private step(t: number, dt: number): { entries: number; departures: number[] } {
    const r = this.rand;
    if (t - this.start >= this.opts.emptyStartSeconds * 1000 && r() < (this.opts.arrivals(t) * dt) / 60) {
      const p = this.spawn(t);
      if (this.opts.groupShare > 0 && r() < this.opts.groupShare) this.spawn(t, p);
    }

    // الخدمة: أول الطابور إذا وصل الكاونتر
    const head = this.queue[0];
    if (head && head.phase === 'queue' && head.path.length === 0 && head.x === SLOT_X0) {
      head.phase = 'service';
      head.until = t + 8_000 + exponential(r, 18_000);
    }
    if (head && head.phase === 'service' && t >= head.until) {
      this.queue.shift();
      this.queue.forEach((q, k) => {
        const pos = this.slotPos(k);
        if (q.phase === 'enter') q.path = [...q.path.slice(0, -1), pos];
        else q.path = [pos];
      });
      const free = this.seats.indexOf(null);
      if (free >= 0 && r() < 0.4) {
        head.phase = 'toSeat';
        head.seat = free;
        this.seats[free] = head;
        head.path = [{ x: SEATS_X[free]!, y: SEAT_Y }];
      } else {
        head.phase = 'exit';
        head.path = this.exitPath(head);
      }
    }

    let entries = 0;
    const departures: number[] = [];
    for (const p of this.people) {
      const px = p.x;
      const py = p.y;
      if (p.phase === 'seated' && t >= p.until) {
        p.phase = 'exit';
        this.seats[p.seat] = null;
        p.path = [{ x: 10, y: 20 }, { x: -10, y: 30 }];
      }
      this.move(p, dt);
      if (p.phase === 'enter' && p.path.length === 0) p.phase = 'queue';
      if (p.phase === 'toSeat' && p.path.length === 0) {
        p.phase = 'seated';
        p.until = t + Math.min(exponential(r, 6 * 60_000), 25 * 60_000);
      }
      if (lineSide(this.line, px, py) <= 0 && lineSide(this.line, p.x, p.y) > 0 && crossesSegment(this.line, px, py, p.x, p.y)) entries++;
      const nowIn = inZone(this.zone, p.x, p.y);
      if (nowIn && p.zoneSince === null) p.zoneSince = t;
      if (!nowIn && p.zoneSince !== null) {
        departures.push(t - p.zoneSince);
        p.zoneSince = null;
      }
    }
    // من خرج من الصورة يُحذف
    for (let i = this.people.length - 1; i >= 0; i--) {
      const p = this.people[i]!;
      if ((p.phase === 'exit' || p.phase === 'balk') && p.path.length === 0) this.people.splice(i, 1);
    }
    return { entries, departures };
  }

  /** الإطار التالي (يُنشأ في الذاكرة) مع حقيقته */
  next(): { frame: Uint8Array; t: number; truth: SceneTruth } {
    const t = this.t;
    const dt = 1 / this.fps;
    const { entries, departures } = this.step(t, dt);
    this.t += 1000 / this.fps;
    const frame = this.opts.render ? this.render(t) : NO_FRAME;
    let people = 0;
    let queue = 0;
    for (const p of this.people) {
      if (p.x >= 0 && p.x < this.width && p.y >= 0 && p.y < this.height) people++;
      if (inZone(this.zone, p.x, p.y)) queue++;
    }
    return { frame, t, truth: { t, people, queue, entries, departures } };
  }

  private fillEllipse(cx: number, cy: number, rx: number, ry: number, fn: (i: number) => void): void {
    const W = this.width;
    const y0 = Math.max(0, Math.ceil(cy - ry));
    const y1 = Math.min(this.height - 1, Math.floor(cy + ry));
    const x0 = Math.max(0, Math.ceil(cx - rx));
    const x1 = Math.min(W - 1, Math.floor(cx + rx));
    for (let y = y0; y <= y1; y++) {
      const ny = (y - cy) / ry;
      for (let x = x0; x <= x1; x++) {
        const nx = (x - cx) / rx;
        if (nx * nx + ny * ny <= 1) fn(y * W + x);
      }
    }
  }

  private render(t: number): Uint8Array {
    const g = this.gain(t);
    const buf = this.buf;
    const bg = this.bg;
    for (let i = 0; i < buf.length; i++) buf[i] = bg[i]! * g;
    // ظل خفيف (أقل من عتبة المحلل) ثم الشخص
    for (const p of this.people) this.fillEllipse(p.x + 2, p.y + 3, p.rx, p.ry, (i) => (buf[i] = buf[i]! * 0.9));
    for (const p of this.people) {
      const v = p.intensity * g;
      this.fillEllipse(p.x, p.y, p.rx, p.ry, (i) => (buf[i] = v));
    }
    const out = new Uint8Array(buf.length);
    const sigma = this.opts.noise;
    const mask = this.gauss.length - 1;
    let k = Math.floor(this.rand() * this.gauss.length);
    for (let i = 0; i < buf.length; i++) {
      const v = buf[i]! + this.gauss[k++ & mask]! * sigma;
      out[i] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
    return out;
  }
}
