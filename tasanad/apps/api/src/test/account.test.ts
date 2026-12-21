import './env.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { boot, Client, createStaff, login, newPhone, registerMerchant, type Ctx } from './helpers.js';
import { resetRateLimits } from '../common/rate-limit.js';
import { RESET_RESPONSE_FLOOR_MS } from '../modules/auth/auth.controller.js';

/**
 * أمان الحساب: استعادة كلمة المرور برمز الجوال، تغييرها، وإدارة الجلسات.
 * القاعدة: الرد ما يكشف وجود الحساب، والرمز وحده ما يفتح حسابًا موثقًا إلا عبر الاستعادة (اللي تغيّر كلمة المرور وتخرج بقية الأجهزة).
 */

let ctx: Ctx;
const run = promisify(execFile);

before(async () => {
  ctx = await boot();
});

after(async () => {
  await ctx.close();
});

const outbox = async (phone: string, template: string) =>
  (await ctx.admin.query(`SELECT payload FROM notification_outbox WHERE recipient=$1 AND template=$2 ORDER BY created_at DESC`, [phone, template])).rows.map(
    (r) => r.payload as Record<string, unknown>,
  );
const resetCode = async (phone: string) => (await outbox(phone, 'PASSWORD_RESET_OTP'))[0]?.code as string;
const local = (e164: string) => `0${e164.slice(4)}`;
const wrong = (code: string) => (code === '000000' ? '111111' : '000000');
const phoneOf = async (email: string) => (await ctx.admin.query(`SELECT phone FROM users WHERE lower(email)=lower($1)`, [email])).rows[0].phone as string;
const auditOf = async (userId: string, action: string) =>
  (await ctx.admin.query(`SELECT after, actor_user_id FROM audit_logs WHERE entity_id=$1 AND action=$2 ORDER BY created_at`, [userId, action])).rows;

async function forgot(identifier: string) {
  const c = new Client(ctx.base);
  const t0 = Date.now();
  const r = await c.post('/auth/password/forgot', { identifier });
  return { ...r, ms: Date.now() - t0 };
}

test('طلب الاستعادة: نفس الرد ونفس الزمن تقريبًا لكل الحالات، والرمز يروح لجوال الحساب فقط', async () => {
  resetRateLimits();
  const m = await registerMerchant(ctx.base, 'تاجر الاستعادة');
  const staff = await createStaff(ctx.admin, 'SUPPORT_AGENT');
  const disabled = await registerMerchant(ctx.base, 'حساب موقوف');
  await ctx.admin.query(`UPDATE users SET status='DISABLED' WHERE phone=$1`, [disabled.phone]);

  const known = await forgot(local(m.phone));
  assert.equal(known.status, 200, JSON.stringify(known.body));
  assert.deepEqual(known.body, { ok: true, expiresInSec: 300, resendAfterSec: 45 });
  const cases = [await forgot(newPhone()), await forgot('nobody@test.tasanad.local'), await forgot(staff.email), await forgot(disabled.email)];
  for (const c of [known, ...cases]) {
    assert.equal(c.status, 200);
    assert.deepEqual(c.body, known.body, 'الرد ما يفرق بين حساب موجود وغير موجود');
    assert.ok(c.ms >= RESET_RESPONSE_FLOOR_MS - 5, `أقل زمن للرد ${c.ms}ms`);
  }
  assert.equal((await outbox(m.phone, 'PASSWORD_RESET_OTP')).length, 1, 'رمز واحد لجوال الحساب');
  assert.equal((await outbox(await phoneOf(staff.email), 'PASSWORD_RESET_OTP')).length, 0, 'حساب الفريق ما يُستعاد بالجوال');
  assert.equal((await outbox(disabled.phone, 'PASSWORD_RESET_OTP')).length, 0, 'الحساب الموقوف ما يوصله رمز');

  // بالبريد وقبل ٤٥ ثانية: نفس الرد بدون رمز جديد (ولا ٤٢٩ يكشف أن الحساب موجود)
  const again = await forgot(m.email.toUpperCase());
  assert.equal(again.status, 200);
  assert.deepEqual(again.body, known.body);
  assert.equal((await outbox(m.phone, 'PASSWORD_RESET_OTP')).length, 1);

  const user = (await ctx.admin.query(`SELECT id FROM users WHERE phone=$1`, [m.phone])).rows[0].id as string;
  const requested = await auditOf(user, 'auth.password_reset_requested');
  assert.equal(requested.length, 1);
  assert.equal(requested[0].actor_user_id, user);
  const otp = (await ctx.admin.query(`SELECT code_hash FROM otp_codes WHERE phone=$1 AND purpose='RESET_PASSWORD' AND consumed_at IS NULL`, [m.phone])).rows;
  assert.equal(otp.length, 1);
  assert.equal(otp[0].code_hash.length, 32, 'الرمز محفوظ ببصمته فقط');
});

