import './env.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, Client, createStaff, login, onboard, uuid, provider, type Ctx, type Onboarded } from './helpers.js';
import { riyadhDate } from '../modules/accounting/ledger.js';

/**
 * الرحلة الأساسية كاملة عبر HTTP فوق قاعدة اختبار حقيقية:
 * تسجيل ← باقة ← دفع تجريبي ← رفع البيانات ← اعتماد المؤسس والتسليم ← أول عملية بيع
 * تحدّث الطلبات والمخزون والمحاسبة والتقارير.
 */

let ctx: Ctx;
let founder: Client;

before(async () => {
  ctx = await boot();
  const f = await createStaff(ctx.admin, 'FOUNDER');
  founder = await login(ctx.base, f.email, f.password);
});
after(async () => {
  await ctx?.close();
});

let sahm: Onboarded;
let shiftId: string;
let firstSale: any;

test('الرحلة: تسجيل ← دفع ← تجهيز ← تسليم', async () => {
  const seen: Record<string, any> = {};
  sahm = await onboard(ctx, founder, 'مقهى اختبار', {
    branches: 2,
    cameras: 2,
    products: [
      ['آيس لاتيه', 'مشروبات باردة', '18', '6'],
      ['كرواسون', 'مخبوزات', '14', '5'],
      ['أمريكانو', 'مشروبات ساخنة', '15', ''],
    ],
    checkpoints: (step, data) => {
      seen[step] = data;
    },
  });

  // سيناريو ٢: نمو + فرعين + كاميرتين = ٢٩١٨ ريال
  assert.equal(seen.quote.total, 291_800);
  assert.equal(sahm.checkout.amount, 291_800);

  // سيناريو ٣: الحدث المكرر يعطي دفعة واحدة وطلب تجهيز واحد
  const pays = await ctx.admin.query(`SELECT status FROM platform_payments WHERE provider_ref=$1`, [sahm.providerRef]);
  assert.deepEqual(pays.rows.map((r) => r.status), ['PAID']);
  const events = await ctx.admin.query(`SELECT count(*)::int AS n FROM payment_events WHERE provider='MOCK' AND payload->'data'->>'providerRef'=$1`, [sahm.providerRef]);
  assert.equal(events.rows[0].n, 1);
  const reqs = await ctx.admin.query(`SELECT count(*)::int AS n FROM onboarding_requests WHERE tenant_id=$1`, [sahm.tenantId]);
  assert.equal(reqs.rows[0].n, 1);
  const inv = await ctx.admin.query(`SELECT status FROM platform_invoices WHERE id=$1`, [sahm.checkout.invoiceId]);
  assert.equal(inv.rows[0].status, 'PAID');

  // سيناريو ٤: الاشتراك يبدأ من التسليم وليس من الدفع
  const sub = await ctx.admin.query(`SELECT status, starts_at, ends_at, grace_ends_at, retention_ends_at FROM subscriptions WHERE tenant_id=$1`, [sahm.tenantId]);
  const s = sub.rows[0];
  assert.equal(s.status, 'ACTIVE');
  assert.ok(Math.abs(new Date(s.starts_at).getTime() - seen.delivered.deliveredAt) < 60_000, 'بداية الاشتراك = وقت التسليم');
  const days = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 86_400_000);
  assert.ok([365, 366].includes(days(s.starts_at, s.ends_at)), 'سنة كاملة من التسليم');
  assert.equal(days(s.ends_at, s.grace_ends_at), 15);
  // الاحتفاظ ٩٠ يوم تبدأ بعد انتهاء المهلة والإيقاف
  assert.equal(days(s.grace_ends_at, s.retention_ends_at), 90);

  assert.equal(sahm.products.size, 3);
  assert.equal(sahm.branchIds.length, 2);
});

