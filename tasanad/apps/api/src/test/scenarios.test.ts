import './env.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, Client, createStaff, csv, login, onboard, openShift, refOf, registerMerchant, sendPaymentEvent, uuid, type Ctx, type Onboarded } from './helpers.js';
import { riyadhDate } from '../modules/accounting/ledger.js';
import { LifecycleService } from '../modules/lifecycle/lifecycle.service.js';

let ctx: Ctx;
let founder: Client;
let shop: Onboarded;

before(async () => {
  ctx = await boot();
  const f = await createStaff(ctx.admin, 'FOUNDER');
  founder = await login(ctx.base, f.email, f.password);
  shop = await onboard(ctx, founder, 'مقهى السيناريوهات', {
    branches: 2,
    cameras: 2,
    products: [
      ['آيس لاتيه', 'مشروبات', '18', '6'],
      ['كرواسون', 'مخبوزات', '14', '5'],
    ],
  });
});
after(async () => {
  await ctx?.close();
});

const today = () => riyadhDate(new Date());

test('سيناريو ٤: ملف منتجات فيه أخطاء يعرضها بدون إدخال بيانات تالفة', async () => {
  const { client } = await registerMerchant(ctx.base, 'تاجر ملف خاطئ');
  const q = await client.post('/quotes', { planCode: 'LAUNCH', branchCount: 1, cameraCount: 0, withApplication: false });
  assert.equal(q.body.total, 82_800);
  const co = await client.post('/checkouts', { quoteId: q.body.quoteId, businessNameAr: 'متجر الملفات', businessTypeCode: 'RETAIL' }, { 'idempotency-key': `k-${uuid()}` });
  assert.equal(co.status, 201, JSON.stringify(co.body));
  const paid = await sendPaymentEvent(ctx.base, refOf(co.body.redirectUrl), 'PAID', co.body.amount);
  assert.equal(paid.body.result, 'PAID_APPLIED');

  // ملف بدون عمود السعر: مرفوض كاملًا
  const noPrice = Buffer.from('name_ar,category\nقلم,أدوات', 'utf8').toString('base64');
  const r1 = await client.post('/onboarding/files', { purpose: 'PRODUCTS', fileName: 'bad.csv', contentBase64: noPrice });
  assert.equal(r1.status, 201, JSON.stringify(r1.body));
  assert.equal(r1.body.preview.validCount, 0);
  assert.ok(r1.body.preview.errors.length > 0);
  let st = await client.get('/onboarding');
  assert.equal(st.body.tasks.find((t: { key: string }) => t.key === 'products_file').doneAt, null, 'المهمة ما تكتمل بملف كله أخطاء');

  // ملف مختلط: أسطر صحيحة وأسطر خاطئة
  const mixed = csv([
    ['دفتر', 'أدوات', '12.50', '7'],
    ['', 'أدوات', '9', ''],
    ['مسطرة', 'أدوات', 'abc', ''],
    ['دفتر', 'أدوات', '13', ''],
    ['قلم رصاص', 'أدوات', '-4', ''],
    ['ممحاة', 'أدوات', '3', ''],
  ]);
  const r2 = await client.post('/onboarding/files', { purpose: 'PRODUCTS', fileName: 'mixed.csv', contentBase64: mixed });
  assert.equal(r2.status, 201, JSON.stringify(r2.body));
  assert.equal(r2.body.preview.totalRows, 6);
  assert.equal(r2.body.preview.validCount, 2, JSON.stringify(r2.body.preview));
  const errorRows = new Set(r2.body.preview.errors.map((e: { rowNumber: number }) => e.rowNumber));
  assert.ok(errorRows.size >= 4, 'كل سطر خاطئ له رسالة واضحة');
  for (const e of r2.body.preview.errors) assert.ok(e.messageAr && e.messageEn);
  const dupFile = await client.post('/onboarding/files', { purpose: 'PRODUCTS', fileName: 'again.csv', contentBase64: mixed });
  assert.equal(dupFile.status, 409, 'نفس الملف ما يترفع مرتين');

  // ملف تنفيذي متنكر كـ CSV مرفوض
  const exe = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03]).toString('base64');
  const r3 = await client.post('/onboarding/files', { purpose: 'LOGO', fileName: 'logo.png', contentBase64: exe });
  assert.equal(r3.status, 400, 'الملف لازم يطابق نوعه الحقيقي');

  // الاستيراد يدخل الصحيح فقط
  const tenantId = co.body.tenantId as string;
  const products = await ctx.admin.query(`SELECT count(*)::int AS n FROM products WHERE tenant_id=$1`, [tenantId]);
  assert.equal(products.rows[0].n, 0, 'لا شيء يدخل قبل اعتماد فريق التجهيز');
  st = await client.get('/onboarding');
  const batch = st.body.imports.find((b: { validCount: number }) => b.validCount === 2);
  const requestId = st.body.id;
  await client.put('/onboarding/business', {
    nameAr: 'متجر الملفات',
    businessTypeCode: 'RETAIL',
    contactPhone: '+966511111112',
    contactEmail: 'files@test.tasanad.local',
    city: 'الرياض',
    vatRegistered: false,
  });
  await client.put('/onboarding/branches', { branches: [{ nameAr: 'الفرع الرئيسي', city: 'الرياض' }] });
  const sub = await client.post('/onboarding/submit');
  assert.equal(sub.status, 200, JSON.stringify(sub.body));
  for (const to of ['UNDER_REVIEW', 'CONFIGURING', 'IMPORTING_PRODUCTS']) await founder.post(`/os/onboarding/${requestId}/transition`, { to });
  const imp = await founder.post(`/os/onboarding/${requestId}/import/${batch.id}`);
  assert.equal(imp.status, 200, JSON.stringify(imp.body));
  const after = await ctx.admin.query(`SELECT name_ar, price FROM products WHERE tenant_id=$1 ORDER BY name_ar`, [tenantId]);
  assert.deepEqual(
    after.rows.map((r) => [r.name_ar, Number(r.price)]),
    [
      ['دفتر', 1250],
      ['ممحاة', 300],
    ],
  );
});

