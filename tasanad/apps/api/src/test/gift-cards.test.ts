import './env.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import pg from 'pg';
import { formatGiftCardCode, generateGiftCardCode } from '@tasanad/domain';
import { boot, Client, createStaff, login, newPhone, onboard, openShift, refOf, sendPaymentEvent, uuid, type Ctx, type Onboarded } from './helpers.js';
import { hashPassword } from '../common/crypto.js';
import { resetRateLimits } from '../common/rate-limit.js';
import { riyadhDate } from '../modules/accounting/ledger.js';
import { LifecycleService } from '../modules/lifecycle/lifecycle.service.js';

/**
 * بطاقات الهدايا (القسم ٢٩ والسيناريو ١٤):
 * بيع وإهداء، رمز يظهر مرة واحدة ويُحفظ ببصمته فقط، استخدام جزئي في الكاشير والمتجر وكل الفروع،
 * مرتجعات ترجع للبطاقة ولا تتحول نقدًا، إلغاء برد المتبقي، قيود محاسبية (التزام عند البيع وإيراد عند الاستخدام)،
 * ومنع صرف نفس الرصيد مرتين حتى لو استُخدم من جهازين في اللحظة نفسها.
 */

let ctx: Ctx;
let shop: Onboarded;
let other: Onboarded;
let owner: Client;
let cashier: Client;
let kitchen: Client;
let manager1: Client;
let b0: string;
let b1: string;
let slug: string;
let otherSlug: string;
let cashierShift: string;
let ownerShiftB0: string;

interface IssuedCard {
  id: string;
  code: string;
  link: string;
  last4: string;
  balance: number;
  source: string;
  change: number;
}

before(async () => {
  ctx = await boot();
  const f = await createStaff(ctx.admin, 'FOUNDER');
  const founder = await login(ctx.base, f.email, f.password);
  shop = await onboard(ctx, founder, 'مقهى الهدايا', {
    branches: 2,
    cameras: 0,
    products: [
      ['قهوة اليوم', 'مشروبات', '23', '5'],
      ['كيكة', 'حلويات', '46', ''],
    ],
  });
  other = await onboard(ctx, founder, 'منشأة أخرى', { branches: 1, cameras: 0, products: [['شاي', 'مشروبات', '8', '']] });
  owner = shop.merchant;
  [b0, b1] = shop.branchIds as [string, string];
  slug = (await ctx.admin.query(`SELECT slug FROM tenants WHERE id=$1`, [shop.tenantId])).rows[0].slug;
  otherSlug = (await ctx.admin.query(`SELECT slug FROM tenants WHERE id=$1`, [other.tenantId])).rows[0].slug;
  cashier = await addMember(shop.tenantId, 'CASHIER', [b0]);
  kitchen = await addMember(shop.tenantId, 'KITCHEN', [b0]);
  manager1 = await addMember(shop.tenantId, 'BRANCH_MANAGER', [b1]);
  cashierShift = await openShift(cashier, b0, 10_000);
  ownerShiftB0 = await openShift(owner, b0, 20_000);
  resetRateLimits();
});
after(async () => {
  resetRateLimits();
  await ctx?.close();
});

/** عضو يُضاف مباشرة في القاعدة (لتجهيز الاختبار) ثم يدخل بجواله وكلمة مروره. */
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

const coffee = () => shop.products.get('قهوة اليوم')!;
const cake = () => shop.products.get('كيكة')!;
const plain = (code: string) => code.replace(/-/g, '');
const localPhone = (intl: string) => `0${intl.slice(4)}`;
const randomCode = () => formatGiftCardCode(generateGiftCardCode((n) => randomInt(n)));
const lines = (...items: [string, number][]) => items.map(([productId, quantity]) => ({ lineId: uuid(), productId, quantity }));

async function issue(by: Client, over: Record<string, unknown> = {}): Promise<IssuedCard> {
  const r = await by.post('/gift-cards', { id: uuid(), branchId: b0, amount: 5000, design: 'CLASSIC', payment: { method: 'CARD_TERMINAL', reference: 'TERM-GC' }, ...over });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}

async function balanceOf(cardId: string): Promise<number> {
  return (await ctx.admin.query(`SELECT balance FROM gift_cards WHERE id=$1`, [cardId])).rows[0].balance;
}

async function journalOf(sourceType: string, sourceId: string, purpose: string): Promise<{ code: string; debit: number; credit: number }[]> {
  const r = await ctx.admin.query(
    `SELECT a.code, l.debit, l.credit FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id JOIN accounts a ON a.id=l.account_id
     WHERE e.tenant_id=$1 AND e.source_type=$2 AND e.source_id=$3 AND e.purpose=$4 ORDER BY a.code, l.debit DESC`,
    [shop.tenantId, sourceType, sourceId, purpose],
  );
  return r.rows.map((x) => ({ code: x.code, debit: x.debit, credit: x.credit }));
}

const sumOf = (rows: { code: string; debit: number; credit: number }[], code: string, side: 'debit' | 'credit') =>
  rows.filter((x) => x.code === code).reduce((s, x) => s + x[side], 0);