test('تعيين كلمة المرور: القوة قبل المحاولة، المحاولات، إلغاء كل الجلسات، والرمز لمرة واحدة', async () => {
  resetRateLimits();
  const m = await registerMerchant(ctx.base, 'تاجر التعيين');
  const otherDevice = await login(ctx.base, m.email, m.password);
  await forgot(m.email);
  const code = await resetCode(m.phone);
  const anon = new Client(ctx.base);

  const weak = await anon.post('/auth/password/reset', { identifier: m.email, code, password: 'short' });
  assert.equal(weak.status, 400);
  assert.equal(weak.body.error.code, 'WEAK_PASSWORD');
  const attempts = async () => (await ctx.admin.query(`SELECT attempts FROM otp_codes WHERE phone=$1 AND purpose='RESET_PASSWORD' ORDER BY created_at DESC LIMIT 1`, [m.phone])).rows[0].attempts;
  assert.equal(await attempts(), 0, 'كلمة المرور الضعيفة ما تستهلك محاولة');

  const bad = await anon.post('/auth/password/reset', { identifier: m.email, code: wrong(code), password: 'NewPass12345' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'INVALID_CODE');
  assert.equal(bad.body.error.details.attemptsLeft, 4);
  const ghost = await anon.post('/auth/password/reset', { identifier: 'ghost@test.tasanad.local', code, password: 'NewPass12345' });
  assert.equal(ghost.status, 400);
  assert.equal(ghost.body.error.code, 'OTP_NOT_FOUND', 'حساب غير موجود = نفس رد «ما فيه رمز»');

  const ok = await anon.post('/auth/password/reset', { identifier: local(m.phone), code, password: 'NewPass12345' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.ok(anon.cookie, 'جلسة جديدة لهذا الجهاز');
  assert.equal((await anon.get('/auth/me')).status, 200);
  assert.equal((await m.client.get('/auth/me')).status, 401, 'الجلسة السابقة خرجت');
  assert.equal((await otherDevice.get('/auth/me')).status, 401, 'والجهاز الثاني خرج');
  assert.equal((await new Client(ctx.base).post('/auth/login', { identifier: m.email, password: m.password })).status, 401, 'كلمة المرور القديمة ما تنفع');
  assert.equal((await new Client(ctx.base).post('/auth/login', { identifier: m.email, password: 'NewPass12345' })).status, 200);

  const reuse = await new Client(ctx.base).post('/auth/password/reset', { identifier: m.email, code, password: 'Another12345' });
  assert.equal(reuse.status, 400);
  assert.equal(reuse.body.error.code, 'OTP_NOT_FOUND', 'الرمز لمرة واحدة');

  assert.deepEqual(await outbox(m.phone, 'PASSWORD_CHANGED'), [{ via: 'RESET' }], 'تنبيه لصاحب الحساب');
  const user = (await ctx.admin.query(`SELECT id FROM users WHERE phone=$1`, [m.phone])).rows[0].id as string;
  const done = await auditOf(user, 'auth.password_reset');
  assert.equal(done.length, 1);
  assert.deepEqual(done[0].after, { sessionsRevoked: 2 });
  const leaked = await ctx.admin.query(`SELECT count(*)::int AS n FROM audit_logs WHERE entity_id=$1 AND coalesce(after::text,'') || coalesce(before::text,'') ~ $2`, [user, `${code}|NewPass12345`]);
  assert.equal(leaked.rows[0].n, 0, 'لا رمز ولا كلمة مرور في سجل التدقيق');
});

test('خمس محاولات خاطئة تبطل الرمز، والحساب المقفول ينفك بالاستعادة', async () => {
  resetRateLimits();
  const m = await registerMerchant(ctx.base, 'تاجر مقفول');
  for (let i = 0; i < 5; i++) await new Client(ctx.base).post('/auth/login', { identifier: m.email, password: 'Wrong-pass-123' });
  const locked = await new Client(ctx.base).post('/auth/login', { identifier: m.email, password: m.password });
  assert.equal(locked.body.error.code, 'ACCOUNT_LOCKED');

  await forgot(m.phone);
  const code = await resetCode(m.phone);
  const anon = new Client(ctx.base);
  for (let i = 0; i < 5; i++) {
    const r = await anon.post('/auth/password/reset', { identifier: m.phone, code: wrong(code), password: 'Unlocked12345' });
    assert.equal(r.body.error.details.attemptsLeft, 4 - i);
  }
  const late = await anon.post('/auth/password/reset', { identifier: m.phone, code, password: 'Unlocked12345' });
  assert.equal(late.status, 400);
  assert.equal(late.body.error.code, 'OTP_LOCKED', 'بعد خمس محاولات حتى الرمز الصحيح ما يقبل');

  // بعد ٤٥ ثانية (نقدّم الوقت في القاعدة بدل الانتظار): رمز جديد يلغي المقفول
  await ctx.admin.query(`UPDATE otp_codes SET resend_available_at = now() - interval '1 second' WHERE phone=$1 AND purpose='RESET_PASSWORD'`, [m.phone]);
  await forgot(m.phone);
  const fresh = await resetCode(m.phone);
  assert.equal((await outbox(m.phone, 'PASSWORD_RESET_OTP')).length, 2, 'رمز ثاني فعلًا');
  const ok = await anon.post('/auth/password/reset', { identifier: m.phone, code: fresh, password: 'Unlocked12345' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await new Client(ctx.base).post('/auth/login', { identifier: m.email, password: 'Unlocked12345' })).status, 200, 'القفل انفك');
});

test('حدود الاستعادة على المدخلات فقط: الحساب الموجود وغير الموجود يوقفان عند نفس العدد', async () => {
  const sequence = async (identifier: string) => {
    resetRateLimits();
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await forgot(identifier)).status);
    return statuses;
  };
  const m = await registerMerchant(ctx.base, 'تاجر الحدود');
  assert.deepEqual(await sequence(m.email), [200, 200, 200, 200, 200, 429]);
  assert.deepEqual(await sequence('ghost2@test.tasanad.local'), [200, 200, 200, 200, 200, 429]);
});

test('رمز التوثيق العام ما يفتح حسابًا موثقًا، وأغراض الرموز الأخرى مرفوضة في المسارات العامة', async () => {
  resetRateLimits();
  const m = await registerMerchant(ctx.base, 'تاجر موثق');
  const before = (await outbox(m.phone, 'OTP')).length;
  const resend = await new Client(ctx.base).post('/auth/resend-otp', { phone: m.phone, purpose: 'VERIFY_PHONE' });
  assert.equal(resend.status, 200);
  assert.ok(resend.body.expiresAt && resend.body.resendAvailableAt, 'نفس شكل الرد');
  assert.equal((await outbox(m.phone, 'OTP')).length, before, 'الجوال الموثق ما ينرسل له رمز دخول');
  const verify = await new Client(ctx.base).post('/auth/verify-otp', { phone: m.phone, code: '123456' });
  assert.equal(verify.status, 400);
  assert.equal(verify.body.error.code, 'OTP_NOT_FOUND');
  for (const purpose of ['LOGIN', 'RESET_PASSWORD']) {
    assert.equal((await new Client(ctx.base).post('/auth/resend-otp', { phone: m.phone, purpose })).status, 400, purpose);
    assert.equal((await new Client(ctx.base).post('/auth/verify-otp', { phone: m.phone, code: '123456', purpose })).status, 400, purpose);
  }
  assert.equal((await outbox(m.phone, 'PASSWORD_RESET_OTP')).length, 0);
});

test('حسابات الفريق: ما تُستعاد برمز الجوال، وتُستعاد من الخادم بكلمة مرور جديدة تظهر مرة واحدة', async () => {
  resetRateLimits();
  const staff = await createStaff(ctx.admin, 'OPERATIONS_MANAGER');
  const session = await login(ctx.base, staff.email, staff.password);
  const r = await new Client(ctx.base).post('/auth/password/reset', { identifier: staff.email, code: '123456', password: 'Team-pass-12345' });
  assert.equal(r.body.error.code, 'OTP_NOT_FOUND');

  const script = fileURLToPath(new URL('../scripts/create-founder.js', import.meta.url));
  const { stdout } = await run(process.execPath, [script, '--email', staff.email, '--reset-password', '--test'], { env: process.env });
  const password = /كلمة المرور \(تظهر مرة واحدة فقط\): (\S+)/.exec(stdout)?.[1];
  assert.ok(password && password.length >= 16, stdout);
  assert.equal((await session.get('/auth/me')).status, 401, 'جلسات الحساب أُلغيت');
  assert.equal((await new Client(ctx.base).post('/auth/login', { identifier: staff.email, password: staff.password })).status, 401);
  assert.equal((await new Client(ctx.base).post('/auth/login', { identifier: staff.email, password })).status, 200);
  const user = (await ctx.admin.query(`SELECT id FROM users WHERE lower(email)=lower($1)`, [staff.email])).rows[0].id as string;
  assert.equal((await auditOf(user, 'os.staff.password_reset')).length, 1);

  const m = await registerMerchant(ctx.base, 'تاجر ما يُستعاد من الخادم');
  const refused = await run(process.execPath, [script, '--email', m.email, '--reset-password', '--test'], { env: process.env }).catch((e: { code: number; stderr: string }) => e);
  assert.equal((refused as { code: number }).code, 1, 'حساب التاجر يستعيد من صفحة الدخول');
});

test('تغيير كلمة المرور والجلسات: الحالية تبقى، وبقية الأجهزة تخرج', async () => {
  resetRateLimits();
  const m = await registerMerchant(ctx.base, 'تاجر الجلسات');
  const a = m.client;
  const b = await login(ctx.base, m.email, m.password);
  const c = await login(ctx.base, m.email, m.password);

  const list = await a.get('/auth/sessions');
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.equal(list.body.length, 3);
  assert.equal(list.body.filter((s: any) => s.current).length, 1);
  assert.equal(list.body[0].current, true, 'هذا الجهاز أولًا (حتى لو أقدم الجلسات)');
  assert.deepEqual(Object.keys(list.body[0]).sort(), ['createdAt', 'current', 'id', 'ip', 'lastSeenAt', 'userAgent']);
  const bId = (await b.get('/auth/sessions')).body.find((s: any) => s.current).id;
  const aId = list.body.find((s: any) => s.current).id;

  const stranger = await registerMerchant(ctx.base, 'تاجر ثاني');
  assert.equal((await stranger.client.req('DELETE', `/auth/sessions/${bId}`)).status, 404, 'ما يخرج جلسة غيره');
  assert.equal((await a.req('DELETE', '/auth/sessions/not-a-uuid')).status, 400);
  const out = await a.req('DELETE', `/auth/sessions/${bId}`);
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal(out.body.current, false);
  assert.equal((await b.get('/auth/me')).status, 401);

  const wrongCurrent = await a.post('/auth/password/change', { currentPassword: 'nope-nope-1', newPassword: 'Changed12345' });
  assert.equal(wrongCurrent.body.error.code, 'WRONG_PASSWORD');
  const same = await a.post('/auth/password/change', { currentPassword: m.password, newPassword: m.password });
  assert.equal(same.body.error.code, 'SAME_PASSWORD');
  const weak = await a.post('/auth/password/change', { currentPassword: m.password, newPassword: 'abc' });
  assert.equal(weak.body.error.code, 'WEAK_PASSWORD');
  const changed = await a.post('/auth/password/change', { currentPassword: m.password, newPassword: 'Changed12345' });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(changed.body.sessionsRevoked, 1);
  assert.equal((await c.get('/auth/me')).status, 401, 'الجهاز الثالث خرج');
  assert.equal((await a.get('/auth/me')).status, 200, 'هذا الجهاز باقي');
  assert.deepEqual(await outbox(m.phone, 'PASSWORD_CHANGED'), [{ via: 'CHANGE' }]);
  const fifth = await a.post('/auth/password/change', { currentPassword: 'nope-nope-1', newPassword: 'Other-pass-123' });
  assert.equal(fifth.body.error.code, 'WRONG_PASSWORD');
  const sixth = await a.post('/auth/password/change', { currentPassword: 'Changed12345', newPassword: 'Other-pass-123' });
  assert.equal(sixth.status, 429, 'خمس محاولات كل ١٠ دقائق، حتى لو السادسة صحيحة');

  const d = await login(ctx.base, m.email, 'Changed12345');
  const others = await a.post('/auth/sessions/revoke-others');
  assert.equal(others.body.revoked, 1);
  assert.equal((await d.get('/auth/me')).status, 401);
  const oldCookie = a.cookie;
  const self = await a.req('DELETE', `/auth/sessions/${aId}`);
  assert.equal(self.body.current, true);
  assert.ok(
    a.lastSetCookies.some((x) => x.startsWith('tsn_session=;')),
    'الكوكي انمسح',
  );
  const replay = new Client(ctx.base);
  replay.cookie = oldCookie;
  assert.equal((await replay.get('/auth/me')).status, 401, 'الجلسة نفسها ملغاة في الخادم، مو بس الكوكي');
});