test('سيناريو ١٣: استرجاع جزئي ثم كامل يحدّث السجلات المالية بشكل صحيح', async () => {
  const m = shop.merchant;
  await openShift(m, shop.branchIds[0]!, 10_000);
  const orderId = uuid();
  const sale = await m.post('/orders', {
    id: orderId,
    branchId: shop.branchIds[0],
    lines: [
      { lineId: uuid(), productId: shop.products.get('آيس لاتيه')!, quantity: 2 },
      { lineId: uuid(), productId: shop.products.get('كرواسون')!, quantity: 1 },
    ],
    payments: [{ method: 'CARD_TERMINAL', amount: 5000 }],
  });
  assert.equal(sale.status, 200, JSON.stringify(sale.body));
  assert.equal(sale.body.total, 5000);
  const detail = await m.get(`/orders/${orderId}`);
  const latte = detail.body.items.find((i: { nameAr: string }) => i.nameAr === 'آيس لاتيه');
  const croissant = detail.body.items.find((i: { nameAr: string }) => i.nameAr === 'كرواسون');
  assert.ok(latte && croissant, JSON.stringify(detail.body.items));

  // جزئي: لاتيه واحد
  const r1 = { id: uuid(), items: [{ orderItemId: latte.id, quantity: 1 }], reason: 'العميل غيّر رأيه', method: 'CARD_TERMINAL' };
  const p1 = await m.post(`/orders/${orderId}/refunds`, r1);
  assert.equal(p1.status, 200, JSON.stringify(p1.body));
  const p1again = await m.post(`/orders/${orderId}/refunds`, r1);
  assert.equal(p1again.status, 200, 'نفس المرتجع ما يتكرر');
  let o = await m.get(`/orders/${orderId}`);
  assert.equal(o.body.refundedTotal, 1800);
  assert.equal(o.body.paymentStatus, 'PARTIALLY_REFUNDED');
  assert.equal(o.body.invoices.filter((i: { kind: string }) => i.kind === 'CREDIT_NOTE').length, 1, 'إشعار دائن للمرتجع');

  const over = await m.post(`/orders/${orderId}/refunds`, { id: uuid(), items: [{ orderItemId: latte.id, quantity: 2 }], reason: 'أكثر من المباع', method: 'CARD_TERMINAL' });
  assert.equal(over.status, 400, 'ما يصير نرجع أكثر من المباع');
  assert.equal(over.body.error.code, 'REFUND_QTY');

  let ov = await m.get(`/reports/overview?from=${today()}&to=${today()}`);
  assert.equal(ov.body.totals.sales, 5000);
  assert.equal(ov.body.totals.refunds, 1800);
  assert.equal(ov.body.totals.netSales, 3200);
  let tb = await m.get(`/accounting/trial-balance?from=${today()}&to=${today()}`);
  assert.equal(tb.body.balanced, true);

  // الباقي كامل
  const p2 = await m.post(`/orders/${orderId}/refunds`, {
    id: uuid(),
    items: [
      { orderItemId: latte.id, quantity: 1 },
      { orderItemId: croissant.id, quantity: 1 },
    ],
    reason: 'إلغاء الطلب كامل',
    method: 'CARD_TERMINAL',
  });
  assert.equal(p2.status, 200, JSON.stringify(p2.body));
  o = await m.get(`/orders/${orderId}`);
  assert.equal(o.body.refundedTotal, 5000);
  assert.equal(o.body.paymentStatus, 'REFUNDED');
  ov = await m.get(`/reports/overview?from=${today()}&to=${today()}`);
  assert.equal(ov.body.totals.netSales, 0);
  assert.equal(ov.body.totals.vat, 0, 'ضريبة المرتجعات تُخصم من ضريبة المبيعات');
  tb = await m.get(`/accounting/trial-balance?from=${today()}&to=${today()}`);
  assert.equal(tb.body.balanced, true);
  const acct = (code: string) => (tb.body.accounts as { code: string; debit: number; credit: number }[]).find((a) => a.code === code);
  const vat = acct('2100');
  assert.ok(vat, 'حساب ضريبة المخرجات');
  assert.equal(vat!.debit, vat!.credit, 'صافي الضريبة صفر بعد المرتجع الكامل');
  const ins = await m.post(`/orders/${orderId}/refunds`, { id: uuid(), items: [{ orderItemId: croissant.id, quantity: 1 }], reason: 'مرة ثانية', method: 'CARD_TERMINAL' });
  assert.equal(ins.status, 409, 'طلب مسترجع بالكامل ما يقبل مرتجع جديد');
  assert.equal(ins.body.error.code, 'NOT_REFUNDABLE');
});

