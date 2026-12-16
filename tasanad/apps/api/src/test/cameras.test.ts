import './env.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { floorMinute, riyadhDateOf } from '@tasanad/domain';
import { boot, Client, createStaff, login, newPhone, onboard, uuid, type Ctx, type Onboarded } from './helpers.js';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { hashPassword } from '../common/crypto.js';
import { REPO_ROOT } from '../config.js';
import { resetRateLimits } from '../common/rate-limit.js';
import { CamerasService } from '../modules/cameras/cameras.service.js';

/**
 * الكاميرات الذكية (القسم ٣٧ والسيناريو ٢١):
 * ربط برمز مؤقت ثم رمز دائم تُحفظ بصمته فقط، حد الاشتراك، استلام أرقام مجمعة بمخطط صارم،
 * انقطاع البث ← «غير متصلة» بدون أي رقم جديد، مراقبة النبضة، الإيقاف وفك الربط، عزل المنشآت والفروع،
 * ساعات الذروة واقتراح الموظفين وتنبيه الطابور.
 */

let ctx: Ctx;
let shop: Onboarded;
let other: Onboarded;
let owner: Client;
let manager2: Client;
let cashier: Client;
let b1: string;
let b2: string;
let ownerPhone: string;

const MIN = 60_000;
const errCode = (r: { body: any }) => r.body?.error?.code;

before(async () => {
  ctx = await boot();
  const f = await createStaff(ctx.admin, 'FOUNDER');
  const founder = await login(ctx.base, f.email, f.password);
  shop = await onboard(ctx, founder, 'مقهى الكاميرات', { branches: 2, cameras: 2, products: [['قهوة', 'مشروبات', '12', '']] });
  other = await onboard(ctx, founder, 'منشأة أخرى بكاميرا', { branches: 1, cameras: 1, products: [['شاي', 'مشروبات', '8', '']] });
  owner = shop.merchant;
  [b1, b2] = shop.branchIds as [string, string];
  manager2 = await addMember(shop.tenantId, 'BRANCH_MANAGER', [b2]);
  cashier = await addMember(shop.tenantId, 'CASHIER', [b1]);
  ownerPhone = (await ctx.admin.query(`SELECT u.phone FROM tenants t JOIN users u ON u.id=t.owner_user_id WHERE t.id=$1`, [shop.tenantId])).rows[0].phone;
});
after(async () => {
  resetRateLimits();
  await ctx?.close();
});
beforeEach(() => resetRateLimits());

async function addMember(tenantId: string, role: string, branchIds: string[] | null): Promise<Client> {
  const phone = newPhone();
  const password = `Member${uuid().slice(0, 8)}1`;
  const u = await ctx.admin.query(`INSERT INTO users (full_name, phone, password_hash, phone_verified_at) VALUES ($1,$2,$3,now()) RETURNING id`, [
    `عضو ${role}`,
    phone,
    await hashPassword(password),
  ]);
  await ctx.admin.query(`INSERT INTO memberships (tenant_id, user_id, role, branch_ids, status) VALUES ($1,$2,$3,$4,'ACTIVE')`, [tenantId, u.rows[0].id, role, branchIds]);
  return login(ctx.base, phone, password);
}

