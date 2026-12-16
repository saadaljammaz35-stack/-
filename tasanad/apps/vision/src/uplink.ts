import type { MinuteBucket } from '@tasanad/vision';
import type { AgentApi, AgentConfig, Heartbeat, IngestSource } from './api.js';

/**
 * الإرسال للخادم: طابور أرقام الدقائق في الذاكرة (يتحمل انقطاع الشبكة إلى ٢٤ ساعة)، وإرسالها مع النبضة
 * على دفعات، وتصرّف واضح مع كل رد:
 *  ٤٠١ ← فُك ربط الكاميرا: نوقف نهائيًا ونمسح الطابور.
 *  ٤٠٩ (موقوف) ← صاحب المنشأة أوقف التحليل: نوقف التحليل ونمسح الطابور (الإيقاف يعني لا أرقام) ونسأل عن الإعدادات كل دقيقة.
 *  ٤٠٣ (المنشأة غير مفعلة) ← نوقف التحليل ونحتفظ بالطابور، ونسأل كل دقيقة.
 *  ٤٢٩ / ٥xx / الشبكة ← انتظار متزايد ثم إعادة المحاولة بنفس الدفعة.
 *  ٤٠٠ (ساعة الجهاز مختلفة) ← نعيد المحاولة لاحقًا ونسجل الفرق.
 *  ٤٠٠ / ٤١٣ غير ذلك ← الدفعة نفسها غير صالحة: تُحذف ولا تُعاد للأبد.
 */

export type UplinkState = 'RUNNING' | 'PAUSED' | 'INACTIVE' | 'REVOKED';

export type SendOutcome =
  | { kind: 'sent'; sent: number; accepted: number; duplicates: number; rejected: number; remaining: number; config: AgentConfig }
  | { kind: 'busy' }
  | { kind: 'waiting'; until: number }
  | { kind: 'retry'; reason: string; until: number }
  | { kind: 'dropped'; count: number; reason: string }
  | { kind: 'paused' }
  | { kind: 'inactive' }
  | { kind: 'revoked' }
  | { kind: 'fatal'; reason: string };

export type Logger = (event: string, data?: Record<string, unknown>) => void;

export interface UplinkOptions {
  api: AgentApi;
  source: IngestSource;
  now?: () => number;
  random?: () => number;
  /** أقصى عدد دقائق في الطابور (٢٤ ساعة) — الأقدم يُحذف إذا امتلأ */
  maxBuffer?: number;
  /** دقائق في كل طلب (حد الخادم ١٢٠) */
  batchSize?: number;
  /** هامش بعد نهاية الدقيقة قبل إرسالها (فرق الساعات بين الجهاز والخادم) */
  settleMs?: number;
  log?: Logger;
}

const MAX_BACKOFF_MS = 5 * 60_000;

export class Uplink {
  state: UplinkState = 'RUNNING';
  config: AgentConfig | null = null;
  /** زمن آخر طلب ذهابًا وإيابًا (يُرسل في النبضة التالية كـ latencyMs) */
  lastRttMs: number | null = null;
  readonly stats = { requests: 0, accepted: 0, duplicates: 0, rejected: 0, dropped: 0, failures: 0 };
  private buffer: MinuteBucket[] = [];
  private retryAt = 0;
  private failures = 0;
  private inFlight = false;
  private readonly api: AgentApi;
  private readonly source: IngestSource;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly maxBuffer: number;
  private readonly batchSize: number;
  private readonly settleMs: number;
  private readonly log: Logger;

  constructor(o: UplinkOptions) {
    this.api = o.api;
    this.source = o.source;
    this.now = o.now ?? Date.now;
    this.random = o.random ?? Math.random;
    this.maxBuffer = o.maxBuffer ?? 1440;
    this.batchSize = Math.min(o.batchSize ?? 120, 120);
    this.settleMs = o.settleMs ?? 10_000;
    this.log = o.log ?? (() => {});
  }

  get pending(): number {
    return this.buffer.length;
  }

  /** دقائق انتهت وتنتظر الإرسال */
  enqueue(buckets: MinuteBucket[]): void {
    if (!buckets.length) return;
    if (this.state === 'PAUSED' || this.state === 'REVOKED') {
      this.stats.dropped += buckets.length;
      return;
    }
    this.buffer.push(...buckets);
    const over = this.buffer.length - this.maxBuffer;
    if (over > 0) {
      this.buffer.splice(0, over);
      this.stats.dropped += over;
      this.log('buffer_full', { dropped: over });
    }
  }

  private backoff(reason: string, minMs = 0): SendOutcome {
    this.failures++;
    this.stats.failures++;
    const base = Math.min(MAX_BACKOFF_MS, 2_000 * 2 ** Math.min(this.failures - 1, 10));
    const wait = Math.max(minMs, Math.round(base * (0.5 + this.random() / 2)));
    this.retryAt = this.now() + wait;
    return { kind: 'retry', reason, until: this.retryAt };
  }