test('سيناريو ١٦: انتهاء الاشتراك ← مهلة ١٥ يوم تستمر فيها الخدمة ← إيقاف مع بقاء البيانات', async () => {
  const lifecycle = ctx.app.get(LifecycleService);
  const ordersBefore = (await ctx.admin.query(`SELECT count(*)::int AS n FROM orders WHERE tenant_id=$1`, [shop.tenantId])).rows[0].n;

  // انتهى قبل ٥ أيام
  await ctx.admin.query(
    `UPDATE subscriptions SET starts_at=now()-interval '370 days', ends_at=now()-interval '5 days', grace_ends_at=now()+interval '10 days', retention_ends_at=now()+interval '100 days' WHERE tenant_id=$1`,
    [shop.tenantId],
  );
  await lifecycle.run(new Date());
  let t = await ctx.admin.query(`SELECT t.status AS tenant, s.status AS sub FROM tenants t JOIN subscriptions s ON s.tenant_id=t.id WHERE t.id=$1`, [shop.tenantId]);
  assert.deepEqual(t.rows[0], { tenant: 'GRACE', sub: 'GRACE' });
  const graceDash = await shop.merchant.get('/dashboard');
  assert.equal(graceDash.status, 200, 'الخدمة مستمرة خلال المهلة');

  // انتهت المهلة
  await ctx.admin.query(`UPDATE subscriptions SET ends_at=now()-interval '20 days', grace_ends_at=now()-interval '5 days', retention_ends_at=now()+interval '85 days' WHERE tenant_id=$1`, [shop.tenantId]);
  await lifecycle.run(new Date());
  t = await ctx.admin.query(`SELECT t.status AS tenant, s.status AS sub FROM tenants t JOIN subscriptions s ON s.tenant_id=t.id WHERE t.id=$1`, [shop.tenantId]);
  assert.deepEqual(t.rows[0], { tenant: 'SUSPENDED', sub: 'SUSPENDED' });
  const dash = await shop.merchant.get('/dashboard');
  assert.equal(dash.status, 403);
  assert.equal(dash.body.error.code, 'TENANT_NOT_ACTIVE', JSON.stringify(dash.body));
  const sale = await shop.merchant.post('/orders', {
    id: uuid(),
    branchId: shop.branchIds[0],
    lines: [{ lineId: uuid(), productId: shop.products.get('كرواسون')!, quantity: 1 }],
    payments: [{ method: 'CASH', amount: 1400 }],
  });
  assert.equal(sale.status, 403, 'البيع موقوف');
  const slug = (await ctx.admin.query(`SELECT slug FROM tenants WHERE id=$1`, [shop.tenantId])).rows[0].slug;
  const store = await new Client(ctx.base).get(`/store/${slug}`);
  assert.ok([403, 404, 409].includes(store.status), `المتجر الإلكتروني مقفل (${store.status})`);
  const ordersAfter = (await ctx.admin.query(`SELECT count(*)::int AS n FROM orders WHERE tenant_id=$1`, [shop.tenantId])).rows[0].n;
  assert.equal(ordersAfter, ordersBefore, 'البيانات محفوظة بالكامل');

  // المالك يقدر يشوف اشتراكه وفواتيره وهو موقوف
  const s = await shop.merchant.get('/billing/subscription');
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.equal(s.body.subscription.status, 'SUSPENDED');
});