const agent = (token: string) => new Client(ctx.base, { authorization: `Camera ${token}` });
const heartbeat = (over: Record<string, unknown> = {}) => ({ at: Date.now(), streamUp: true, fps: 5, latencyMs: 180, droppedFrames: 0, reconnects: 0, ...over });
const bucket = (start: number, over: Record<string, unknown> = {}) => ({
  start,
  frames: 300,
  peopleAvg: 4.4,
  peopleMax: 7,
  queueAvg: 2,
  queueMax: 3,
  entries: 6,
  waitSeconds: 120,
  cpuMs: 900,
  ...over,
});
const ingest = (token: string, buckets: unknown[] = [], hb: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  agent(token).post('/cameras/agent/ingest', { source: 'SYNTHETIC', heartbeat: heartbeat(hb), buckets, ...extra });

/** ينشئ كاميرا ويربطها، ويقدّم أول ربط ٣ ساعات (حتى تُقبل دقائق سابقة في الاختبار) */
async function pairedCamera(by: Client, branchId: string, name: string): Promise<{ id: string; token: string }> {
  const c = await by.post('/cameras', { branchId, name });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const p = await new Client(ctx.base).post('/cameras/agent/pair', { code: c.body.pairing.code });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  await ctx.admin.query(`UPDATE cameras SET first_paired_at = now() - interval '3 hours' WHERE id=$1`, [c.body.camera.id]);
  return { id: c.body.camera.id, token: p.body.token };
}

async function statCount(cameraId: string): Promise<number> {
  return (await ctx.admin.query(`SELECT count(*)::int AS n FROM camera_stats WHERE camera_id=$1`, [cameraId])).rows[0].n;
}
async function eventKinds(cameraId: string): Promise<string[]> {
  return (await ctx.admin.query(`SELECT kind FROM camera_events WHERE camera_id=$1 ORDER BY at, kind`, [cameraId])).rows.map((r) => r.kind);
}
async function listed(by: Client, id: string) {
  const r = await by.get('/cameras');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.cameras.find((c: any) => c.id === id);
}
async function outbox(template: string): Promise<any[]> {
  return (await ctx.admin.query(`SELECT recipient, payload, dedupe_key FROM notification_outbox WHERE tenant_id=$1 AND template=$2 ORDER BY created_at`, [shop.tenantId, template])).rows;
}
/** يفك ربط كل كاميرات المنشأة الأولى (كل اختبار يبدأ بحد كامل) */
async function revokeAll() {
  const r = await owner.get('/cameras');
  for (const c of r.body.cameras) if (c.status !== 'REVOKED') assert.equal((await owner.req('DELETE', `/cameras/${c.id}`)).status, 200);
}

test('الربط برمز مؤقت يُعرض مرة، الرمز الدائم تُحفظ بصمته فقط، وحد الاشتراك يُفرض حتى مع الطلبات المتزامنة', async () => {
  assert.equal((await cashier.get('/cameras')).status, 403, 'الكاشير ما عنده مشاهدة الكاميرات');
  assert.equal((await manager2.post('/cameras', { branchId: b2, name: 'كاميرا المدير' })).status, 403, 'مدير الفرع يشاهد فقط');
  assert.equal((await owner.post('/cameras', { branchId: other.branchIds[0], name: 'فرع غيري' })).status, 404, 'فرع منشأة ثانية');

  const c = await owner.post('/cameras', { branchId: b1, name: 'كاميرا الكاشير' });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const code: string = c.body.pairing.code;
  assert.match(code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(c.body.camera.connection, 'NEVER');
  assert.equal(c.body.camera.paired, false);
  assert.ok(c.body.camera.pairingExpiresAt);
  const id = c.body.camera.id;
  const rowText = async () => JSON.stringify((await ctx.admin.query(`SELECT * FROM cameras WHERE id=$1`, [id])).rows[0]);
  assert.ok(!(await rowText()).includes(code.replace('-', '')), 'رمز الربط ما يُحفظ كنص');

  const wrong = await new Client(ctx.base).post('/cameras/agent/pair', { code: 'AAAA-BBBB' });
  assert.equal(wrong.status, 400);
  assert.equal(errCode(wrong), 'INVALID_CODE');
  // الرمز يُقبل بحروف صغيرة وبدون الشرطة
  const p = await new Client(ctx.base).post('/cameras/agent/pair', { code: code.replace('-', '').toLowerCase() });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  assert.equal(p.body.cameraId, id);
  assert.match(p.body.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(p.body.config.bucketSeconds, 60);
  assert.ok(!(await rowText()).includes(p.body.token), 'الرمز الدائم ما يُحفظ كنص');
  const again = await new Client(ctx.base).post('/cameras/agent/pair', { code });
  assert.equal(again.status, 400, 'رمز الربط يُستخدم مرة واحدة');
  const cfg = await agent(p.body.token).get('/cameras/agent/config');
  assert.equal(cfg.status, 200, JSON.stringify(cfg.body));
  assert.equal(cfg.body.status, 'ACTIVE');
  assert.equal((await agent('x'.repeat(43)).get('/cameras/agent/config')).status, 401);
  assert.equal((await new Client(ctx.base).get('/cameras/agent/config')).status, 401);

  // الحد: الاشتراك فيه كاميرتان
  const second = await owner.post('/cameras', { branchId: b2, name: 'كاميرا الباب' });
  assert.equal(second.status, 201);
  const third = await owner.post('/cameras', { branchId: b2, name: 'كاميرا ثالثة' });
  assert.equal(third.status, 409);
  assert.equal(errCode(third), 'CAMERA_LIMIT_REACHED');
  assert.deepEqual(third.body.error.details, { limit: 2, used: 2 });
  const list = await owner.get('/cameras');
  assert.deepEqual(list.body.quota, { limit: 2, used: 2 });

  // فك الربط يحرر مكانًا واحدًا؛ طلبان متزامنان ← واحد فقط ينجح
  assert.equal((await owner.req('DELETE', `/cameras/${second.body.camera.id}`)).status, 200);
  const [r1, r2] = await Promise.all([owner.post('/cameras', { branchId: b2, name: 'متزامنة ١' }), owner.post('/cameras', { branchId: b2, name: 'متزامنة ٢' })]);
  assert.deepEqual([r1.status, r2.status].sort(), [201, 409]);
  assert.equal((await ctx.admin.query(`SELECT count(*)::int AS n FROM cameras WHERE tenant_id=$1 AND status <> 'REVOKED'`, [shop.tenantId])).rows[0].n, 2);
  await revokeAll();
});

test('سيناريو ٢١: انقطاع بث كاميرا ← «غير متصلة» بدون اختلاق أي رقم جديد', async () => {
  const cam = await pairedCamera(owner, b1, 'كاميرا الطابور');
  const t0 = floorMinute(Date.now()) - 4 * MIN;
  const first = await ingest(cam.token, [bucket(t0), bucket(t0 + MIN), bucket(t0 + 2 * MIN, { peopleAvg: 5.2, peopleMax: 8 })]);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.accepted, 3);
  assert.deepEqual(first.body.rejected, []);

  const sent = [t0, t0 + MIN, t0 + 2 * MIN];
  const lst = await owner.get('/cameras');
  let c = lst.body.cameras.find((x: any) => x.id === cam.id);
  assert.equal(c.connection, 'ONLINE');
  assert.deepEqual(c.current, { people: 5, queue: 2, at: t0 + 2 * MIN });
  assert.equal(c.today.minutes, sent.filter((s) => riyadhDateOf(s) === lst.body.date).length);

  // خدمة التحليل تبلغ أن البث انقطع
  const cut = await ingest(cam.token, [], { streamUp: false, fps: 0 });
  assert.equal(cut.status, 200, JSON.stringify(cut.body));
  c = await listed(owner, cam.id);
  assert.equal(c.connection, 'OFFLINE');
  assert.equal(c.offlineReason, 'STREAM_LOST');
  assert.equal(c.current, null, 'ما يظهر رقم «الآن» لكاميرا غير متصلة حتى لو آخر دقيقة حديثة');
  assert.ok(c.lastSeenAt, 'آخر اتصال يظهر');
  assert.equal(await statCount(cam.id), 3, 'ما انضاف أي سطر أرقام');

  // نبضات أخرى والبث مقطوع: لا أحداث مكررة ولا أرقام
  for (let i = 0; i < 3; i++) assert.equal((await ingest(cam.token, [], { streamUp: false, fps: 0 })).status, 200);
  assert.equal(await statCount(cam.id), 3);
  assert.deepEqual((await eventKinds(cam.id)).filter((k) => k === 'STREAM_LOST'), ['STREAM_LOST']);
  const alerts = (await outbox('CAMERA_OFFLINE')).filter((m) => m.payload.camera === 'كاميرا الطابور');
  assert.equal(alerts.length, 1, 'تنبيه واحد لصاحب المنشأة');
  assert.equal(alerts[0].recipient, ownerPhone);

  // التفاصيل: الساعات بدون دقائق كلها «لا بيانات» (null) وليست صفرًا
  const day = riyadhDateOf(t0);
  const inDay = sent.filter((s) => riyadhDateOf(s) === day).length;
  const d = await owner.get(`/cameras/${cam.id}?date=${day}`);
  assert.equal(d.status, 200, JSON.stringify(d.body));
  assert.equal(d.body.hours.length, 24);
  assert.equal(d.body.summary.minutes, inDay);
  assert.equal(d.body.summary.entries, 6 * inDay);
  assert.equal(d.body.current, null);
  assert.equal(d.body.synthetic, true);
  for (const h of d.body.hours) {
    if (h.minutes === 0) assert.deepEqual([h.peopleAvg, h.peopleMax, h.queueAvg, h.entries, h.waitSeconds], [null, null, null, null, null], `الساعة ${h.hour}`);
  }
  assert.equal(d.body.hours.reduce((n: number, h: any) => n + h.minutes, 0), inDay);
  assert.ok(d.body.events.some((e: any) => e.kind === 'STREAM_LOST'));

  // رجع البث: حدث اتصال، والأرقام الجديدة فقط من دقائق فيها إطارات
  const back = await ingest(cam.token, [bucket(t0 + 3 * MIN)]);
  assert.equal(back.body.accepted, 1);
  assert.equal((await listed(owner, cam.id)).connection, 'ONLINE');
  assert.equal((await eventKinds(cam.id)).filter((k) => k === 'ONLINE').length, 2);
  await revokeAll();
});

test('مراقبة النبضة: كاميرا ما وصلت نبضتها ٩٠ ثانية ← غير متصلة بحدث وتنبيه، والموقوفة ما تُراقَب', async () => {
  const svc = ctx.app.get(CamerasService);
  const a = await pairedCamera(owner, b1, 'كاميرا الصالة');
  const b = await pairedCamera(owner, b2, 'كاميرا المدخل');
  assert.equal((await ingest(a.token)).status, 200);
  assert.equal((await ingest(b.token)).status, 200);
  assert.equal((await owner.post(`/cameras/${b.id}/pause`)).status, 200);
  assert.deepEqual(await svc.monitor(), { offline: 0 }, 'النبضة حديثة');

  // آخر نبضة قبل دقيقتين
  await ctx.admin.query(`UPDATE cameras SET last_seen_at = now() - interval '2 minutes' WHERE id = ANY($1)`, [[a.id, b.id]]);
  const c = await listed(owner, a.id);
  assert.equal(c.connection, 'OFFLINE');
  assert.equal(c.offlineReason, 'NO_HEARTBEAT');
  assert.equal(c.current, null);
  assert.deepEqual(await svc.monitor(), { offline: 1 }, 'الموقوفة ما تنحسب');
  assert.deepEqual(await svc.monitor(), { offline: 0 }, 'مرة واحدة فقط');
  assert.ok((await eventKinds(a.id)).includes('NO_HEARTBEAT'));
  assert.ok(!(await eventKinds(b.id)).includes('NO_HEARTBEAT'));
  assert.equal((await outbox('CAMERA_OFFLINE')).filter((m) => m.payload.camera === 'كاميرا الصالة').length, 1);
  assert.equal((await listed(owner, b.id)).connection, 'PAUSED');
  await revokeAll();
});

test('قواعد الدقيقة: منتهية، بعد الربط، خلال ٢٤ ساعة، متسقة، ولا تُعدّل بعد استلامها', async () => {
  const cam = await pairedCamera(owner, b1, 'كاميرا القواعد');
  const now = Date.now();
  const m = floorMinute(now);
  const r = await ingest(cam.token, [
    bucket(m - 10 * MIN + 30_000),
    bucket(m + MIN),
    bucket(m - 25 * 60 * MIN),
    bucket(m - 4 * 60 * MIN),
    bucket(m - 9 * MIN, { peopleAvg: 8, peopleMax: 7 }),
    bucket(m - 8 * MIN, { queueMax: 9, peopleMax: 7 }),
    bucket(m - 7 * MIN, { queueAvg: null, queueMax: null, waitSeconds: 60 }),
    bucket(m - 6 * MIN, { queueAvg: 1, queueMax: null }),
    bucket(m - 5 * MIN, { queueAvg: null, queueMax: null, waitSeconds: null, entries: null }),
  ]);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(
    r.body.rejected.map((x: any) => x.problem),
    ['NOT_ALIGNED', 'NOT_FINISHED', 'TOO_OLD', 'BEFORE_PAIRING', 'INCONSISTENT', 'INCONSISTENT', 'INCONSISTENT', 'INCONSISTENT'],
  );
  assert.equal(r.body.accepted, 1);
  const kept = (await ctx.admin.query(`SELECT queue_avg, queue_max, entries, wait_seconds FROM camera_stats WHERE camera_id=$1`, [cam.id])).rows[0];
  assert.deepEqual(kept, { queue_avg: null, queue_max: null, entries: null, wait_seconds: null }, 'بدون منطقة طابور وخط دخول: فارغة، لا أصفار');

  // إعادة إرسال نفس الدقيقة بأرقام مختلفة: تُتجاهل، والأصل يبقى
  const dup = await ingest(cam.token, [bucket(m - 5 * MIN, { peopleAvg: 50, peopleMax: 60 })]);
  assert.deepEqual([dup.body.accepted, dup.body.duplicates], [0, 1]);
  assert.equal((await ctx.admin.query(`SELECT people_max FROM camera_stats WHERE camera_id=$1`, [cam.id])).rows[0].people_max, 7);
  // طبقتان: أدوار التطبيق ما عندها صلاحية التعديل أصلًا، وحتى مالك القاعدة يمنعه المشغّل
  await assert.rejects(ctx.admin.query(`UPDATE camera_stats SET people_max = 1 WHERE camera_id=$1`, [cam.id]), /permission denied/);
  await assert.rejects(ctx.admin.query(`DELETE FROM camera_events WHERE camera_id=$1`, [cam.id]), /permission denied/);
  const dbOwner = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_OWNER, max: 1 });
  try {
    for (const sql of [
      `UPDATE camera_stats SET people_max = 1 WHERE camera_id=$1`,
      `DELETE FROM camera_stats WHERE camera_id=$1`,
      `UPDATE camera_events SET kind='ONLINE' WHERE camera_id=$1`,
    ]) {
      const c = await dbOwner.connect();
      try {
        await c.query('BEGIN');
        // العزل مفروض حتى على مالك الجداول: نحدد المنشأة حتى تصل العملية للمشغّل
        await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [shop.tenantId]);
        await assert.rejects(c.query(sql, [cam.id]), /APPEND_ONLY/, sql);
      } finally {
        await c.query('ROLLBACK').catch(() => undefined);
        c.release();
      }
    }
  } finally {
    await dbOwner.end();
  }

  // دقيقة بدون إطارات ما تُقبل أصلًا (ما فيه «صفر» مختلق)
  const zero = await ingest(cam.token, [bucket(m - 3 * MIN, { frames: 0, peopleAvg: 0, peopleMax: 0 })]);
  assert.equal(zero.status, 400);
  // ساعة جهاز التحليل لازم تطابق الخادم
  const skew = await ingest(cam.token, [], { at: Date.now() - 10 * MIN });
  assert.equal(errCode(skew), 'CLOCK_SKEW');
  assert.equal(await statCount(cam.id), 1);
  await revokeAll();
});

