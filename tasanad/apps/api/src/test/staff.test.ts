import './env.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, Client, createStaff, latestOtp, login, newPhone, onboard, uuid, type Ctx, type Onboarded } from './helpers.js';
import { hashPassword } from '../common/crypto.js';
import { resetRateLimits } from '../common/rate-limit.js';

/**
 * الموظفون والدعوات (القسمان 11 و26):
 * دعوة برابط ← رمز تحقق على جوال الموظف ← حساب وعضوية بصلاحيات مخصصة،
 * ولا أحد يمنح أكثر مما عنده، والإيقاف يقطع الوصول من الطلب التالي.
 */

let ctx: Ctx;
let founder: Client;
let shop: Onboarded;
let other: Onboarded;
let owner: Client;

before(async () => {
  ctx = await boot();
  const f = await createStaff(ctx.admin, 'FOUNDER');
  founder = await login(ctx.base, f.email, f.password);
  shop = await onboard(ctx, founder, 'مقهى الفريق', { branches: 2, cameras: 0, products: [['آيس لاتيه', 'مشروبات', '18', '6']] });
  other = await onboard(ctx, founder, 'منشأة ثانية', { branches: 1, cameras: 0, products: [['شاي', 'مشروبات', '8', '']] });
  owner = shop.merchant;
  resetRateLimits();
});
after(async () => {
  resetRateLimits();
  await ctx?.close();
});

const tokenOf = (link: string) => new URL(link).pathname.split('/').pop()!;

async function invite(by: Client, body: Record<string, unknown>) {
  const r = await by.post('/staff/invitations', body);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { id: r.body.id as string, link: r.body.link as string, token: tokenOf(r.body.link) };
}

/** موظف جديد يقبل الدعوة: رمز على جواله ثم الاسم وكلمة المرور. */
async function acceptAsNew(token: string, phone: string, fullName: string) {
  const c = new Client(ctx.base);
  const o = await c.post(`/invitations/${token}/otp`);
  assert.equal(o.status, 200, JSON.stringify(o.body));
  const code = await latestOtp(ctx.base, phone);
  const password = `Staff${uuid().slice(0, 8)}7x`;
  const r = await c.post(`/invitations/${token}/accept`, { code, fullName, password });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { client: c, password };
}

async function memberIdByPhone(by: Client, phone: string): Promise<string> {
  const r = await by.get('/staff');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const m = r.body.members.find((x: { phone: string }) => x.phone === phone);
  assert.ok(m, `ما لقينا عضوية للرقم ${phone}`);
  return m.id;
}

/** عضو يُضاف مباشرة في القاعدة (لتجهيز حالات الاختبار فقط). */
async function insertMember(tenantId: string, role: string, branchIds: (string | undefined)[] | null) {
  const phone = newPhone();
  const u = await ctx.admin.query(`INSERT INTO users (full_name, phone, password_hash, phone_verified_at) VALUES ($1,$2,$3,now()) RETURNING id`, [
    `عضو ${role}`,
    phone,
    await hashPassword(`Member${uuid().slice(0, 8)}1`),
  ]);
  const m = await ctx.admin.query(`INSERT INTO memberships (tenant_id, user_id, role, branch_ids, status) VALUES ($1,$2,$3,$4,'ACTIVE') RETURNING id`, [
    tenantId,
    u.rows[0].id,
    role,
    branchIds,
  ]);
  return { membershipId: m.rows[0].id as string, phone };
}

let cashier: { client: Client; phone: string; password: string; membershipId: string; inviteId: string; token: string };