test('سيناريو ١٧: التجديد خلال فترة الاحتفاظ يرجّع الحساب ببياناته', async () => {
  const ordersBefore = (await ctx.admin.query(`SELECT count(*)::int AS n FROM orders WHERE tenant_id=$1`, [shop.tenantId])).rows[0].n;
  const idem = `renew-${uuid()}`;
  const r = await shop.merchant.post('/billing/renewals', {}, { 'idempotency-key': idem });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  // التجديد: رسوم سنوية فقط بنفس الفروع والكاميرات (١٦٨٠ + ٨٤٠ + ٢×١٩٩)
  assert.equal(r.body.amount, 291_800);
  const again = await shop.merchant.post('/billing/renewals', {}, { 'idempotency-key': idem });
  assert.equal(again.body.checkoutId, r.body.checkoutId);

  // قبل الدفع: لا يزال موقوف
  assert.equal((await shop.merchant.get('/dashboard')).status, 403);
  const wrongAmount = await sendPaymentEvent(ctx.base, refOf(r.body.redirectUrl), 'PAID', 100);
  assert.equal(wrongAmount.body.result, 'AMOUNT_MISMATCH');
  assert.equal((await shop.merchant.get('/dashboard')).status, 403, 'مبلغ مختلف ما يفعّل شي');

  const paidAt = Date.now();
  const paid = await sendPaymentEvent(ctx.base, refOf(r.body.redirectUrl), 'PAID', r.body.amount);
  assert.equal(paid.body.result, 'RENEWAL_APPLIED', JSON.stringify(paid.body));
  const dup = await sendPaymentEvent(ctx.base, refOf(r.body.redirectUrl), 'PAID', r.body.amount);
  assert.equal(dup.body.result, 'ALREADY_PAID');

  const s = (await ctx.admin.query(`SELECT status, starts_at, ends_at FROM subscriptions WHERE tenant_id=$1`, [shop.tenantId])).rows[0];
  assert.equal(s.status, 'ACTIVE');
  assert.ok(Math.abs(new Date(s.starts_at).getTime() - paidAt) < 60_000, 'بعد الإيقاف: المدة الجديدة تبدأ من تاريخ إعادة التفعيل');
  const tenant = (await ctx.admin.query(`SELECT status FROM tenants WHERE id=$1`, [shop.tenantId])).rows[0];
  assert.equal(tenant.status, 'ACTIVE');
  const dash = await shop.merchant.get('/dashboard');
  assert.equal(dash.status, 200);
  const list = await shop.merchant.get('/orders');
  assert.equal(list.body.total, ordersBefore, 'كل الطلبات السابقة رجعت');
  const tb = await shop.merchant.get(`/accounting/trial-balance?from=${today()}&to=${today()}`);
  assert.equal(tb.body.balanced, true);
});