test('الخصوصية: الاستلام يرفض أي حقل غير الأرقام المجمعة، والحجم محدود، وما فيه عمود لصورة أو هوية', async () => {
  const cam = await pairedCamera(owner, b1, 'كاميرا الخصوصية');
  const m = floorMinute(Date.now()) - 2 * MIN;
  const tiny = 'data:image/jpeg;base64,' + 'A'.repeat(200);
  const attempts = [
    await ingest(cam.token, [bucket(m)], {}, { snapshot: tiny }),
    await ingest(cam.token, [bucket(m, { faces: [{ x: 1, y: 2 }] })]),
    await ingest(cam.token, [bucket(m, { trackIds: ['p1', 'p2'] })]),
    await ingest(cam.token, [bucket(m)], { frame: tiny }),
  ];
  for (const a of attempts) {
    assert.equal(a.status, 400, JSON.stringify(a.body));
    assert.equal(errCode(a), 'VALIDATION_FAILED');
  }
  const big = await agent(cam.token).post('/cameras/agent/ingest', { source: 'SYNTHETIC', heartbeat: heartbeat(), buckets: [], pad: 'x'.repeat(40_000) });
  assert.equal(big.status, 413);
  assert.equal(errCode(big), 'PAYLOAD_TOO_LARGE');
  assert.equal(await statCount(cam.id), 0);

  // بنية القاعدة: لا جداول للإطارات أو اللقطات أو الوجوه، ولا أعمدة ثنائية إلا بصمتي الرمز
  const tables = await ctx.admin.query(`SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name ~ '(frame|snapshot|face|video|recording|biometric)'`);
  assert.deepEqual(tables.rows, []);
  const cols = await ctx.admin.query(
    `SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema='public' AND table_name LIKE 'camera%' ORDER BY table_name, column_name`,
  );
  const binary = cols.rows.filter((c) => c.data_type === 'bytea').map((c) => `${c.table_name}.${c.column_name}`).sort();
  assert.deepEqual(binary, ['cameras.pairing_hash', 'cameras.token_hash']);
  const texts = cols.rows.filter((c) => c.data_type === 'text').map((c) => `${c.table_name}.${c.column_name}`).sort();
  assert.deepEqual(texts, ['camera_events.kind', 'cameras.link_state', 'cameras.name', 'cameras.source', 'cameras.status']);
  const json = cols.rows.filter((c) => c.data_type === 'jsonb').map((c) => `${c.table_name}.${c.column_name}`).sort();
  assert.deepEqual(json, ['camera_events.data']);
  await assert.rejects(
    ctx.admin.query(`INSERT INTO camera_events (tenant_id, camera_id, kind, data) VALUES ($1,$2,'UPDATED',$3)`, [shop.tenantId, cam.id, JSON.stringify({ blob: 'x'.repeat(2000) })]),
    /camera_events_data_check|check constraint/,
  );

  // المشهد الاصطناعي ممنوع في الإنتاج
  const svc = ctx.app.get(CamerasService) as unknown as { cfg: { env: string } };
  const cfg = svc.cfg;
  svc.cfg = { ...cfg, env: 'production' };
  try {
    const prod = await ingest(cam.token, [bucket(m)]);
    assert.equal(errCode(prod), 'SYNTHETIC_NOT_ALLOWED');
  } finally {
    svc.cfg = cfg;
  }
  assert.equal(await statCount(cam.id), 0);
  await revokeAll();
});

