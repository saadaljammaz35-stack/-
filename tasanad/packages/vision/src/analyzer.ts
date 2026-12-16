import type { CameraLine, CameraZone } from '@tasanad/domain';
import { crossesSegment, inZone, lineSide, lineToPixels, zoneToPixels, type PixelLine, type PixelZone } from './geometry.js';

/**
 * محلل الإطارات — رؤية حاسوبية تقليدية بدون نموذج تعلم آلي وبدون أي تعرّف على الوجوه أو الهوية:
 * ١) نموذج خلفية (متوسط المشهد الفارغ) يُبنى من وسيط عينات متباعدة، ويتحدث ببطء.
 * ٢) تعويض الإضاءة: نسبة الإطار للخلفية (الوسيط) تُطبق على الخلفية قبل المقارنة.
 * ٣) العتبة تتكيف مع ضوضاء الحساس المقدرة من الإطار نفسه.
 * ٤) المكونات المتصلة: كل كتلة تُحسب أشخاصًا = مساحتها ÷ مساحة الشخص التقريبية.
 * ٥) تتبع مراكز الكتل بين الإطارات (أقرب جار) فقط لعدّ عبور خط الدخول والخروج من منطقة الطابور.
 *
 * الخصوصية: الإطار يُقرأ ويُترك فورًا. ما يبقى في الذاكرة إلا نموذج الخلفية (صورة المشهد بدون حركة)
 * ومراكز الكتل الحالية — لا يُحفظ شيء منها، ولا يخرج من المحلل إلا أرقام.
 */

export interface AnalyzerConfig {
  queueZone: CameraZone | null;
  entryLine: CameraLine | null;
}

export interface AnalyzerOptions extends Partial<AnalyzerConfig> {
  width: number;
  height: number;
  /** مساحة الشخص التقريبية بالبكسل (تعتمد على ارتفاع الكاميرا وعدستها) */
  personAreaPx?: number;
  /** أصغر كتلة تُحسب (أصغر منها ضوضاء) */
  minBlobPx?: number;
  /** عدد عينات بناء الخلفية والمدة بينها */
  warmupSamples?: number;
  warmupSpacingMs?: number;
  /** سرعة تحديث الخلفية حيث لا حركة، وحيث فيه حركة (أبطأ بكثير حتى لا يذوب الواقفون في الطابور) */
  bgAlpha?: number;
  fgAlpha?: number;
  trackGatePx?: number;
  maxMissedFrames?: number;
}

/** نتيجة إطار واحد: أرقام فقط */
export interface FrameResult {
  t: number;
  people: number;
  queue: number | null;
  entries: number;
  /** دخول منطقة الطابور وخروج منها (لتقدير وقت الانتظار) */
  arrivals: number;
  departures: number;
}

interface Blob {
  x: number;
  y: number;
  n: number;
}

interface Track {
  x: number;
  y: number;
  missed: number;
  /** إطارات متتالية خارج خط الدخول (لمنع العد المكرر من الاهتزاز عند الخط) */
  outside: number;
  /** حالة المسار بالنسبة لمنطقة الطابور (بعد الثبات)، وعدد الإطارات المتتالية بعكسها */
  zin: boolean;
  zflip: number;
}

const MAX_PEOPLE = 500;