test('دعوة موظف جديد: رابط ← رمز تحقق ← حساب وعضوية بصلاحيات مخصصة', async () => {
  const phone = newPhone();
  const local = `0${phone.slice(4)}`;
  const body = {
    phone: local,
    fullName: 'نورة الكاشير',
    role: 'CASHIER',
    jobTitle: 'كاشير الفترة الصباحية',
    branchIds: [shop.branchIds[0]],
    maxDiscountBp: 500,
    granted: ['pos.refund', 'pos.refund'],
    revoked: ['customers.view'],
  };
  const inv = await invite(owner, body);
  assert.match(inv.link, /\/invite\/[\w-]{20,}$/);

  // الرسالة النصية في صندوق الإرسال تحمل نفس الرابط
  const box = (await (await fetch(`${ctx.base}/dev/outbox`)).json()) as { messages: { recipient: string; template: string; payload: { link?: string }; text: { ar: string } }[] };
  const sms = box.messages.find((m) => m.recipient === phone && m.template === 'STAFF_INVITE');
  assert.ok(sms, 'ما وصلت رسالة الدعوة');
  assert.equal(sms.payload.link, inv.link);
  assert.match(sms.text.ar, /مقهى الفريق/);

  // الرمز نفسه ما يُخزن، فقط بصمته
  const stored = await ctx.admin.query(`SELECT token_hash, phone, granted, revoked, status FROM staff_invitations WHERE id=$1`, [inv.id]);
  assert.equal(stored.rows[0].token_hash.length, 32);
  assert.notEqual(stored.rows[0].token_hash.toString('utf8'), inv.token);
  assert.equal(stored.rows[0].phone, phone);
  assert.deepEqual(stored.rows[0].granted, ['pos.refund']);
  assert.deepEqual(stored.rows[0].revoked, ['customers.view']);

  // نفس الرقم مرة ثانية: دعوة معلّقة
  const dup = await owner.post('/staff/invitations', body);
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error.code, 'INVITE_PENDING');

  // صفحة الدعوة بدون دخول: بيانات الدعوة والرقم مخفي
  const anon = new Client(ctx.base);
  const view = await anon.get(`/invitations/${inv.token}`);
  assert.equal(view.status, 200, JSON.stringify(view.body));
  assert.equal(view.body.tenantName, 'مقهى الفريق');
  assert.equal(view.body.role, 'CASHIER');
  assert.equal(view.body.roleLabel.ar, 'كاشير');
  assert.equal(view.body.accountExists, false);
  assert.equal(view.body.signedInAsInvitee, false);
  assert.match(view.body.phoneMasked, /^05•••••\d{3}$/);
  assert.ok(!JSON.stringify(view.body).includes(phone.slice(-8)), 'الرقم الكامل ظهر في صفحة الدعوة');

  const bad = await anon.get(`/invitations/${'x'.repeat(43)}`);
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'INVITE_INVALID');

  // القبول بدون رمز أو كلمة مرور ما يمشي
  const missing = await anon.post(`/invitations/${inv.token}/accept`, { fullName: 'نورة' });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error.code, 'ACCEPT_FIELDS');

  const o = await anon.post(`/invitations/${inv.token}/otp`);
  assert.equal(o.status, 200, JSON.stringify(o.body));
  assert.equal(o.body.phoneMasked, view.body.phoneMasked);
  const code = await latestOtp(ctx.base, phone);
  const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0');
  const w = await anon.post(`/invitations/${inv.token}/accept`, { code: wrong, fullName: 'نورة الكاشير', password: 'StrongPass123' });
  assert.equal(w.status, 400);
  assert.equal(w.body.error.code, 'INVALID_CODE');
  assert.equal(w.body.error.details.attemptsLeft, 4);
  assert.equal(anon.cookie, null);

  const weak = await anon.post(`/invitations/${inv.token}/accept`, { code, fullName: 'نورة الكاشير', password: '123' });
  assert.equal(weak.status, 400);
  assert.equal(weak.body.error.code, 'WEAK_PASSWORD');

  const password = 'NouraPass2026';
  const ok = await anon.post(`/invitations/${inv.token}/accept`, { code, fullName: 'نورة الكاشير', password });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.tenantId, shop.tenantId);
  assert.ok(anon.cookie, 'ما انفتحت جلسة بعد القبول');

  const me = await anon.get('/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.email, null);
  assert.equal(me.body.user.phoneVerified, true);
  assert.equal(me.body.activeTenantId, shop.tenantId);
  assert.equal(me.body.active.role, 'CASHIER');
  assert.equal(me.body.active.maxDiscountBp, 500);
  assert.deepEqual(me.body.active.branchIds, [shop.branchIds[0]]);
  assert.ok(me.body.active.permissions.includes('pos.refund'), 'الصلاحية المضافة ما وصلت');
  assert.ok(!me.body.active.permissions.includes('customers.view'), 'الصلاحية المسحوبة باقية');
  assert.ok(me.body.active.permissions.includes('pos.sell'));

  // الرابط لمرة وحدة
  assert.equal((await new Client(ctx.base).get(`/invitations/${inv.token}`)).status, 400);
  const again = await new Client(ctx.base).post(`/invitations/${inv.token}/accept`, { code, fullName: 'متسلل', password: 'StrongPass123' });
  assert.equal(again.status, 400);
  assert.equal(again.body.error.code, 'INVITE_INVALID');

  // يقدر يدخل لاحقًا برقمه وكلمة مروره
  const relog = await login(ctx.base, local, password);
  assert.equal((await relog.get('/auth/me')).body.active.role, 'CASHIER');

  const after = await ctx.admin.query(`SELECT status, accepted_by FROM staff_invitations WHERE id=$1`, [inv.id]);
  assert.equal(after.rows[0].status, 'ACCEPTED');
  assert.equal(after.rows[0].accepted_by, me.body.user.id);
  const audits = await ctx.admin.query(`SELECT action FROM audit_logs WHERE tenant_id=$1 AND entity_id=$2 ORDER BY created_at`, [shop.tenantId, inv.id]);
  assert.deepEqual(
    audits.rows.map((r) => r.action),
    ['staff.invited', 'staff.invite_accepted'],
  );
  // ولا يظهر رمز التحقق أو رمز الدعوة في سجل التدقيق
  const leaked = await ctx.admin.query(`SELECT count(*)::int AS n FROM audit_logs WHERE coalesce(after::text,'') LIKE $1 OR coalesce(after::text,'') LIKE $2`, [`%${inv.token}%`, `%"${code}"%`]);
  assert.equal(leaked.rows[0].n, 0);

  cashier = { client: anon, phone, password, membershipId: await memberIdByPhone(owner, phone), inviteId: inv.id, token: inv.token };
});