test('الإيقاف يوقف الاستلام، الاستئناف ينتظر الاتصال، فك الربط يوقف الرمز فورًا، وإعادة الربط تستبدله', async () => {
  const cam = await pairedCamera(owner, b1, 'كاميرا الإيقاف');
  const m = floorMinute(Date.now()) - 2 * MIN;
  assert.equal((await ingest(cam.token, [bucket(m - MIN)])).body.accepted, 1);
  const paused = await owner.post(`/cameras/${cam.id}/pause`);
  assert.equal(paused.status, 200);
  assert.equal(paused.body.connection, 'PAUSED');
  const blocked = await ingest(cam.token, [bucket(m)]);
  assert.equal(blocked.status, 409);
  assert.equal(errCode(blocked), 'ANALYSIS_PAUSED');
  assert.equal((await agent(cam.token).get('/cameras/agent/config')).body.status, 'PAUSED', 'خدمة التحليل تعرف أنها موقوفة');
  assert.equal(await statCount(cam.id), 1);

  const resumed = await owner.post(`/cameras/${cam.id}/resume`);
  assert.equal(resumed.body.connection, 'NEVER', 'بانتظار أول نبضة بعد الاستئناف');
  assert.equal((await ingest(cam.token, [bucket(m)])).body.accepted, 1);
  assert.equal((await listed(owner, cam.id)).connection, 'ONLINE');

  // إعادة الربط: رمز جديد، والقديم يتوقف
  const code = await owner.post(`/cameras/${cam.id}/pairing-code`);
  assert.equal(code.status, 200, JSON.stringify(code.body));
  assert.equal((await agent(cam.token).get('/cameras/agent/config')).status, 200, 'القديم يعمل لين يُستخدم الجديد');
  const p = await new Client(ctx.base).post('/cameras/agent/pair', { code: code.body.code });
  assert.equal(p.status, 200);
  assert.equal((await agent(cam.token).get('/cameras/agent/config')).status, 401);
  assert.equal((await agent(p.body.token).get('/cameras/agent/config')).status, 200);

  const del = await owner.req('DELETE', `/cameras/${cam.id}`);
  assert.equal(del.status, 200);
  assert.equal((await ingest(p.body.token, [])).status, 401, 'فك الربط يوقف الرمز فورًا');
  assert.equal(errCode(await owner.post(`/cameras/${cam.id}/pairing-code`)), 'CAMERA_REVOKED');
  assert.equal(errCode(await owner.post(`/cameras/${cam.id}/resume`)), 'CAMERA_REVOKED');
  const row = (await ctx.admin.query(`SELECT status, token_hash, pairing_hash FROM cameras WHERE id=$1`, [cam.id])).rows[0];
  assert.deepEqual(row, { status: 'REVOKED', token_hash: null, pairing_hash: null });
  assert.equal(await statCount(cam.id), 2, 'الأرقام السابقة تبقى للتقارير');
  assert.deepEqual(
    (await eventKinds(cam.id)).filter((k) => ['PAUSED', 'RESUMED', 'REVOKED', 'PAIRED'].includes(k)),
    ['PAIRED', 'PAUSED', 'RESUMED', 'PAIRED', 'REVOKED'],
  );
});