test('سيناريو ٧: أول بيع ١٨ + ١٤ = ٣٢ يحدّث الطلبات والمحاسبة والتقارير', async () => {
  const m = sahm.merchant;
  shiftId = uuid();
  const noShift = await m.post('/orders', {
    id: uuid(),
    branchId: sahm.branchIds[0],
    lines: [{ lineId: uuid(), productId: sahm.products.get('آيس لاتيه')!, quantity: 1 }],
    payments: [{ method: 'CASH', amount: 1800 }],
  });
  assert.equal(noShift.status, 409, 'البيع يحتاج وردية مفتوحة');

  const sh = await m.post('/pos/shifts', { id: shiftId, branchId: sahm.branchIds[0], openingFloat: 20_000 });
  assert.equal(sh.status, 200, JSON.stringify(sh.body));

  const orderId = uuid();
  const sale = {
    id: orderId,
    branchId: sahm.branchIds[0],
    lines: [
      { lineId: uuid(), productId: sahm.products.get('آيس لاتيه')!, quantity: 1 },
      { lineId: uuid(), productId: sahm.products.get('كرواسون')!, quantity: 1 },
    ],
    payments: [{ method: 'CASH', amount: 3200, tendered: 5000 }],
  };
  const r = await m.post('/orders', sale);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  firstSale = r.body;
  assert.equal(r.body.total, 3200);
  assert.equal(r.body.change, 1800);
  // الأسعار شاملة الضريبة ١٥٪: ٣٢ = ٢٧٫٨٣ + ٤٫١٧
  assert.equal(r.body.vat, 417);
  assert.equal(r.body.invoice.kind, 'SIMPLIFIED');
  assert.ok(r.body.invoice.qrTlv, 'رمز QR للفاتورة المبسطة');

  // إعادة نفس الطلب (انقطاع شبكة) ترجع نفس النتيجة بدون تكرار
  const replay = await m.post('/orders', sale);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.orderNo, r.body.orderNo);
  const changed = await m.post('/orders', { ...sale, payments: [{ method: 'CASH', amount: 3200, tendered: 10000 }] });
  assert.equal(changed.status, 409, 'نفس المعرف بمحتوى مختلف يُرفض');

  // سعر مرسل من الواجهة يُتجاهل: السيرفر يسعّر من القاعدة
  const tampered = await m.post('/orders', { ...sale, id: uuid(), lines: sale.lines.map((l) => ({ ...l, lineId: uuid(), price: 1 })), payments: [{ method: 'CASH', amount: 200 }] });
  assert.equal(tampered.status, 400, 'المبلغ لازم يطابق السعر الحقيقي');

  const detail = await m.get(`/orders/${orderId}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.items.length, 2);

  const today = riyadhDate(new Date());
  const tb = await m.get(`/accounting/trial-balance?from=${today}&to=${today}`);
  assert.equal(tb.status, 200, JSON.stringify(tb.body));
  assert.equal(tb.body.balanced, true);
  const sales = (tb.body.accounts as { code: string; debit: number; credit: number }[]).find((a) => a.code === '4000');
  assert.ok(sales, 'حساب المبيعات تحرك');
  assert.equal(sales!.credit, 2783);

  const ov = await m.get(`/reports/overview?from=${today}&to=${today}`);
  assert.equal(ov.status, 200, JSON.stringify(ov.body));
  assert.equal(ov.body.totals.orders, 1);
  assert.equal(ov.body.totals.sales, 3200);
  assert.equal(ov.body.totals.vat, 417);

  const dash = await m.get('/dashboard');
  assert.equal(dash.status, 200, JSON.stringify(dash.body));
});

test('سيناريو ٨ و٩ و١٠: الطلب الإلكتروني المدفوع (٣٢ ريال) عمولته ريال واحد، الدفع عند الاستلام والكاشير بالبطاقة صفر', async () => {
  // سيناريو ١٠: بيع كاشير بالبطاقة
  const card = await sahm.merchant.post('/orders', {
    id: uuid(),
    branchId: sahm.branchIds[0],
    lines: [
      { lineId: uuid(), productId: sahm.products.get('آيس لاتيه')!, quantity: 1 },
      { lineId: uuid(), productId: sahm.products.get('كرواسون')!, quantity: 1 },
    ],
    payments: [{ method: 'CARD_TERMINAL', amount: 3200, reference: 'TERM-0001' }],
  });
  assert.equal(card.status, 200, JSON.stringify(card.body));

  const slug = (await ctx.admin.query(`SELECT slug FROM tenants WHERE id=$1`, [sahm.tenantId])).rows[0].slug;
  const store = new Client(ctx.base);
  const base = {
    branchId: sahm.branchIds[0],
    fulfillment: 'TAKEAWAY',
    lines: [{ lineId: uuid(), productId: sahm.products.get('أمريكانو')!, quantity: 1 }],
    customer: { name: 'عميل تجريبي', phone: '+966512345678' },
  };
  const pickup = await store.post(`/store/${slug}/orders`, { ...base, id: uuid(), paymentMethod: 'PAY_AT_PICKUP' });
  assert.equal(pickup.status, 200, JSON.stringify(pickup.body));
  const online = await store.post(`/store/${slug}/orders`, {
    ...base,
    id: uuid(),
    lines: [
      { lineId: uuid(), productId: sahm.products.get('آيس لاتيه')!, quantity: 1 },
      { lineId: uuid(), productId: sahm.products.get('كرواسون')!, quantity: 1 },
    ],
    paymentMethod: 'ONLINE_GATEWAY',
  });
  assert.equal(online.status, 200, JSON.stringify(online.body));
  assert.equal(online.body.total, 3200);
  assert.equal(online.body.testMode, true);
  const unpaidInvoices = await ctx.admin.query(`SELECT count(*)::int AS n FROM invoices WHERE order_id=$1`, [online.body.orderId]);
  assert.equal(unpaidInvoices.rows[0].n, 0, 'لا فاتورة قبل تأكيد الدفع');
  const ref = new URL(online.body.paymentRedirectUrl).searchParams.get('ref')!;

  // قبل تأكيد الدفع: لا عمولة ولا فاتورة
  let comm = await ctx.admin.query(`SELECT amount FROM merchant_commissions WHERE tenant_id=$1`, [sahm.tenantId]);
  assert.equal(comm.rowCount, 0);

  const event = provider.buildEvent(ref, 'PAID', 3200);
  const raw = JSON.stringify(event);
  const sig = provider.sign(raw);
  for (let i = 0; i < 3; i++) {
    const w = await fetch(`${ctx.base}/webhooks/payments/mock`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mock-signature': sig }, body: raw });
    assert.equal(w.status, 200);
  }
  // حدث ثاني مختلف لنفس الدفعة (المزود يرسل مرتين بمعرفين) ما يضاعف العمولة
  const ev2 = provider.buildEvent(ref, 'PAID', 3200);
  const raw2 = JSON.stringify(ev2);
  await fetch(`${ctx.base}/webhooks/payments/mock`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mock-signature': provider.sign(raw2) }, body: raw2 });

  comm = await ctx.admin.query(`SELECT order_id, amount FROM merchant_commissions WHERE tenant_id=$1`, [sahm.tenantId]);
  assert.equal(comm.rowCount, 1, 'عمولة وحدة فقط');
  assert.equal(comm.rows[0].amount, 100);
  assert.equal(comm.rows[0].order_id, online.body.orderId);

  const o = await sahm.merchant.get(`/orders/${online.body.orderId}`);
  assert.equal(o.body.paymentStatus, 'PAID');
  assert.equal(o.body.status, 'CONFIRMED', 'الطلب يتأكد بعد تأكيد الدفع فقط');

  // تحصيل الدفع عند الاستلام: بدون عمولة
  const col = await sahm.merchant.post(`/orders/${pickup.body.orderId}/collect`, { method: 'CASH' });
  assert.equal(col.status, 200, JSON.stringify(col.body));
  comm = await ctx.admin.query(`SELECT count(*)::int AS n FROM merchant_commissions WHERE tenant_id=$1`, [sahm.tenantId]);
  assert.equal(comm.rows[0].n, 1);

  // تتبع الطلب العام لا يكشف بيانات حساسة
  const track = await store.get(`/track/${online.body.trackingToken}`);
  assert.equal(track.status, 200);
  assert.equal(JSON.stringify(track.body).includes('+966512345678'), false);
});

test('سيناريو ١٩ و٦: التاجر ما يفتح /os ولا يوصل لبيانات منشأة ثانية', async () => {
  const os = await sahm.merchant.get('/os/overview');
  assert.equal(os.status, 403);
  const other = await onboard(ctx, founder, 'متجر ثاني', { branches: 1, cameras: 0, products: [['قهوة اليوم', 'مشروبات', '12', '']] });
  const cross = await other.merchant.get(`/orders/${firstSale.orderId}`);
  assert.equal(cross.status, 404, 'طلب منشأة ثانية غير موجود بالنسبة له');
  const crossShift = await other.merchant.post('/orders', {
    id: uuid(),
    branchId: sahm.branchIds[0],
    lines: [{ lineId: uuid(), productId: sahm.products.get('آيس لاتيه')!, quantity: 1 }],
    payments: [{ method: 'CASH', amount: 1800 }],
  });
  assert.ok([403, 404].includes(crossShift.status), `بيع على فرع منشأة ثانية مرفوض (${crossShift.status})`);
  const list = await other.merchant.get('/orders');
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.items, []);
  assert.equal(list.body.total, 0);
  // ولا يقدر يبدّل لمنشأة ما هو عضو فيها
  const sw = await other.merchant.post('/auth/switch-tenant', { tenantId: sahm.tenantId });
  assert.equal(sw.status, 403);
});

test('سيناريو ١٢ و١١: الوصفة تُخصم مرة وحدة والمزامنة بدون انترنت ما تكرر', async () => {
  const m = sahm.merchant;
  const item = await m.post('/catalog/inventory', { nameAr: 'حليب كامل الدسم', unit: 'ml', costPerUnit: 0.6 });
  assert.equal(item.status, 200, JSON.stringify(item.body));
  const itemId = item.body.id as string;
  const open = await m.post('/catalog/inventory/adjustments', { id: uuid(), branchId: sahm.branchIds[0], itemId, kind: 'OPENING', quantity: 10_000, unitCost: 0.6 });
  assert.equal(open.status, 200, JSON.stringify(open.body));
  const latteId = sahm.products.get('آيس لاتيه')!;
  const rec = await m.put(`/catalog/products/${latteId}/recipe`, { lines: [{ itemId, quantity: 200 }] });
  assert.equal(rec.status, 200, JSON.stringify(rec.body));

  const level = async () =>
    Number((await ctx.admin.query(`SELECT sum(quantity) AS q FROM stock_movements WHERE tenant_id=$1 AND item_id=$2`, [sahm.tenantId, itemId])).rows[0].q);
  assert.equal(await level(), 10_000);

  const ops = Array.from({ length: 3 }, () => {
    const id = uuid();
    return {
      opId: id,
      kind: 'order.create',
      payload: {
        id,
        branchId: sahm.branchIds[0],
        shiftId,
        lines: [{ lineId: uuid(), productId: latteId, quantity: 2 }],
        payments: [{ method: 'CASH', amount: 3600 }],
        clientCreatedAt: new Date(Date.now() - 3600_000).toISOString(),
      },
    };
  });
  // نفس الدفعة تُرسل مرتين بالتوازي (جهاز يعيد المحاولة)
  const [a, b] = await Promise.all([m.post('/pos/sync', { ops }), m.post('/pos/sync', { ops })]);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(b.status, 200, JSON.stringify(b.body));
  const statuses = [...a.body.results, ...b.body.results].map((x: { status: string }) => x.status);
  assert.ok(statuses.every((s: string) => s === 'APPLIED'), JSON.stringify(statuses));
  const n = await ctx.admin.query(`SELECT count(*)::int AS n FROM orders WHERE id = ANY($1::uuid[])`, [ops.map((o) => o.opId)]);
  assert.equal(n.rows[0].n, 3, 'ثلاث طلبات بدون فقد أو تكرار');
  assert.equal(await level(), 10_000 - 3 * 2 * 200, 'الخصم مرة وحدة لكل طلب');

  // البيع بدون انترنت يُقيَّد بتاريخ حدوثه (قبل ساعة)، وقد يكون أمس بتوقيت الرياض بعد منتصف الليل
  const tbFrom = riyadhDate(new Date(Date.now() - 3600_000));
  const tbTo = riyadhDate(new Date());
  const tb = await m.get(`/accounting/trial-balance?from=${tbFrom}&to=${tbTo}`);
  assert.equal(tb.body.balanced, true);
  const cogs = (tb.body.accounts as { code: string; debit: number }[]).find((x) => x.code === '5000');
  assert.ok(cogs && cogs.debit >= 3 * 2 * 200 * 0.6, 'تكلفة المبيعات مسجلة');

  // مرتجع جزئي مع إرجاع للمخزون غير مسموح للمنتجات بالوصفة (ما يرجع الحليب)
  const det = await m.get(`/orders/${ops[0]!.opId}`);
  const refund = await m.post(`/orders/${ops[0]!.opId}/refunds`, { id: uuid(), items: [{ orderItemId: det.body.items[0].id, quantity: 1 }], reason: 'طلب خاطئ', restock: true, method: 'CASH' });
  assert.equal(refund.status, 200, JSON.stringify(refund.body));
  assert.equal(await level(), 10_000 - 3 * 2 * 200, 'المشروب المحضّر ما يرجع للمخزون');
  const tb2 = await m.get(`/accounting/trial-balance?from=${tbFrom}&to=${tbTo}`);
  assert.equal(tb2.body.balanced, true);
});

test('إقفال الوردية: النقد المتوقع والفرق وقيد العجز', async () => {
  const m = sahm.merchant;
  const s = await m.get(`/pos/shifts/${shiftId}`);
  assert.equal(s.status, 200, JSON.stringify(s.body));
  const expected = s.body.expectedCash as number;
  // ٢٠٠ افتتاحي + ٣٢ + ١٥ (تحصيل عند الاستلام) + ٣×٣٦ − ١٨ مرتجع
  assert.equal(expected, 20_000 + 3200 + 1500 + 3 * 3600 - 1800);
  const close = await m.post(`/pos/shifts/${shiftId}/close`, { countedCash: expected - 500, note: 'عجز بسيط' });
  assert.equal(close.status, 200, JSON.stringify(close.body));
  assert.equal(close.body.variance, -500);
  const today = riyadhDate(new Date());
  const tb = await m.get(`/accounting/trial-balance?from=${today}&to=${today}`);
  assert.equal(tb.body.balanced, true);
});