test('الكاشير يعمل بحدود دوره وفرعه ولا يدير الموظفين', async () => {
  const c = cashier.client;
  assert.equal((await c.get('/catalog/products')).status, 200);
  const list = await c.get('/staff');
  assert.equal(list.status, 403);
  const inv = await c.post('/staff/invitations', { phone: newPhone(), fullName: 'أحد', role: 'CASHIER' });
  assert.equal(inv.status, 403);
  // يفتح وردية في فرعه فقط
  assert.equal((await c.post('/pos/shifts', { id: uuid(), branchId: shop.branchIds[0], openingFloat: 0 })).status, 200);
  assert.equal((await c.post('/pos/shifts', { id: uuid(), branchId: shop.branchIds[1], openingFloat: 0 })).status, 403);
});

test('لا أحد يمنح أكثر مما عنده: الفروع والصلاحيات وحد الخصم', async () => {
  const bmPhone = newPhone();
  const inv = await invite(owner, { phone: bmPhone, fullName: 'سالم مدير الفرع', role: 'BRANCH_MANAGER', branchIds: [shop.branchIds[0]] });
  const bm = (await acceptAsNew(inv.token, bmPhone, 'سالم مدير الفرع')).client;
  const bmId = await memberIdByPhone(owner, bmPhone);

  // مدير الفرع يشوف موظفي فرعه ومن له كل الفروع، وما يشوف موظف فرع ثاني
  const far = await insertMember(shop.tenantId, 'CASHIER', [shop.branchIds[1]]);
  const seen = await bm.get('/staff');
  assert.equal(seen.status, 200);
  const phones = seen.body.members.map((m: { phone: string }) => m.phone);
  assert.ok(phones.includes(cashier.phone));
  assert.ok(phones.includes(bmPhone));
  assert.ok(!phones.includes(far.phone), 'مدير الفرع شاف موظف فرع ثاني');
  assert.ok((await owner.get('/staff')).body.members.some((m: { phone: string }) => m.phone === far.phone));
  assert.equal(seen.body.members.find((m: { phone: string }) => m.phone === bmPhone).isSelf, true);

  // بدون staff.manage ما يدعو
  assert.equal((await bm.post('/staff/invitations', { phone: newPhone(), fullName: 'أحد', role: 'CASHIER', branchIds: [shop.branchIds[0]] })).status, 403);

  // صاحب المنشأة يعطيه إدارة الموظفين
  const grant = await owner.put(`/staff/${bmId}`, { granted: ['staff.manage'] });
  assert.equal(grant.status, 200, JSON.stringify(grant.body));

  const base = { phone: newPhone(), fullName: 'كاشير جديد', role: 'CASHIER' };
  const cases: [Record<string, unknown>, number, string][] = [
    [{ ...base, branchIds: [shop.branchIds[1]] }, 403, 'BRANCH_SCOPE'],
    [{ ...base }, 403, 'BRANCH_SCOPE'],
    [{ ...base, branchIds: [shop.branchIds[0]], granted: ['reports.profit'] }, 403, 'PERMISSION_ESCALATION'],
    [{ ...base, branchIds: [shop.branchIds[0]], maxDiscountBp: 6000 }, 403, 'DISCOUNT_ABOVE_YOURS'],
    [{ ...base, branchIds: [shop.branchIds[0]], role: 'GENERAL_MANAGER' }, 403, 'PERMISSION_ESCALATION'],
    [{ ...base, branchIds: [shop.branchIds[0]], role: 'OWNER' }, 400, 'VALIDATION_FAILED'],
    [{ ...base, branchIds: [shop.branchIds[0]], granted: ['os.overview'] }, 400, 'VALIDATION_FAILED'],
    [{ ...base, branchIds: [other.branchIds[0]] }, 400, 'UNKNOWN_BRANCH'],
    [{ ...base, phone: '0123', branchIds: [shop.branchIds[0]] }, 400, 'VALIDATION_FAILED'],
  ];
  for (const [body, status, code] of cases) {
    const r = await bm.post('/staff/invitations', body);
    assert.equal(r.status, status, `${JSON.stringify(body)} → ${JSON.stringify(r.body)}`);
    assert.equal(r.body.error.code, code, JSON.stringify(r.body));
  }
  const esc = await bm.post('/staff/invitations', { ...base, branchIds: [shop.branchIds[0]], granted: ['reports.profit', 'pos.sell'] });
  assert.deepEqual(esc.body.error.details.permissions, ['reports.profit']);
  // في حدوده: يمشي
  const fine = await bm.post('/staff/invitations', { ...base, branchIds: [shop.branchIds[0]], maxDiscountBp: 300 });
  assert.equal(fine.status, 200, JSON.stringify(fine.body));

  // ما يعدّل نفسه ولا صاحب المنشأة ولا من هو أعلى منه ولا موظف فرع ثاني
  const roster = (await owner.get('/staff')).body.members;
  const ownerId = roster.find((m: { role: string }) => m.role === 'OWNER').id;
  const self = await bm.put(`/staff/${bmId}`, { maxDiscountBp: 10000 });
  assert.equal(self.status, 400);
  assert.equal(self.body.error.code, 'CANNOT_EDIT_SELF');
  const own = await bm.post(`/staff/${ownerId}/disable`);
  assert.equal(own.status, 403);
  assert.equal(own.body.error.code, 'OWNER_PROTECTED');
  const accountant = await insertMember(shop.tenantId, 'ACCOUNTANT', [shop.branchIds[0]]);
  const above = await bm.post(`/staff/${accountant.membershipId}/disable`);
  assert.equal(above.status, 403);
  assert.equal(above.body.error.code, 'MEMBER_ABOVE_YOU');
  const scope = await bm.post(`/staff/${far.membershipId}/disable`);
  assert.equal(scope.status, 403);
  assert.equal(scope.body.error.code, 'BRANCH_SCOPE');
  // ولا يرفع كاشير فوق حدوده
  const lift = await bm.put(`/staff/${cashier.membershipId}`, { granted: ['accounting.view'] });
  assert.equal(lift.status, 403);
  assert.equal(lift.body.error.code, 'PERMISSION_ESCALATION');

  // صاحب المنشأة نفسه ما يعدّل عضويته من هنا
  const ownerSelf = await owner.post(`/staff/${ownerId}/disable`);
  assert.equal(ownerSelf.status, 400);
  assert.equal(ownerSelf.body.error.code, 'CANNOT_EDIT_SELF');
});