test('العزل: منشأة ثانية ما تشوف ولا تعدل، ومدير الفرع يشوف فرعه فقط، والمنشأة الموقوفة ما يُقبل لها استلام', async () => {
  const a = await pairedCamera(owner, b1, 'كاميرا فرع ١');
  const b = await pairedCamera(owner, b2, 'كاميرا فرع ٢');
  const stranger = other.merchant;
  assert.equal((await stranger.get(`/cameras/${a.id}`)).status, 404);
  assert.equal((await stranger.req('PATCH', `/cameras/${a.id}`, { name: 'اختراق' })).status, 404);
  assert.equal((await stranger.post(`/cameras/${a.id}/pause`)).status, 404);
  assert.equal((await stranger.get('/cameras')).body.cameras.length, 0);

  const mine = await manager2.get('/cameras');
  assert.equal(mine.status, 200);
  assert.deepEqual(mine.body.cameras.filter((c: any) => c.status !== 'REVOKED').map((c: any) => c.id), [b.id]);
  assert.ok(mine.body.cameras.every((c: any) => c.branchId === b2), 'كاميرات فرعه فقط حتى المفكوكة');
  assert.equal((await manager2.get(`/cameras/${a.id}`)).status, 403);
  assert.equal((await manager2.get(`/cameras/${b.id}`)).status, 200);
  assert.equal((await manager2.post(`/cameras/${b.id}/pause`)).status, 403, 'الإيقاف لمن عنده إدارة الكاميرات');

  await ctx.admin.query(`UPDATE tenants SET status='SUSPENDED' WHERE id=$1`, [shop.tenantId]);
  try {
    const r = await ingest(a.token, [bucket(floorMinute(Date.now()) - 2 * MIN)]);
    assert.equal(r.status, 403);
    assert.equal(errCode(r), 'TENANT_NOT_ACTIVE');
  } finally {
    await ctx.admin.query(`UPDATE tenants SET status='ACTIVE' WHERE id=$1`, [shop.tenantId]);
  }
  assert.equal(await statCount(a.id), 0);
  await revokeAll();
});

