import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkBucket, CAMERA_BUCKET_MS } from '@tasanad/domain';
import {
  Analyzer,
  BUCKET_KEYS,
  benchAnalyzer,
  crossesSegment,
  evaluate,
  lineSide,
  lineToPixels,
  MinuteAggregator,
  SCENE_ENTRY_LINE,
  SCENE_HEIGHT,
  SCENE_QUEUE_ZONE,
  SCENE_WIDTH,
  SyntheticScene,
  zoneToPixels,
  type FrameResult,
  type MinuteBucket,
} from './index.js';

const T0 = Date.UTC(2026, 11, 1, 6, 0, 0);
const frameResult = (t: number, o: Partial<FrameResult> = {}): FrameResult => ({ t, people: 0, queue: 0, entries: 0, arrivals: 0, departures: 0, ...o });

test('الهندسة: تحويل المنطقة والخط للبكسل، وجهة «الداخل» يمين اتجاه الخط', () => {
  assert.deepEqual(zoneToPixels(SCENE_QUEUE_ZONE, 160, 90), { x0: 56, y0: 22.5, x1: 152, y1: 67.5 });
  const line = lineToPixels(SCENE_ENTRY_LINE, 160, 90);
  assert.deepEqual(line, { x1: 24, y1: 81, x2: 24, y2: 9 });
  // الخط من الأسفل للأعلى عند الباب: الداخل يمينه (داخل المحل)
  assert.ok(lineSide(line, 40, 45) > 0);
  assert.ok(lineSide(line, 5, 45) < 0);
  // العبور يُحسب ضمن طول الخط فقط، لا امتداده
  assert.equal(crossesSegment(line, 5, 45, 40, 45), true);
  assert.equal(crossesSegment(line, 5, 4, 40, 4), false);
  assert.equal(crossesSegment(line, 30, 40, 40, 50), false);
});

test('المشهد الاصطناعي: نفس البذرة = نفس الإطارات، ويبدأ فارغًا', () => {
  const a = new SyntheticScene({ startAt: T0, seed: 3 });
  const b = new SyntheticScene({ startAt: T0, seed: 3 });
  const c = new SyntheticScene({ startAt: T0, seed: 4 });
  let differs = false;
  for (let i = 0; i < 400; i++) {
    const fa = a.next();
    const fb = b.next();
    const fc = c.next();
    assert.equal(fa.t, T0 + i * 200);
    assert.deepEqual(fa.frame, fb.frame);
    assert.deepEqual(fa.truth, fb.truth);
    if (!differs && Buffer.compare(Buffer.from(fa.frame), Buffer.from(fc.frame)) !== 0) differs = true;
    if (i < 150) assert.equal(fa.truth.people, 0, 'أول ٣٠ ثانية بدون أحد');
    assert.equal(fa.frame.length, SCENE_WIDTH * SCENE_HEIGHT);
  }
  assert.ok(differs, 'بذرة مختلفة = إطارات مختلفة');
});

test('المحلل: لا أرقام أثناء بناء الخلفية، والمشهد الفارغ = صفر بدون أي دخول', () => {
  const scene = new SyntheticScene({ startAt: T0, seed: 9, arrivalsPerMinute: 0, noise: 6 });
  const an = new Analyzer({ width: SCENE_WIDTH, height: SCENE_HEIGHT, queueZone: SCENE_QUEUE_ZONE, entryLine: SCENE_ENTRY_LINE });
  let nulls = 0;
  let results = 0;
  for (let i = 0; i < 2 * 60 * 5; i++) {
    const { frame, t } = scene.next();
    const r = an.process(frame, t);
    if (!r) {
      nulls++;
      assert.ok(t - T0 < 20_000, 'بناء الخلفية ينتهي خلال ثوان');
      continue;
    }
    results++;
    assert.equal(r.people, 0);
    assert.equal(r.queue, 0);
    assert.equal(r.entries, 0);
    assert.equal(r.arrivals + r.departures, 0);
  }
  assert.ok(nulls > 0 && results > 500);
  assert.throws(() => an.process(new Uint8Array(10), T0), /frame size/);
});

test('الدقة على المشاهد الاصطناعية (بذرة ثابتة، ٢٠ دقيقة لكل حالة)', () => {
  for (const condition of ['normal', 'noisy', 'lighting', 'crowded'] as const) {
    const r = evaluate({ condition, minutes: 20 });
    const label = `${condition}: ${JSON.stringify({ people: r.people, entries: r.entries, queue: r.queue, wait: r.wait })}`;
    assert.equal(r.comparedMinutes, 20, label);
    assert.ok(r.people.maePct <= 2, label);
    assert.ok(Math.abs(r.entries.errorPct) <= 8, label);
    assert.ok(r.queue.mae <= 0.1, label);
    assert.ok(r.wait.comparedMinutes >= 10 && r.wait.truthAvgSec !== null && r.wait.maeSec !== null, label);
    assert.ok(r.wait.maeSec! <= 0.3 * r.wait.truthAvgSec!, label);
    assert.ok(r.cpu.msPerFrame > 0, label);
  }
  // المشهد الصعب (تباين ضعيف + مجموعات متلاصقة): القياس لازم يكشف الخطأ الحقيقي، ما يقارن الحقيقة بنفسها
  const hard = evaluate({ condition: 'hard', minutes: 20 });
  assert.ok(hard.people.maePct > 5, JSON.stringify(hard.people));
  assert.ok(hard.entries.measured < hard.entries.truth, JSON.stringify(hard.entries));
});

