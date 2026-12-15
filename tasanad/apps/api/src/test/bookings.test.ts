import './env.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { addDaysToDate, riyadhDateOf } from '@tasanad/domain';
import { boot, Client, createStaff, login, newPhone, onboard, uuid, type Ctx, type Onboarded } from './helpers.js';
import { hashPassword } from '../common/crypto.js';
import { resetRateLimits } from '../common/rate-limit.js';

/**
 * الحجوزات والمواعيد (القسم ٣١ والسيناريو ١٥):
 * موظفون يقدّمون خدمات بأوقات عمل واستراحات وإجازات، حجز من المتجر ومن لوحة التاجر،
 * «أي موظف»، تعديل وإلغاء وحضور وعدم حضور، رابط للعميل بسياسة إلغاء، ورسائل في صندوق الإرسال.
 * منع الحجز المزدوج مفروض في قاعدة البيانات نفسها: حجزان متزامنان لنفس الموظف ونفس الوقت ← واحد فقط ينجح.
 */

let ctx: Ctx;
let shop: Onboarded;
let other: Onboarded;
let owner: Client;
let reception: Client;
let cashier: Client;
let manager1: Client;
let b0: string;
let b1: string;
let slug: string;
let otherSlug: string;
let haircut: string;
let color: string;
let noDuration: string;
let simple: string;
let mona: string;
let hind: string;
let hidden: string;
/** يوم الاختبار: بعد يومين (داخل أفق الحجز وبعد أقل مدة قبل الموعد) */
let day: string;

before(async () => {
  ctx = await boot();
  const f = await createStaff(ctx.admin, 'FOUNDER');
  const founder = await login(ctx.base, f.email, f.password);
  shop = await onboard(ctx, founder, 'صالون المواعيد', { branches: 2, cameras: 0, products: [['منتج بيع', 'منتجات', '30', '']] });
  other = await onboard(ctx, founder, 'منشأة أخرى للحجوزات', { branches: 1, cameras: 0, products: [['شاي', 'مشروبات', '8', '']] });
  owner = shop.merchant;
  [b0, b1] = shop.branchIds as [string, string];
  slug = (await ctx.admin.query(`SELECT slug FROM tenants WHERE id=$1`, [shop.tenantId])).rows[0].slug;
  otherSlug = (await ctx.admin.query(`SELECT slug FROM tenants WHERE id=$1`, [other.tenantId])).rows[0].slug;
  reception = await addMember(shop.tenantId, 'RECEPTIONIST', [b0]);
  cashier = await addMember(shop.tenantId, 'CASHIER', [b0]);
  manager1 = await addMember(shop.tenantId, 'BRANCH_MANAGER', [b1]);
  haircut = await product({ nameAr: 'قص شعر', kind: 'SERVICE', price: 8000, durationMinutes: 45 });
  color = await product({ nameAr: 'صبغة', kind: 'SERVICE', price: 25000, durationMinutes: 120 });
  noDuration = await product({ nameAr: 'استشارة', kind: 'SERVICE', price: 0, durationMinutes: null });
  simple = shop.products.get('منتج بيع')!;
  day = addDaysToDate(riyadhDateOf(Date.now()), 2);
  resetRateLimits();
});
after(async () => {
  resetRateLimits();
  await ctx?.close();
});
// كل الطلبات من نفس العنوان: نصفّر حدود المحاولات بين الاختبارات (الحدود نفسها مختبرة في اختبارات الأمان)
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

