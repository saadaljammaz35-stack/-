import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client, boot, createStaff, login, newPhone, onboard, refOf, registerMerchant, sendPaymentEvent, uuid, type Ctx } from './helpers.js';

/**
 * برنامج الشركاء (سيناريو ١٨ والقسم ٤٦): الانضمام، رابط الإحالة، التأهل والعمولة، الصرف، الاسترداد، التجديد،
 * ومنع الإحالة الذاتية والعميل الحالي والاحتساب المكرر. كل الخطوات عبر المسارات الحقيقية.
 */
let ctx: Ctx;
let founder: Client;
let ops: Client;
let finance: Client;
let partner: Awaited<ReturnType<typeof registerMerchant>>;
let code: string;
let merchantA: Awaited<ReturnType<typeof registerMerchant>>;
let tenantA: string;
let paymentA: string;
let paymentB: string;
let tenantB: string;

const errCode = (r: { body: any }) => r.body?.error?.code;
const DAY = 86_400_000;

async function outbox(template: string, recipient: string) {
  const r = await ctx.admin.query(`SELECT payload FROM notification_outbox WHERE template=$1 AND recipient=$2 ORDER BY created_at`, [template, recipient]);
  return r.rows.map((x) => x.payload as Record<string, string>);
}

/** عرض سعر + طلب دفع + حدث دفع موقّع. يرجع معرفات المنشأة والدفعة. */
async function buy(c: Client, plan: 'LAUNCH' | 'GROWTH', name: string, referralCode?: string) {
  const q = await c.post('/quotes', { planCode: plan, branchCount: 1, cameraCount: 0, withApplication: false, ...(referralCode ? { referralCode } : {}) });
  assert.equal(q.status, 201, JSON.stringify(q.body));
  const co = await c.post('/checkouts', { quoteId: q.body.quoteId, businessNameAr: name, businessTypeCode: 'CAFE' }, { 'idempotency-key': `co-${uuid()}` });
  assert.equal(co.status, 201, JSON.stringify(co.body));
  const paid = await sendPaymentEvent(ctx.base, refOf(co.body.redirectUrl), 'PAID', co.body.amount);
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  assert.equal(paid.body.result, 'PAID_APPLIED', JSON.stringify(paid.body));
  return { tenantId: co.body.tenantId as string, paymentId: co.body.checkoutId as string, amount: co.body.amount as number };
}

async function commissions(tenantId: string) {
  return (await ctx.admin.query(`SELECT kind, base, rate_bp, amount, available_at, payment_id FROM partner_commissions WHERE tenant_id=$1 ORDER BY created_at`, [tenantId])).rows;
}

async function me() {
  const r = await partner.client.get('/partners/me');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}

before(async () => {
  ctx = await boot();
  const f = await createStaff(ctx.admin, 'FOUNDER');
  founder = await login(ctx.base, f.email, f.password);
  const o = await createStaff(ctx.admin, 'OPERATIONS_MANAGER');
  ops = await login(ctx.base, o.email, o.password);
  const fm = await createStaff(ctx.admin, 'FINANCE_MANAGER');
  finance = await login(ctx.base, fm.email, fm.password);
  partner = await registerMerchant(ctx.base, 'شريك التجربة');
});

after(async () => {
  await ctx?.close();
});

test('الانضمام لبرنامج الشركاء: الشروط من إعدادات المؤسس، كود ورابط، وفريق تسنّد ما ينضم', async () => {
  const anon = new Client(ctx.base);
  const prog = await anon.get('/partners/program');
  assert.equal(prog.status, 200);
  assert.deepEqual(prog.body, { rateBp: 1000, durationMonths: 12, minPayout: 10_000, holdDays: 30, includeOneTimeFees: false, cookieDays: 60 });
  assert.equal((await anon.get('/partners/me')).status, 401);

  const initial = await me();
  assert.equal(initial.partner, null);
  assert.equal(initial.canJoin, true);
  assert.equal((await partner.client.post('/partners/join', {})).status, 400, 'الموافقة على الشروط إلزامية');
  const j = await partner.client.post('/partners/join', { acceptTerms: true });
  assert.equal(j.status, 200, JSON.stringify(j.body));
  assert.match(j.body.code, /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{7}$/);
  assert.ok(j.body.link.endsWith(`/r/${j.body.code}`));
  code = j.body.code;
  const again = await partner.client.post('/partners/join', { acceptTerms: true });
  assert.equal(again.body.code, code);
  assert.equal(again.body.created, false);

  // جوال غير موثّق (الجلسة ما تنشأ إلا بعد التوثيق، فنحاكي جوالًا فقد توثيقه): الصفحة تقول السبب، والانضمام مرفوض
  const u = await registerMerchant(ctx.base, 'شريك بلا توثيق');
  await ctx.admin.query(`UPDATE users SET phone_verified_at=NULL WHERE phone=$1`, [u.phone]);
  const unverified = u.client;
  const uMe = await unverified.get('/partners/me');
  assert.equal(uMe.status, 200, JSON.stringify(uMe.body));
  assert.equal(uMe.body.canJoin, false);
  assert.equal(uMe.body.blockedReason, 'PHONE_NOT_VERIFIED');
  const uJoin = await unverified.post('/partners/join', { acceptTerms: true });
  assert.equal(uJoin.status, 400);
  assert.equal(errCode(uJoin), 'PHONE_NOT_VERIFIED');

  const staff = await founder.post('/partners/join', { acceptTerms: true });
  assert.equal(staff.status, 409);
  assert.equal(errCode(staff), 'STAFF_NOT_ELIGIBLE');
  const staffMe = await founder.get('/partners/me');
  assert.equal(staffMe.body.canJoin, false);
  assert.equal(staffMe.body.blockedReason, 'STAFF');
});

