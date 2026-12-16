import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUCKET_KEYS, SCENE_ENTRY_LINE, SCENE_QUEUE_ZONE, SyntheticScene, type MinuteBucket } from '@tasanad/vision';
import { AgentApi, type AgentConfig, type FetchLike } from './api.js';
import { CameraRunner } from './runner.js';
import { ffmpegArgs, redactUrl, type FrameSink, type FrameSource } from './sources.js';
import { Uplink } from './uplink.js';

const T0 = Date.UTC(2026, 11, 1, 6, 0, 0);
const TOKEN = 'A'.repeat(43);
const ACTIVE: AgentConfig = { status: 'ACTIVE', queueZone: SCENE_QUEUE_ZONE, entryLine: SCENE_ENTRY_LINE };

interface Call {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: { source: string; heartbeat: Record<string, unknown>; buckets: MinuteBucket[] } | null;
}
type Reply = { status: number; body: unknown } | 'throw';

/** خادم وهمي: يسجل الطلبات ويرد بالترتيب (أو بالرد الافتراضي) */
function fakeServer(defaultIngest: (c: Call) => Reply = (c) => ({ status: 200, body: { accepted: c.body!.buckets.length, duplicates: 0, rejected: [], config: ACTIVE } })) {
  const calls: Call[] = [];
  const queue: Reply[] = [];
  let config: AgentConfig = ACTIVE;
  const fetchImpl: FetchLike = async (url, init) => {
    const path = new URL(url).pathname.replace(/^\/api/, '');
    const call: Call = { method: init.method, path, headers: init.headers, body: init.body ? JSON.parse(init.body) : null };
    calls.push(call);
    let reply = queue.shift();
    if (!reply) reply = path === '/cameras/agent/config' ? { status: 200, body: { cameraId: 'c1', bucketSeconds: 60, ...config } } : defaultIngest(call);
    if (reply === 'throw') throw new Error('connect ECONNREFUSED');
    const text = JSON.stringify(reply.body);
    return { ok: reply.status >= 200 && reply.status < 300, status: reply.status, statusText: String(reply.status), text: async () => text };
  };
  return {
    calls,
    fetchImpl,
    reply: (...r: Reply[]) => queue.push(...r),
    setConfig: (c: AgentConfig) => (config = c),
    ingests: () => calls.filter((c) => c.path === '/cameras/agent/ingest'),
  };
}

const err = (status: number, code: string, details: unknown = null) => ({ status, body: { error: { code, messageEn: code, details } } });

function bucket(start: number, extra: Partial<MinuteBucket> = {}): MinuteBucket {
  return { start, frames: 300, peopleAvg: 1.5, peopleMax: 3, queueAvg: 1, queueMax: 2, entries: 2, waitSeconds: 40, cpuMs: 90, ...extra };
}

const hb = (at: number) => ({ at, streamUp: true, fps: 5, latencyMs: null, droppedFrames: 0, reconnects: 0 });

function setup(o: { maxBuffer?: number; batchSize?: number } = {}) {
  const srv = fakeServer();
  let now = T0 + 10 * 60_000;
  const api = new AgentApi('http://127.0.0.1:4000/api/', TOKEN, srv.fetchImpl);
  const uplink = new Uplink({ api, source: 'SYNTHETIC', now: () => now, random: () => 0.5, ...o });
  return { srv, uplink, now: () => now, advance: (ms: number) => (now += ms) };
}