test('تعديل الموظف: تغيير الدور يبدأ من صلاحياته، وإرسال الصلاحيات يستبدلها', async () => {
  const id = cashier.membershipId;
  const meOf = async () => (await cashier.client.get('/auth/me')).body.active;

  assert.equal((await owner.put(`/staff/${id}`, { jobTitle: 'مشرف الكاشير' })).status, 200);
  let a = await meOf();
  assert.ok(a.permissions.includes('pos.refund'), 'تعديل المسمى غيّر الصلاحيات');
  assert.equal(a.maxDiscountBp, 500);

  assert.equal((await owner.put(`/staff/${id}`, { revoked: ['pos.discount'] })).status, 200);
  a = await meOf();
  assert.ok(!a.permissions.includes('pos.refund'), 'الصلاحية المضافة سابقًا باقية رغم الاستبدال');
  assert.ok(!a.permissions.includes('pos.discount'));
  assert.ok(a.permissions.includes('customers.view'));

  assert.equal((await owner.put(`/staff/${id}`, { role: 'KITCHEN' })).status, 200);
  a = await meOf();
  assert.equal(a.role, 'KITCHEN');
  assert.deepEqual(a.permissions, ['kitchen.operate', 'orders.view']);
  assert.equal(a.maxDiscountBp, 0);
  assert.deepEqual(a.branchIds, [shop.branchIds[0]]);

  const roster = (await owner.get('/staff')).body.members;
  const row = roster.find((m: { id: string }) => m.id === id);
  assert.equal(row.jobTitle, 'مشرف الكاشير');
  assert.equal(row.customDiscount, false);

  // يرجع كاشير بخصم مخصص
  assert.equal((await owner.put(`/staff/${id}`, { role: 'CASHIER', maxDiscountBp: 500, granted: ['pos.refund'], revoked: [] })).status, 200);
  a = await meOf();
  assert.equal(a.role, 'CASHIER');
  assert.equal(a.maxDiscountBp, 500);
  const audits = await ctx.admin.query(`SELECT count(*)::int AS n FROM audit_logs WHERE tenant_id=$1 AND action='staff.updated' AND entity_id=$2`, [shop.tenantId, id]);
  assert.equal(audits.rows[0].n, 4);
});