test('المناطق وساعات الذروة واقتراح الموظفين ومقارنة الفروع وتنبيه الطابور', async () => {
  const cam = await pairedCamera(owner, b1, 'كاميرا الكاونتر');
  const bad = await owner.req('PATCH', `/cameras/${cam.id}`, { queueZone: { x: 90, y: 10, w: 20, h: 20 } });
  assert.equal(errCode(bad), 'INVALID_ZONE');
  assert.equal(errCode(await owner.req('PATCH', `/cameras/${cam.id}`, { entryLine: { x1: 10, y1: 10, x2: 12, y2: 11 } })), 'INVALID_LINE');
  const zoned = await owner.req('PATCH', `/cameras/${cam.id}`, { queueZone: { x: 55, y: 20, w: 40, h: 60 }, entryLine: { x1: 15, y1: 10, x2: 15, y2: 90 } });
  assert.equal(zoned.status, 200, JSON.stringify(zoned.body));
  assert.deepEqual(zoned.body.queueZone, { x: 55, y: 20, w: 40, h: 60 });
  assert.deepEqual((await agent(cam.token).get('/cameras/agent/config')).body.entryLine, { x1: 15, y1: 10, x2: 15, y2: 90 });

  // بدون معدل خدمة: ما فيه اقتراح موظفين (ما نخترع رقم)
  const none = await owner.get(`/cameras/${cam.id}/insights?days=7`);
  assert.equal(none.status, 200);
  assert.equal(none.body.staffing, null);
  assert.deepEqual(none.body.peaks, []);

  const s = await owner.put('/cameras/settings', { queueAlertLength: 4, servicePerStaffHour: 20 });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.equal((await manager2.put('/cameras/settings', { queueAlertLength: 2, servicePerStaffHour: null })).status, 403);

  // ٤٠ دقيقة متتالية قبل ساعتين: داخلان كل دقيقة ← ١٢٠ بالساعة ← ٦ موظفين (١٢٠ ÷ ٢٠)
  const h0 = floorMinute(Date.now()) - 150 * MIN;
  const series = Array.from({ length: 40 }, (_, i) => bucket(h0 + i * MIN, { entries: 2, peopleAvg: 6, peopleMax: 9, queueAvg: 1, queueMax: 2 }));
  const r = await ingest(cam.token, series);
  assert.equal(r.body.accepted, 40, JSON.stringify(r.body));
  const ins = await owner.get(`/cameras/${cam.id}/insights?days=7`);
  assert.equal(ins.body.minutes, 40);
  const busy = ins.body.profile.filter((p: any) => p.minutes > 0);
  const main = busy.find((p: any) => p.minutes >= 30);
  if (main) {
    assert.equal(main.arrivalsPerHour, 120);
    assert.deepEqual(ins.body.peaks.map((p: any) => p.hour), [main.hour]);
    assert.equal(ins.body.staffing.find((x: any) => x.hour === main.hour).staff, 6);
  } else {
    // الأربعون دقيقة انقسمت على ساعتين بأقل من ٣٠ دقيقة لكل وحدة: ما فيه ذروة ولا اقتراح (تغطية غير كافية)
    assert.deepEqual(ins.body.peaks, []);
    for (const x of ins.body.staffing) assert.equal(x.staff, null);
  }
  for (const x of ins.body.staffing.filter((x: any) => !busy.some((p: any) => p.hour === x.hour))) assert.equal(x.staff, null, 'ساعة بلا أرقام: بلا اقتراح');
  assert.equal(errCode(await owner.get(`/cameras/${cam.id}/insights?days=3`)), 'VALIDATION_FAILED');

  const from = riyadhDateOf(h0);
  const to = riyadhDateOf(Date.now());
  const cmp = await owner.get(`/cameras/compare?from=${from}&to=${to}`);
  assert.equal(cmp.status, 200, JSON.stringify(cmp.body));
  const row = cmp.body.branches.find((x: any) => x.branchId === b1);
  // كل كاميرات الفرع (ومنها كاميرات الاختبارات السابقة المفكوكة) في الفترة
  const expected = (
    await ctx.admin.query(
      `SELECT count(*)::int AS minutes, sum(s.entries)::int AS entries, max(s.people_max) AS people_max FROM camera_stats s JOIN cameras c ON c.id=s.camera_id
       WHERE c.branch_id=$1 AND s.bucket_start >= ($2::date::timestamp AT TIME ZONE 'Asia/Riyadh') AND s.bucket_start < (($3::date + 1)::timestamp AT TIME ZONE 'Asia/Riyadh')`,
      [b1, from, to],
    )
  ).rows[0];
  assert.ok(expected.minutes >= 40);
  assert.deepEqual([row.minutes, row.entries, row.peopleMax, row.cameras], [expected.minutes, expected.entries, expected.people_max, 1]);
  assert.equal(errCode(await owner.get(`/cameras/compare?from=2026-01-01&to=2026-03-01`)), 'INVALID_RANGE');

  // تنبيه الطابور: ٣ دقائق متتالية حديثة فوق الحد ← تنبيه واحد (وبعدها مهلة ٣٠ دقيقة)
  const m = floorMinute(Date.now());
  const q = (start: number, queueMax: number) => bucket(start, { peopleAvg: 6, peopleMax: 9, queueAvg: queueMax - 0.5, queueMax });
  await ingest(cam.token, [q(m - 4 * MIN, 5), q(m - 3 * MIN, 3)]);
  assert.equal((await outbox('CAMERA_QUEUE_ALERT')).length, 0, 'دقيقة تحت الحد تكسر التتابع');
  await ingest(cam.token, [q(m - 2 * MIN, 5)]);
  assert.equal((await outbox('CAMERA_QUEUE_ALERT')).length, 0);
  // تتابع جديد على كاميرا ثانية: ٣ دقائق متتالية كلها فوق الحد
  const cam2 = await pairedCamera(owner, b2, 'كاميرا الطابور ٢');
  await ingest(cam2.token, [q(m - 4 * MIN, 4), q(m - 3 * MIN, 6), q(m - 2 * MIN, 5)]);
  const alerts = await outbox('CAMERA_QUEUE_ALERT');
  assert.equal(alerts.length, 1, JSON.stringify(alerts));
  assert.deepEqual([alerts[0].payload.queue, alerts[0].payload.threshold, alerts[0].recipient], [4, 4, ownerPhone]);
  await ingest(cam2.token, [q(m - MIN, 7)]);
  assert.equal((await outbox('CAMERA_QUEUE_ALERT')).length, 1, 'مهلة بين التنبيهات');
  assert.ok((await eventKinds(cam2.id)).includes('QUEUE_ALERT'));
  await revokeAll();
});