test('الإرسال: نبضة + أرقام الدقائق فقط، بترويسة الكاميرا، والدفعة ١٢٠ دقيقة كحد أقصى', async () => {
  const { srv, uplink, now } = setup();
  const minutes = Array.from({ length: 250 }, (_, i) => bucket(T0 - 300 * 60_000 + i * 60_000));
  uplink.enqueue(minutes);
  assert.equal(uplink.pending, 250);
  const a = await uplink.send(hb(now()));
  assert.equal(a.kind, 'sent');
  const first = srv.ingests()[0]!;
  assert.equal(first.method, 'POST');
  assert.equal(first.headers.authorization, `Camera ${TOKEN}`);
  assert.equal(first.headers.cookie, undefined);
  assert.deepEqual(Object.keys(first.body!).sort(), ['buckets', 'heartbeat', 'source']);
  assert.equal(first.body!.buckets.length, 120);
  for (const b of first.body!.buckets) assert.deepEqual(Object.keys(b).sort(), [...BUCKET_KEYS].sort());
  assert.equal(first.body!.buckets[0]!.start, minutes[0]!.start, 'الأقدم أولًا');
  await uplink.send(hb(now()));
  const c = await uplink.send(hb(now()));
  assert.equal(c.kind === 'sent' && c.sent, 10);
  assert.equal(uplink.pending, 0);
  assert.equal(uplink.stats.accepted, 250);
  // بدون أرقام: النبضة وحدها
  await uplink.send(hb(now()));
  assert.equal(srv.ingests().at(-1)!.body!.buckets.length, 0);
});

test('الطابور: ممتلئ ← يُحذف الأقدم، والدقيقة ما تُرسل قبل هامش فرق الساعات', async () => {
  const { srv, uplink, now, advance } = setup({ maxBuffer: 5 });
  uplink.enqueue(Array.from({ length: 8 }, (_, i) => bucket(T0 + i * 60_000)));
  assert.equal(uplink.pending, 5);
  assert.equal(uplink.stats.dropped, 3);
  await uplink.send(hb(now()));
  assert.deepEqual(srv.ingests()[0]!.body!.buckets.map((b) => (b.start - T0) / 60_000), [3, 4, 5, 6, 7]);
  // دقيقة انتهت للتو (الوقت الحين بداية الدقيقة العاشرة): تنتظر ١٠ ثوان احتياطًا لفرق الساعات
  const fresh = bucket(T0 + 9 * 60_000);
  uplink.enqueue([fresh]);
  await uplink.send(hb(now()));
  assert.deepEqual(srv.ingests().at(-1)!.body!.buckets, []);
  advance(10_000);
  await uplink.send(hb(now()));
  assert.deepEqual(srv.ingests().at(-1)!.body!.buckets.map((b) => b.start), [fresh.start]);
});

test('انقطاع الشبكة وأخطاء الخادم: انتظار متزايد ثم نفس الدفعة، بدون فقد', async () => {
  const { srv, uplink, now, advance } = setup();
  uplink.enqueue([bucket(T0), bucket(T0 + 60_000)]);
  srv.reply('throw');
  const a = await uplink.send(hb(now()));
  assert.equal(a.kind, 'retry');
  assert.equal(uplink.pending, 2);
  const w = await uplink.send(hb(now()));
  assert.equal(w.kind, 'waiting');
  assert.equal(srv.ingests().length, 1, 'ما يرسل وقت الانتظار');
  advance(1_500);
  srv.reply(err(503, 'UNAVAILABLE'));
  const b = await uplink.send(hb(now()));
  assert.equal(b.kind, 'retry');
  assert.ok(b.kind === 'retry' && b.until - now() >= 2_000, 'الانتظار يتضاعف');
  advance(5 * 60_000);
  const c = await uplink.send(hb(now()));
  assert.equal(c.kind, 'sent');
  assert.deepEqual(srv.ingests().at(-1)!.body!.buckets.map((x) => x.start), [T0, T0 + 60_000]);
  assert.equal(uplink.pending, 0);
  // ٤٢٩ يحترم المهلة التي يحددها الخادم
  uplink.enqueue([bucket(T0 + 120_000)]);
  srv.reply(err(429, 'RATE_LIMITED', { retryAfterSec: 20 }));
  const d = await uplink.send(hb(now()));
  assert.ok(d.kind === 'retry' && d.until - now() >= 20_000);
  assert.equal(uplink.pending, 1);
});