  /** طلب واحد: النبضة + أقدم دفعة جاهزة من الطابور */
  async send(heartbeat: Heartbeat): Promise<SendOutcome> {
    if (this.state === 'REVOKED') return { kind: 'revoked' };
    if (this.state === 'PAUSED') return { kind: 'paused' };
    if (this.state === 'INACTIVE') return { kind: 'inactive' };
    if (this.inFlight) return { kind: 'busy' };
    const now = this.now();
    if (now < this.retryAt) return { kind: 'waiting', until: this.retryAt };
    const ready = this.buffer.filter((b) => b.start + 60_000 + this.settleMs <= now);
    const batch = ready.slice(0, this.batchSize);
    this.inFlight = true;
    let r;
    try {
      r = await this.api.ingest({ source: this.source, heartbeat, buckets: batch });
    } finally {
      this.inFlight = false;
    }
    this.stats.requests++;
    this.lastRttMs = r.ms;
    const sent = new Set(batch);
    const removeBatch = () => {
      this.buffer = this.buffer.filter((b) => !sent.has(b));
    };
    if (r.ok) {
      this.failures = 0;
      this.retryAt = 0;
      removeBatch();
      // «ما انتهت» تعني أن ساعتنا متقدمة قليلًا على الخادم: تُعاد للطابور بدل حذفها
      const notFinished = new Set(r.body.rejected.filter((x) => x.problem === 'NOT_FINISHED').map((x) => x.start));
      if (notFinished.size) this.buffer.unshift(...batch.filter((b) => notFinished.has(b.start)));
      const rejected = r.body.rejected.length - notFinished.size;
      this.stats.accepted += r.body.accepted;
      this.stats.duplicates += r.body.duplicates;
      this.stats.rejected += rejected;
      if (rejected) this.log('buckets_rejected', { problems: r.body.rejected.filter((x) => x.problem !== 'NOT_FINISHED') });
      this.config = r.body.config;
      return { kind: 'sent', sent: batch.length, accepted: r.body.accepted, duplicates: r.body.duplicates, rejected, remaining: this.buffer.length, config: r.body.config };
    }
    if (r.status === 401) {
      this.state = 'REVOKED';
      this.stats.dropped += this.buffer.length;
      this.buffer = [];
      this.log('revoked');
      return { kind: 'revoked' };
    }
    if (r.status === 409 && r.code === 'ANALYSIS_PAUSED') {
      this.state = 'PAUSED';
      this.stats.dropped += this.buffer.length;
      this.buffer = [];
      this.log('paused_by_owner');
      return { kind: 'paused' };
    }
    if (r.status === 403) {
      this.state = 'INACTIVE';
      this.log('tenant_inactive', { code: r.code });
      return { kind: 'inactive' };
    }
    if (r.status === 400 && r.code === 'CLOCK_SKEW') {
      const serverTime = (r.details as { serverTime?: number } | null)?.serverTime;
      this.log('clock_skew', { offsetMs: typeof serverTime === 'number' ? now - serverTime : null });
      return this.backoff('CLOCK_SKEW', 30_000);
    }
    if (r.status === 400 && r.code === 'SYNTHETIC_NOT_ALLOWED') {
      return { kind: 'fatal', reason: 'SYNTHETIC_NOT_ALLOWED' };
    }
    if (r.status === 429) {
      const after = (r.details as { retryAfterSec?: number } | null)?.retryAfterSec;
      return this.backoff('RATE_LIMITED', typeof after === 'number' ? after * 1000 : 0);
    }
    if (r.status === 400 || r.status === 413) {
      removeBatch();
      this.stats.dropped += batch.length;
      this.log('batch_dropped', { status: r.status, code: r.code, count: batch.length });
      return { kind: 'dropped', count: batch.length, reason: r.code ?? String(r.status) };
    }
    this.log('send_failed', { status: r.status, code: r.code });
    return this.backoff(r.code ?? `HTTP_${r.status}`);
  }

  /** سؤال الخادم عن حالة الكاميرا وإعداداتها (عند البدء، ووقت الإيقاف لمعرفة متى نستأنف) */
  async poll(): Promise<UplinkState> {
    if (this.state === 'REVOKED') return this.state;
    const r = await this.api.config();
    this.lastRttMs = r.ms;
    if (r.ok) {
      this.config = { status: r.body.status, queueZone: r.body.queueZone, entryLine: r.body.entryLine };
      const next: UplinkState = r.body.status === 'ACTIVE' ? 'RUNNING' : 'PAUSED';
      if (next !== this.state) this.log('state', { from: this.state, to: next });
      this.state = next;
      if (next === 'RUNNING') this.retryAt = 0;
    } else if (r.status === 401) {
      this.state = 'REVOKED';
      this.stats.dropped += this.buffer.length;
      this.buffer = [];
      this.log('revoked');
    } else if (r.status === 403) {
      this.state = 'INACTIVE';
    } else {
      this.log('poll_failed', { status: r.status, code: r.code });
    }
    return this.state;
  }
}