test('لوحة المؤسس: عدد الكاميرات واستهلاك المعالجة (مفصول بين الاصطناعي والحقيقي)', async () => {
  const f = await createStaff(ctx.admin, 'FOUNDER');
  const founder = await login(ctx.base, f.email, f.password);
  const r = await founder.get('/os/cameras');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.counts.revoked >= 1);
  const synthetic = r.body.usage.find((u: any) => u.synthetic === true);
  assert.ok(synthetic.minutes > 0 && synthetic.frames > 0 && synthetic.cpuMs > 0);
  assert.equal(r.body.usage.some((u: any) => u.synthetic === false), false, 'ما فيه بث حقيقي في الاختبار');
  assert.equal((await owner.get('/os/cameras')).status, 403);
});

const run = promisify(execFile);
const WORKER = join(REPO_ROOT, 'apps', 'vision', 'dist', 'main.js');

/** يشغّل خدمة التحليل المنفصلة (apps/vision) كعملية مستقلة، ببيئة فيها الرمز فقط */
async function worker(args: string[], token?: string): Promise<{ code: number; stdout: string; stderr: string }> {
  assert.ok(existsSync(WORKER), 'ابنِ خدمة التحليل أولًا: pnpm --filter @tasanad/vision-worker run build');
  try {
    const r = await run(process.execPath, [WORKER, ...args], { env: { PATH: process.env.PATH ?? '', ...(token ? { CAMERA_TOKEN: token } : {}) }, timeout: 120_000 });
    return { code: 0, stdout: r.stdout, stderr: r.stderr };
  } catch (e) {
    const x = e as { code?: number; stdout?: string; stderr?: string };
    return { code: typeof x.code === 'number' ? x.code : -1, stdout: x.stdout ?? '', stderr: x.stderr ?? '' };
  }
}