export class Analyzer {
  readonly width: number;
  readonly height: number;
  private readonly personArea: number;
  private readonly minBlob: number;
  private readonly warmupSamples: number;
  private readonly warmupSpacing: number;
  private readonly bgAlpha: number;
  private readonly fgAlpha: number;
  private readonly gate: number;
  private readonly maxMissed: number;
  private zone: PixelZone | null = null;
  private line: PixelLine | null = null;
  private bg: Float32Array | null = null;
  /**
   * الخلفية عند بنائها: مرجع ثابت لقياس الإضاءة. لو قيست الإضاءة مقابل الخلفية المتحدثة نفسها
   * لصار بينهما غموض في المقياس، وأي انحياز صغير (ظل، ناس) يتراكم كل إطار حتى تذوب الناس الواقفة في الخلفية.
   */
  private bg0: Float32Array | null = null;
  private warm: Uint8Array[] = [];
  private lastWarmAt = -Infinity;
  private readonly fg: Uint8Array;
  private readonly labels: Int32Array;
  private readonly parent: Int32Array;
  private readonly area: Int32Array;
  private readonly sumX: Float64Array;
  private readonly sumY: Float64Array;
  private readonly sampleIdx: Int32Array;
  private readonly scratch: Float32Array;
  private tracks: Track[] = [];

  constructor(o: AnalyzerOptions) {
    this.width = o.width;
    this.height = o.height;
    const scale = (o.width * o.height) / (160 * 90);
    this.personArea = o.personAreaPx ?? 68 * scale;
    this.minBlob = o.minBlobPx ?? Math.max(6, Math.round(18 * scale));
    this.warmupSamples = o.warmupSamples ?? 15;
    this.warmupSpacing = o.warmupSpacingMs ?? 1000;
    this.bgAlpha = o.bgAlpha ?? 0.03;
    // ثابت زمني ~ساعة بخمسة إطارات بالثانية: الجالس والواقف في الطابور ما يذوبون في الخلفية
    this.fgAlpha = o.fgAlpha ?? 0.00005;
    this.gate = o.trackGatePx ?? 12 * Math.sqrt(scale);
    this.maxMissed = o.maxMissedFrames ?? 5;
    const n = o.width * o.height;
    this.fg = new Uint8Array(n);
    this.labels = new Int32Array(n);
    this.parent = new Int32Array(n + 1);
    this.area = new Int32Array(n + 1);
    this.sumX = new Float64Array(n + 1);
    this.sumY = new Float64Array(n + 1);
    // شبكة عينات لتقدير الإضاءة والضوضاء (كل ٤ أعمدة و٣ صفوف)
    const idx: number[] = [];
    for (let y = 1; y < o.height; y += 3) for (let x = 2; x < o.width; x += 4) idx.push(y * o.width + x);
    this.sampleIdx = Int32Array.from(idx);
    this.scratch = new Float32Array(idx.length);
    this.setConfig({ queueZone: o.queueZone ?? null, entryLine: o.entryLine ?? null });
  }

  setConfig(c: AnalyzerConfig): void {
    this.zone = c.queueZone ? zoneToPixels(c.queueZone, this.width, this.height) : null;
    this.line = c.entryLine ? lineToPixels(c.entryLine, this.width, this.height) : null;
    this.tracks = [];
  }

  get hasZone(): boolean {
    return this.zone !== null;
  }
  get hasLine(): boolean {
    return this.line !== null;
  }
  get warmingUp(): boolean {
    return this.bg === null;
  }

  /** يرجع null وقت بناء الخلفية (ما فيه أرقام قبلها) */
  process(frame: Uint8Array, t: number): FrameResult | null {
    if (frame.length !== this.width * this.height) throw new Error(`frame size ${frame.length} != ${this.width}x${this.height}`);
    if (!this.bg) {
      this.warmUp(frame, t);
      return null;
    }
    const bg = this.bg;
    // الإضاءة تقاس قبل تحديث القناع: قناع الإطار السابق يستبعد الناس من التقدير
    const gain = this.estimateGain(frame);
    const threshold = this.estimateThreshold(frame, bg, gain);
    const fg = this.fg;
    const bg0 = this.bg0!;
    for (let i = 0; i < fg.length; i++) {
      const d = frame[i]! - gain * bg[i]!;
      if (d <= threshold && d >= -threshold) {
        fg[i] = 0;
        continue;
      }
      // يطابق المشهد الفارغ الأصلي؟ إذن هو أرضية ظهرت من جديد (بعد وقوف طويل انسحبت له الخلفية)
      const d0 = frame[i]! - gain * bg0[i]!;
      fg[i] = d0 > threshold || d0 < -threshold ? 1 : 0;
    }
    const blobs = this.components();
    let people = 0;
    let queue = 0;
    for (const b of blobs) {
      people += b.n;
      if (this.zone && inZone(this.zone, b.x, b.y)) queue += b.n;
    }
    const { entries, arrivals, departures } = this.track(blobs);
    // تحديث الخلفية: سريع حيث لا حركة، بطيء جدًا حيث فيه حركة
    const inv = 1 / gain;
    for (let i = 0; i < fg.length; i++) {
      const a = fg[i] ? this.fgAlpha : this.bgAlpha;
      bg[i] = bg[i]! + a * (frame[i]! * inv - bg[i]!);
    }
    return { t, people: Math.min(people, MAX_PEOPLE), queue: this.zone ? Math.min(queue, MAX_PEOPLE) : null, entries, arrivals, departures };
  }