test('ردود لا تُعاد: دفعة غير صالحة تُحذف، وساعة مختلفة تنتظر، و«ما انتهت» ترجع للطابور', async () => {
  const { srv, uplink, now, advance } = setup();
  uplink.enqueue([bucket(T0)]);
  srv.reply(err(400, 'VALIDATION_FAILED'));
  const a = await uplink.send(hb(now()));
  assert.deepEqual(a, { kind: 'dropped', count: 1, reason: 'VALIDATION_FAILED' });
  assert.equal(uplink.pending, 0);
  uplink.enqueue([bucket(T0 + 60_000)]);
  srv.reply(err(413, 'PAYLOAD_TOO_LARGE'));
  assert.equal((await uplink.send(hb(now()))).kind, 'dropped');

  uplink.enqueue([bucket(T0 + 120_000)]);
  srv.reply(err(400, 'CLOCK_SKEW', { serverTime: now() - 180_000 }));
  const c = await uplink.send(hb(now()));
  assert.ok(c.kind === 'retry' && c.until - now() >= 30_000);
  assert.equal(uplink.pending, 1, 'الأرقام محفوظة لين تنضبط الساعة');
  advance(60_000);
  srv.reply({ status: 200, body: { accepted: 0, duplicates: 0, rejected: [{ start: T0 + 120_000, problem: 'NOT_FINISHED' }], config: ACTIVE } });
  await uplink.send(hb(now()));
  assert.equal(uplink.pending, 1, 'ترجع للطابور');
  srv.reply({ status: 200, body: { accepted: 0, duplicates: 0, rejected: [{ start: T0 + 120_000, problem: 'TOO_OLD' }], config: ACTIVE } });
  await uplink.send(hb(now()));
  assert.equal(uplink.pending, 0);
  assert.equal(uplink.stats.rejected, 1);

  srv.reply(err(400, 'SYNTHETIC_NOT_ALLOWED'));
  assert.deepEqual(await uplink.send(hb(now())), { kind: 'fatal', reason: 'SYNTHETIC_NOT_ALLOWED' });
});

test('إيقاف التحليل وفك الربط وإيقاف المنشأة', async () => {
  const { srv, uplink, now } = setup();
  uplink.enqueue([bucket(T0), bucket(T0 + 60_000)]);
  srv.reply(err(409, 'ANALYSIS_PAUSED'));
  assert.equal((await uplink.send(hb(now()))).kind, 'paused');
  assert.equal(uplink.state, 'PAUSED');
  assert.equal(uplink.pending, 0, 'الإيقاف يعني لا أرقام: الطابور يُمسح');
  uplink.enqueue([bucket(T0 + 120_000)]);
  assert.equal(uplink.pending, 0);
  const before = srv.calls.length;
  assert.equal((await uplink.send(hb(now()))).kind, 'paused');
  assert.equal(srv.calls.length, before, 'ما يرسل وهو موقوف');
  srv.setConfig({ ...ACTIVE, status: 'PAUSED' });
  assert.equal(await uplink.poll(), 'PAUSED');
  srv.setConfig(ACTIVE);
  assert.equal(await uplink.poll(), 'RUNNING');

  // المنشأة موقوفة: نوقف ونحتفظ بالأرقام
  uplink.enqueue([bucket(T0 + 180_000)]);
  srv.reply(err(403, 'TENANT_NOT_ACTIVE'));
  assert.equal((await uplink.send(hb(now()))).kind, 'inactive');
  assert.equal(uplink.pending, 1);
  srv.reply(err(403, 'TENANT_NOT_ACTIVE'));
  assert.equal(await uplink.poll(), 'INACTIVE');
  assert.equal(await uplink.poll(), 'RUNNING');
  assert.equal((await uplink.send(hb(now()))).kind, 'sent');
  assert.equal(uplink.pending, 0);

  // فك الربط: نهائي
  uplink.enqueue([bucket(T0 + 240_000)]);
  srv.reply(err(401, 'UNAUTHENTICATED'));
  assert.equal((await uplink.send(hb(now()))).kind, 'revoked');
  assert.equal(uplink.pending, 0);
  const n = srv.calls.length;
  assert.equal((await uplink.send(hb(now()))).kind, 'revoked');
  assert.equal(await uplink.poll(), 'REVOKED');
  assert.equal(srv.calls.length, n);
});