test('خدمة التحليل المنفصلة من أولها لآخرها: ربط ← تحليل مشهد اصطناعي ← انقطاع ← لا أرقام بعده ← إيقاف وفك ربط', async () => {
  await revokeAll();
  const c = await owner.post('/cameras', { branchId: b1, name: 'كاميرا الخدمة المنفصلة' });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const id: string = c.body.camera.id;
  // نفس تخطيط المشهد الاصطناعي: الطابور أمام الكاونتر وخط الدخول عند الباب
  const z = await owner.req('PATCH', `/cameras/${id}`, { queueZone: { x: 35, y: 25, w: 60, h: 50 }, entryLine: { x1: 15, y1: 90, x2: 15, y2: 10 } });
  assert.equal(z.status, 200, JSON.stringify(z.body));

  const paired = await worker(['pair', '--api', ctx.base, '--code', c.body.pairing.code]);
  assert.equal(paired.code, 0, paired.stderr);
  const p = JSON.parse(paired.stdout);
  assert.equal(p.cameraId, id);
  assert.match(p.token, /^[A-Za-z0-9_-]{43}$/);
  assert.ok(!paired.stderr.includes(p.token), 'الرمز ما يظهر في السجلات');
  await ctx.admin.query(`UPDATE cameras SET first_paired_at = now() - interval '2 hours' WHERE id=$1`, [id]);

  // ٣٠ دقيقة افتراضية، والبث ينقطع بعد ٢٠ دقيقة
  const r = await worker(['replay', '--api', ctx.base, '--minutes', '30', '--cut-after', '20', '--seed', '11'], p.token);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(!r.stderr.includes(p.token));
  const s = JSON.parse(r.stdout);
  assert.equal(s.end, 'done');
  assert.equal(s.streamUp, false);
  assert.equal(s.buckets, 20, 'عشرون دقيقة فيها إطارات فقط');
  assert.equal(s.accepted, 20);
  assert.equal(s.rejected, 0);
  assert.equal(s.frames, 20 * 60 * 5);

  const rows = (
    await ctx.admin.query(`SELECT extract(epoch FROM bucket_start)*1000 AS s, frames, people_avg, queue_avg, entries, wait_seconds, synthetic FROM camera_stats WHERE camera_id=$1 ORDER BY bucket_start`, [id])
  ).rows;
  assert.equal(rows.length, 20);
  assert.ok(rows.every((x) => x.synthetic === true), 'معلّمة تجريبية');
  const first = Number(rows[0].s);
  const last = Number(rows.at(-1).s);
  assert.equal(last - first, 19 * MIN, 'دقائق متتالية بدون فجوات');
  assert.ok(last + MIN <= floorMinute(Date.now()) - 9 * MIN, 'ولا دقيقة بعد الانقطاع (آخر ١٠ دقائق بلا أرقام)');
  assert.ok(rows[0].frames < 300 && rows.slice(1).every((x) => x.frames === 300), 'الدقيقة الأولى ناقصة بقدر بناء الخلفية فقط');
  assert.ok(rows.some((x) => Number(x.people_avg) > 0) && rows.some((x) => x.entries > 0) && rows.some((x) => x.queue_avg !== null));

  const cam = await listed(owner, id);
  assert.equal(cam.connection, 'OFFLINE');
  assert.equal(cam.offlineReason, 'STREAM_LOST');
  assert.equal(cam.current, null, 'لا «الآن» لكاميرا منقطعة');
  const kinds = await eventKinds(id);
  for (const k of ['PAIRED', 'ONLINE', 'STREAM_LOST']) assert.ok(kinds.includes(k), k);
  assert.ok((await outbox('CAMERA_OFFLINE')).some((m) => m.payload.camera === 'كاميرا الخدمة المنفصلة'));

  // إعادة الإرسال (نفس النافذة تقريبًا): مكرر ولا يتغير شيء
  const again = await worker(['replay', '--api', ctx.base, '--minutes', '30', '--cut-after', '20', '--seed', '11'], p.token);
  assert.equal(again.code, 0, again.stderr);
  const s2 = JSON.parse(again.stdout);
  assert.ok(s2.duplicates >= 18 && s2.accepted <= 2, again.stdout);
  assert.equal(await statCount(id), 20 + s2.accepted);

  // صاحب المنشأة أوقف التحليل: الخدمة ما ترسل شيئًا
  assert.equal((await owner.post(`/cameras/${id}/pause`)).status, 200);
  const before = await statCount(id);
  const paused = await worker(['replay', '--api', ctx.base, '--minutes', '5'], p.token);
  assert.equal(paused.code, 4);
  assert.equal(JSON.parse(paused.stdout).end, 'paused');
  assert.equal(await statCount(id), before);

  // فك الربط: الرمز ما يعود يعمل
  assert.equal((await owner.req('DELETE', `/cameras/${id}`)).status, 200);
  const revoked = await worker(['replay', '--api', ctx.base, '--minutes', '5'], p.token);
  assert.equal(revoked.code, 3);
  assert.equal(await statCount(id), before, 'الأرقام السابقة محفوظة ولا جديد');

  // سطر أوامر خاطئ أو رمز ناقص: رسالة استخدام ولا اتصال
  assert.equal((await worker(['replay', '--api', ctx.base, '--minutes', '5'])).code, 2);
  assert.equal((await worker(['run', '--api', 'http://example.com/api', '--source', 'synthetic'], p.token)).code, 2, 'http خارج الجهاز المحلي مرفوض');
});