async function product(p: { nameAr: string; kind: string; price: number; durationMinutes: number | null }): Promise<string> {
  const r = await owner.post('/catalog/products', { ...p, active: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.id;
}

/** لحظة بتوقيت الرياض لتاريخ محلي */
const at = (date: string, clock: string) => new Date(`${date}T${clock}:00+03:00`).toISOString();
const clockOf = (iso: string) => new Date(new Date(iso).getTime() + 3 * 3600_000).toISOString().slice(11, 16);
const allDays = (periods: [number, number][]) => Array.from({ length: 7 }, (_, d) => periods.map(([startMin, endMin]) => ({ weekday: d, startMin, endMin }))).flat();
/** الآن مقربًا لأسفل على ٥ دقائق */
const nowStep = (offsetMin = 0) => new Date(Math.floor((Date.now() + offsetMin * 60_000) / 300_000) * 300_000).toISOString();

function online(over: Record<string, unknown> = {}) {
  return {
    id: uuid(),
    branchId: b0,
    serviceId: haircut,
    resourceId: mona,
    startsAt: at(day, '10:00'),
    customer: { name: 'عميلة المتجر', phone: newPhone() },
    ...over,
  };
}

async function slots(by: Client | null, q: Record<string, string>): Promise<string[]> {
  const qs = new URLSearchParams({ branchId: b0, serviceId: haircut, date: day, ...q }).toString();
  const r = by ? await by.get(`/bookings/availability?${qs}`) : await new Client(ctx.base).get(`/store/${slug}/booking/availability?${qs}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return (r.body.slots as string[]).map(clockOf);
}

async function activeAllocations(bookingId: string): Promise<number> {
  return (await ctx.admin.query(`SELECT count(*)::int AS n FROM booking_allocations WHERE booking_id=$1 AND released_at IS NULL`, [bookingId])).rows[0].n;
}

test('الموظفون والخدمات وأوقات العمل: الإعداد والتحقق والصلاحيات', async () => {
  // خدمة بدون مدة أو منتج عادي ما ينفعون للحجز
  for (const bad of [noDuration, simple]) {
    const r = await owner.post('/bookings/resources', { branchId: b0, nameAr: 'خطأ', serviceIds: [bad], hours: null });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.error.code, 'SERVICE_NOT_BOOKABLE');
  }
  // فترتين متداخلتين في نفس اليوم
  const overlap = await owner.post('/bookings/resources', { branchId: b0, nameAr: 'خطأ', serviceIds: [haircut], hours: [{ weekday: 1, startMin: 600, endMin: 780 }, { weekday: 1, startMin: 720, endMin: 900 }] });
  assert.equal(overlap.status, 400, JSON.stringify(overlap.body));
  assert.equal(overlap.body.error.code, 'INVALID_HOURS');

  // منى: فترتين كل يوم (١٠–١٣ و ١٦–٢٠) بينهما استراحة. هند: أوقات الفرع (٧ص–١١م من التجهيز).
  const m = await owner.post('/bookings/resources', { branchId: b0, nameAr: 'منى', nameEn: 'Mona', serviceIds: [haircut, color], hours: allDays([[600, 780], [960, 1200]]) });
  assert.equal(m.status, 200, JSON.stringify(m.body));
  mona = m.body.id;
  const h = await reception.post('/bookings/resources', { branchId: b0, nameAr: 'هند', serviceIds: [haircut], hours: null });
  assert.equal(h.status, 200, JSON.stringify(h.body));
  hind = h.body.id;
  // موظفة لا تظهر للعملاء في المتجر (حجوزاتها من اللوحة فقط)
  const x = await owner.post('/bookings/resources', { branchId: b0, nameAr: 'خبيرة', serviceIds: [color], hours: null, onlineBookable: false });
  assert.equal(x.status, 200, JSON.stringify(x.body));
  hidden = x.body.id;

  // الصلاحيات: الكاشير بدون صلاحية حجوزات، ومدير الفرع الثاني ما يدير الفرع الأول
  assert.equal((await cashier.get('/bookings/resources')).status, 403);
  assert.equal((await manager1.post('/bookings/resources', { branchId: b0, nameAr: 'دخيل', serviceIds: [], hours: null })).status, 403);
  const mine = await manager1.get('/bookings/resources');
  assert.equal(mine.status, 200);
  assert.equal(mine.body.resources.length, 0, 'مدير الفرع الثاني ما يشوف موظفي الفرع الأول');

  const list = await owner.get(`/bookings/resources?branchId=${b0}`);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  const monaRow = list.body.resources.find((r: { id: string }) => r.id === mona);
  assert.equal(monaRow.customHours, true);
  assert.equal(monaRow.hours.length, 14);
  assert.deepEqual(new Set(monaRow.serviceIds), new Set([haircut, color]));
  assert.ok(list.body.services[b0].some((s: { id: string }) => s.id === haircut));
  assert.ok(!list.body.services[b0].some((s: { id: string }) => s.id === noDuration), 'الخدمة بدون مدة ما تظهر للحجز');

  // المتجر: زر الحجز يظهر، والخيارات فيها الموظفات الظاهرات فقط
  const store = await new Client(ctx.base).get(`/store/${slug}`);
  assert.equal(store.status, 200);
  assert.equal(store.body.bookingEnabled, true);
  const opts = await new Client(ctx.base).get(`/store/${slug}/booking?branchId=${b0}`);
  assert.equal(opts.status, 200, JSON.stringify(opts.body));
  assert.deepEqual(opts.body.resources.map((r: { id: string }) => r.id).sort(), [mona, hind].sort());
  const hc = opts.body.services.find((s: { id: string }) => s.id === haircut);
  assert.equal(hc.durationMinutes, 45);
  assert.deepEqual(hc.resourceIds.sort(), [mona, hind].sort());
  // الصبغة عند منى (ظاهرة) والخبيرة (مخفية): تظهر بمنى فقط
  assert.deepEqual(opts.body.services.find((s: { id: string }) => s.id === color).resourceIds, [mona]);

  // تعديل الخدمة من نموذج المنتجات بدون حقل المدة يبقي المدة (كان يمسحها ويخرج الخدمة من الحجز)
  const edit = await owner.put(`/catalog/products/${haircut}`, { nameAr: 'قص شعر', kind: 'SERVICE', price: 8000 });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  assert.equal(edit.body.durationMinutes, 45);
  assert.equal(edit.body.active, true);
  const cleared = await owner.put(`/catalog/products/${noDuration}`, { nameAr: 'استشارة', kind: 'SERVICE', price: 0, durationMinutes: null, active: true });
  assert.equal(cleared.body.durationMinutes, null, 'null المرسل صراحة يمسح');
});

test('الأوقات المتاحة من الخادم: تحترم أوقات العمل والاستراحة ومدة الخدمة', async () => {
  const s = await slots(null, { resourceId: mona });
  assert.equal(s[0], '10:00');
  assert.ok(s.includes('12:15'), 'آخر وقت صباحي ينتهي ١٣:٠٠');
  assert.ok(!s.includes('12:30'));
  assert.ok(!s.some((t) => t >= '12:30' && t < '16:00'), 'لا أوقات في الاستراحة');
  assert.equal(s[s.length - 1], '19:15');
  // الصبغة (ساعتين) ما تتسع في الفترة الصباحية بعد ١١:٠٠
  const c = await slots(null, { resourceId: mona, serviceId: color });
  assert.ok(c.includes('11:00') && !c.includes('11:15'));
  // «أي موظف»: اتحاد أوقات منى وهند (هند تبدأ ٧ص)
  const any = await slots(null, {});
  assert.equal(any[0], '07:00');
  assert.ok(any.includes('14:00'), 'هند متاحة وقت استراحة منى');
  // الموظفة المخفية ما تُحجز من المتجر، لكن تظهر للموظف في اللوحة
  const hiddenOnline = await new Client(ctx.base).get(`/store/${slug}/booking/availability?branchId=${b0}&serviceId=${color}&resourceId=${hidden}&date=${day}`);
  assert.equal(hiddenOnline.status, 400);
  assert.equal(hiddenOnline.body.error.code, 'RESOURCE_NOT_AVAILABLE');
  assert.ok((await slots(reception, { serviceId: color, resourceId: hidden })).includes('09:00'));
  // يوم بعد أفق الحجز (٦٠ يومًا) ما فيه أوقات من المتجر
  assert.deepEqual(await slots(null, { resourceId: mona, date: addDaysToDate(day, 90) }), []);
});

test('سيناريو ١٥: حجزان متزامنان لنفس الموظفة ونفس الوقت ← واحد فقط ينجح والثاني ٤٠٩، والملاصق مقبول', async () => {
  const store1 = new Client(ctx.base);
  const store2 = new Client(ctx.base);
  const a = online({ customer: { name: 'عميلة أولى', phone: newPhone() } });
  const b = online({ customer: { name: 'عميلة ثانية', phone: newPhone() } });
  const [r1, r2] = await Promise.all([store1.post(`/store/${slug}/bookings`, a), store2.post(`/store/${slug}/bookings`, b)]);
  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [200, 409], `${JSON.stringify(r1.body)} ${JSON.stringify(r2.body)}`);
  const lost = r1.status === 409 ? r1 : r2;
  const won = r1.status === 200 ? r1 : r2;
  assert.equal(lost.body.error.code, 'BOOKING_CONFLICT');
  assert.match(lost.body.error.message, /انحجز/);
  assert.equal(won.body.status, 'CONFIRMED');
  assert.equal(won.body.resourceId, mona);
  assert.equal(clockOf(won.body.startsAt), '10:00');
  assert.equal(clockOf(won.body.endsAt), '10:45');
  assert.match(won.body.bookingNo, /^B\d{4}$/);
  assert.ok(won.body.manageToken);
  // في القاعدة: إشغال واحد نشط لمنى في هذا الوقت، والحجز الخاسر ما انحفظ
  const occ = await ctx.admin.query(
    `SELECT count(*)::int AS n FROM booking_allocations WHERE resource_id=$1 AND released_at IS NULL AND tstzrange(starts_at, ends_at) && tstzrange($2::timestamptz, $3::timestamptz)`,
    [mona, at(day, '10:00'), at(day, '10:45')],
  );
  assert.equal(occ.rows[0].n, 1);
  const lostId = r1.status === 409 ? a.id : b.id;
  assert.equal((await ctx.admin.query(`SELECT count(*)::int AS n FROM bookings WHERE id=$1`, [lostId])).rows[0].n, 0);

  // الوقت المحجوز اختفى من الأوقات المتاحة، وما قبله الملاصق ما يتسع (٩:٣٠ ← ١٠:١٥ يتداخل)
  const s = await slots(null, { resourceId: mona });
  assert.ok(!s.includes('10:00') && !s.includes('10:30'));
  assert.equal(s[0], '10:45');

  // الملاصق: يبدأ ١٠:٤٥ لحظة انتهاء السابق ← مقبول
  const adj = await new Client(ctx.base).post(`/store/${slug}/bookings`, online({ startsAt: at(day, '10:45') }));
  assert.equal(adj.status, 200, JSON.stringify(adj.body));
  // ويبدأ قبل نهاية السابق بخمس دقائق ← مرفوض (من اللوحة لأن المتجر يقبل الأوقات المعروضة فقط)
  const overlap = await reception.post('/bookings', { ...online({ startsAt: at(day, '11:25') }), resourceId: mona });
  assert.equal(overlap.status, 409, JSON.stringify(overlap.body));
  assert.equal(overlap.body.error.code, 'BOOKING_CONFLICT');
});

test('السيناريو ١٥ في قاعدة البيانات نفسها: إدخال إشغال متداخل مباشرة (تجاوز الكود) يُرفض بالقيد', async () => {
  // صلاحية المنصة تتجاوز العزل والكود كله؛ القيد يبقى يرفض
  const db = await ctx.admin.connect();
  const occupy = async (resourceId: string, from: string, to: string) => {
    const k = await db.query(`INSERT INTO booking_blocks (tenant_id, resource_id, starts_at, ends_at) VALUES ($1,$2,$3,$4) RETURNING id`, [shop.tenantId, resourceId, from, to]);
    await db.query(`INSERT INTO booking_allocations (tenant_id, resource_id, block_id, starts_at, ends_at) VALUES ($1,$2,$3,$4,$5)`, [shop.tenantId, resourceId, k.rows[0].id, from, to]);
  };
  try {
    await db.query('BEGIN');
    await assert.rejects(occupy(mona, at(day, '10:15'), at(day, '10:30')), (e: { code?: string; constraint?: string }) => e.code === '23P01' && e.constraint === 'booking_allocations_no_overlap');
    await db.query('ROLLBACK');
    // نفس الوقت لموظفة ثانية مقبول (القيد لكل مورد)، والملاصق لنفس الموظفة مقبول
    await db.query('BEGIN');
    await occupy(hind, at(day, '10:15'), at(day, '10:30'));
    await occupy(mona, at(day, '11:30'), at(day, '11:45'));
    await db.query('ROLLBACK');
  } finally {
    await db.query('ROLLBACK').catch(() => undefined);
    db.release();
  }
});

test('«أي موظف»: يعيّن موظفة فاضية، والطلبان المتزامنان يتوزعان على الموظفتين، والثالث ٤٠٩', async () => {
  // ١٠:٠٠ منى مشغولة ← هند
  const r = await new Client(ctx.base).post(`/store/${slug}/bookings`, online({ resourceId: null }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.resourceId, hind);
  assert.equal(r.body.anyResource, true);
  // ١٠:٠٠ الكل مشغول
  const full = await new Client(ctx.base).post(`/store/${slug}/bookings`, online({ resourceId: null }));
  assert.equal(full.status, 409, JSON.stringify(full.body));
  assert.ok(!(await slots(null, {})).includes('10:00'));

  // ١٢:٠٠ الاثنتين فاضيات: طلبان في نفس اللحظة ← كل واحد عند موظفة
  const [x, y] = await Promise.all([
    new Client(ctx.base).post(`/store/${slug}/bookings`, online({ resourceId: null, startsAt: at(day, '12:00') })),
    new Client(ctx.base).post(`/store/${slug}/bookings`, online({ resourceId: null, startsAt: at(day, '12:00') })),
  ]);
  assert.equal(x.status, 200, JSON.stringify(x.body));
  assert.equal(y.status, 200, JSON.stringify(y.body));
  assert.notEqual(x.body.resourceId, y.body.resourceId);
  const third = await new Client(ctx.base).post(`/store/${slug}/bookings`, online({ resourceId: null, startsAt: at(day, '12:00') }));
  assert.equal(third.status, 409);
});

test('خارج أوقات العمل والإجازات: الاستراحة مرفوضة، والموظف يقدر يتجاوز الأوقات صراحة، والإجازة تمنع الحجز بالقيد نفسه', async () => {
  const inBreak = await reception.post('/bookings', { ...online({ startsAt: at(day, '14:00') }), resourceId: mona });
  assert.equal(inBreak.status, 409, JSON.stringify(inBreak.body));
  assert.equal(inBreak.body.error.code, 'OUTSIDE_HOURS');
  // المتجر ما يقبل وقتًا غير معروض ولا تجاوزًا للأوقات
  const storeBreak = await new Client(ctx.base).post(`/store/${slug}/bookings`, { ...online({ startsAt: at(day, '14:00') }), allowOutsideHours: true });
  assert.equal(storeBreak.status, 409, JSON.stringify(storeBreak.body));
  const forced = await reception.post('/bookings', { ...online({ startsAt: at(day, '14:00') }), resourceId: mona, allowOutsideHours: true });
  assert.equal(forced.status, 200, JSON.stringify(forced.body));
  assert.equal(forced.body.outsideHours, true);

  // إجازة لهند ١٦–١٨
  const block = await reception.post(`/bookings/resources/${hind}/blocks`, { startsAt: at(day, '16:00'), endsAt: at(day, '18:00'), reason: 'موعد طبي' });
  assert.equal(block.status, 200, JSON.stringify(block.body));
  const s = await slots(reception, { resourceId: hind });
  assert.ok(!s.some((t) => t > '15:15' && t < '18:00'), JSON.stringify(s));
  assert.ok(s.includes('15:15') && s.includes('18:00'));
  // حتى مع تجاوز الأوقات: الإجازة إشغال والقيد يرفض التداخل
  const blocked = await reception.post('/bookings', { ...online({ startsAt: at(day, '16:30') }), resourceId: hind, allowOutsideHours: true });
  assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
  assert.equal(blocked.body.error.code, 'BOOKING_CONFLICT');
  // إجازة فوق حجز موجود ← مرفوضة بوضوح
  const overBooking = await reception.post(`/bookings/resources/${hind}/blocks`, { startsAt: at(day, '09:00'), endsAt: at(day, '11:00') });
  assert.equal(overBooking.status, 409, JSON.stringify(overBooking.body));
  assert.equal(overBooking.body.error.code, 'BLOCK_CONFLICT');
  assert.equal(overBooking.body.error.details.count, 1);
  // حذف الإجازة يرجع الأوقات
  const rm = await reception.post(`/bookings/blocks/${block.body.id}/remove`);
  assert.equal(rm.status, 200, JSON.stringify(rm.body));
  assert.ok((await slots(reception, { resourceId: hind })).includes('16:30'));
});

test('دورة الحجز: إلغاء يحرر الوقت، تعديل ينقل الإشغال، وحضور وإنهاء وعدم حضور بقواعد الوقت', async () => {
  // حجز من اللوحة بدون جوال (عميل اتصل)
  const created = await reception.post('/bookings', { ...online({ startsAt: at(day, '17:00'), customer: { name: 'عميلة بالهاتف' } }), resourceId: mona, internalNote: 'تفضّل منى' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const id = created.body.id as string;
  assert.equal(created.body.source, 'STAFF');
  assert.equal(created.body.internalNote, 'تفضّل منى');

  // التعديل لوقت محجوز ← ٤٠٩، ولوقت فاضي ← ينقل الإشغال
  const conflict = await reception.post(`/bookings/${id}/reschedule`, { startsAt: at(day, '10:00') });
  assert.equal(conflict.status, 409, JSON.stringify(conflict.body));
  const moved = await reception.post(`/bookings/${id}/reschedule`, { startsAt: at(day, '18:00') });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(clockOf(moved.body.startsAt), '18:00');
  assert.equal(moved.body.rescheduledCount, 1);
  assert.equal(await activeAllocations(id), 1);
  const s = await slots(reception, { resourceId: mona });
  assert.ok(s.includes('17:00') && !s.includes('18:00'));
  // نقل لموظفة ما تقدم الخدمة
  const wrong = await reception.post(`/bookings/${id}/reschedule`, { startsAt: at(day, '18:00'), resourceId: hidden });
  assert.equal(wrong.status, 400, JSON.stringify(wrong.body));

  // قبل الموعد بيومين: الحضور بدري وعدم الحضور ما بدأ
  assert.equal((await reception.post(`/bookings/${id}/check-in`)).body.error.code, 'TOO_EARLY');
  assert.equal((await reception.post(`/bookings/${id}/no-show`)).body.error.code, 'NOT_STARTED');
  // الإلغاء يحتاج سببًا، ثم يحرر الوقت
  assert.equal((await reception.post(`/bookings/${id}/cancel`, {})).status, 400);
  const cancelled = await reception.post(`/bookings/${id}/cancel`, { reason: 'العميلة اعتذرت' });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.equal(cancelled.body.status, 'CANCELLED');
  assert.equal(cancelled.body.cancelledByType, 'STAFF');
  assert.equal(await activeAllocations(id), 0);
  assert.ok((await slots(reception, { resourceId: mona })).includes('18:00'), 'الوقت رجع متاحًا');
  // نفس الوقت يُحجز مرة ثانية بعد الإلغاء
  const again = await reception.post('/bookings', { ...online({ startsAt: at(day, '18:00') }), resourceId: mona });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  // الحالات النهائية ما تتغير
  assert.equal((await reception.post(`/bookings/${id}/reschedule`, { startsAt: at(day, '19:00') })).body.error.code, 'BOOKING_CLOSED');

  // حجز الآن (عميلة حضرت بدون موعد): حضور ثم إنهاء
  const walkIn = await reception.post('/bookings', {
    id: uuid(),
    branchId: b0,
    serviceId: haircut,
    resourceId: hind,
    startsAt: nowStep(),
    customer: { name: 'عميلة حاضرة' },
    allowOutsideHours: true,
  });
  assert.equal(walkIn.status, 200, JSON.stringify(walkIn.body));
  const ci = await reception.post(`/bookings/${walkIn.body.id}/check-in`);
  assert.equal(ci.status, 200, JSON.stringify(ci.body));
  assert.equal(ci.body.status, 'CHECKED_IN');
  assert.equal((await reception.post(`/bookings/${walkIn.body.id}/no-show`)).body.error.code, 'ALREADY_CHECKED_IN');
  const done = await reception.post(`/bookings/${walkIn.body.id}/complete`);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.status, 'COMPLETED');
  assert.equal(await activeAllocations(walkIn.body.id), 1, 'الحجز المكتمل يبقى في الجدول');
  assert.equal((await reception.post(`/bookings/${walkIn.body.id}/cancel`, { reason: 'تجربة' })).body.error.code, 'BOOKING_CLOSED');

  // موعد بدأ قبل ربع ساعة وما حضرت: عدم حضور يحرر الوقت
  const late = await reception.post('/bookings', {
    id: uuid(),
    branchId: b0,
    serviceId: haircut,
    resourceId: mona,
    startsAt: nowStep(-15),
    customer: { name: 'عميلة ما حضرت' },
    allowOutsideHours: true,
  });
  assert.equal(late.status, 200, JSON.stringify(late.body));
  const ns = await reception.post(`/bookings/${late.body.id}/no-show`);
  assert.equal(ns.status, 200, JSON.stringify(ns.body));
  assert.equal(ns.body.status, 'NO_SHOW');
  assert.equal(await activeAllocations(late.body.id), 0);
  // الموظف ما يسجل موعدًا قديمًا (أكثر من نصف ساعة)
  const old = await reception.post('/bookings', { id: uuid(), branchId: b0, serviceId: haircut, resourceId: mona, startsAt: nowStep(-120), customer: { name: 'قديم' }, allowOutsideHours: true });
  assert.equal(old.status, 400, JSON.stringify(old.body));

  // جدول اليوم في اللوحة
  const dayView = await reception.get(`/bookings/day?branchId=${b0}&date=${day}`);
  assert.equal(dayView.status, 200, JSON.stringify(dayView.body));
  assert.ok(dayView.body.resources.some((r: { id: string; windows: unknown[] }) => r.id === mona && r.windows.length === 2));
  assert.ok(dayView.body.bookings.some((b: { id: string; status: string }) => b.id === id && b.status === 'CANCELLED'));
  const listed = await reception.get(`/bookings?branchId=${b0}&from=${day}&to=${day}&status=CONFIRMED`);
  assert.equal(listed.status, 200);
  assert.ok(listed.body.total >= 5);
});

test('رابط العميل: عرض الحجز وإلغاؤه حسب السياسة، والرسائل والتذكير في صندوق الإرسال', async () => {
  const phone = newPhone();
  const r = await new Client(ctx.base).post(`/store/${slug}/bookings`, online({ startsAt: at(day, '19:00'), customer: { name: 'نوف', phone: `0${phone.slice(4)}` }, notes: 'أول مرة' }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const token = r.body.manageToken as string;
  assert.equal(r.body.customerPhone, phone, 'الجوال يُخزن بصيغة موحدة');

  // التأكيد فورًا والتذكير مجدول قبل الموعد بيوم، والرابط سري
  const msgs = await ctx.admin.query(`SELECT template, status, send_after, contains_secret, payload FROM notification_outbox WHERE recipient=$1 ORDER BY created_at`, [phone]);
  const confirm = msgs.rows.find((m) => m.template === 'BOOKING_CONFIRMED');
  const reminder = msgs.rows.find((m) => m.template === 'BOOKING_REMINDER');
  assert.ok(confirm && confirm.status === 'DEV_CAPTURED' && confirm.contains_secret);
  assert.ok(String(confirm.payload.link).endsWith(`/booking/${token}`));
  assert.equal(reminder?.status, 'SCHEDULED');
  assert.equal(new Date(reminder.send_after).getTime(), new Date(at(day, '19:00')).getTime() - 86_400_000);

  // صفحة العميل: بدون ملاحظة الموظف أو معرفات داخلية
  const view = await new Client(ctx.base).get(`/booking/${token}`);
  assert.equal(view.status, 200, JSON.stringify(view.body));
  assert.equal(view.body.status, 'CONFIRMED');
  assert.equal(view.body.canCancel, true);
  assert.equal(view.body.resourceNameAr, 'منى');
  assert.equal(view.body.slug, slug);
  for (const k of ['id', 'tenantId', 'internalNote', 'customerPhone', 'manageToken']) assert.equal(view.body[k], undefined, k);
  assert.equal((await new Client(ctx.base).get(`/booking/${'x'.repeat(22)}`)).status, 404);

  // الإلغاء من الرابط يحرر الوقت ويلغي التذكير ويحذف الرابط منه، والتكرار آمن
  const c1 = await new Client(ctx.base).post(`/booking/${token}/cancel`);
  assert.equal(c1.status, 200, JSON.stringify(c1.body));
  assert.equal(c1.body.status, 'CANCELLED');
  assert.equal(c1.body.cancelledByType, 'CUSTOMER');
  assert.equal(c1.body.canCancel, false);
  assert.equal((await new Client(ctx.base).post(`/booking/${token}/cancel`)).status, 200);
  assert.equal(await activeAllocations(r.body.id), 0);
  const after = await ctx.admin.query(`SELECT template, status, payload FROM notification_outbox WHERE recipient=$1`, [phone]);
  const rem = after.rows.find((m) => m.template === 'BOOKING_REMINDER');
  assert.equal(rem.status, 'CANCELLED');
  assert.equal(rem.payload.link, undefined);
  assert.ok(after.rows.some((m) => m.template === 'BOOKING_CANCELLED'));

  // داخل مدة السياسة (ساعتين قبل الموعد): الإلغاء من الرابط مرفوض ويوجّه للمحل
  const soon = await reception.post('/bookings', {
    id: uuid(),
    branchId: b0,
    serviceId: haircut,
    resourceId: mona,
    startsAt: nowStep(60),
    customer: { name: 'قريب', phone: newPhone() },
    allowOutsideHours: true,
  });
  assert.equal(soon.status, 200, JSON.stringify(soon.body));
  const full = await reception.get(`/bookings/${soon.body.id}`);
  assert.equal(full.status, 200);
  const soonToken = new URL(full.body.manageUrl).pathname.split('/').pop()!;
  const late = await new Client(ctx.base).post(`/booking/${soonToken}/cancel`);
  assert.equal(late.status, 409, JSON.stringify(late.body));
  assert.equal(late.body.error.code, 'CANCEL_WINDOW_CLOSED');
  assert.equal((await new Client(ctx.base).get(`/booking/${soonToken}`)).body.canCancel, false);
});

test('منع التكرار وسياسة المتجر: نفس العملية ترجع نفس الحجز، وحدود الجوال والوقت والإعدادات', async () => {
  const body = online({ startsAt: at(day, '19:15'), resourceId: hind });
  const first = await new Client(ctx.base).post(`/store/${slug}/bookings`, body);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const replay = await new Client(ctx.base).post(`/store/${slug}/bookings`, body);
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.replayed, true);
  assert.equal(replay.body.bookingNo, first.body.bookingNo);
  assert.equal(replay.body.manageToken, first.body.manageToken);
  const mismatch = await new Client(ctx.base).post(`/store/${slug}/bookings`, { ...body, startsAt: at(day, '20:00') });
  assert.equal(mismatch.status, 409);
  assert.equal(mismatch.body.error.code, 'IDEMPOTENCY_MISMATCH');

  // وقت غير معروض، أو قبل أقل مدة، أو بعد الأفق
  const odd = await new Client(ctx.base).post(`/store/${slug}/bookings`, online({ resourceId: hind, startsAt: at(day, '20:07') }));
  assert.equal(odd.body.error?.code, 'INVALID_TIME', JSON.stringify(odd.body));
  const tooSoon = await new Client(ctx.base).post(`/store/${slug}/bookings`, online({ resourceId: hind, startsAt: nowStep(15) }));
  assert.ok(['TIME_NOT_ALLOWED', 'INVALID_TIME'].includes(tooSoon.body.error?.code), JSON.stringify(tooSoon.body));
  const tooFar = await new Client(ctx.base).post(`/store/${slug}/bookings`, online({ resourceId: hind, startsAt: at(addDaysToDate(day, 90), '10:00') }));
  assert.equal(tooFar.body.error?.code, 'TIME_NOT_ALLOWED', JSON.stringify(tooFar.body));
  // الموظفة المخفية ما تُحجز من المتجر، والجوال لازم
  const hiddenStore = await new Client(ctx.base).post(`/store/${slug}/bookings`, online({ resourceId: hidden, serviceId: color, startsAt: at(day, '09:00') }));
  assert.equal(hiddenStore.body.error?.code, 'RESOURCE_NOT_AVAILABLE', JSON.stringify(hiddenStore.body));
  const noPhone = await new Client(ctx.base).post(`/store/${slug}/bookings`, online({ resourceId: hind, startsAt: at(day, '20:30'), customer: { name: 'بدون جوال' } }));
  assert.equal(noPhone.body.error?.code, 'PHONE_REQUIRED', JSON.stringify(noPhone.body));

  // نفس الجوال: ٣ حجوزات قادمة كحد أقصى من المتجر
  resetRateLimits();
  const phone = newPhone();
  for (const t of ['07:00', '07:45', '08:30']) {
    const r = await new Client(ctx.base).post(`/store/${slug}/bookings`, online({ resourceId: hind, startsAt: at(day, t), customer: { name: 'كثيرة الحجز', phone } }));
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
  resetRateLimits();
  const fourth = await new Client(ctx.base).post(`/store/${slug}/bookings`, online({ resourceId: hind, startsAt: at(day, '09:15'), customer: { name: 'كثيرة الحجز', phone } }));
  assert.equal(fourth.status, 409, JSON.stringify(fourth.body));
  assert.equal(fourth.body.error.code, 'TOO_MANY_BOOKINGS');

  // الإعدادات: الاستقبال ما يغير السياسة، وصاحب المنشأة يقدر
  const settings = { onlineEnabled: false, slotIntervalMin: 30, minLeadMin: 120, maxDaysAhead: 30, cancelCutoffMin: 240, reminderMin: null };
  assert.equal((await reception.put('/bookings/settings', settings)).status, 403);
  const bad = await owner.put('/bookings/settings', { ...settings, slotIntervalMin: 7 });
  assert.equal(bad.status, 400);
  const saved = await owner.put('/bookings/settings', settings);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body, settings);
  const closed = await new Client(ctx.base).get(`/store/${slug}/booking?branchId=${b0}`);
  assert.equal(closed.status, 409);
  assert.equal(closed.body.error.code, 'BOOKING_DISABLED');
  assert.equal((await new Client(ctx.base).get(`/store/${slug}`)).body.bookingEnabled, false);
  const disabledCreate = await new Client(ctx.base).post(`/store/${slug}/bookings`, online({ resourceId: hind, startsAt: at(day, '21:00') }));
  assert.equal(disabledCreate.body.error?.code, 'BOOKING_DISABLED', JSON.stringify(disabledCreate.body));
  // الموظف يحجز من اللوحة حتى مع إيقاف المتجر
  const staffStill = await reception.post('/bookings', online({ resourceId: hind, startsAt: at(day, '21:00') }));
  assert.equal(staffStill.status, 200, JSON.stringify(staffStill.body));
  const restored = await owner.put('/bookings/settings', { onlineEnabled: true, slotIntervalMin: 15, minLeadMin: 60, maxDaysAhead: 60, cancelCutoffMin: 120, reminderMin: 1440 });
  assert.equal(restored.status, 200);

  // إيقاف موظفة عندها حجوزات قادمة مرفوض بوضوح
  const stop = await owner.put(`/bookings/resources/${hind}`, { branchId: b0, nameAr: 'هند', serviceIds: [haircut], hours: null, active: false });
  assert.equal(stop.status, 409, JSON.stringify(stop.body));
  assert.equal(stop.body.error.code, 'HAS_UPCOMING_BOOKINGS');
});

test('العزل: منشأة أخرى وفرع آخر ما يشوفون الحجوزات ولا يحجزون على موظفي غيرهم', async () => {
  const r = await reception.post('/bookings', { ...online({ startsAt: at(day, '22:00') }), resourceId: hind });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const id = r.body.id as string;
  // منشأة أخرى
  const outsider = other.merchant;
  assert.equal((await outsider.get(`/bookings/${id}`)).status, 404);
  assert.equal((await outsider.post(`/bookings/${id}/cancel`, { reason: 'محاولة' })).status, 404);
  const foreign = await outsider.post('/bookings', { ...online({ startsAt: at(day, '19:30') }), branchId: other.branchIds[0], resourceId: hind });
  assert.ok([400, 404].includes(foreign.status), JSON.stringify(foreign.body));
  const viaOtherStore = await new Client(ctx.base).post(`/store/${otherSlug}/bookings`, online({ startsAt: at(day, '19:30'), resourceId: hind }));
  assert.equal(viaOtherStore.status, 404, JSON.stringify(viaOtherStore.body));
  const list = await outsider.get('/bookings');
  assert.equal(list.status, 200);
  assert.equal(list.body.total, 0);
  // مدير الفرع الثاني ما يشوف حجوزات الفرع الأول
  assert.equal((await manager1.get(`/bookings/${id}`)).status, 403);
  assert.equal((await manager1.get(`/bookings/day?branchId=${b0}&date=${day}`)).status, 403);
  const own = await manager1.get('/bookings');
  assert.equal(own.status, 200);
  assert.equal(own.body.total, 0);
  // على مستوى القاعدة: صلاحية التطبيق بمنشأة أخرى ما ترى صفوف الحجوزات
  const app = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL_APP });
  await app.connect();
  try {
    await app.query('BEGIN');
    await app.query(`SELECT set_config('app.tenant_id', $1, true)`, [other.tenantId]);
    for (const t of ['bookings', 'booking_allocations', 'booking_resources', 'booking_resource_services', 'booking_resource_hours', 'booking_blocks']) {
      const n = await app.query(`SELECT count(*)::int AS n FROM ${t}`);
      assert.equal(n.rows[0].n, 0, t);
    }
    // ولا يقدر يحذف حجزًا (الصلاحية لا تشمل الحذف)
    await assert.rejects(app.query(`DELETE FROM bookings`), /permission denied/);
  } finally {
    await app.query('ROLLBACK').catch(() => undefined);
    await app.end();
  }
});
