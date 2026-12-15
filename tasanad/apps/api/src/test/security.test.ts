import './env.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { boot, Client, createStaff, login, onboard, openShift, provider, refOf, sendPaymentEvent, uuid, type Ctx, type Onboarded } from './helpers.js';
import { loadConfig } from '../config.js';
import { BillingService } from '../modules/billing/billing.service.js';
import { resetRateLimits } from '../common/rate-limit.js';

let ctx: Ctx;
let founder: Client;
let a: Onboarded;
let b: Onboarded;
let appPool: pg.Pool;
let saleA: string;

before(async () => {
  ctx = await boot();
  const f = await createStaff(ctx.admin, 'FOUNDER');
  founder = await login(ctx.base, f.email, f.password);
  a = await onboard(ctx, founder, 'منشأة أ', { branches: 1, cameras: 0, products: [['آيس لاتيه', 'مشروبات', '18', '6']] });
  b = await onboard(ctx, founder, 'منشأة ب', { branches: 1, cameras: 0, products: [['شاي', 'مشروبات', '8', '']] });
  await openShift(a.merchant, a.branchIds[0]!, 0);
  saleA = uuid();
  const r = await a.merchant.post('/orders', {
    id: saleA,
    branchId: a.branchIds[0],
    lines: [{ lineId: uuid(), productId: a.products.get('آيس لاتيه')!, quantity: 1 }],
    payments: [{ method: 'CASH', amount: 1800 }],
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  appPool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_APP, max: 2 });
});
after(async () => {
  await appPool?.end();
  await ctx?.close();
});

/** تنفيذ داخل معاملة بصلاحية التطبيق (بدون تجاوز العزل) لمنشأة محددة. */
async function asTenant<T>(tenantId: string | null, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await appPool.connect();
  try {
    await c.query('BEGIN');
    if (tenantId) await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    const out = await fn(c);
    await c.query('ROLLBACK');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

test('عزل المنشآت على مستوى قاعدة البيانات (RLS)', async () => {
  // بدون تحديد منشأة: لا صفوف
  const none = await asTenant(null, (c) => c.query(`SELECT count(*)::int AS n FROM orders`));
  assert.equal(none.rows[0].n, 0);
  // منشأة ب لا ترى طلبات أ حتى لو طلبتها بالمعرف
  const cross = await asTenant(b.tenantId, (c) => c.query(`SELECT count(*)::int AS n FROM orders WHERE id=$1`, [saleA]));
  assert.equal(cross.rows[0].n, 0);
  const own = await asTenant(a.tenantId, (c) => c.query(`SELECT count(*)::int AS n FROM orders WHERE id=$1`, [saleA]));
  assert.equal(own.rows[0].n, 1);
  // ولا تقدر تكتب صفوف باسم منشأة ثانية
  await assert.rejects(
    asTenant(b.tenantId, (c) => c.query(`INSERT INTO categories (tenant_id, name_ar) VALUES ($1, 'اختراق')`, [a.tenantId])),
    /row-level security/,
  );
  // ولا تعدّل صفوف منشأة ثانية (التحديث ما يلقى صفوف)
  const upd = await asTenant(b.tenantId, (c) => c.query(`UPDATE products SET price=1 WHERE tenant_id=$1`, [a.tenantId]));
  assert.equal(upd.rowCount, 0);
  // صلاحية التطبيق ما تتجاوز العزل حتى لو حاولت
  await assert.rejects(asTenant(a.tenantId, (c) => c.query(`SET row_security = off; SELECT count(*) FROM orders`)));
});

test('السجلات المالية وسجل التدقيق غير قابلة للتعديل أو الحذف', async () => {
  const db = ctx.admin;
  // صلاحية المنصة ما عندها أصلًا صلاحية التعديل على القيود
  await assert.rejects(db.query(`UPDATE journal_lines SET debit = debit + 1 WHERE tenant_id=$1 AND debit > 0`, [a.tenantId]), /permission denied/);
  await assert.rejects(db.query(`DELETE FROM journal_entries WHERE tenant_id=$1`, [a.tenantId]), /permission denied/);
  const item = await a.merchant.post('/catalog/inventory', { nameAr: 'بن مختص', unit: 'g', costPerUnit: 0.2 });
  assert.equal(item.status, 200, JSON.stringify(item.body));
  const adj = await a.merchant.post('/catalog/inventory/adjustments', { id: uuid(), branchId: a.branchIds[0], itemId: item.body.id, kind: 'OPENING', quantity: 1000, unitCost: 0.2 });
  assert.equal(adj.status, 200, JSON.stringify(adj.body));
  // وحتى مالك الجداول تمنعه المشغلات (append-only)
  const owner = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL_OWNER, max: 1 });
  try {
    for (const sql of [
      `UPDATE journal_lines SET debit = debit + 1 WHERE tenant_id=$1 AND debit > 0`,
      `DELETE FROM journal_entries WHERE tenant_id=$1`,
      `DELETE FROM audit_logs WHERE tenant_id=$1`,
      `UPDATE stock_movements SET quantity = 0 WHERE tenant_id=$1`,
    ]) {
      const c = await owner.connect();
      try {
        await c.query('BEGIN');
        await c.query(`SELECT set_config('app.tenant_id', $1, true)`, [a.tenantId]);
        await assert.rejects(c.query(sql, [a.tenantId]), /append-only|not allowed|immutable|ممنوع|غير قابل/i, sql);
      } finally {
        await c.query('ROLLBACK').catch(() => undefined);
        c.release();
      }
    }
    await assert.rejects(owner.query(`UPDATE plan_versions SET annual_price = 1`), /append-only|not allowed|immutable|ممنوع|غير قابل/i);
  } finally {
    await owner.end();
  }
  // قيد غير متوازن يُرفض عند الإقفال
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    const accounts = await c.query(`SELECT id, code FROM accounts WHERE tenant_id=$1 AND code IN ('1000','4000')`, [a.tenantId]);
    const id = (code: string) => accounts.rows.find((r) => r.code === code).id;
    const e = await c.query(
      `INSERT INTO journal_entries (tenant_id, entry_no, entry_date, source_type, source_id, purpose) VALUES ($1, 999999, current_date, 'TEST', gen_random_uuid(), 'UNBALANCED') RETURNING id`,
      [a.tenantId],
    );
    await c.query(`INSERT INTO journal_lines (tenant_id, entry_id, account_id, debit) VALUES ($1,$2,$3,100)`, [a.tenantId, e.rows[0].id, id('1000')]);
    await c.query(`INSERT INTO journal_lines (tenant_id, entry_id, account_id, credit) VALUES ($1,$2,$3,50)`, [a.tenantId, e.rows[0].id, id('4000')]);
    await assert.rejects(c.query('COMMIT'), /balanced|متوازن/i);
  } finally {
    await c.query('ROLLBACK').catch(() => undefined);
    c.release();
  }
});