async function shiftCash(by: Client, shiftId: string): Promise<number> {
  const r = await by.get(`/pos/shifts/${shiftId}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.expectedCash;
}

/** ينتظر حتى يقف عدد من العمليات على أقفال القاعدة (لإثبات أن الطلبين وصلا في اللحظة نفسها). */
async function waitForLockWaiters(n: number, timeoutMs = 8000): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const r = await ctx.admin.query(`SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted`);
    if (r.rows[0].n >= n) return true;
    await new Promise((res) => setTimeout(res, 20));
  }
  return false;
}

let cardA: IssuedCard;
let cardB1: IssuedCard;
let recipientA: string;

test('بيع بطاقة هدية نقدًا من الكاشير: الرمز يظهر مرة واحدة ويُحفظ ببصمته، والقيد التزام لا إيراد', async () => {
  recipientA = newPhone();
  const body = {
    id: uuid(),
    branchId: b0,
    amount: 10_000,
    design: 'EID_FITR',
    senderName: 'سارة',
    recipientName: 'نورة',
    recipientPhone: localPhone(recipientA),
    message: 'عساكم من عواده',
    payment: { method: 'CASH', tendered: 15_000 },
  };
  const r = await cashier.post('/gift-cards', body);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.code, /^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/);
  assert.ok(r.body.link.endsWith(`/gift/${plain(r.body.code)}`), r.body.link);
  assert.equal(r.body.change, 5000);
  assert.equal(r.body.balance, 10_000);
  assert.equal(r.body.initialAmount, 10_000);
  assert.equal(r.body.last4, plain(r.body.code).slice(-4));
  assert.equal(r.body.source, 'SOLD');
  assert.equal(r.body.status, 'ACTIVE');
  assert.equal(r.body.recipientPhone, recipientA);
  assert.equal(r.body.replayed, false);
  cardA = r.body;

  // البحث في القائمة بجوال المستلم كما يكتبه التاجر (05… أو بمفتاح الدولة أو بأرقام عربية) وبآخر ٤ خانات بأحرف صغيرة
  const arabicDigits = (v: string) => v.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'.charAt(Number(d)));
  for (const search of [localPhone(recipientA), recipientA, arabicDigits(localPhone(recipientA)), cardA.last4.toLowerCase()]) {
    const found = await owner.get(`/gift-cards?search=${encodeURIComponent(search)}`);
    assert.equal(found.status, 200, JSON.stringify(found.body));
    assert.ok(found.body.items.some((x: { id: string }) => x.id === cardA.id), search);
  }
  assert.equal((await owner.get(`/gift-cards?search=${encodeURIComponent('%')}`)).body.total, 0);

  // الرمز نفسه ما يُحفظ في أي مكان: البصمة فقط وآخر ٤ خانات
  const row = await ctx.admin.query(`SELECT code_hash, code_last4 FROM gift_cards WHERE id=$1`, [cardA.id]);
  assert.equal(row.rows[0].code_hash.length, 32);
  assert.equal(row.rows[0].code_last4, cardA.last4);
  for (const table of ['gift_cards', 'gift_card_transactions', 'audit_logs', 'notification_outbox', 'journal_entries', 'sync_operations']) {
    const leak = await ctx.admin.query(`SELECT count(*)::int AS n FROM ${table} t WHERE t::text LIKE $1 OR t::text LIKE $2`, [`%${plain(cardA.code)}%`, `%${cardA.code}%`]);
    assert.equal(leak.rows[0].n, 0, `الرمز ظهر في ${table}`);
  }

  // سجل الحركة: إصدار داخل وردية الكاشير بالمبلغ المستلم والباقي
  const tx = await ctx.admin.query(`SELECT id, kind, amount, balance_after, shift_id, payment_method, tendered, change_due FROM gift_card_transactions WHERE gift_card_id=$1`, [cardA.id]);
  assert.equal(tx.rowCount, 1);
  const { id: txId, ...txRow } = tx.rows[0];
  assert.deepEqual(txRow, { kind: 'ISSUE', amount: 10_000, balance_after: 10_000, shift_id: cashierShift, payment_method: 'CASH', tendered: 15_000, change_due: 5000 });

  // القيد: من حـ/ الصندوق إلى حـ/ التزام بطاقات الهدايا. لا إيراد ولا ضريبة عند البيع
  assert.deepEqual(await journalOf('GIFT_CARD', txId, 'GIFT_CARD_ISSUE'), [
    { code: '1000', debit: 10_000, credit: 0 },
    { code: '2200', debit: 0, credit: 10_000 },
  ]);

  // إعادة نفس الطلب (انقطاع شبكة): نفس البطاقة بدون رمز وبدون بطاقة ثانية
  const again = await cashier.post('/gift-cards', body);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(again.body.id, cardA.id);
  assert.equal(again.body.replayed, true);
  assert.equal(again.body.code, null, 'الرمز يظهر مرة واحدة فقط');
  assert.equal(again.body.link, null);
  assert.equal(again.body.change, 5000);
  const changed = await cashier.post('/gift-cards', { ...body, amount: 12_000 });
  assert.equal(changed.status, 409);
  assert.equal(changed.body.error.code, 'IDEMPOTENCY_MISMATCH');
  const count = await ctx.admin.query(`SELECT count(*)::int AS n FROM gift_cards WHERE tenant_id=$1`, [shop.tenantId]);
  assert.equal(count.rows[0].n, 1);

  // الدرج: مبلغ البطاقة دخل الصندوق، ويظهر منفصلًا عن المبيعات
  const sh = await cashier.get(`/pos/shifts/${cashierShift}`);
  assert.equal(sh.status, 200, JSON.stringify(sh.body));
  assert.equal(sh.body.expectedCash, 20_000);
  assert.deepEqual(sh.body.giftCardSales, [{ method: 'CASH', amount: 10_000, count: 1 }]);
  assert.equal(sh.body.totals.total, 0, 'بيع البطاقة ليس مبيعات');
});

test('الصلاحيات والتحقق: الكاشير يبيع في فرعه فقط، والإهداء والإلغاء للإدارة، والمبالغ والمواعيد مضبوطة', async () => {
  const base = { branchId: b0, amount: 5000, design: 'CLASSIC', payment: { method: 'CARD_TERMINAL' } };
  const comp = await cashier.post('/gift-cards', { ...base, id: uuid(), payment: { method: 'COMPLIMENTARY' } });
  assert.equal(comp.status, 403, 'الكاشير ما يهدي بطاقات مجانية');
  assert.equal((await cashier.get('/gift-cards')).status, 403, 'الكاشير ما يشوف قائمة البطاقات');
  assert.equal((await cashier.get(`/gift-cards/${cardA.id}`)).status, 403);
  assert.equal((await cashier.post(`/gift-cards/${cardA.id}/cancel`, { reason: 'تجربة إلغاء' })).status, 403);
  assert.equal((await cashier.post(`/gift-cards/${cardA.id}/replace-code`)).status, 403);
  assert.equal((await cashier.post('/gift-cards', { ...base, id: uuid(), branchId: b1 })).status, 403, 'الكاشير يبيع في فرعه فقط');
  assert.equal((await kitchen.post('/gift-cards', { ...base, id: uuid() })).status, 403);
  assert.equal((await kitchen.post('/gift-cards/lookup', { code: cardA.code })).status, 403);

  const small = await owner.post('/gift-cards', { ...base, id: uuid(), amount: 50 });
  assert.equal(small.status, 400);
  assert.equal(small.body.error.code, 'GIFT_AMOUNT_RANGE');
  assert.equal((await owner.post('/gift-cards', { ...base, id: uuid(), amount: 600_000 })).body.error.code, 'GIFT_AMOUNT_RANGE');
  const inHour = new Date(Date.now() + 3600_000).toISOString();
  assert.equal((await owner.post('/gift-cards', { ...base, id: uuid(), sendAt: inHour })).body.error.code, 'RECIPIENT_PHONE_REQUIRED');
  const past = await owner.post('/gift-cards', { ...base, id: uuid(), recipientPhone: localPhone(newPhone()), sendAt: new Date(Date.now() - 86400_000).toISOString() });
  assert.equal(past.body.error.code, 'INVALID_SEND_AT');
  const farFuture = await owner.post('/gift-cards', { ...base, id: uuid(), recipientPhone: localPhone(newPhone()), sendAt: new Date(Date.now() + 400 * 86400_000).toISOString() });
  assert.equal(farFuture.body.error.code, 'INVALID_SEND_AT');
  assert.equal((await owner.post('/gift-cards', { ...base, id: uuid(), recipientPhone: '12345' })).body.error.code, 'INVALID_PHONE');
  assert.equal((await owner.post('/gift-cards', { ...base, id: uuid(), design: 'UNKNOWN' })).status, 400);
  assert.equal((await cashier.post('/gift-cards', { ...base, id: uuid(), payment: { method: 'CASH', tendered: 4000 } })).body.error.code, 'TENDERED_TOO_LOW');
  const noShift = await owner.post('/gift-cards', { ...base, id: uuid(), branchId: b1, payment: { method: 'CASH' } });
  assert.equal(noShift.status, 409, 'البيع النقدي يحتاج وردية مفتوحة في الفرع');
  assert.equal(noShift.body.error.code, 'SHIFT_REQUIRED');

  // الشبكة ما تحتاج الدرج
  cardB1 = await issue(owner, { branchId: b1, amount: 2500 });
  const n = await ctx.admin.query(`SELECT count(*)::int AS n FROM gift_cards WHERE tenant_id=$1`, [shop.tenantId]);
  assert.equal(n.rows[0].n, 2, 'المحاولات المرفوضة ما أنشأت بطاقات');
});

test('الاستعلام بالرمز: يقبل الأحرف الصغيرة والمسافات، ولا يتجاوز حدود المنشأة، وصفحة المستلم بدون بيانات حساسة', async () => {
  const look = await cashier.post('/gift-cards/lookup', { code: plain(cardA.code).toLowerCase() });
  assert.equal(look.status, 200, JSON.stringify(look.body));
  assert.equal(look.body.id, cardA.id);
  assert.equal(look.body.balance, 10_000);
  assert.equal(look.body.held, 0);
  assert.equal((await cashier.post('/gift-cards/lookup', { code: cardA.code.replace(/-/g, ' ') })).status, 200);
  const bad = await cashier.post('/gift-cards/lookup', { code: 'ABC' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'INVALID_GIFT_CODE');
  const unknown = await cashier.post('/gift-cards/lookup', { code: randomCode() });
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.error.code, 'GIFT_CARD_NOT_FOUND');
  assert.equal((await other.merchant.post('/gift-cards/lookup', { code: cardA.code })).status, 404, 'بطاقة منشأة ثانية ما تنقرأ');
  assert.equal((await other.merchant.get(`/gift-cards/${cardA.id}`)).status, 404);

  const anon = new Client(ctx.base);
  const view = await anon.post('/gift/view', { code: plain(cardA.code) });
  assert.equal(view.status, 200, JSON.stringify(view.body));
  assert.equal(view.body.storeNameAr, 'مقهى الهدايا');
  assert.equal(view.body.storeSlug, slug);
  assert.equal(view.body.design, 'EID_FITR');
  assert.equal(view.body.balance, 10_000);
  assert.equal(view.body.senderName, 'سارة');
  assert.equal(view.body.recipientName, 'نورة');
  assert.equal(view.body.message, 'عساكم من عواده');
  assert.equal(view.body.code, cardA.code);
  assert.equal(view.body.status, 'ACTIVE');
  const text = JSON.stringify(view.body);
  assert.equal(text.includes(shop.tenantId), false, 'معرف المنشأة ما يظهر');
  assert.equal(text.includes(recipientA), false, 'جوال المستلم ما يظهر');
  assert.equal((await anon.post('/gift/view', { code: randomCode() })).status, 404);

  const chk = await anon.post(`/store/${slug}/gift-cards/check`, { code: cardA.code });
  assert.equal(chk.status, 200, JSON.stringify(chk.body));
  assert.deepEqual(chk.body, { last4: cardA.last4, balance: 10_000 });
  assert.equal((await anon.post(`/store/${otherSlug}/gift-cards/check`, { code: cardA.code })).status, 404, 'البطاقة تنفع في متجرها فقط');
});

test('الدفع الجزئي في الكاشير: بطاقة + نقد، والمرتجع يرجع للبطاقة أولًا ولا يتحول نقدًا', async () => {
  const orderId = uuid();
  const sale = await cashier.post('/orders', {
    id: orderId,
    branchId: b0,
    lines: lines([coffee(), 2]),
    payments: [
      { method: 'GIFT_CARD', amount: 3000, giftCardCode: plain(cardA.code).toLowerCase() },
      { method: 'CASH', amount: 1600, tendered: 2000 },
    ],
  });
  assert.equal(sale.status, 200, JSON.stringify(sale.body));
  assert.equal(sale.body.total, 4600);
  assert.equal(sale.body.change, 400);
  assert.deepEqual(sale.body.giftCard, { last4: cardA.last4, balance: 7000 });
  assert.equal(await balanceOf(cardA.id), 7000);
  const redeem = await ctx.admin.query(`SELECT amount, balance_after, order_id, branch_id FROM gift_card_transactions WHERE gift_card_id=$1 AND kind='REDEEM'`, [cardA.id]);
  assert.deepEqual({ ...redeem.rows[0] }, { amount: -3000, balance_after: 7000, order_id: orderId, branch_id: b0 });

  const det = await owner.get(`/orders/${orderId}`);
  const gp = det.body.payments.find((p: { method: string }) => p.method === 'GIFT_CARD');
  assert.equal(gp.amount, 3000);
  assert.equal(gp.giftCardLast4, cardA.last4);

  // الإيراد يُسجل الآن: الالتزام ينقص بجزء البطاقة والصندوق يزيد بالنقد
  const saleJe = await journalOf('ORDER', orderId, 'SALE');
  assert.equal(sumOf(saleJe, '2200', 'debit'), 3000);
  assert.equal(sumOf(saleJe, '1000', 'debit'), 1600);
  assert.equal(sumOf(saleJe, '4000', 'credit') + sumOf(saleJe, '2100', 'credit'), 4600);

  // الرصيد ما يكفي: البيع كله يُرفض وما يُخصم شيء
  const tooMuchId = uuid();
  const tooMuch = await cashier.post('/orders', { id: tooMuchId, branchId: b0, lines: lines([cake(), 2]), payments: [{ method: 'GIFT_CARD', amount: 9200, giftCardCode: cardA.code }] });
  assert.equal(tooMuch.status, 409);
  assert.equal(tooMuch.body.error.code, 'GIFT_CARD_INSUFFICIENT');
  assert.equal(tooMuch.body.error.details.balance, 7000);
  assert.equal((await ctx.admin.query(`SELECT count(*)::int AS n FROM orders WHERE id=$1`, [tooMuchId])).rows[0].n, 0);
  assert.equal(await balanceOf(cardA.id), 7000);
  const two = await cashier.post('/orders', {
    id: uuid(),
    branchId: b0,
    lines: lines([coffee(), 2]),
    payments: [
      { method: 'GIFT_CARD', amount: 2300, giftCardCode: cardA.code },
      { method: 'GIFT_CARD', amount: 2300, giftCardCode: cardA.code },
    ],
  });
  assert.equal(two.status, 400);
  assert.equal(two.body.error.code, 'ONE_GIFT_CARD');
  const noCode = await cashier.post('/orders', { id: uuid(), branchId: b0, lines: lines([coffee(), 1]), payments: [{ method: 'GIFT_CARD', amount: 2300 }] });
  assert.equal(noCode.body.error.code, 'INVALID_GIFT_CODE');

  // المرتجعات
  const item = det.body.items[0];
  const refund = (method: string, id = uuid()) =>
    owner.post(`/orders/${orderId}/refunds`, { id, items: [{ orderItemId: item.id, quantity: 1 }], reason: 'العميل غيّر رأيه', method });
  const r1 = await refund('GIFT_CARD');
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.deepEqual(r1.body.refundedTo, [{ method: 'GIFT_CARD', amount: 2300 }]);
  assert.deepEqual(r1.body.giftCard, { last4: cardA.last4, balance: 9300, amount: 2300 });
  assert.equal(r1.body.gatewayRefundRequired, false);
  const r2 = await refund('GIFT_CARD');
  assert.equal(r2.status, 409, 'المتبقي من جزء البطاقة ٧ ريال فقط');
  assert.equal(r2.body.error.code, 'REFUND_EXCEEDS_METHOD');
  assert.equal(r2.body.error.details.available, 700);
  const cashBefore = await shiftCash(owner, ownerShiftB0);
  const r3id = uuid();
  const r3 = await refund('CASH', r3id);
  assert.equal(r3.status, 200, JSON.stringify(r3.body));
  assert.deepEqual(r3.body.refundedTo, [
    { method: 'CASH', amount: 1600 },
    { method: 'GIFT_CARD', amount: 700 },
  ]);
  assert.equal(r3.body.paymentStatus, 'REFUNDED');
  assert.equal(await balanceOf(cardA.id), 10_000, 'كل ما دُفع بالبطاقة رجع لها');
  assert.equal(cashBefore - (await shiftCash(owner, ownerShiftB0)), 1600, 'الدرج يدفع الجزء النقدي فقط');
  const refundJe = await journalOf('REFUND', r3id, 'REFUND');
  assert.equal(sumOf(refundJe, '1000', 'credit'), 1600);
  assert.equal(sumOf(refundJe, '2200', 'credit'), 700);
  const after = await ctx.admin.query(`SELECT amount, gift_card_amount FROM order_refunds WHERE order_id=$1 ORDER BY created_at`, [orderId]);
  assert.deepEqual(after.rows.map((x) => [x.amount, x.gift_card_amount]), [
    [2300, 2300],
    [2300, 700],
  ]);

  const card = await owner.get(`/gift-cards/${cardA.id}`);
  assert.equal(card.status, 200, JSON.stringify(card.body));
  assert.deepEqual(
    card.body.transactions.map((t: { kind: string; amount: number; balanceAfter: number }) => [t.kind, t.amount, t.balanceAfter]),
    [
      ['ISSUE', 10_000, 10_000],
      ['REDEEM', -3000, 7000],
      ['REFUND', 2300, 9300],
      ['REFUND', 700, 10_000],
    ],
  );
});

test('سيناريو ١٤: آخر رصيد من جهازين في اللحظة نفسها — واحد ينجح والثاني يُرفض، والرصيد ما ينزل تحت الصفر', async () => {
  await openShift(owner, b1, 0);
  const card = await issue(owner, { amount: 4600 });
  const saleIn = (branchId: string) => ({ id: uuid(), branchId, lines: lines([coffee(), 2]), payments: [{ method: 'GIFT_CARD', amount: 4600, giftCardCode: card.code }] });
  const a = saleIn(b0); // جهاز الكاشير في الفرع الأول
  const b = saleIn(b1); // جهاز المالك في الفرع الثاني

  // حاجز: نمسك صف البطاقة لحظة حتى يصل الطلبان لنفس النقطة، ثم نفلته
  const lock = await ctx.admin.connect();
  let results: { status: number; body: any }[];
  let together = false;
  try {
    await lock.query('BEGIN');
    await lock.query(`SELECT id FROM gift_cards WHERE id=$1 FOR UPDATE`, [card.id]);
    const pa = cashier.post('/orders', a);
    const pb = owner.post('/orders', b);
    together = await waitForLockWaiters(2);
    await lock.query('COMMIT');
    results = await Promise.all([pa, pb]);
  } finally {
    await lock.query('ROLLBACK').catch(() => undefined);
    lock.release();
  }
  assert.ok(together, 'الطلبان كانا ينتظران على نفس البطاقة في نفس اللحظة');
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409], JSON.stringify(results.map((r) => r.body)));
  const loser = results.find((r) => r.status === 409)!;
  assert.equal(loser.body.error.code, 'GIFT_CARD_INSUFFICIENT');
  assert.equal(loser.body.error.details.balance, 0);
  assert.equal(await balanceOf(card.id), 0);
  const redeems = await ctx.admin.query(`SELECT amount, balance_after FROM gift_card_transactions WHERE gift_card_id=$1 AND kind='REDEEM'`, [card.id]);
  assert.equal(redeems.rowCount, 1, 'خصم واحد فقط');
  assert.deepEqual({ ...redeems.rows[0] }, { amount: -4600, balance_after: 0 });
  const saved = await ctx.admin.query(`SELECT count(*)::int AS n FROM orders WHERE id = ANY($1::uuid[])`, [[a.id, b.id]]);
  assert.equal(saved.rows[0].n, 1, 'الطلب المرفوض ما انحفظ');

  // سباق أوسع بدون حاجز: ست محاولات من جهازين على بطاقة فيها قيمة طلب واحد
  const card2 = await issue(owner, { amount: 2300 });
  const attempts = await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      (i % 2 ? owner : cashier).post('/orders', {
        id: uuid(),
        branchId: i % 2 ? b1 : b0,
        lines: lines([coffee(), 1]),
        payments: [{ method: 'GIFT_CARD', amount: 2300, giftCardCode: card2.code }],
      }),
    ),
  );
  assert.equal(attempts.filter((r) => r.status === 200).length, 1, JSON.stringify(attempts.map((r) => r.status)));
  assert.ok(attempts.filter((r) => r.status !== 200).every((r) => r.status === 409 && r.body.error.code === 'GIFT_CARD_INSUFFICIENT'));
  assert.equal(await balanceOf(card2.id), 0);

  // نفس الطلب يُرسل مرتين بالتوازي (ضغطتين أو إعادة محاولة): خصم واحد
  const card3 = await issue(owner, { amount: 2300 });
  const same = { id: uuid(), branchId: b0, lines: lines([coffee(), 1]), payments: [{ method: 'GIFT_CARD', amount: 2300, giftCardCode: card3.code }] };
  const [x, y] = await Promise.all([cashier.post('/orders', same), cashier.post('/orders', same)]);
  assert.equal(x.status, 200, JSON.stringify(x.body));
  assert.equal(y.status, 200, JSON.stringify(y.body));
  assert.equal([x.body.replayed, y.body.replayed].filter(Boolean).length, 1);
  assert.equal(await balanceOf(card3.id), 0);

  // القاعدة نفسها ترفض الرصيد السالب أو الأكبر من قيمة البطاقة
  await assert.rejects(ctx.admin.query(`UPDATE gift_cards SET balance = -1 WHERE id=$1`, [card.id]), /check constraint/);
  await assert.rejects(ctx.admin.query(`UPDATE gift_cards SET balance = initial_amount + 1 WHERE id=$1`, [card.id]), /check constraint/);

  // بدون اتصال: الدفع بالبطاقة مرفوض لأن الرصيد ما يتحقق منه، والرمز ما يُحفظ في سجل المرفوضات
  const opId = uuid();
  const sync = await cashier.post('/pos/sync', {
    ops: [
      {
        opId,
        kind: 'order.create',
        payload: {
          id: opId,
          branchId: b0,
          shiftId: cashierShift,
          lines: lines([coffee(), 1]),
          payments: [{ method: 'GIFT_CARD', amount: 2300, giftCardCode: cardA.code }],
          clientCreatedAt: new Date(Date.now() - 60_000).toISOString(),
        },
      },
    ],
  });
  assert.equal(sync.status, 200, JSON.stringify(sync.body));
  assert.equal(sync.body.results[0].status, 'REJECTED');
  assert.equal(sync.body.results[0].error.code, 'GIFT_CARD_ONLINE_ONLY');
  const stored = await ctx.admin.query(`SELECT status, result::text AS t FROM sync_operations WHERE op_id=$1`, [opId]);
  assert.equal(stored.rows[0].status, 'REJECTED');
  assert.equal(stored.rows[0].t.includes(plain(cardA.code)), false);
  assert.equal(stored.rows[0].t.includes(cardA.code), false);
  assert.ok(stored.rows[0].t.includes(`••••${cardA.last4}`), stored.rows[0].t);
  assert.equal(await balanceOf(cardA.id), 10_000);
});

test('المتجر الإلكتروني: البطاقة تغطي جزءًا والباقي دفع إلكتروني، أو تغطي الطلب كاملًا', async () => {
  const store = new Client(ctx.base);
  const base = { branchId: b0, fulfillment: 'TAKEAWAY', customer: { name: 'عميل البطاقة', phone: localPhone(newPhone()) } };
  const card = await issue(owner, { amount: 5000 });

  const orderId = uuid();
  const r = await store.post(`/store/${slug}/orders`, { ...base, id: orderId, lines: lines([coffee(), 1], [cake(), 1]), paymentMethod: 'ONLINE_GATEWAY', giftCard: { code: card.code, amount: 5000 } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.total, 6900);
  assert.equal(r.body.amountDue, 1900);
  assert.equal(r.body.status, 'PENDING');
  assert.deepEqual(r.body.giftCard, { last4: card.last4, balance: 0, amount: 5000 });
  const pays = await ctx.admin.query(`SELECT method, amount, status FROM order_payments WHERE order_id=$1 ORDER BY method`, [orderId]);
  assert.deepEqual(pays.rows.map((x) => [x.method, x.amount, x.status]), [
    ['GIFT_CARD', 5000, 'PAID'],
    ['ONLINE_GATEWAY', 1900, 'PENDING'],
  ]);

  // التاجر يبحث بجوال العميل كما يكتبه (05… أو بأرقام عربية أو بمفتاح الدولة أو جزء منه)؛ المحفوظ ‎+9665…
  const local = base.customer.phone;
  for (const q of [local, local.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]!), `+966${local.slice(1)}`, local.slice(-7)]) {
    const found = await owner.get(`/orders?search=${encodeURIComponent(q)}`);
    assert.equal(found.status, 200, JSON.stringify(found.body));
    assert.deepEqual(found.body.items.map((o: { id: string }) => o.id), [orderId], q);
  }
  const literal = await owner.get(`/orders?search=${encodeURIComponent('%')}`);
  assert.equal(literal.body.total, 0, 'LIKE wildcards in the search are literal');

  // محجوز حتى يكتمل الدفع، والدفاتر متطابقة أثناء الحجز
  const held = await owner.post('/gift-cards/lookup', { code: card.code });
  assert.equal(held.body.balance, 0);
  assert.equal(held.body.held, 5000);
  const mid = await owner.get('/gift-cards');
  assert.equal(mid.status, 200, JSON.stringify(mid.body));
  assert.equal(mid.body.summary.matches, true, JSON.stringify(mid.body.summary));
  assert.equal(mid.body.summary.held, 5000);
  const cancelHeld = await owner.post(`/gift-cards/${card.id}/cancel`, { reason: 'إلغاء أثناء الحجز', refundMethod: 'CARD_TERMINAL' });
  assert.equal(cancelHeld.status, 409);
  assert.equal(cancelHeld.body.error.code, 'GIFT_CARD_HAS_HOLDS');

  const w = await sendPaymentEvent(ctx.base, refOf(r.body.paymentRedirectUrl), 'PAID', 1900);
  assert.equal(w.status, 200, JSON.stringify(w.body));
  assert.equal(w.body.result, 'PAID_APPLIED');
  const o = await owner.get(`/orders/${orderId}`);
  assert.equal(o.body.paymentStatus, 'PAID');
  assert.equal(o.body.status, 'CONFIRMED');
  assert.equal((await ctx.admin.query(`SELECT count(*)::int AS n FROM invoices WHERE order_id=$1`, [orderId])).rows[0].n, 1);
  assert.equal(sumOf(await journalOf('ORDER', orderId, 'SALE'), '2200', 'debit'), 5000, 'جزء البطاقة يتحول إيرادًا عند اكتمال الدفع');
  // سياسة العمولة الافتراضية للدفع المختلط: بدون عمولة (يغيرها المؤسس من لوحة التحكم)
  assert.equal((await ctx.admin.query(`SELECT count(*)::int AS n FROM merchant_commissions WHERE order_id=$1`, [orderId])).rows[0].n, 0);
  assert.equal((await owner.post('/gift-cards/lookup', { code: card.code })).body.held, 0);

  // البطاقة تغطي الطلب كاملًا: يتأكد فورًا بدون بوابة دفع
  const card2 = await issue(owner, { amount: 2300, payment: { method: 'BANK_TRANSFER', reference: 'TRX-7781' } });
  const mismatch = await store.post(`/store/${slug}/orders`, { ...base, id: uuid(), lines: lines([coffee(), 1]), paymentMethod: 'GIFT_CARD', giftCard: { code: card2.code, amount: 2000 } });
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.body.error.code, 'GIFT_CARD_AMOUNT');
  const coversAll = await store.post(`/store/${slug}/orders`, { ...base, id: uuid(), lines: lines([coffee(), 1]), paymentMethod: 'ONLINE_GATEWAY', giftCard: { code: card2.code, amount: 2300 } });
  assert.equal(coversAll.body.error.code, 'GIFT_CARD_AMOUNT');
  const fullId = uuid();
  const full = await store.post(`/store/${slug}/orders`, { ...base, id: fullId, lines: lines([coffee(), 1]), paymentMethod: 'GIFT_CARD', giftCard: { code: card2.code, amount: 2300 } });
  assert.equal(full.status, 200, JSON.stringify(full.body));
  assert.equal(full.body.status, 'CONFIRMED');
  assert.equal(full.body.amountDue, 0);
  assert.equal(full.body.paymentRedirectUrl, null);
  const fo = await owner.get(`/orders/${fullId}`);
  assert.equal(fo.body.paymentStatus, 'PAID');
  assert.equal((await ctx.admin.query(`SELECT count(*)::int AS n FROM invoices WHERE order_id=$1`, [fullId])).rows[0].n, 1);
  assert.equal((await ctx.admin.query(`SELECT count(*)::int AS n FROM merchant_commissions WHERE order_id=$1`, [fullId])).rows[0].n, 0, 'ما فيه دفع إلكتروني: بدون عمولة');
  assert.equal(await balanceOf(card2.id), 0);
  const emptyId = uuid();
  const empty = await store.post(`/store/${slug}/orders`, { ...base, id: emptyId, lines: lines([coffee(), 1]), paymentMethod: 'GIFT_CARD', giftCard: { code: card2.code, amount: 2300 } });
  assert.equal(empty.status, 409);
  assert.equal(empty.body.error.code, 'GIFT_CARD_INSUFFICIENT');
  assert.equal((await ctx.admin.query(`SELECT count(*)::int AS n FROM orders WHERE id=$1`, [emptyId])).rows[0].n, 0);
});

test('طلب إلكتروني ما اكتمل دفعه: الحجز يرجع للبطاقة عند انتهاء المهلة أو الإلغاء، والاستلام يحصّل الباقي فقط', async () => {
  const store = new Client(ctx.base);
  const base = { branchId: b0, fulfillment: 'TAKEAWAY', customer: { name: 'عميل المتجر', phone: localPhone(newPhone()) } };
  const lifecycle = ctx.app.get(LifecycleService);

  // ١) دفع إلكتروني ما اكتمل خلال المهلة
  const card = await issue(owner, { amount: 3000 });
  const abandonedId = uuid();
  const ab = await store.post(`/store/${slug}/orders`, { ...base, id: abandonedId, lines: lines([coffee(), 1]), paymentMethod: 'ONLINE_GATEWAY', giftCard: { code: card.code, amount: 1000 } });
  assert.equal(ab.status, 200, JSON.stringify(ab.body));
  assert.equal(ab.body.amountDue, 1300);
  assert.equal(await balanceOf(card.id), 2000);
  await ctx.admin.query(`UPDATE orders SET created_at = now() - interval '31 minutes' WHERE id=$1`, [abandonedId]);
  const run = await lifecycle.run();
  assert.ok(run.abandonedOrdersCancelled >= 1, JSON.stringify(run));
  const ao = await ctx.admin.query(`SELECT status, payment_status FROM orders WHERE id=$1`, [abandonedId]);
  assert.deepEqual({ ...ao.rows[0] }, { status: 'CANCELLED', payment_status: 'UNPAID' });
  assert.equal(await balanceOf(card.id), 3000, 'المبلغ المحجوز رجع للبطاقة');
  const movements = await ctx.admin.query(`SELECT kind, amount, balance_after FROM gift_card_transactions WHERE gift_card_id=$1 ORDER BY created_at`, [card.id]);
  assert.deepEqual(movements.rows.map((x) => [x.kind, x.amount, x.balance_after]), [
    ['ISSUE', 3000, 3000],
    ['REDEEM', -1000, 2000],
    ['RELEASE', 1000, 3000],
  ]);
  const ap = await ctx.admin.query(`SELECT method, status FROM order_payments WHERE order_id=$1 ORDER BY method`, [abandonedId]);
  assert.deepEqual(ap.rows.map((x) => [x.method, x.status]), [
    ['GIFT_CARD', 'REFUNDED'],
    ['ONLINE_GATEWAY', 'CANCELLED'],
  ]);
  // دفع متأخر بعد الإلغاء ما يعيد الخصم من البطاقة، والعامل الخلفي ما يكرر الإرجاع
  const late = await sendPaymentEvent(ctx.base, refOf(ab.body.paymentRedirectUrl), 'PAID', 1300);
  assert.equal(late.status, 200, JSON.stringify(late.body));
  assert.match(String(late.body.result), /^REVIEW_REQUIRED/);
  await lifecycle.run();
  assert.equal(await balanceOf(card.id), 3000);

  // ٢) دفع عند الاستلام مع جزء بالبطاقة: الكاشير يحصّل الباقي فقط
  const card2 = await issue(owner, { amount: 2000 });
  const pickupId = uuid();
  const pk = await store.post(`/store/${slug}/orders`, { ...base, id: pickupId, lines: lines([coffee(), 1], [cake(), 1]), paymentMethod: 'PAY_AT_PICKUP', giftCard: { code: card2.code, amount: 2000 } });
  assert.equal(pk.status, 200, JSON.stringify(pk.body));
  assert.equal(pk.body.status, 'CONFIRMED');
  assert.equal(pk.body.amountDue, 4900);
  const drawerBefore = await shiftCash(cashier, cashierShift);
  const col = await cashier.post(`/orders/${pickupId}/collect`, { method: 'CASH', tendered: 5000 });
  assert.equal(col.status, 200, JSON.stringify(col.body));
  assert.equal(col.body.amount, 4900);
  assert.equal(col.body.change, 100);
  assert.equal((await owner.get(`/orders/${pickupId}`)).body.paymentStatus, 'PAID');
  assert.equal((await shiftCash(cashier, cashierShift)) - drawerBefore, 4900, 'الدرج يستلم الباقي فقط');
  assert.equal((await ctx.admin.query(`SELECT count(*)::int AS n FROM merchant_commissions WHERE order_id=$1`, [pickupId])).rows[0].n, 0);

  // ٣) الموظف يلغي طلب استلام مدفوع جزئيًا بالبطاقة قبل التحصيل
  const card3 = await issue(owner, { amount: 3000 });
  const cancelId = uuid();
  const cr = await store.post(`/store/${slug}/orders`, { ...base, id: cancelId, lines: lines([coffee(), 1]), paymentMethod: 'PAY_AT_PICKUP', giftCard: { code: card3.code, amount: 1000 } });
  assert.equal(cr.status, 200, JSON.stringify(cr.body));
  assert.equal(await balanceOf(card3.id), 2000);
  const cx = await owner.post(`/orders/${cancelId}/cancel`, { reason: 'العميل ما حضر' });
  assert.equal(cx.status, 200, JSON.stringify(cx.body));
  assert.equal(await balanceOf(card3.id), 3000);
  const co = await owner.get(`/orders/${cancelId}`);
  assert.equal(co.body.status, 'CANCELLED');
  assert.equal(co.body.paymentStatus, 'UNPAID');

  const summary = (await owner.get('/gift-cards')).body.summary;
  assert.equal(summary.held, 0);
  assert.equal(summary.matches, true, JSON.stringify(summary));
});

test('إلغاء البطاقة يرد المتبقي للمشتري بقيد عكسي، والإهداء مصروف تسويقي يُعكس عند الإلغاء', async () => {
  const noMethod = await owner.post(`/gift-cards/${cardA.id}/cancel`, { reason: 'طلب المشتري' });
  assert.equal(noMethod.status, 400);
  assert.equal(noMethod.body.error.code, 'REFUND_METHOD_REQUIRED');
  assert.equal((await owner.post(`/gift-cards/${cardA.id}/cancel`, { reason: 'طلب المشتري', refundMethod: 'CASH' })).body.error.code, 'BRANCH_REQUIRED');
  const drawerBefore = await shiftCash(owner, ownerShiftB0);
  const c = await owner.post(`/gift-cards/${cardA.id}/cancel`, { reason: 'طلب المشتري', refundMethod: 'CASH', branchId: b0 });
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal(c.body.status, 'CANCELLED');
  assert.equal(c.body.balance, 0);
  assert.equal(c.body.refunded, 10_000);
  assert.equal(c.body.refundMethod, 'CASH');
  const cancelTx = await ctx.admin.query(`SELECT id, amount, shift_id FROM gift_card_transactions WHERE gift_card_id=$1 AND kind='CANCEL'`, [cardA.id]);
  assert.equal(cancelTx.rows[0].amount, -10_000);
  assert.equal(cancelTx.rows[0].shift_id, ownerShiftB0);
  assert.deepEqual(await journalOf('GIFT_CARD', cancelTx.rows[0].id, 'GIFT_CARD_CANCEL'), [
    { code: '1000', debit: 0, credit: 10_000 },
    { code: '2200', debit: 10_000, credit: 0 },
  ]);
  const sh = await owner.get(`/pos/shifts/${ownerShiftB0}`);
  assert.equal(drawerBefore - sh.body.expectedCash, 10_000);
  assert.equal(sh.body.giftCardCashRefunds, 10_000);

  // البطاقة الملغاة ما تنفع لا في الكاشير ولا في المتجر، وما تنلغى مرتين
  const use = await cashier.post('/orders', { id: uuid(), branchId: b0, lines: lines([coffee(), 1]), payments: [{ method: 'GIFT_CARD', amount: 2300, giftCardCode: cardA.code }] });
  assert.equal(use.status, 409);
  assert.equal(use.body.error.code, 'GIFT_CARD_INACTIVE');
  const anon = new Client(ctx.base);
  assert.equal((await anon.post(`/store/${slug}/gift-cards/check`, { code: cardA.code })).body.error.code, 'GIFT_CARD_INACTIVE');
  assert.equal((await owner.post(`/gift-cards/${cardA.id}/cancel`, { reason: 'مرة ثانية', refundMethod: 'CASH', branchId: b0 })).status, 409);
  const pv = await anon.post('/gift/view', { code: cardA.code });
  assert.equal(pv.body.status, 'CANCELLED');
  assert.equal(pv.body.balance, 0);

  // الإهداء: مصروف تسويق مقابل الالتزام، والدرج ما يتأثر
  const drawer = await shiftCash(owner, ownerShiftB0);
  const comp = await issue(owner, { amount: 5000, design: 'NATIONAL_DAY', payment: { method: 'COMPLIMENTARY' } });
  assert.equal(comp.source, 'COMPLIMENTARY');
  const compTx = await ctx.admin.query(`SELECT id FROM gift_card_transactions WHERE gift_card_id=$1 AND kind='ISSUE'`, [comp.id]);
  assert.deepEqual(await journalOf('GIFT_CARD', compTx.rows[0].id, 'GIFT_CARD_ISSUE'), [
    { code: '2200', debit: 0, credit: 5000 },
    { code: '6700', debit: 5000, credit: 0 },
  ]);
  const cc = await owner.post(`/gift-cards/${comp.id}/cancel`, { reason: 'انتهت الحملة' });
  assert.equal(cc.status, 200, JSON.stringify(cc.body));
  assert.equal(cc.body.refundMethod, 'COMPLIMENTARY');
  const ccTx = await ctx.admin.query(`SELECT id FROM gift_card_transactions WHERE gift_card_id=$1 AND kind='CANCEL'`, [comp.id]);
  assert.deepEqual(await journalOf('GIFT_CARD', ccTx.rows[0].id, 'GIFT_CARD_CANCEL'), [
    { code: '2200', debit: 5000, credit: 0 },
    { code: '6700', debit: 0, credit: 5000 },
  ]);
  assert.equal(await shiftCash(owner, ownerShiftB0), drawer);
});

test('استبدال الرمز يوقف القديم فورًا والرصيد باقٍ، والإرسال المجدول يصل في موعده ويُلغى مع البطاقة', async () => {
  const lifecycle = ctx.app.get(LifecycleService);
  const sendAt = new Date(Date.now() + 2 * 3600_000).toISOString();
  const outbox = async (cardId: string) =>
    (await ctx.admin.query(`SELECT status, payload, send_after, contains_secret, recipient, template FROM notification_outbox WHERE dedupe_key=$1`, [`giftcard-send:${cardId}`])).rows[0];
  const devBox = async () => ((await (await fetch(`${ctx.base}/dev/outbox`)).json()) as { messages: { recipient: string; template: string; text: { ar: string } }[] }).messages;

  const phoneK = newPhone();
  const k = await issue(owner, { amount: 3000, recipientPhone: localPhone(phoneK), recipientName: 'ريم', senderName: 'خالد', message: 'مبروك التخرج', design: 'GRADUATION', sendAt });
  let m = await outbox(k.id);
  assert.equal(m.status, 'SCHEDULED');
  assert.equal(m.template, 'GIFT_CARD');
  assert.equal(m.recipient, phoneK);
  assert.equal(m.contains_secret, true);
  assert.equal(m.payload.link, k.link);
  assert.equal(new Date(m.send_after).toISOString(), sendAt);

  const rep = await owner.post(`/gift-cards/${k.id}/replace-code`);
  assert.equal(rep.status, 200, JSON.stringify(rep.body));
  assert.notEqual(rep.body.code, k.code);
  assert.equal(rep.body.balance, 3000);
  assert.equal(rep.body.last4, plain(rep.body.code).slice(-4));
  assert.ok(rep.body.codeReplacedAt);
  assert.equal((await owner.post('/gift-cards/lookup', { code: k.code })).status, 404, 'الرمز القديم توقف');
  assert.equal((await owner.post('/gift-cards/lookup', { code: rep.body.code })).body.balance, 3000);
  m = await outbox(k.id);
  assert.equal(m.payload.link, rep.body.link, 'الرسالة المجدولة تحمل الرابط الجديد');
  const audit = await ctx.admin.query(`SELECT before, after FROM audit_logs WHERE entity_id=$1 AND action='giftcard.code_replaced'`, [k.id]);
  assert.deepEqual(audit.rows[0].before, { last4: k.last4 });
  assert.equal(JSON.stringify(audit.rows[0]).includes(plain(rep.body.code)), false);

  const kc = await owner.post(`/gift-cards/${k.id}/cancel`, { reason: 'ألغاها المشتري', refundMethod: 'CARD_TERMINAL', reference: 'TERM-RF-1' });
  assert.equal(kc.status, 200, JSON.stringify(kc.body));
  assert.equal((await outbox(k.id)).status, 'CANCELLED', 'الرسالة المجدولة أُلغيت مع البطاقة');
  assert.equal((await outbox(k.id)).payload.link, undefined, 'الرابط (فيه الرمز) انمسح من الرسالة الملغاة');
  assert.equal((await owner.post(`/gift-cards/${k.id}/replace-code`)).status, 409);

  const phoneJ = newPhone();
  const j = await issue(owner, { amount: 5000, recipientPhone: phoneJ, senderName: 'خالد', message: 'كل عام وأنت بخير', design: 'BIRTHDAY', sendAt });
  await lifecycle.run();
  assert.equal((await outbox(j.id)).status, 'SCHEDULED', 'ما تُرسل قبل موعدها');
  assert.equal((await devBox()).some((x) => x.recipient === phoneJ), false);
  const res = await lifecycle.run(new Date(Date.now() + 3 * 3600_000));
  assert.ok(res.scheduledMessages >= 1, JSON.stringify(res));
  assert.equal((await outbox(j.id)).status, 'DEV_CAPTURED');
  assert.equal((await outbox(k.id)).status, 'CANCELLED');
  const msg = (await devBox()).find((x) => x.recipient === phoneJ && x.template === 'GIFT_CARD');
  assert.ok(msg, 'رسالة البطاقة وصلت صندوق الإرسال في موعدها');
  assert.match(msg.text.ar, /خالد أهداك بطاقة هدية من مقهى الهدايا/);
  assert.ok(msg.text.ar.includes(j.link));
});

test('مدير الفرع يشوف بطاقات فرعه فقط، والبطاقة تنفع في كل الفروع، والعزل بين المنشآت على مستوى القاعدة', async () => {
  const list = await manager1.get('/gift-cards');
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.ok(list.body.items.some((c: { id: string }) => c.id === cardB1.id));
  assert.ok(list.body.items.every((c: { branchId: string }) => c.branchId === b1));
  assert.equal(list.body.summary, null, 'ملخص المطابقة لمن يشوف كل الفروع');
  assert.equal((await manager1.get(`/gift-cards/${cardA.id}`)).status, 404);
  assert.equal((await manager1.post(`/gift-cards/${cardB1.id}/cancel`, { reason: 'محاولة إلغاء', refundMethod: 'CARD_TERMINAL' })).status, 403);
  assert.equal((await manager1.post('/gift-cards', { id: uuid(), branchId: b0, amount: 5000, design: 'CLASSIC', payment: { method: 'CARD_TERMINAL' } })).status, 403);
  const mine = await issue(manager1, { branchId: b1, amount: 4000 });
  // بطاقة صادرة من الفرع الثاني تُستخدم في الفرع الأول
  const use = await cashier.post('/orders', { id: uuid(), branchId: b0, lines: lines([coffee(), 1]), payments: [{ method: 'GIFT_CARD', amount: 2300, giftCardCode: mine.code }] });
  assert.equal(use.status, 200, JSON.stringify(use.body));
  assert.equal(use.body.giftCard.balance, 1700);

  const foreign = await other.merchant.get('/gift-cards');
  assert.equal(foreign.status, 200, JSON.stringify(foreign.body));
  assert.equal(foreign.body.total, 0);

  // على مستوى القاعدة: صلاحية التطبيق تحت منشأة ثانية ما تشوف شيء، والسجل إلحاقي فقط
  const appDb = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL_APP });
  await appDb.connect();
  try {
    const as = async (tenantId: string) => {
      await appDb.query('BEGIN');
      await appDb.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
    };
    await as(other.tenantId);
    assert.equal((await appDb.query(`SELECT count(*)::int AS n FROM gift_cards`)).rows[0].n, 0);
    assert.equal((await appDb.query(`SELECT count(*)::int AS n FROM gift_card_transactions`)).rows[0].n, 0);
    assert.equal((await appDb.query(`UPDATE gift_cards SET balance = 0 WHERE id=$1`, [mine.id])).rowCount, 0);
    await appDb.query('ROLLBACK');
    await as(shop.tenantId);
    await assert.rejects(appDb.query(`UPDATE gift_card_transactions SET amount = 0 WHERE gift_card_id=$1`, [mine.id]), /permission denied/);
    await appDb.query('ROLLBACK');
    await as(shop.tenantId);
    await assert.rejects(appDb.query(`DELETE FROM gift_card_transactions WHERE gift_card_id=$1`, [mine.id]), /permission denied/);
    await appDb.query('ROLLBACK');
    await as(shop.tenantId);
    await assert.rejects(appDb.query(`DELETE FROM gift_cards WHERE id=$1`, [mine.id]), /permission denied/);
    await appDb.query('ROLLBACK');
  } finally {
    await appDb.end();
  }
  // وحتى مالك الجداول: المشغل يمنع تعديل الحركات وحذفها (مثل القيود وحركات المخزون)
  const ownerDb = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL_OWNER });
  await ownerDb.connect();
  try {
    for (const sql of [`UPDATE gift_card_transactions SET amount = 0 WHERE gift_card_id=$1`, `DELETE FROM gift_card_transactions WHERE gift_card_id=$1`]) {
      await ownerDb.query('BEGIN');
      await ownerDb.query(`SELECT set_config('app.tenant_id', $1, true)`, [shop.tenantId]);
      await assert.rejects(ownerDb.query(sql, [mine.id]), /APPEND_ONLY/, sql);
      await ownerDb.query('ROLLBACK');
    }
  } finally {
    await ownerDb.end();
  }
});

test('المطابقة: رصيد حساب الالتزام = مجموع أرصدة البطاقات + المحجوز، وميزان المراجعة متوازن', async () => {
  const list = await owner.get('/gift-cards');
  assert.equal(list.status, 200, JSON.stringify(list.body));
  const s = list.body.summary;
  assert.equal(s.matches, true, JSON.stringify(s));
  const outstanding = await ctx.admin.query(`SELECT coalesce(sum(balance),0)::bigint AS v FROM gift_cards WHERE tenant_id=$1`, [shop.tenantId]);
  assert.equal(s.outstanding, outstanding.rows[0].v);
  const ledger = await ctx.admin.query(
    `SELECT coalesce(sum(l.credit - l.debit),0)::bigint AS v FROM journal_lines l JOIN accounts a ON a.id=l.account_id WHERE l.tenant_id=$1 AND a.code='2200'`,
    [shop.tenantId],
  );
  assert.equal(s.ledger, ledger.rows[0].v);
  assert.equal(s.ledger, s.outstanding + s.held);
  assert.ok(s.outstanding > 0);
  const today = riyadhDate(new Date());
  const tb = await owner.get(`/accounting/trial-balance?from=${today}&to=${today}`);
  assert.equal(tb.status, 200, JSON.stringify(tb.body));
  assert.equal(tb.body.balanced, true);

  const cancelled = await owner.get('/gift-cards?status=CANCELLED');
  assert.ok(cancelled.body.items.length >= 3);
  assert.ok(cancelled.body.items.every((c: { status: string }) => c.status === 'CANCELLED'));
  const search = await owner.get(`/gift-cards?search=${encodeURIComponent('نورة')}`);
  assert.deepEqual(
    search.body.items.map((c: { id: string }) => c.id),
    [cardA.id],
  );
});

test('محاولات تخمين الرموز محدودة', async () => {
  resetRateLimits();
  const anon = new Client(ctx.base);
  let limited = false;
  for (let i = 0; i < 20 && !limited; i++) {
    const r = await anon.post(`/store/${slug}/gift-cards/check`, { code: randomCode() });
    if (r.status === 429) limited = true;
    else assert.equal(r.status, 404, JSON.stringify(r.body));
  }
  assert.ok(limited, 'فحص الرموز في المتجر يتوقف بعد عدد محدود من المحاولات');
  resetRateLimits();
});