test('التجميع: دقيقة لكل حزمة، وحقول الطابور والدخول null إذا ما ضُبطت المنطقة أو الخط', () => {
  const none = new MinuteAggregator({ hasZone: false, hasLine: false });
  const out: MinuteBucket[] = [];
  for (let i = 0; i < 300; i++) out.push(...none.push(frameResult(T0 + i * 200, { people: i % 2 ? 3 : 1, queue: null, entries: 1 }), 0.5));
  assert.equal(out.length, 0, 'الدقيقة ما تكتمل إلا بإطار من الدقيقة التالية أو بالإغلاق');
  out.push(...none.push(frameResult(T0 + 60_000, { people: 2, queue: null })));
  assert.equal(out.length, 1);
  const b = out[0]!;
  assert.deepEqual(b, { start: T0, frames: 300, peopleAvg: 2, peopleMax: 3, queueAvg: null, queueMax: null, entries: null, waitSeconds: null, cpuMs: 150 });
  assert.equal(checkBucket(b, { now: T0 + 2 * 60_000, firstPairedAt: T0 }), null);

  // منطقة بدون أي حركة دخول/خروج: وقت الانتظار null (ما نقدّر من فراغ)
  const still = new MinuteAggregator({ hasZone: true, hasLine: true });
  for (let i = 0; i < 300; i++) still.push(frameResult(T0 + i * 200, { people: 2, queue: 2 }));
  const [s] = still.flush(T0 + 60_000);
  assert.equal(s!.queueAvg, 2);
  assert.equal(s!.queueMax, 2);
  assert.equal(s!.entries, 0);
  assert.equal(s!.waitSeconds, null);
});

test('وقت الانتظار بقانون ليتل: طابور ٢ ومرور شخصين بالدقيقة = ٦٠ ثانية', () => {
  const agg = new MinuteAggregator({ hasZone: true, hasLine: false });
  const buckets: MinuteBucket[] = [];
  for (let i = 0; i < 5 * 300; i++) {
    const t = T0 + i * 200;
    // خروج كل ٣٠ ثانية، ودخول بنفس المعدل؛ نعد الأكبر منهما
    const departures = i % 150 === 75 ? 1 : 0;
    const arrivals = i % 150 === 10 ? 1 : 0;
    buckets.push(...agg.push(frameResult(t, { people: 3, queue: 2, departures, arrivals })));
  }
  buckets.push(...agg.flush(T0 + 5 * 60_000));
  assert.equal(buckets.length, 5);
  assert.equal(buckets.at(-1)!.waitSeconds, 60);
  for (const b of buckets) assert.equal(checkBucket(b, { now: T0 + 6 * 60_000, firstPairedAt: T0 }), null);

  // لو التتبع فقد نصف الخارجين: الداخلون يعطون المعدل الصحيح
  const lossy = new MinuteAggregator({ hasZone: true, hasLine: false });
  for (let i = 0; i < 5 * 300; i++) {
    const t = T0 + i * 200;
    lossy.push(frameResult(t, { people: 3, queue: 2, departures: i % 300 === 75 ? 1 : 0, arrivals: i % 150 === 10 ? 1 : 0 }));
  }
  assert.equal(lossy.flush(T0 + 5 * 60_000)[0]!.waitSeconds, 60);
});

test('السيناريو ٢١ في المحرك: انقطاع البث = لا دقائق مختلقة بعده', () => {
  const scene = new SyntheticScene({ startAt: T0, seed: 21, arrivalsPerMinute: 1.5, emptyStartSeconds: 0 });
  const an = new Analyzer({ width: SCENE_WIDTH, height: SCENE_HEIGHT, queueZone: SCENE_QUEUE_ZONE, entryLine: SCENE_ENTRY_LINE });
  const agg = new MinuteAggregator({ hasZone: true, hasLine: true });
  const buckets: MinuteBucket[] = [];
  // ٩٠ ثانية بث ثم ينقطع
  for (let i = 0; i < 90 * 5; i++) {
    const { frame, t } = scene.next();
    const r = an.process(frame, t);
    if (r) buckets.push(...agg.push(r));
  }
  assert.equal(buckets.length, 1, 'الدقيقة الأولى اكتملت');
  assert.deepEqual(agg.current, { start: T0 + CAMERA_BUCKET_MS, frames: 150 });
  // مرت عشر دقائق بدون إطارات: الإغلاق يُخرج نصف الدقيقة الحقيقي فقط، لا دقائق صفرية ولا تقديرات
  const flushed = agg.flush(T0 + 10 * 60_000);
  assert.equal(flushed.length, 1);
  assert.equal(flushed[0]!.start, T0 + CAMERA_BUCKET_MS);
  assert.equal(flushed[0]!.frames, 150);
  assert.deepEqual(agg.flush(T0 + 11 * 60_000), []);
  assert.equal(agg.current, null);
  // الدقيقة الأولى فيها أقل من ٣٠٠ إطار (بناء الخلفية)، وكل الحزم صالحة عند الخادم
  assert.ok(buckets[0]!.frames < 300 && buckets[0]!.frames > 200);
  for (const b of [...buckets, ...flushed]) assert.equal(checkBucket(b, { now: T0 + 10 * 60_000, firstPairedAt: T0 }), null);
});