/** مصدر يدوي: الاختبار يدفع الإطارات بنفسه */
class ManualSource implements FrameSource {
  readonly width = 160;
  readonly height = 90;
  readonly fps = 5;
  readonly kind = 'SYNTHETIC' as const;
  readonly reconnects = 0;
  readonly droppedFrames = 0;
  sink: FrameSink | null = null;
  stopped = false;
  start(onFrame: FrameSink): void {
    this.sink = onFrame;
  }
  stop(): void {
    this.stopped = true;
    this.sink = null;
  }
  decodeCpuMs(): number {
    return 0;
  }
}

test('التشغيل: دقائق مكتملة فقط، وانقطاع البث = نبضة «غير متصل» بدون أرقام جديدة، والإيقاف يقطع البث', async () => {
  const srv = fakeServer();
  let clock = T0;
  const api = new AgentApi('http://127.0.0.1:4000/api', TOKEN, srv.fetchImpl);
  const uplink = new Uplink({ api, source: 'SYNTHETIC', now: () => clock });
  const sources: ManualSource[] = [];
  const events: string[] = [];
  const runner = new CameraRunner({
    uplink,
    makeSource: () => {
      const s = new ManualSource();
      sources.push(s);
      return s;
    },
    log: (e) => events.push(e),
    now: () => clock,
    tickMs: 1e9,
  });
  const done = runner.run();
  await new Promise((r) => setImmediate(r));
  assert.equal(sources.length, 1, 'بدأ التحليل بعد سؤال الخادم عن الإعدادات');
  const scene = new SyntheticScene({ startAt: T0, seed: 5, emptyStartSeconds: 0, arrivalsPerMinute: 2 });
  const feed = (seconds: number) => {
    for (let i = 0; i < seconds * 5; i++) {
      const f = scene.next();
      clock = f.t;
      sources.at(-1)!.sink?.(f.frame, f.t);
    }
  };
  feed(150); // دقيقتان ونصف
  clock += 200;
  await runner.tickNow();
  let last = srv.ingests().at(-1)!;
  assert.equal(last.body!.heartbeat.streamUp, true);
  assert.ok(Math.abs((last.body!.heartbeat.fps as number) - 5) < 0.5);
  assert.deepEqual(last.body!.buckets.map((b) => b.start), [T0, T0 + 60_000]);
  assert.ok(last.body!.buckets[0]!.frames < 300 && last.body!.buckets[1]!.frames === 300, 'الدقيقة الأولى ناقصة بقدر بناء الخلفية');

  // انقطاع البث: لا إطارات. بعد ٥ ثوان النبضة تقول غير متصل
  clock += 16_000;
  await runner.tickNow();
  last = srv.ingests().at(-1)!;
  assert.equal(last.body!.heartbeat.streamUp, false);
  // الدقيقة الثالثة الناقصة (٣٠ ثانية فعلية) تُغلق بعد نهايتها وتُرسل بإطاراتها الحقيقية فقط
  clock = T0 + 3 * 60_000 + 11_000;
  await runner.tickNow();
  last = srv.ingests().at(-1)!;
  assert.deepEqual(last.body!.buckets.map((b) => [b.start, b.frames]), [[T0 + 120_000, 150]]);
  // عشر دقائق بدون بث: نبضات فقط، ولا دقيقة واحدة مختلقة
  const before = srv.ingests().length;
  for (let i = 0; i < 40; i++) {
    clock += 15_000;
    await runner.tickNow();
  }
  const later = srv.ingests().slice(before);
  assert.ok(later.length >= 39);
  assert.ok(later.every((c) => c.body!.buckets.length === 0 && c.body!.heartbeat.streamUp === false));

  // البث رجع: الخلفية تنبني من جديد (انقطاع أطول من دقيقة)
  const scene2 = new SyntheticScene({ startAt: clock, seed: 6, emptyStartSeconds: 0, arrivalsPerMinute: 2 });
  for (let i = 0; i < 20 * 5; i++) {
    const f = scene2.next();
    clock = f.t;
    sources.at(-1)!.sink?.(f.frame, f.t);
  }
  assert.ok(events.includes('background_reset'));
  clock += 15_000;
  await runner.tickNow();
  assert.equal(srv.ingests().at(-1)!.body!.heartbeat.streamUp, false, 'آخر إطار قبل أكثر من ٥ ثوان');

  // صاحب المنشأة أوقف التحليل: البث يُقطع
  srv.reply(err(409, 'ANALYSIS_PAUSED'));
  clock += 15_000;
  await runner.tickNow();
  assert.equal(sources[0]!.stopped, true);
  assert.ok(events.includes('analysis_stopped'));
  // استئناف بعد سؤال الخادم
  clock += 61_000;
  await runner.tickNow();
  assert.equal(sources.length, 2, 'مصدر جديد بعد الاستئناف');
  // فك الربط: التشغيل ينتهي
  srv.reply(err(401, 'UNAUTHENTICATED'));
  clock += 15_000;
  await runner.tickNow();
  assert.equal(await done, 'revoked');
  assert.equal(sources[1]!.stopped, true);
});