test('إيقاف الموظف يقطع وصوله من الطلب التالي، والتفعيل يرجّعه', async () => {
  const c = cashier.client;
  const off = await owner.post(`/staff/${cashier.membershipId}/disable`);
  assert.equal(off.status, 200);
  assert.equal(off.body.status, 'DISABLED');
  assert.equal((await c.get('/catalog/products')).status, 403);
  const me = await c.get('/auth/me');
  assert.equal(me.body.active, null);
  assert.deepEqual(me.body.memberships, []);
  // ولا يرجع بتسجيل دخول جديد
  const relog = await login(ctx.base, cashier.phone, cashier.password);
  assert.equal((await relog.get('/catalog/products')).status, 403);
  // دعوته من جديد ممنوعة: يُفعَّل بدلها
  const re = await owner.post('/staff/invitations', { phone: cashier.phone, fullName: 'نورة', role: 'CASHIER' });
  assert.equal(re.status, 409);
  assert.equal(re.body.error.code, 'MEMBER_DISABLED');

  const on = await owner.post(`/staff/${cashier.membershipId}/enable`);
  assert.equal(on.status, 200);
  assert.equal((await c.get('/catalog/products')).status, 200);
  const actions = await ctx.admin.query(`SELECT action FROM audit_logs WHERE tenant_id=$1 AND entity_id=$2 AND action IN ('staff.disabled','staff.enabled') ORDER BY created_at`, [shop.tenantId, cashier.membershipId]);
  assert.deepEqual(
    actions.rows.map((r) => r.action),
    ['staff.disabled', 'staff.enabled'],
  );
});