test('تغيير الإعدادات: حذف منطقة الطابور يوقف أرقام الطابور', () => {
  const scene = new SyntheticScene({ startAt: T0, seed: 2, arrivalsPerMinute: 2, emptyStartSeconds: 0 });
  const an = new Analyzer({ width: SCENE_WIDTH, height: SCENE_HEIGHT, queueZone: SCENE_QUEUE_ZONE, entryLine: SCENE_ENTRY_LINE });
  assert.equal(an.hasZone, true);
  let last: FrameResult | null = null;
  for (let i = 0; i < 30 * 5; i++) {
    const { frame, t } = scene.next();
    last = an.process(frame, t) ?? last;
  }
  assert.notEqual(last!.queue, null);
  an.setConfig({ queueZone: null, entryLine: null });
  assert.equal(an.hasZone, false);
  assert.equal(an.hasLine, false);
  const { frame, t } = scene.next();
  const r = an.process(frame, t)!;
  assert.equal(r.queue, null);
  assert.equal(r.entries, 0);
  const agg = new MinuteAggregator({ hasZone: true, hasLine: true });
  agg.setConfig({ hasZone: false, hasLine: false });
  agg.push(r);
  const [b] = agg.flush(t + 60_000);
  assert.equal(b!.queueAvg, null);
  assert.equal(b!.entries, null);
  assert.equal(b!.waitSeconds, null);
});

test('الخصوصية: ما يخرج من المحرك أرقام دقيقة فقط، والحزمة ما تلمس ملفات ولا شبكة', () => {
  const r = evaluate({ condition: 'normal', minutes: 2 });
  assert.ok(r.frames > 0);
  const agg = new MinuteAggregator({ hasZone: true, hasLine: true });
  agg.push(frameResult(T0, { people: 4, queue: 2, entries: 1 }), 0.4);
  const [b] = agg.flush(T0 + 60_000);
  assert.deepEqual(Object.keys(b!).sort(), [...BUCKET_KEYS].sort());
  for (const v of Object.values(b!)) assert.ok(v === null || typeof v === 'number');
  assert.ok(JSON.stringify(b).length < 300);
  // نتيجة الإطار أرقام فقط
  const scene = new SyntheticScene({ startAt: T0, seed: 1, emptyStartSeconds: 0, arrivalsPerMinute: 3 });
  const an = new Analyzer({ width: SCENE_WIDTH, height: SCENE_HEIGHT, queueZone: SCENE_QUEUE_ZONE, entryLine: SCENE_ENTRY_LINE });
  let fr: FrameResult | null = null;
  for (let i = 0; i < 100; i++) {
    const x = scene.next();
    fr = an.process(x.frame, x.t) ?? fr;
  }
  assert.deepEqual(Object.keys(fr!).sort(), ['arrivals', 'departures', 'entries', 'people', 'queue', 't']);
  for (const v of Object.values(fr!)) assert.ok(v === null || typeof v === 'number');

  // ملفات الحزمة المبنية (غير الاختبارات): لا fs ولا شبكة ولا عمليات فرعية
  const dist = dirname(fileURLToPath(import.meta.url));
  const files = readdirSync(dist).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'));
  assert.ok(files.length >= 6);
  const banned = /\b(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"](?:node:)?(?:fs|fs\/promises|net|http|https|http2|dgram|tls|child_process|worker_threads|cluster)['"]/;
  for (const f of files) assert.doesNotMatch(readFileSync(join(dist, f), 'utf8'), banned, f);
  assert.doesNotMatch(readFileSync(join(dist, 'analyzer.js'), 'utf8'), /\bfetch\s*\(/);
});

test('التكلفة: زمن المعالج لكل إطار يُقاس', () => {
  const b = benchAnalyzer({ frames: 400, passes: 2 });
  assert.ok(b.frames > 0);
  assert.ok(b.msPerFrame > 0 && b.msPerFrame < 25, JSON.stringify(b));
  assert.ok(b.p95MsPerFrame >= b.msPerFrame * 0.5);
});