test('رابط الشريك: كوكي إحالة ٦٠ يوم، الزيارة تنعد مرة لكل متصفح، وزيارة الشريك لرابطه ما تنعد', async () => {
  // بدون ترويسة الواجهة (نموذج من موقع آخر): مرفوض وبدون كوكي — حماية من حشو كوكي الإحالة
  const forged = await fetch(`${ctx.base}/partners/visits`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
  assert.equal(forged.status, 403);
  assert.equal(forged.headers.getSetCookie().length, 0);

  const browser = new Client(ctx.base);
  const v = await browser.post('/partners/visits', { code: code.toLowerCase() });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  assert.equal(v.body.valid, true);
  const sc = browser.lastSetCookies.find((c) => c.startsWith('tsn_ref='));
  assert.ok(sc, 'ما انحفظت كوكي الإحالة');
  assert.match(sc, /HttpOnly/i);
  assert.match(sc, /SameSite=Lax/i);
  assert.match(sc, /Max-Age=5184000/);
  assert.equal(browser.jar.get('tsn_ref'), code);
  assert.equal((await browser.post('/partners/visits', { code })).body.valid, true, 'نفس المتصفح مرة ثانية');

  const unknown = new Client(ctx.base);
  const bad = await unknown.post('/partners/visits', { code: 'ZZZZ999' });
  assert.equal(bad.body.valid, false);
  assert.equal(unknown.jar.has('tsn_ref'), false);

  const self = await partner.client.post('/partners/visits', { code });
  assert.equal(self.body.valid, false, 'الشريك ما يحيل نفسه');
  assert.equal(partner.client.jar.has('tsn_ref'), false);

  assert.equal((await me()).stats.visits, 1);
  // عدّاد يومي فقط: لا عنوان ولا بصمة للزائر
  const cols = (await ctx.admin.query(`SELECT column_name FROM information_schema.columns WHERE table_name='partner_visit_days' ORDER BY 1`)).rows.map((r) => r.column_name);
  assert.deepEqual(cols, ['day', 'partner_id', 'visits']);
});

test('سيناريو ١٨: إحالة مؤهلة على اشتراك ٨٢٨ ريال (بدون ضريبة في بيانات الاختبار) تعطي الشريك ٨٢٫٨٠ ريال', async () => {
  const browser = new Client(ctx.base);
  assert.equal((await browser.post('/partners/visits', { code })).body.valid, true);
  merchantA = await registerMerchant(ctx.base, 'تاجر محال', { client: browser });
  const signed = await ctx.admin.query(`SELECT r.status, r.source, r.tenant_id FROM partner_referrals r JOIN users u ON u.id=r.user_id WHERE u.phone=$1`, [merchantA.phone]);
  assert.equal(signed.rows.length, 1);
  assert.deepEqual(signed.rows[0], { status: 'SIGNED_UP', source: 'LINK', tenant_id: null });

  const q = await browser.post('/quotes', { planCode: 'LAUNCH', branchCount: 1, cameraCount: 0, withApplication: false });
  assert.equal(q.status, 201, JSON.stringify(q.body));
  assert.equal(q.body.total, 82_800);
  assert.equal(q.body.vat, 0);
  const co = await browser.post('/checkouts', { quoteId: q.body.quoteId, businessNameAr: 'محل الإحالة', businessTypeCode: 'CAFE' }, { 'idempotency-key': `co-${uuid()}` });
  assert.equal(co.status, 201, JSON.stringify(co.body));
  tenantA = co.body.tenantId;
  paymentA = co.body.checkoutId;
  const linked = await ctx.admin.query(`SELECT r.tenant_id, r.status FROM partner_referrals r JOIN users u ON u.id=r.user_id WHERE u.phone=$1`, [merchantA.phone]);
  assert.equal(linked.rows[0].tenant_id, tenantA);
  assert.equal(linked.rows[0].status, 'SIGNED_UP', 'ما تتأهل قبل الدفع');

  // المزود يرسل نفس الحدث مرتين بنفس اللحظة: عمولة وحدة فقط
  const ref = refOf(co.body.redirectUrl);
  const [w1, w2] = await Promise.all([sendPaymentEvent(ctx.base, ref, 'PAID', 82_800), sendPaymentEvent(ctx.base, ref, 'PAID', 82_800)]);
  assert.equal(w1.status, 200, JSON.stringify(w1.body));
  assert.equal(w2.status, 200, JSON.stringify(w2.body));
  const c = await commissions(tenantA);
  assert.equal(c.length, 1);
  assert.equal(c[0].kind, 'EARNED');
  assert.equal(c[0].base, 82_800);
  assert.equal(c[0].rate_bp, 1000);
  assert.equal(c[0].amount, 8_280, '١٠٪ من ٨٢٨ = ٨٢٫٨٠ ريال');
  assert.equal(c[0].payment_id, paymentA);
  const hold = Math.round((new Date(c[0].available_at).getTime() - Date.now()) / DAY);
  assert.equal(hold, 30, 'معلقة ٣٠ يوم (مهلة الاسترداد)');

  const r = (await ctx.admin.query(`SELECT status, qualified_at, window_ends_at, rate_bp, duration_months, include_one_time FROM partner_referrals WHERE tenant_id=$1`, [tenantA])).rows[0];
  assert.equal(r.status, 'QUALIFIED');
  assert.equal(r.rate_bp, 1000);
  assert.equal(r.duration_months, 12);
  assert.equal(r.include_one_time, false);
  const qa = new Date(r.qualified_at);
  const we = new Date(r.window_ends_at);
  assert.equal(we.getUTCFullYear() * 12 + we.getUTCMonth() - (qa.getUTCFullYear() * 12 + qa.getUTCMonth()), 12, '١٢ شهر من التأهل');

  const d = await me();
  assert.deepEqual(d.stats, { visits: 2, signups: 1, subscribers: 1, conversionRate: 0.5 });
  assert.deepEqual(d.balances, { pending: 8_280, available: 0, inProgress: 0, paid: 0, earned: 8_280, reversed: 0 });
  assert.equal(d.canRequestPayout, false);
  assert.equal(d.referrals.length, 1);
  assert.equal(d.referrals[0].no, 1);
  assert.equal(d.referrals[0].status, 'QUALIFIED');
  assert.equal(d.referrals[0].earned, 8_280);
  assert.equal(d.ledger.length, 1);
  assert.equal(d.ledger[0].type, 'EARNED');
  assert.equal(d.ledger[0].amount, 8_280);
  assert.equal(d.ledger[0].referralNo, 1);
  // الشريك ما يشوف بيانات التاجر
  const raw = JSON.stringify(d);
  for (const secret of [merchantA.phone, merchantA.email, 'تاجر محال', 'محل الإحالة', tenantA]) assert.ok(!raw.includes(secret), `بيانات التاجر ظاهرة للشريك: ${secret}`);
});

test('صرف العمولة: بعد المهلة، حساب بنكي بكلمة المرور، حد أدنى ١٠٠ ريال، رفض يرجّع المبلغ، واعتماد ثم تحويل برقم حوالة', async () => {
  // المؤسس يتحكم بالشروط: مهلة صفر لهذا الاختبار حتى تصير العمولة متاحة فورًا
  const s = await founder.put('/os/settings/partners.program', { rateBp: 1000, durationMonths: 12, minPayout: 10_000, includeOneTimeFees: false, holdDays: 0 });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.equal((await ops.put('/os/settings/partners.program', { rateBp: 5000, durationMonths: 60, minPayout: 100, includeOneTimeFees: true, holdDays: 0 })).status, 403);

  // تاجر يكتب الكود بنفسه (بأحرف صغيرة ومسافات وشَرطة)
  const merchantB = await registerMerchant(ctx.base, 'تاجر بالكود', { referralCode: ` ${code.slice(0, 3).toLowerCase()}-${code.slice(3).toLowerCase()} ` });
  const src = await ctx.admin.query(`SELECT r.source FROM partner_referrals r JOIN users u ON u.id=r.user_id WHERE u.phone=$1`, [merchantB.phone]);
  assert.equal(src.rows[0].source, 'CODE');
  const b = await buy(merchantB.client, 'GROWTH', 'منشأة الكود');
  assert.equal(b.amount, 168_000);
  tenantB = b.tenantId;
  paymentB = b.paymentId;
  const cb = await commissions(tenantB);
  assert.equal(cb.length, 1);
  assert.equal(cb[0].amount, 16_800);

  let d = await me();
  assert.equal(d.balances.available, 16_800);
  assert.equal(d.balances.pending, 8_280, 'عمولة سيناريو ١٨ ما زالت داخل مهلتها');
  assert.equal(d.canRequestPayout, false, 'بدون حساب بنكي');
  const noAccount = await partner.client.post('/partners/me/payouts', {});
  assert.equal(noAccount.status, 400);
  assert.equal(errCode(noAccount), 'PAYOUT_ACCOUNT_REQUIRED');

  const wrongPw = await partner.client.put('/partners/me/payout-account', { iban: 'SA3210000000000000123456', name: 'شريك التجربة', password: 'Wrong-password-1' });
  assert.equal(errCode(wrongPw), 'WRONG_PASSWORD');
  const badIban = await partner.client.put('/partners/me/payout-account', { iban: 'SA3210000000000000123457', name: 'شريك التجربة', password: partner.password });
  assert.equal(errCode(badIban), 'INVALID_IBAN');
  const acc = await partner.client.put('/partners/me/payout-account', { iban: 'sa32 1000 0000 0000 0012 3456', name: 'شريك  التجربة', password: partner.password });
  assert.equal(acc.status, 200, JSON.stringify(acc.body));
  assert.equal(acc.body.ibanMasked, 'SA•• •••• •••• •••• •••• 3456');
  assert.equal(acc.body.name, 'شريك التجربة');
  const stored = await ctx.admin.query(`SELECT payout_iban FROM partners WHERE code=$1`, [code]);
  assert.equal(stored.rows[0].payout_iban, 'SA3210000000000000123456');
  const alert = await outbox('PARTNER_PAYOUT_ACCOUNT_CHANGED', partner.phone);
  assert.equal(alert.length, 1);
  assert.equal(alert[0]?.ibanLast4, '3456');
  const au = await ctx.admin.query(`SELECT before, after FROM audit_logs WHERE action='partner.payout_account.updated'`);
  assert.equal(au.rows.length, 1);
  assert.ok(!JSON.stringify(au.rows[0]).includes('3210000000000000123456'), 'السجل ما يحفظ الآيبان كامل');

  const small = await partner.client.post('/partners/me/payouts', { amount: 5_000 });
  assert.equal(errCode(small), 'BELOW_MIN_PAYOUT');
  const tooMuch = await partner.client.post('/partners/me/payouts', { amount: 20_000 });
  assert.equal(errCode(tooMuch), 'INSUFFICIENT_BALANCE');

  // طلب جزئي ثم رفض: المبلغ يرجع للرصيد
  const p1 = await partner.client.post('/partners/me/payouts', { amount: 12_000 });
  assert.equal(p1.status, 200, JSON.stringify(p1.body));
  assert.equal(p1.body.status, 'REQUESTED');
  assert.equal(p1.body.iban, 'SA•• •••• •••• •••• •••• 3456', 'الشريك يشوف الآيبان مخفي');
  assert.equal(errCode(await partner.client.post('/partners/me/payouts', {})), 'PAYOUT_IN_PROGRESS');
  d = await me();
  assert.equal(d.balances.inProgress, 12_000);
  assert.equal(d.balances.available, 4_800);
  const open = await ops.get('/os/partner-payouts?status=OPEN');
  assert.equal(open.status, 200, JSON.stringify(open.body));
  assert.equal(open.body.length, 1);
  assert.equal(open.body[0].iban, 'SA3210000000000000123456', 'فريق المالية يشوف الآيبان كامل للتحويل');
  assert.equal(open.body[0].covered, true);
  assert.equal(open.body[0].accountRecentlyChanged, true, 'تنبيه: الحساب تغيّر قبل الطلب بأيام قليلة');
  assert.equal((await ops.post(`/os/partner-payouts/${p1.body.id}/reject`, { reason: 'تأكيد البيانات' })).status, 403, 'مدير العمليات يشوف وما يعتمد');
  const rej = await founder.post(`/os/partner-payouts/${p1.body.id}/reject`, { reason: 'نبي نتأكد من اسم المستفيد' });
  assert.equal(rej.status, 200, JSON.stringify(rej.body));
  assert.equal(rej.body.status, 'REJECTED');
  assert.equal((await outbox('PARTNER_PAYOUT_REJECTED', partner.phone)).length, 1);
  assert.equal((await me()).balances.available, 16_800);

  // الطلب الكامل: اعتماد ثم تحويل
  const p2 = await partner.client.post('/partners/me/payouts', {});
  assert.equal(p2.status, 200, JSON.stringify(p2.body));
  assert.equal(p2.body.amount, 16_800);
  const early = await founder.post(`/os/partner-payouts/${p2.body.id}/paid`, { transferRef: 'TRX-TEST-0001' });
  assert.equal(errCode(early), 'PAYOUT_STATE', 'ما يتحول قبل الاعتماد');
  assert.equal((await ops.post(`/os/partner-payouts/${p2.body.id}/approve`)).status, 403);
  assert.equal((await partner.client.post(`/os/partner-payouts/${p2.body.id}/approve`)).status, 403, 'الشريك ما يعتمد لنفسه');
  const ap = await finance.post(`/os/partner-payouts/${p2.body.id}/approve`);
  assert.equal(ap.status, 200, JSON.stringify(ap.body));
  assert.equal(ap.body.status, 'APPROVED');
  assert.equal(errCode(await finance.post(`/os/partner-payouts/${p2.body.id}/approve`)), 'PAYOUT_STATE');
  const paid = await founder.post(`/os/partner-payouts/${p2.body.id}/paid`, { transferRef: 'TRX-TEST-0001' });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  assert.equal(paid.body.status, 'PAID');
  const msg = await outbox('PARTNER_PAYOUT_PAID', partner.phone);
  assert.equal(msg.length, 1);
  assert.equal(msg[0]?.transferRef, 'TRX-TEST-0001');
  assert.equal(msg[0]?.ibanLast4, '3456');
  d = await me();
  assert.deepEqual(d.balances, { pending: 8_280, available: 0, inProgress: 0, paid: 16_800, earned: 25_080, reversed: 0 });
  assert.equal(d.payouts.length, 2);
  assert.equal(d.payouts[0].transferRef, 'TRX-TEST-0001');
});

test('الاسترداد يعكس عمولة الشريك بنسبته، وبعد الصرف يُخصم من عمولاته القادمة، والإيراد يُحسب صافي', async () => {
  const body = { amount: 41_400, reason: 'استرداد نصف المبلغ بطلب التاجر' };
  assert.equal((await partner.client.post(`/os/payments/${paymentA}/refund`, body)).status, 403);
  assert.equal((await ops.post(`/os/payments/${paymentA}/refund`, body)).status, 403, 'الاسترداد للمؤسس والمالية فقط');
  const over = await founder.post(`/os/payments/${paymentA}/refund`, { amount: 90_000, reason: 'أكثر من المدفوع' });
  assert.equal(errCode(over), 'REFUND_EXCEEDS_PAID');

  // دفعة من بوابة حقيقية: استردادها عند البوابة غير مربوط، فما يُسجَّل استرداد ما صار فعلًا
  await ctx.admin.query(`UPDATE platform_payments SET provider='MOYASAR' WHERE id=$1`, [paymentA]);
  try {
    const real = await founder.post(`/os/payments/${paymentA}/refund`, body);
    assert.equal(real.status, 409);
    assert.equal(errCode(real), 'REFUND_PROVIDER_NOT_CONNECTED');
  } finally {
    await ctx.admin.query(`UPDATE platform_payments SET provider='MOCK' WHERE id=$1`, [paymentA]);
  }
  assert.equal((await ctx.admin.query(`SELECT count(*)::int AS n FROM platform_refunds WHERE payment_id=$1`, [paymentA])).rows[0].n, 0);
  assert.equal((await me()).balances.pending, 8_280, 'ما انعكس شيء');

  // نصف دفعة أ: عمولتها المعلقة تنعكس بالنصف
  const half = await founder.post(`/os/payments/${paymentA}/refund`, body);
  assert.equal(half.status, 200, JSON.stringify(half.body));
  assert.equal(half.body.status, 'PARTIALLY_REFUNDED');
  assert.equal(half.body.partnerCommissionReversed, -4_140);
  assert.equal(half.body.isTest, true, 'استرداد تجريبي على دفعة المحاكي');
  assert.equal((await me()).balances.pending, 4_140);

  // دفعة ب صُرفت عمولتها: الاسترداد يخلي الرصيد سالب (يُخصم من القادم)
  const b1 = await finance.post(`/os/payments/${paymentB}/refund`, { amount: 84_000, reason: 'استرداد جزئي' });
  assert.equal(b1.status, 200, JSON.stringify(b1.body));
  assert.equal(b1.body.partnerCommissionReversed, -8_400);
  const b2 = await founder.post(`/os/payments/${paymentB}/refund`, { amount: 84_000, reason: 'استرداد الباقي' });
  assert.equal(b2.body.status, 'REFUNDED');
  assert.equal(b2.body.refundedAmount, 168_000);
  assert.equal(b2.body.partnerCommissionReversed, -8_400);
  assert.equal(errCode(await founder.post(`/os/payments/${paymentB}/refund`, { amount: 100, reason: 'مرة ثالثة' })), 'PAYMENT_NOT_REFUNDABLE');

  const d = await me();
  assert.deepEqual(d.balances, { pending: 4_140, available: -16_800, inProgress: 0, paid: 16_800, earned: 25_080, reversed: -20_940 });
  assert.equal(d.canRequestPayout, false);
  assert.equal(d.ledger.filter((l: { type: string }) => l.type === 'REVERSED').length, 3);

  const inv = await ctx.admin.query(`SELECT i.status FROM platform_invoices i JOIN platform_payments p ON p.invoice_id=i.id WHERE p.id=$1`, [paymentB]);
  assert.equal(inv.rows[0].status, 'REFUNDED');
  const refunds = await ctx.admin.query(`SELECT amount, is_test FROM platform_refunds WHERE payment_id=$1 ORDER BY created_at`, [paymentB]);
  assert.deepEqual(refunds.rows, [{ amount: 84_000, is_test: true }, { amount: 84_000, is_test: true }]);
  await assert.rejects(ctx.admin.query(`UPDATE platform_refunds SET amount=1 WHERE payment_id=$1`, [paymentB]), 'سجل الاسترداد إلحاقي');
  await assert.rejects(ctx.admin.query(`DELETE FROM partner_commissions WHERE tenant_id=$1`, [tenantB]), 'دفتر العمولات إلحاقي');

  // لوحة المؤسس: الإيراد صافي بعد الاسترداد، والربحية تخصم عمولة الشريك
  const ov = await founder.get('/os/overview');
  assert.equal(ov.status, 200, JSON.stringify(ov.body));
  assert.equal(ov.body.revenue.total, 41_400);
  assert.equal(ov.body.revenue.refunded, 209_400);
  assert.equal(ov.body.partnerCommissions.net, 4_140);
  const pr = await founder.get('/os/profitability');
  const rowA = pr.body.merchants.find((m: { id: string }) => m.id === tenantA);
  assert.deepEqual({ revenue: rowA.revenue, partnerCommissions: rowA.partnerCommissions, profit: rowA.profit }, { revenue: 41_400, partnerCommissions: 4_140, profit: 37_260 });
  const rowB = pr.body.merchants.find((m: { id: string }) => m.id === tenantB);
  assert.deepEqual({ revenue: rowB.revenue, partnerCommissions: rowB.partnerCommissions }, { revenue: 0, partnerCommissions: 0 });
  const mb = await founder.get(`/os/merchants/${tenantB}`);
  assert.equal(mb.body.invoices[0].payment_status, 'REFUNDED');
  assert.equal(mb.body.invoices[0].refunded_amount, 168_000);
  assert.equal(mb.body.refunds.length, 2);
  assert.equal(mb.body.referral.partner_code, code);
});

test('عمولة التجديد داخل مدة الـ١٢ شهر فقط، والعمولة الجديدة تسدّد الرصيد السالب أول', async () => {
  const shop = await onboard(ctx, founder, 'مقهى الشريك', { branches: 1, cameras: 0, products: [['قهوة', 'مشروبات', '10', '']], referralCode: code });
  let c = await commissions(shop.tenantId);
  assert.equal(c.length, 1, 'عمولة الاشتراك الأول (والحدث المكرر ما كررها)');
  assert.equal(c[0].amount, 16_800);
  assert.equal((await me()).balances.available, 0, '−١٦٨ + ١٦٨');

  const renew = async () => {
    await ctx.admin.query(
      `UPDATE subscriptions SET ends_at=now()+interval '20 days', grace_ends_at=now()+interval '35 days', retention_ends_at=now()+interval '125 days' WHERE tenant_id=$1`,
      [shop.tenantId],
    );
    const r = await shop.merchant.post('/billing/renewals', {}, { 'idempotency-key': `renew-${uuid()}` });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const paid = await sendPaymentEvent(ctx.base, refOf(r.body.redirectUrl), 'PAID', r.body.amount);
    assert.equal(paid.body.result, 'RENEWAL_APPLIED', JSON.stringify(paid.body));
    return r.body.amount as number;
  };
  assert.equal(await renew(), 168_000);
  c = await commissions(shop.tenantId);
  assert.equal(c.length, 2, 'التجديد داخل المدة له عمولة');
  assert.equal(c[1].amount, 16_800);

  // أسعار شاملة الضريبة ١٥٪: التاجر يدفع ١٬٦٨٠ شامل الضريبة، والعمولة على الصافي قبل الضريبة فقط
  assert.equal((await founder.put('/os/settings/platform.vat', { mode: 'INCLUSIVE', rateBp: 1500 })).status, 200);
  try {
    assert.equal(await renew(), 168_000);
  } finally {
    assert.equal((await founder.put('/os/settings/platform.vat', { mode: 'NONE', rateBp: 0 })).status, 200);
  }
  c = await commissions(shop.tenantId);
  assert.equal(c.length, 3);
  const vat = 168_000 - Math.round((168_000 * 10_000) / 11_500); // ٢١٩٫١٣
  assert.equal(vat, 21_913);
  assert.equal(c[2].base, 168_000 - vat, 'الوعاء بدون الضريبة');
  assert.equal(c[2].amount, 14_609, '١٠٪ من ١٬٤٦٠٫٨٧');

  // مرّت سنة وشهر على التأهل: المدة انتهت
  await ctx.admin.query(`UPDATE partner_referrals SET qualified_at=now()-interval '13 months', window_ends_at=now()-interval '1 month' WHERE tenant_id=$1`, [shop.tenantId]);
  await renew();
  assert.equal((await commissions(shop.tenantId)).length, 3, 'بعد انتهاء الـ١٢ شهر ما فيه عمولة');
  const d = await me();
  assert.equal(d.balances.available, 16_800 + 14_609);
  assert.equal(d.stats.subscribers, 3);
});

test('ما تُحتسب الإحالة الذاتية ولا العميل الحالي، والعميل يُحتسب مرة وحدة، والكود الخطأ يوقف التسجيل', async () => {
  // الشريك يشتري لنفسه بكوده
  const self = await buy(partner.client, 'LAUNCH', 'منشأة الشريك نفسه', code);
  const sr = await ctx.admin.query(`SELECT r.status, r.reject_reason, r.tenant_id FROM partner_referrals r JOIN users u ON u.id=r.user_id WHERE u.phone=$1`, [partner.phone]);
  assert.deepEqual(sr.rows, [{ status: 'REJECTED', reject_reason: 'SELF_REFERRAL', tenant_id: null }]);
  assert.equal((await commissions(self.tenantId)).length, 0);

  // تاجر سيناريو ١٨ يفتح منشأة ثانية بالكود: نفس العميل ما يتحسب مرتين
  const second = await buy(merchantA.client, 'LAUNCH', 'فرع مستقل لنفس التاجر', code);
  assert.equal((await commissions(second.tenantId)).length, 0);
  const aRefs = await ctx.admin.query(`SELECT r.tenant_id FROM partner_referrals r JOIN users u ON u.id=r.user_id WHERE u.phone=$1`, [merchantA.phone]);
  assert.deepEqual(aRefs.rows, [{ tenant_id: tenantA }]);

  // عميل قائم (اشترك بدون شريك) يفتح الرابط ويشتري منشأة ثانية
  const existing = await registerMerchant(ctx.base, 'عميل قائم');
  await buy(existing.client, 'LAUNCH', 'منشأة العميل الأولى');
  assert.equal((await existing.client.post('/partners/visits', { code })).body.valid, true);
  const later = await buy(existing.client, 'LAUNCH', 'منشأة العميل الثانية');
  const er = await ctx.admin.query(`SELECT r.status, r.reject_reason FROM partner_referrals r JOIN users u ON u.id=r.user_id WHERE u.phone=$1`, [existing.phone]);
  assert.deepEqual(er.rows, [{ status: 'REJECTED', reject_reason: 'EXISTING_CUSTOMER' }]);
  assert.equal((await commissions(later.tenantId)).length, 0);

  // كود مكتوب غير صحيح: رسالة واضحة وما ينشأ الحساب
  const phone = newPhone();
  for (const referralCode of ['NOPE999', '!!']) {
    const r = await new Client(ctx.base).post('/auth/register', { fullName: 'تاجر', email: `x${phone.slice(-8)}@test.tasanad.local`, phone, password: 'Password12345', acceptTerms: true, referralCode });
    assert.equal(r.status, 400);
    assert.equal(errCode(r), 'INVALID_REFERRAL_CODE');
  }
  assert.equal((await ctx.admin.query(`SELECT count(*)::int AS n FROM users WHERE phone=$1`, [phone])).rows[0].n, 0);
  const q = await new Client(ctx.base).post('/quotes', { planCode: 'LAUNCH', branchCount: 1, cameraCount: 0, withApplication: false, referralCode: 'NOPE999' });
  assert.equal(errCode(q), 'INVALID_REFERRAL_CODE');

  const d = await me();
  assert.equal(d.stats.signups, 3, 'المرفوضة ما تنحسب تسجيلات');
  assert.equal(d.stats.subscribers, 3);
  const rejected = d.referrals.filter((r: { status: string }) => r.status === 'REJECTED').map((r: { rejectReason: string }) => r.rejectReason).sort();
  assert.deepEqual(rejected, ['EXISTING_CUSTOMER', 'SELF_REFERRAL']);
});

test('إيقاف الشريك: رابطه وكوده يتوقفان، ودفعات وقت الإيقاف بدون عمولة، وما يقدر يسحب', async () => {
  const f = await registerMerchant(ctx.base, 'تاجر قبل الإيقاف', { referralCode: code });
  const partnerId = (await ctx.admin.query(`SELECT id FROM partners WHERE code=$1`, [code])).rows[0].id;
  assert.equal((await ops.post(`/os/partners/${partnerId}/status`, { status: 'SUSPENDED', reason: 'مراجعة' })).status, 403);
  const sus = await founder.post(`/os/partners/${partnerId}/status`, { status: 'SUSPENDED', reason: 'مراجعة نشاط الإحالات' });
  assert.equal(sus.status, 200, JSON.stringify(sus.body));

  const browser = new Client(ctx.base);
  assert.equal((await browser.post('/partners/visits', { code })).body.valid, false);
  assert.equal(browser.jar.has('tsn_ref'), false);
  const reg = await new Client(ctx.base).post('/auth/register', { fullName: 'تاجر', email: `s${Date.now()}@test.tasanad.local`, phone: newPhone(), password: 'Password12345', acceptTerms: true, referralCode: code });
  assert.equal(errCode(reg), 'INVALID_REFERRAL_CODE');

  const paidWhileSuspended = await buy(f.client, 'LAUNCH', 'منشأة وقت الإيقاف');
  assert.equal((await commissions(paidWhileSuspended.tenantId)).length, 0);
  const fr = (await ctx.admin.query(`SELECT status FROM partner_referrals WHERE tenant_id=$1`, [paidWhileSuspended.tenantId])).rows[0];
  assert.equal(fr.status, 'QUALIFIED', 'التأهل حقيقة عن التاجر، والعمولة هي اللي توقفت');
  const skipped = await ctx.admin.query(`SELECT 1 FROM audit_logs WHERE action='partner.commission.skipped' AND entity_id=$1`, [paidWhileSuspended.paymentId]);
  assert.equal(skipped.rows.length, 1);

  const d = await me();
  assert.equal(d.partner.status, 'SUSPENDED');
  assert.equal(d.partner.statusReason, 'مراجعة نشاط الإحالات');
  assert.equal(errCode(await partner.client.post('/partners/me/payouts', {})), 'PARTNER_SUSPENDED');

  const back = await founder.post(`/os/partners/${partnerId}/status`, { status: 'ACTIVE', reason: 'انتهت المراجعة' });
  assert.equal(back.status, 200);
  assert.equal((await browser.post('/partners/visits', { code })).body.valid, true);
});

test('لوحة المؤسس للشركاء: القائمة والتفاصيل بالصلاحيات، وبيانات التاجر للفريق فقط', async () => {
  assert.equal((await merchantA.client.get('/os/partners')).status, 403);
  assert.equal((await partner.client.get('/os/partners')).status, 403);
  assert.equal((await partner.client.get('/os/partner-payouts')).status, 403);

  const list = await ops.get('/os/partners');
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.equal(list.body.partners.length, 1);
  const row = list.body.partners[0];
  assert.equal(row.code, code);
  assert.equal(row.subscribers, 4);
  assert.equal(row.available, 16_800 + 14_609);
  assert.equal(row.paid, 16_800);
  assert.equal(list.body.totals.paid, 16_800);
  assert.equal((await ops.get(`/os/partners?search=${encodeURIComponent('%')}`)).body.partners.length, 0, 'الرموز الخاصة في البحث حرفية');

  const detail = await ops.get(`/os/partners/${row.id}`);
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.ok(detail.body.referrals.some((r: { merchantName: string; tenantId: string }) => r.merchantName === 'تاجر محال' && r.tenantId === tenantA));
  assert.equal(detail.body.partner.payoutAccount.iban, 'SA3210000000000000123456');
  assert.equal(detail.body.payouts.length, 2);
});