test('حساب موجود: القبول بجلسة صاحب الرقم فقط، ورمز الدعوة ما يفتح دخول', async () => {
  const otherOwner = await ctx.admin.query(`SELECT u.id, u.phone FROM users u JOIN memberships m ON m.user_id=u.id WHERE m.tenant_id=$1 AND m.role='OWNER'`, [other.tenantId]);
  const phone = otherOwner.rows[0].phone as string;
  const inv = await invite(owner, { phone, fullName: 'محاسب من منشأة ثانية', role: 'ACCOUNTANT' });

  const anon = new Client(ctx.base);
  const v = await anon.get(`/invitations/${inv.token}`);
  assert.equal(v.body.accountExists, true);
  assert.equal(v.body.signedInAsInvitee, false);
  const otp = await anon.post(`/invitations/${inv.token}/otp`);
  assert.equal(otp.status, 409);
  assert.equal(otp.body.error.code, 'LOGIN_REQUIRED');
  const acc = await anon.post(`/invitations/${inv.token}/accept`, {});
  assert.equal(acc.status, 409);
  assert.equal(acc.body.error.code, 'LOGIN_REQUIRED');
  assert.equal(anon.cookie, null);

  // حساب ثاني مسجل دخوله ما يقدر يأخذ الدعوة
  const wrong = await cashier.client.post(`/invitations/${inv.token}/accept`, {});
  assert.equal(wrong.status, 403);
  assert.equal(wrong.body.error.code, 'INVITE_OTHER_ACCOUNT');

  const invitee = other.merchant;
  const before = invitee.cookie;
  assert.equal((await invitee.get(`/invitations/${inv.token}`)).body.signedInAsInvitee, true);
  const ok = await invitee.post(`/invitations/${inv.token}/accept`, {});
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(invitee.cookie, before, 'انفتحت جلسة جديدة بدل تحويل الحالية');
  const me = await invitee.get('/auth/me');
  assert.equal(me.body.activeTenantId, shop.tenantId);
  assert.equal(me.body.active.role, 'ACCOUNTANT');
  assert.equal(me.body.memberships.length, 2);

  const back = await invitee.post('/auth/switch-tenant', { tenantId: other.tenantId });
  assert.equal(back.status, 200);
  assert.equal((await invitee.get('/auth/me')).body.active.role, 'OWNER');
});

test('عزل المنشآت: صاحب منشأة ثانية ما يشوف موظفين غيره ولا يعدّلهم', async () => {
  const outsider = other.merchant;
  const pending = await invite(owner, { phone: newPhone(), fullName: 'دعوة معلقة', role: 'EMPLOYEE' });
  const list = await outsider.get('/staff');
  assert.equal(list.status, 200);
  assert.ok(!list.body.members.some((m: { phone: string }) => m.phone === cashier.phone));
  assert.ok(!list.body.invitations.some((i: { id: string }) => i.id === pending.id));
  assert.equal((await outsider.put(`/staff/${cashier.membershipId}`, { role: 'EMPLOYEE' })).status, 404);
  assert.equal((await outsider.post(`/staff/${cashier.membershipId}/disable`)).status, 404);
  assert.equal((await outsider.post(`/staff/invitations/${pending.id}/resend`)).status, 404);
  assert.equal((await outsider.req('DELETE', `/staff/invitations/${pending.id}`)).status, 404);
  // والكاشير ما زال يعمل
  assert.equal((await cashier.client.get('/catalog/products')).status, 200);
});