  private warmUp(frame: Uint8Array, t: number): void {
    if (t - this.lastWarmAt < this.warmupSpacing) return;
    this.lastWarmAt = t;
    this.warm.push(frame.slice());
    if (this.warm.length < this.warmupSamples) return;
    // وسيط كل بكسل عبر العينات: المارّون ما يدخلون الخلفية
    const n = this.width * this.height;
    const bg = new Float32Array(n);
    const col = new Float32Array(this.warm.length);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < this.warm.length; k++) col[k] = this.warm[k]![i]!;
      col.sort();
      bg[i] = col[col.length >> 1]!;
    }
    this.bg = bg;
    this.bg0 = bg.slice();
    this.warm = [];
  }

  private median(len: number): number {
    const s = this.scratch.subarray(0, len);
    s.sort();
    return len ? s[len >> 1]! : 0;
  }

  /** معامل الإضاءة = وسيط (الإطار ÷ الخلفية المرجعية) على عينات ما كانت حركة في الإطار السابق */
  private estimateGain(frame: Uint8Array): number {
    const bg0 = this.bg0!;
    const fg = this.fg;
    let k = 0;
    for (const i of this.sampleIdx) {
      const b = bg0[i]!;
      if (b > 16 && !fg[i]) this.scratch[k++] = frame[i]! / b;
    }
    // لو غطت الحركة أغلب الصورة نرجع لكل العينات
    if (k < this.sampleIdx.length / 4) {
      k = 0;
      for (const i of this.sampleIdx) if (bg0[i]! > 16) this.scratch[k++] = frame[i]! / bg0[i]!;
    }
    const g = this.median(k);
    return g > 0.2 && g < 5 ? g : 1;
  }

  private estimateThreshold(frame: Uint8Array, bg: Float32Array, gain: number): number {
    let k = 0;
    for (const i of this.sampleIdx) this.scratch[k++] = Math.abs(frame[i]! - gain * bg[i]!);
    const sigma = 1.4826 * this.median(k);
    return Math.min(60, Math.max(22, 4 * sigma));
  }

  /** المكونات المتصلة (٨ جيران) بتمريرتين واتحاد-بحث */
  private components(): Blob[] {
    const { width: W, height: H, fg, labels, parent, area, sumX, sumY } = this;
    let next = 1;
    const find = (a: number): number => {
      while (parent[a] !== a) {
        parent[a] = parent[parent[a]!]!;
        a = parent[a]!;
      }
      return a;
    };
    const union = (a: number, b: number): number => {
      const ra = find(a);
      const rb = find(b);
      if (ra === rb) return ra;
      if (ra < rb) {
        parent[rb] = ra;
        return ra;
      }
      parent[ra] = rb;
      return rb;
    };
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (!fg[i]) {
          labels[i] = 0;
          continue;
        }
        let l = 0;
        const consider = (j: number) => {
          const lj = labels[j]!;
          if (lj) l = l ? union(l, lj) : lj;
        };
        if (x > 0) consider(i - 1);
        if (y > 0) {
          consider(i - W);
          if (x > 0) consider(i - W - 1);
          if (x < W - 1) consider(i - W + 1);
        }
        if (!l) {
          l = next++;
          parent[l] = l;
          area[l] = 0;
          sumX[l] = 0;
          sumY[l] = 0;
        }
        labels[i] = l;
      }
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const l = labels[i]!;
        if (!l) continue;
        const r = find(l);
        area[r] = area[r]! + 1;
        sumX[r] = sumX[r]! + x;
        sumY[r] = sumY[r]! + y;
      }
    }
    const blobs: Blob[] = [];
    for (let l = 1; l < next; l++) {
      if (parent[l] !== l) continue;
      const a = area[l]!;
      if (a < this.minBlob) continue;
      blobs.push({ x: sumX[l]! / a, y: sumY[l]! / a, n: Math.max(1, Math.round(a / this.personArea)) });
    }
    return blobs;
  }

  /**
   * ربط الكتل بالمسارات (الأقرب أولًا) وعدّ عبور خط الدخول، ودخول منطقة الطابور والخروج منها.
   * التغيير ما يُحسب إلا إذا ثبت إطارين (الاهتزاز عند الحد ما يُعد). المسار الجديد ما يُحسب له دخول ولا خروج
   * عند ظهوره، لأن ظهور المسار قد يكون انفصال كتلتين لا حركة.
   */
  private track(blobs: Blob[]): { entries: number; arrivals: number; departures: number } {
    const pairs: { d: number; ti: number; bi: number }[] = [];
    for (let ti = 0; ti < this.tracks.length; ti++) {
      const tr = this.tracks[ti]!;
      for (let bi = 0; bi < blobs.length; bi++) {
        const d = Math.hypot(blobs[bi]!.x - tr.x, blobs[bi]!.y - tr.y);
        if (d <= this.gate) pairs.push({ d, ti, bi });
      }
    }
    pairs.sort((a, b) => a.d - b.d);
    const usedT = new Uint8Array(this.tracks.length);
    const usedB = new Uint8Array(blobs.length);
    let entries = 0;
    let arrivals = 0;
    let departures = 0;
    for (const p of pairs) {
      if (usedT[p.ti] || usedB[p.bi]) continue;
      usedT[p.ti] = 1;
      usedB[p.bi] = 1;
      const tr = this.tracks[p.ti]!;
      const b = blobs[p.bi]!;
      if (this.line) {
        const inside = lineSide(this.line, b.x, b.y) > 0;
        if (inside && tr.outside >= 2 && crossesSegment(this.line, tr.x, tr.y, b.x, b.y)) entries += b.n;
        tr.outside = inside ? 0 : tr.outside + 1;
      }
      if (this.zone) {
        const now = inZone(this.zone, b.x, b.y);
        if (now === tr.zin) tr.zflip = 0;
        else if (++tr.zflip >= 2) {
          tr.zin = now;
          tr.zflip = 0;
          if (now) arrivals += b.n;
          else departures += b.n;
        }
      }
      tr.x = b.x;
      tr.y = b.y;
      tr.missed = 0;
    }
    const kept: Track[] = [];
    this.tracks.forEach((tr, ti) => {
      if (usedT[ti]) kept.push(tr);
      else if (++tr.missed <= this.maxMissed) kept.push(tr);
    });
    blobs.forEach((b, bi) => {
      if (usedB[bi]) return;
      kept.push({
        x: b.x,
        y: b.y,
        missed: 0,
        outside: this.line && lineSide(this.line, b.x, b.y) <= 0 ? 1 : 0,
        zin: this.zone !== null && inZone(this.zone, b.x, b.y),
        zflip: 0,
      });
    });
    this.tracks = kept;
    return { entries: Math.min(entries, 1000), arrivals, departures };
  }
}