test('الحماية من CSRF وطلبات بدون تسجيل دخول', async () => {
  const noHeader = await fetch(`${ctx.base}/pos/shifts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: a.merchant.cookie! },
    body: JSON.stringify({ id: uuid(), branchId: a.branchIds[0], openingFloat: 0 }),
  });
  assert.equal(noHeader.status, 403, 'طلب معدِّل بالكوكي بدون ترويسة الحماية مرفوض');
  const anon = await new Client(ctx.base).get('/orders');
  assert.equal(anon.status, 401);
  const h = await fetch(`${ctx.base}/health`);
  assert.equal(h.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(h.headers.get('x-frame-options'), 'DENY');
  assert.equal(h.headers.get('cache-control'), 'no-store');
  assert.equal(h.headers.get('x-powered-by'), null);
  const forged = await new Client(ctx.base, { cookie: 'tsn_session=forged-token-value' }).get('/orders');
  assert.equal(forged.status, 401);
});

test('تسجيل الدخول: نفس الرسالة للمستخدم غير الموجود وكلمة المرور الخطأ', async () => {
  const c = new Client(ctx.base);
  const unknown = await c.post('/auth/login', { identifier: 'nobody@test.tasanad.local', password: 'WrongPassword123' });
  const owner = (await ctx.admin.query(`SELECT u.email FROM tenants t JOIN users u ON u.id=t.owner_user_id WHERE t.id=$1`, [a.tenantId])).rows[0].email;
  const wrong = await c.post('/auth/login', { identifier: owner, password: 'WrongPassword123' });
  assert.equal(unknown.status, wrong.status);
  assert.equal(unknown.body.error.code, wrong.body.error.code);
  assert.equal(unknown.body.error.messageAr, wrong.body.error.messageAr);
});

test('حد محاولات الدخول لكل حساب لا يقفل بقية الحسابات خلف نفس العنوان', async () => {
  resetRateLimits();
  const c = new Client(ctx.base);
  const target = 'spray-target@test.tasanad.local';
  for (let i = 0; i < 20; i++) {
    const r = await c.post('/auth/login', { identifier: target, password: `Wrong-${i}-Password` });
    assert.equal(r.status, 401, `attempt ${i + 1}`);
  }
  const blocked = await c.post('/auth/login', { identifier: target.toUpperCase(), password: 'Wrong-x-Password' });
  assert.equal(blocked.status, 429, 'الحد يُحسب على الحساب بغض النظر عن حالة الأحرف');
  assert.equal(blocked.body.error.code, 'RATE_LIMITED');
  // زميل في نفس الفرع (نفس العنوان) يقدر يدخل
  const other = await c.post('/auth/login', { identifier: 'colleague@test.tasanad.local', password: 'Wrong-y-Password' });
  assert.equal(other.status, 401);
  resetRateLimits();
});

test('إشعارات الدفع: التوقيع إلزامي، والتلاعب بالمبلغ ما يدفع الطلب', async () => {
  const slug = (await ctx.admin.query(`SELECT slug FROM tenants WHERE id=$1`, [a.tenantId])).rows[0].slug;
  const online = await new Client(ctx.base).post(`/store/${slug}/orders`, {
    id: uuid(),
    branchId: a.branchIds[0],
    fulfillment: 'TAKEAWAY',
    lines: [{ lineId: uuid(), productId: a.products.get('آيس لاتيه')!, quantity: 1 }],
    customer: { name: 'عميل', phone: '+966512340000' },
    paymentMethod: 'ONLINE_GATEWAY',
  });
  assert.equal(online.status, 200, JSON.stringify(online.body));
  const ref = refOf(online.body.paymentRedirectUrl);

  const raw = JSON.stringify(provider.buildEvent(ref, 'PAID', 1800));
  const badSig = await sendPaymentEvent(ctx.base, ref, 'PAID', 1800, { raw, signature: 't=1,v1=deadbeef' });
  assert.equal(badSig.status, 401);
  const stale = await sendPaymentEvent(ctx.base, ref, 'PAID', 1800, { raw, signature: provider.sign(raw, Math.floor(Date.now() / 1000) - 3600) });
  assert.equal(stale.status, 401, 'التوقيع القديم مرفوض (منع إعادة الإرسال)');
  const tamperedRaw = raw.replace('"amount":1800', '"amount":1');
  const tampered = await sendPaymentEvent(ctx.base, ref, 'PAID', 1, { raw: tamperedRaw, signature: provider.sign(raw) });
  assert.equal(tampered.status, 401, 'تعديل الجسم بعد التوقيع مرفوض');

  const mismatch = await sendPaymentEvent(ctx.base, ref, 'PAID', 100);
  assert.equal(mismatch.status, 200);
  assert.equal(mismatch.body.result, 'AMOUNT_MISMATCH');
  const o = await a.merchant.get(`/orders/${online.body.orderId}`);
  assert.equal(o.body.paymentStatus, 'UNPAID');
  assert.equal(o.body.status, 'PENDING');
  const comm = await ctx.admin.query(`SELECT count(*)::int AS n FROM merchant_commissions WHERE order_id=$1`, [online.body.orderId]);
  assert.equal(comm.rows[0].n, 0);
});

test('أجهزة العرض: رمز ربط لمرة وحدة، وصلاحيات محصورة بنوع الجهاز', async () => {
  const p = await a.merchant.post('/devices/pairings', { branchId: a.branchIds[0], kind: 'KDS', name: 'شاشة المطبخ' });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  const pair = await new Client(ctx.base).post('/devices/pair', { code: p.body.code });
  assert.equal(pair.status, 200, JSON.stringify(pair.body));
  const token = pair.body.token as string;
  assert.ok(token.length >= 32);
  const reuse = await new Client(ctx.base).post('/devices/pair', { code: p.body.code });
  assert.ok(reuse.status >= 400 && reuse.status < 500, 'الرمز يُستخدم مرة وحدة');
  const stored = await ctx.admin.query(`SELECT count(*)::int AS n FROM devices WHERE token_hash = $1`, [token]);
  assert.equal(stored.rows[0].n, 0, 'الرمز نفسه ما يُخزن، فقط بصمته');

  const device = new Client(ctx.base, { authorization: `Device ${token}` });
  const board = await device.get('/kitchen/board');
  assert.equal(board.status, 200, JSON.stringify(board.body));
  assert.ok(Array.isArray(board.body.tickets ?? board.body), 'لوحة المطبخ');
  assert.equal((await device.get('/orders')).status, 403, 'شاشة المطبخ ما تقرأ الطلبات المالية');
  assert.equal((await device.get('/accounting/trial-balance?from=2026-01-01&to=2026-12-31')).status, 403);
  assert.equal((await device.get('/os/overview')).status, 403);
  const sale = await device.post('/orders', { id: uuid(), branchId: a.branchIds[0], lines: [], payments: [] });
  assert.equal(sale.status, 403, 'شاشة المطبخ ما تبيع');

  const list = await a.merchant.get('/devices');
  const id = (list.body.items ?? list.body).find((d: { name: string }) => d.name === 'شاشة المطبخ').id;
  const rev = await a.merchant.req('DELETE', `/devices/${id}`);
  assert.equal(rev.status, 200, JSON.stringify(rev.body));
  assert.equal((await device.get('/kitchen/board')).status, 401, 'الجهاز الملغى يفقد الوصول فورًا');
});

test('إعدادات الإنتاج: المحاكي والأسرار الافتراضية وصندوق الرسائل التجريبي ممنوعة', () => {
  assert.throws(() => loadConfig({ env: 'production', devOutboxEnabled: false, sessionSecret: 'x'.repeat(40), otpPepper: 'y'.repeat(40), deviceTokenPepper: 'z'.repeat(40) }), /Mock payments/);
  assert.throws(() => loadConfig({ env: 'production', devOutboxEnabled: false, sessionSecret: 'change-me' }), /SESSION_SECRET/);
  assert.throws(() => loadConfig({ env: 'production', devOutboxEnabled: true }), /DEV_OUTBOX/);
  const billing = Object.create(BillingService.prototype) as BillingService;
  assert.throws(() => billing.assertNotProduction('production'));
  assert.doesNotThrow(() => billing.assertNotProduction('test'));
});

test('رموز التحقق ما تُخزن نصًا واضحًا وما تظهر في سجل التدقيق', async () => {
  const otp = await ctx.admin.query(`SELECT * FROM otp_codes LIMIT 5`).catch(() => ({ rows: [] as Record<string, unknown>[] }));
  for (const row of otp.rows) {
    for (const [k, v] of Object.entries(row)) {
      if (typeof v === 'string') assert.ok(!/^\d{6}$/.test(v), `العمود ${k} فيه رمز بنص واضح`);
    }
  }
  const audit = await ctx.admin.query(`SELECT count(*)::int AS n FROM audit_logs WHERE coalesce(after::text,'') ~ '"code":"[0-9]{6}"'`);
  assert.equal(audit.rows[0].n, 0);
});

test('كل جدول فيه tenant_id معزول بـ RLS (مفعّل ومفروض وله سياسة)', async () => {
  const appRole = new URL(process.env.TEST_DATABASE_URL_APP!).username;
  // جداول المنصة فقط (التكاليف والاسترداد ودفتر الشركاء): ما لصلاحية التطبيق أي وصول لها أصلًا
  const PLATFORM_ONLY = new Set(['platform_costs', 'platform_refunds', 'partner_referrals', 'partner_commissions']);
  const r = await ctx.admin.query<{ name: string; rls: boolean; force: boolean; policies: number; app_access: boolean }>(
    `SELECT c.relname AS name, c.relrowsecurity AS rls, c.relforcerowsecurity AS force,
            (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies,
            has_table_privilege($1, c.oid, 'SELECT,INSERT,UPDATE,DELETE') AS app_access
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r','p')
       AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
     ORDER BY 1`,
    [appRole],
  );
  assert.ok(r.rows.length >= 30, `عدد الجداول غير متوقع: ${r.rows.length}`);
  assert.ok(r.rows.some((t) => t.name === 'staff_invitations'));
  for (const t of r.rows) {
    if (PLATFORM_ONLY.has(t.name)) {
      assert.equal(t.app_access, false, `${t.name}: جدول منصة وصلاحية التطبيق تصل له`);
      continue;
    }
    assert.ok(t.rls && t.force && t.policies > 0, `${t.name}: العزل ناقص (rls=${t.rls} force=${t.force} policies=${t.policies})`);
  }
  // ولا يوجد عرض (view) يتجاوز العزل
  const views = await ctx.admin.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('v','m') AND has_table_privilege($1, c.oid, 'SELECT')`, [appRole]);
  assert.deepEqual(views.rows, []);
});