test('إعادة الإرسال تولّد رابطًا جديدًا وتوقف القديم، والإلغاء والانتهاء يوقفانه', async () => {
  const phone = newPhone();
  const first = await invite(owner, { phone, fullName: 'موظف استقبال', role: 'RECEPTIONIST' });
  const tooSoon = await owner.post(`/staff/invitations/${first.id}/resend`);
  assert.equal(tooSoon.status, 429);

  await ctx.admin.query(`UPDATE staff_invitations SET last_sent_at = now() - interval '2 minutes' WHERE id=$1`, [first.id]);
  const resent = await owner.post(`/staff/invitations/${first.id}/resend`);
  assert.equal(resent.status, 200, JSON.stringify(resent.body));
  assert.notEqual(resent.body.link, first.link);
  const second = tokenOf(resent.body.link);
  const anon = new Client(ctx.base);
  assert.equal((await anon.get(`/invitations/${first.token}`)).status, 400);
  assert.equal((await anon.get(`/invitations/${second}`)).status, 200);
  const sends = await ctx.admin.query(`SELECT send_count FROM staff_invitations WHERE id=$1`, [first.id]);
  assert.equal(sends.rows[0].send_count, 2);

  const del = await owner.req('DELETE', `/staff/invitations/${first.id}`);
  assert.equal(del.status, 200);
  assert.equal((await anon.get(`/invitations/${second}`)).status, 400);
  assert.equal((await owner.post(`/staff/invitations/${first.id}/resend`)).status, 404);

  // بعد الإلغاء تنفع دعوة جديدة لنفس الرقم، والمنتهية تُلغى تلقائيًا
  const fresh = await invite(owner, { phone, fullName: 'موظف استقبال', role: 'RECEPTIONIST' });
  await ctx.admin.query(`UPDATE staff_invitations SET expires_at = now() - interval '1 minute' WHERE id=$1`, [fresh.id]);
  assert.equal((await anon.get(`/invitations/${fresh.token}`)).status, 400);
  assert.equal((await anon.post(`/invitations/${fresh.token}/otp`)).status, 400);
  const listed = (await owner.get('/staff')).body.invitations.find((i: { id: string }) => i.id === fresh.id);
  assert.equal(listed.expired, true);
  const third = await invite(owner, { phone, fullName: 'موظف استقبال', role: 'RECEPTIONIST' });
  const statuses = await ctx.admin.query(`SELECT id, status FROM staff_invitations WHERE phone=$1 ORDER BY created_at`, [phone]);
  assert.deepEqual(
    statuses.rows.map((r) => [r.id, r.status]),
    [
      [first.id, 'REVOKED'],
      [fresh.id, 'REVOKED'],
      [third.id, 'PENDING'],
    ],
  );
});

test('عدد الموظفين بلا حد ولا رسوم إضافية', async () => {
  // لا يوجد حد للموظفين في أي باقة، وإضافتهم ما تنشئ فاتورة ولا بند اشتراك
  const count = async () =>
    (
      await ctx.admin.query(
        `SELECT (SELECT count(*) FROM platform_invoices WHERE tenant_id=$1)::int AS invoices,
                (SELECT count(*) FROM subscription_items i JOIN subscriptions s ON s.id=i.subscription_id WHERE s.tenant_id=$1)::int AS items`,
        [shop.tenantId],
      )
    ).rows[0];
  const before = await count();
  for (let i = 0; i < 25; i++) await insertMember(shop.tenantId, 'EMPLOYEE', null);
  const r = await invite(owner, { phone: newPhone(), fullName: 'موظف إضافي', role: 'EMPLOYEE' });
  assert.ok(r.id);
  assert.deepEqual(await count(), before, 'إضافة موظفين غيّرت الفوترة');
  assert.ok((await owner.get('/staff')).body.members.length >= 28);
});