test('التجديد خلال المهلة يكمل من تاريخ الانتهاء بدون خسارة أيام، وبعد انتهاء الاحتفاظ يُرفض', async () => {
  const other = await onboard(ctx, founder, 'مقهى المهلة', { branches: 1, cameras: 0, products: [['قهوة', 'مشروبات', '10', '']] });
  const lifecycle = ctx.app.get(LifecycleService);
  await ctx.admin.query(`UPDATE subscriptions SET starts_at=now()-interval '368 days', ends_at=now()-interval '3 days', grace_ends_at=now()+interval '12 days', retention_ends_at=now()+interval '102 days' WHERE tenant_id=$1`, [other.tenantId]);
  await lifecycle.run(new Date());
  const oldEnd = new Date((await ctx.admin.query(`SELECT ends_at FROM subscriptions WHERE tenant_id=$1`, [other.tenantId])).rows[0].ends_at);
  const r = await other.merchant.post('/billing/renewals', {}, { 'idempotency-key': `renew-${uuid()}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.amount, 168_000);
  const paid = await sendPaymentEvent(ctx.base, refOf(r.body.redirectUrl), 'PAID', r.body.amount);
  assert.equal(paid.body.result, 'RENEWAL_APPLIED');
  const s = (await ctx.admin.query(`SELECT status, starts_at, ends_at FROM subscriptions WHERE tenant_id=$1`, [other.tenantId])).rows[0];
  assert.equal(s.status, 'ACTIVE');
  assert.equal(new Date(s.starts_at).getTime(), oldEnd.getTime(), 'تبدأ من تاريخ الانتهاء السابق');

  // مبكر جدًا: التجديد يفتح قبل ٦٠ يوم فقط
  const early = await other.merchant.post('/billing/renewals', {}, { 'idempotency-key': `renew-${uuid()}` });
  assert.equal(early.status, 409);

  // انتهاء فترة الاحتفاظ
  await ctx.admin.query(`UPDATE subscriptions SET starts_at=now()-interval '485 days', ends_at=now()-interval '120 days', grace_ends_at=now()-interval '105 days', retention_ends_at=now()-interval '15 days' WHERE tenant_id=$1`, [other.tenantId]);
  await lifecycle.run(new Date());
  const st = (await ctx.admin.query(`SELECT s.status, t.status AS tenant FROM subscriptions s JOIN tenants t ON t.id=s.tenant_id WHERE s.tenant_id=$1`, [other.tenantId])).rows[0];
  assert.equal(st.status, 'RETENTION_EXPIRED');
  const late = await other.merchant.post('/billing/renewals', {}, { 'idempotency-key': `renew-${uuid()}` });
  assert.equal(late.status, 409);
  const kept = await ctx.admin.query(`SELECT count(*)::int AS n FROM products WHERE tenant_id=$1`, [other.tenantId]);
  assert.equal(kept.rows[0].n, 1, 'ما يُحذف شي تلقائيًا، الحذف يحتاج اعتماد يدوي');
});