test('تغيير المنطقة يسري من الدقيقة التالية', async () => {
  const noZone: AgentConfig = { status: 'ACTIVE', queueZone: null, entryLine: null };
  const srv = fakeServer((c) => ({ status: 200, body: { accepted: c.body!.buckets.length, duplicates: 0, rejected: [], config: noZone } }));
  let clock = T0;
  const uplink = new Uplink({ api: new AgentApi('http://127.0.0.1:4000/api', TOKEN, srv.fetchImpl), source: 'SYNTHETIC', now: () => clock });
  const src = new ManualSource();
  const runner = new CameraRunner({ uplink, makeSource: () => src, log: () => {}, now: () => clock, tickMs: 1e9 });
  void runner.run();
  await new Promise((r) => setImmediate(r));
  const scene = new SyntheticScene({ startAt: T0, seed: 8, emptyStartSeconds: 0, arrivalsPerMinute: 2 });
  const feed = (seconds: number) => {
    for (let i = 0; i < seconds * 5; i++) {
      const f = scene.next();
      clock = f.t;
      src.sink?.(f.frame, f.t);
    }
  };
  feed(70);
  clock += 200;
  await runner.tickNow(); // الرد يقول: لا منطقة ولا خط
  feed(130);
  clock = T0 + 200_000 + 11_000;
  await runner.tickNow();
  const all = srv.ingests().flatMap((c) => c.body!.buckets);
  const byMinute = new Map(all.map((b) => [(b.start - T0) / 60_000, b]));
  assert.notEqual(byMinute.get(0)!.queueAvg, null);
  assert.notEqual(byMinute.get(1)!.queueAvg, null, 'الدقيقة التي تغير فيها الإعداد تكمل بإعدادها');
  assert.equal(byMinute.get(2)!.queueAvg, null);
  assert.equal(byMinute.get(2)!.entries, null);
  assert.equal(byMinute.get(2)!.waitSeconds, null);
  await runner.stop();
});

test('ffmpeg: الإخراج لأنبوب فقط، ورابط البث ما يظهر بكلمة مروره', () => {
  const args = ffmpegArgs('rtsp://admin:secret@192.0.2.10:554/stream2', { fps: 5, width: 160, height: 90, loop: false });
  assert.equal(args.at(-1), 'pipe:1');
  assert.ok(args.includes('-rtsp_transport'));
  assert.ok(args.includes('fps=5,scale=160:90:flags=area,format=gray'));
  assert.ok(!args.some((a) => /\.(mp4|mkv|avi|jpg|png|ts)$/i.test(a)), 'ما فيه ملف إخراج');
  assert.equal(redactUrl('rtsp://admin:secret@192.0.2.10:554/stream2'), 'rtsp://***@192.0.2.10:554/stream2');
  assert.equal(redactUrl('rtsp://192.0.2.10/s'), 'rtsp://192.0.2.10/s');
  const file = ffmpegArgs('/tmp/clip.mp4', { fps: 5, width: 160, height: 90, loop: true });
  assert.deepEqual(file.slice(file.indexOf('-stream_loop'), file.indexOf('-stream_loop') + 2), ['-stream_loop', '-1']);
});
