import './env.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, Client, createStaff, login, newPhone, onboard, openShift, uuid, type Ctx, type Onboarded } from './helpers.js';
import { hashPassword } from '../common/crypto.js';
import { resetRateLimits } from '../common/rate-limit.js';
import { riyadhDate } from '../modules/accounting/ledger.js';
import { ExpensesService } from '../modules/expenses/expenses.service.js';

/**
 * الموردون والمشتريات والمصروفات (القسمان ٤١ و٤٢):
 * أمر شراء ← اعتماد بحدود الأدوار (لا أحد يعتمد طلبه) ← استلام جزئي ثم كامل مرة وحدة فقط حتى مع طلبين متزامنين
 * ← المخزون والتكلفة والذمم والمحاسبة في معاملة واحدة ← فاتورة المورد ← دفعات بدون تجاوز المستحق ← مرتجع.
 * والمصروفات: الاعتماد، اكتشاف التكرار، العهد، الميزانيات وتنبيهاتها، المتكررة، التقارير ونقطة التعادل.
 */

let ctx: Ctx;
let shop: Onboarded;
let other: Onboarded;
let owner: Client;
let gm: Client;
let manager: Client;
let accountant: Client;
let storekeeper: Client;
let cashier: Client;
let clerk: Client;
let cashierId: string;
let b0: string;
let b1: string;
let coffeeId: string;
let milkId: string;
let roasterId: string;
let roaster2Id: string;
let po1: string;
let receipt1: string;
let receipt2: string;

const today = () => riyadhDate();

before(async () => {
  ctx = await boot();
  const f = await createStaff(ctx.admin, 'FOUNDER');
  const founder = await login(ctx.base, f.email, f.password);
  shop = await onboard(ctx, founder, 'مقهى المشتريات', { branches: 2, cameras: 0, products: [['قهوة اليوم', 'مشروبات', '23', '5']] });
  other = await onboard(ctx, founder, 'منشأة ثانية', { branches: 1, cameras: 0, products: [['شاي', 'مشروبات', '8', '']] });
  owner = shop.merchant;
  [b0, b1] = shop.branchIds as [string, string];
  gm = (await addMember('GENERAL_MANAGER', null)).client;
  manager = (await addMember('BRANCH_MANAGER', [b0])).client;
  accountant = (await addMember('ACCOUNTANT', null)).client;
  storekeeper = (await addMember('INVENTORY_MANAGER', [b0])).client;
  const c = await addMember('CASHIER', [b0]);
  cashier = c.client;
  cashierId = c.userId;
  // دور مخصص يسجل مصروفات فقط (بدون عرض مصروفات غيره)
  clerk = (await addMember('CUSTOM', [b0], ['expenses.create'])).client;

  const item = async (nameAr: string, unit: string, costPerUnit: number) => {
    const r = await owner.post('/catalog/inventory', { nameAr, unit, costPerUnit, minLevel: 0 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.id as string;
  };
  coffeeId = await item('بن للمشتريات', 'g', 10);
  milkId = await item('حليب للمشتريات', 'ml', 0.6);
  // رصيد افتتاحي للبن: ١٠٠٠ جم بتكلفة ١٠ هللات
  const open = await owner.post('/catalog/inventory/adjustments', { id: uuid(), branchId: b0, itemId: coffeeId, kind: 'OPENING', quantity: 1000, unitCost: 10 });
  assert.equal(open.status, 200, JSON.stringify(open.body));
  resetRateLimits();
});

after(async () => {
  resetRateLimits();
  await ctx?.close();
});

async function addMember(role: string, branchIds: string[] | null, granted: string[] = []): Promise<{ client: Client; userId: string }> {
  const phone = newPhone();
  const password = `Member${uuid().slice(0, 8)}1`;
  const u = await ctx.admin.query(`INSERT INTO users (full_name, phone, password_hash, phone_verified_at) VALUES ($1,$2,$3,now()) RETURNING id`, [`عضو ${role}`, phone, await hashPassword(password)]);
  await ctx.admin.query(`INSERT INTO memberships (tenant_id, user_id, role, branch_ids, granted, status) VALUES ($1,$2,$3,$4,$5,'ACTIVE')`, [shop.tenantId, u.rows[0].id, role, branchIds, granted]);
  return { client: await login(ctx.base, phone, password), userId: u.rows[0].id };
}

async function journalOf(sourceType: string, sourceId: string, purpose: string): Promise<{ code: string; debit: number; credit: number }[]> {
  const r = await ctx.admin.query(
    `SELECT a.code, l.debit, l.credit FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id JOIN accounts a ON a.id=l.account_id
     WHERE e.tenant_id=$1 AND e.source_type=$2 AND e.source_id=$3 AND e.purpose=$4 ORDER BY a.code, l.debit DESC`,
    [shop.tenantId, sourceType, sourceId, purpose],
  );
  return r.rows.map((x) => ({ code: x.code, debit: x.debit, credit: x.credit }));
}

async function onHand(branchId: string, itemId: string): Promise<number> {
  const r = await ctx.admin.query(`SELECT coalesce(sum(sl.quantity),0)::float AS q FROM stock_levels sl JOIN warehouses w ON w.id=sl.warehouse_id WHERE w.branch_id=$1 AND sl.item_id=$2`, [
    branchId,
    itemId,
  ]);
  return r.rows[0].q;
}

async function itemCost(itemId: string): Promise<number> {
  return (await ctx.admin.query(`SELECT cost_per_unit FROM inventory_items WHERE id=$1`, [itemId])).rows[0].cost_per_unit;
}

async function settings(over: Record<string, unknown>) {
  const base = { expenseLimits: {}, purchaseLimits: {}, expenseAutoApproveMax: null, purchaseAutoApproveMax: null, budgetWarnBp: 8000 };
  const r = await owner.put('/expenses/settings', { ...base, ...over });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

async function newPo(by: Client, lines: { itemId: string; quantity: number; unitPrice?: number }[], opts: { branchId?: string; supplierId?: string } = {}) {
  const r = await by.post('/purchase-orders', { id: uuid(), branchId: opts.branchId ?? b0, supplierId: opts.supplierId ?? roasterId, lines });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}

// ─────────────── الموردون ───────────────

test('الموردون: تسجيل وتحقق من الرقم الضريبي والجوال، منع التكرار، الصلاحيات والعزل', async () => {
  const bad = await manager.post('/suppliers', { nameAr: 'مورد خطأ', vatNumber: '123' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'INVALID_VAT_NUMBER');
  const r = await manager.post('/suppliers', { nameAr: 'محمصة الاختبار', vatNumber: '399999999910003', phone: '0501234567', paymentTermsDays: 30 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  roasterId = r.body.id;
  assert.equal(r.body.phone, '+966501234567', 'الجوال يُحفظ بالصيغة الدولية');
  assert.equal(r.body.vatRegistered, true);
  const dup = await manager.post('/suppliers', { nameAr: 'محمصة الاختبار' });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error.code, 'SUPPLIER_EXISTS');
  const r2 = await owner.post('/suppliers', { nameAr: 'محمصة ثانية', paymentTermsDays: 0 });
  assert.equal(r2.status, 200, JSON.stringify(r2.body));
  roaster2Id = r2.body.id;

  assert.equal((await cashier.get('/suppliers')).status, 403, 'الكاشير ما يشوف الموردين');
  assert.equal((await accountant.get('/suppliers')).status, 200, 'المحاسب يشوفهم (يدفع لهم)');
  assert.equal((await accountant.post('/suppliers', { nameAr: 'مورد من المحاسب' })).status, 403, 'التعديل يحتاج إدارة المشتريات');
  assert.equal((await other.merchant.get(`/suppliers/${roasterId}`)).status, 404, 'منشأة ثانية ما تشوف موردينا');
});

test('أسعار الموردين: سجل تغير الأسعار ومقارنة العروض بسعر وحدة المخزون', async () => {
  const set = (supplierId: string, unitPrice: number, packSize = 1000) => owner.put(`/suppliers/${supplierId}/items`, { itemId: coffeeId, packLabel: 'كيس', packSize, unitPrice, preferred: supplierId === roasterId });
  assert.equal((await set(roasterId, 8600)).status, 200);
  assert.equal((await set(roasterId, 9000)).status, 200);
  assert.equal((await set(roaster2Id, 4600, 500)).status, 200);
  await owner.put(`/suppliers/${roasterId}/items`, { itemId: milkId, packLabel: 'كرتون ١٢ لتر', packSize: 12000, unitPrice: 6600 });
  const detail = await owner.get(`/suppliers/${roasterId}`);
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  const coffeeOffer = detail.body.items.find((i: any) => i.itemId === coffeeId);
  const history = await owner.get(`/suppliers/items/${coffeeOffer.id}/prices`);
  assert.deepEqual(
    history.body.history.map((h: any) => h.unitPrice),
    [9000, 8600],
    'كل تغيير سعر يُسجل (الأحدث أولًا)',
  );
  const cmp = await owner.get(`/suppliers/compare/${coffeeId}`);
  assert.equal(cmp.status, 200, JSON.stringify(cmp.body));
  // ٩٠٠٠ هللة لكل ١٠٠٠ جم = ٩ هللات/جم، و٤٦٠٠ لكل ٥٠٠ جم = ٩٫٢ هللة/جم
  assert.equal(cmp.body.offers[0].supplierId, roasterId, 'الأرخص لكل وحدة مخزون أولًا');
  assert.equal(cmp.body.offers[1].supplierId, roaster2Id);
  assert.ok(cmp.body.offers[1].aboveBestBp > 0);
});

// ─────────────── أوامر الشراء والاعتماد ───────────────

test('أمر الشراء: المجاميع والضريبة، منع التكرار، حدود الاعتماد ومنع اعتماد الطلب لنفسه', async () => {
  await settings({ purchaseLimits: { GENERAL_MANAGER: 50000 } });
  const id = uuid();
  const body = { id, branchId: b0, supplierId: roasterId, expectedDate: today(), lines: [{ itemId: coffeeId, quantity: 5 }, { itemId: milkId, quantity: 2 }] };
  const r = await manager.post('/purchase-orders', body);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  po1 = id;
  // ٥ × ٩٠ + ٢ × ٦٦ = ٥٨٢ ريال، والضريبة ١٥٪ = ٨٧٫٣٠
  assert.equal(r.body.subtotal, 58200);
  assert.equal(r.body.vat, 8730);
  assert.equal(r.body.total, 66930);
  assert.equal(r.body.status, 'DRAFT');
  const again = await manager.post('/purchase-orders', body);
  assert.equal(again.body.replayed, true, 'نفس رقم العملية يرجع نفس الأمر');
  assert.equal((await ctx.admin.query(`SELECT count(*)::int AS n FROM purchase_orders WHERE id=$1`, [id])).rows[0].n, 1);

  const sub = await manager.post(`/purchase-orders/${po1}/submit`);
  assert.equal(sub.body.status, 'PENDING_APPROVAL');
  assert.equal((await manager.put(`/purchase-orders/${po1}`, { lines: body.lines })).status, 409, 'ما يتعدل بعد الإرسال للاعتماد');
  assert.equal((await manager.post(`/purchase-orders/${po1}/approve`)).status, 403, 'مدير الفرع ما يعتمد');
  const overLimit = await gm.post(`/purchase-orders/${po1}/approve`);
  assert.equal(overLimit.status, 409);
  assert.equal(overLimit.body.error.code, 'APPROVAL_LIMIT');
  assert.equal(overLimit.body.error.details.limit, 50000);
  const ok = await owner.post(`/purchase-orders/${po1}/approve`);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.status, 'APPROVED');
  assert.equal(ok.body.approvalMode, 'APPROVER');

  const own = await newPo(gm, [{ itemId: coffeeId, quantity: 1 }]);
  await gm.post(`/purchase-orders/${own.id}/submit`);
  const self = await gm.post(`/purchase-orders/${own.id}/approve`);
  assert.equal(self.status, 409);
  assert.equal(self.body.error.code, 'SELF_APPROVAL');
  // الرفض يرجعه مسودة بملاحظة، ويتعدل ويُرسل من جديد
  const rej = await owner.post(`/purchase-orders/${own.id}/reject`, { note: 'الكمية قليلة' });
  assert.equal(rej.body.status, 'DRAFT');
  assert.equal(rej.body.rejectionNote, 'الكمية قليلة');
  const edited = await gm.put(`/purchase-orders/${own.id}`, { lines: [{ itemId: coffeeId, quantity: 3 }] });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(edited.body.total, 31050);
  const cancel = await gm.post(`/purchase-orders/${own.id}/cancel`, { reason: 'تغير الطلب' });
  assert.equal(cancel.body.status, 'CANCELLED');
  // الإرسال للمورد يدوي ويُسجَّل كيف تم
  const sent = await owner.post(`/purchase-orders/${po1}/send`, { via: 'PRINT' });
  assert.equal(sent.body.status, 'SENT');
  assert.ok(sent.body.timeline.some((t: any) => t.action === 'purchase_order.sent'), 'سجل الأحداث يظهر في الأمر');
});

test('الاعتماد التلقائي: صاحب المنشأة، والمبلغ تحت الحد المحدد', async () => {
  const mine = await newPo(owner, [{ itemId: milkId, quantity: 1 }]);
  const s1 = await owner.post(`/purchase-orders/${mine.id}/submit`);
  assert.equal(s1.body.status, 'APPROVED');
  assert.equal(s1.body.approvalMode, 'OWNER_SELF');
  await settings({ purchaseAutoApproveMax: 10000 });
  const small = await newPo(manager, [{ itemId: milkId, quantity: 1 }]);
  const s2 = await manager.post(`/purchase-orders/${small.id}/submit`);
  assert.equal(s2.body.status, 'APPROVED');
  assert.equal(s2.body.approvalMode, 'AUTO_LIMIT');
  await owner.post(`/purchase-orders/${mine.id}/cancel`, { reason: 'تجربة فقط' });
  await manager.post(`/purchase-orders/${small.id}/cancel`, { reason: 'تجربة فقط' });
  await settings({});
});

// ─────────────── الاستلام ───────────────

test('الاستلام الجزئي: المخزون ومتوسط التكلفة والقيد والذمم في معاملة واحدة، وإعادة الطلب ما تكرر', async () => {
  const detail = await storekeeper.get(`/purchase-orders/${po1}`);
  assert.equal(detail.status, 200, 'أمين المخزن يشوف الأمر اللي يستلمه');
  const coffeeLine = detail.body.lines.find((l: any) => l.itemId === coffeeId).id;
  const milkLine = detail.body.lines.find((l: any) => l.itemId === milkId).id;
  assert.equal((await cashier.post(`/purchase-orders/${po1}/receipts`, { id: uuid(), lines: [{ poLineId: coffeeLine, quantity: 1 }] })).status, 403);
  const missingReason = await storekeeper.post(`/purchase-orders/${po1}/receipts`, { id: uuid(), lines: [{ poLineId: milkLine, quantity: 1, rejectedQuantity: 1 }] });
  assert.equal(missingReason.status, 400);
  assert.equal(missingReason.body.error.code, 'REJECT_REASON_REQUIRED');

  receipt1 = uuid();
  const body = {
    id: receipt1,
    deliveryRef: 'DN-100',
    qualityRating: 4,
    lines: [
      { poLineId: coffeeLine, quantity: 2 },
      { poLineId: milkLine, quantity: 1, rejectedQuantity: 1, rejectReason: 'DAMAGED' },
    ],
  };
  const r = await storekeeper.post(`/purchase-orders/${po1}/receipts`, body);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.poStatus, 'PARTIALLY_RECEIVED');
  // ٢ × ٩٠ + ١ × ٦٦ = ٢٤٦ ريال + ضريبة ٣٦٫٩٠
  assert.equal(r.body.subtotal, 24600);
  assert.equal(r.body.vat, 3690);
  assert.equal(r.body.total, 28290);
  assert.equal(r.body.onTime, true);
  assert.equal(await onHand(b0, coffeeId), 3000, '١٠٠٠ افتتاحي + ٢٠٠٠ مستلم');
  assert.equal(await onHand(b0, milkId), 12000, 'المرفوض ما يدخل المخزون');
  // (١٠٠٠ × ١٠ + ٢٠٠٠ × ٩) ÷ ٣٠٠٠
  assert.ok(Math.abs((await itemCost(coffeeId)) - 9.333333) < 1e-6, `weighted cost ${await itemCost(coffeeId)}`);
  assert.deepEqual(await journalOf('PURCHASE_RECEIPT', receipt1, 'RECEIPT'), [
    { code: '1200', debit: 24600, credit: 0 },
    { code: '1300', debit: 3690, credit: 0 },
    { code: '2000', debit: 0, credit: 28290 },
  ]);
  const replay = await storekeeper.post(`/purchase-orders/${po1}/receipts`, body);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.replayed, true);
  assert.equal(await onHand(b0, coffeeId), 3000, 'إعادة نفس الطلب ما تضيف مخزونًا');
  const moves = await ctx.admin.query(`SELECT count(*)::int AS n FROM stock_movements WHERE source_type='PURCHASE_RECEIPT' AND source_id=$1`, [receipt1]);
  assert.equal(moves.rows[0].n, 2);
});

test('الاستلام المتزامن: طلبان لنفس المتبقي في نفس اللحظة، واحد ينجح والثاني يُرفض', async () => {
  const detail = await owner.get(`/purchase-orders/${po1}`);
  const coffeeLine = detail.body.lines.find((l: any) => l.itemId === coffeeId);
  assert.equal(coffeeLine.remainingQuantity, 3);
  const send = () => storekeeper.post(`/purchase-orders/${po1}/receipts`, { id: uuid(), lines: [{ poLineId: coffeeLine.id, quantity: 3 }] });
  const [a, b] = await Promise.all([send(), send()]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [200, 409], JSON.stringify([a.body, b.body]));
  const failed = a.status === 409 ? a : b;
  assert.equal(failed.body.error.code, 'OVER_RECEIPT');
  receipt2 = (a.status === 200 ? a : b).body.id;
  assert.equal(await onHand(b0, coffeeId), 6000, 'البن دخل مرة وحدة فقط');
  const milkLine = detail.body.lines.find((l: any) => l.itemId === milkId);
  const last = await storekeeper.post(`/purchase-orders/${po1}/receipts`, { id: uuid(), lines: [{ poLineId: milkLine.id, quantity: 1, unitPrice: 6900 }] });
  assert.equal(last.status, 200, JSON.stringify(last.body));
  assert.equal(last.body.poStatus, 'RECEIVED');
  const after = await storekeeper.post(`/purchase-orders/${po1}/receipts`, { id: uuid(), lines: [{ poLineId: milkLine.id, quantity: 1 }] });
  assert.equal(after.status, 409);
  assert.equal(after.body.error.code, 'PO_NOT_RECEIVABLE');
  // السعر الفعلي المختلف يحدّث سعر المورد ويُسجَّل في سجله
  const supplier = await owner.get(`/suppliers/${roasterId}`);
  const milkOffer = supplier.body.items.find((i: any) => i.itemId === milkId);
  assert.equal(milkOffer.unitPrice, 6900);
  const prices = await owner.get(`/suppliers/items/${milkOffer.id}/prices`);
  assert.equal(prices.body.history[0].source, 'RECEIPT');
  const over = await ctx.admin.query(`UPDATE purchase_order_lines SET received_quantity = quantity + 1 WHERE po_id=$1`, [po1]).catch((e: Error) => e);
  assert.ok(over instanceof Error, 'القاعدة نفسها تمنع استلام أكثر من المطلوب');
});

test('عزل الفروع: مدير فرع ما يشوف أو يستلم أوامر فرع ثاني', async () => {
  const other = await newPo(owner, [{ itemId: milkId, quantity: 1 }], { branchId: b1 });
  assert.equal((await manager.get(`/purchase-orders/${other.id}`)).status, 403);
  const list = await manager.get('/purchase-orders');
  assert.ok(!list.body.items.some((p: any) => p.id === other.id));
  await owner.post(`/purchase-orders/${other.id}/cancel`, { reason: 'تجربة فقط' });
});

// ─────────────── الفواتير والدفعات والمرتجعات ───────────────

test('فاتورة المورد: ربط الاستلامات، الاستحقاق، الفرق، ومنع تسجيل نفس الفاتورة مرتين', async () => {
  const pending = await accountant.get(`/purchase-receipts?supplierId=${roasterId}&uninvoiced=1`);
  assert.equal(pending.body.length, 3);
  // مرفق الفاتورة: يرفعه من يسجّل الفواتير، والنوع من محتوى الملف لا من اسمه
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'latin1');
  const upload = (who: Client, content: Buffer) => who.post('/payables/invoice-files', { fileName: 'فاتورة المحمصة.pdf', contentBase64: content.toString('base64') });
  assert.equal((await upload(manager, pdf)).status, 403, 'مدير الفرع ما يسجّل فواتير');
  const fake = await upload(accountant, Buffer.from('MZ fake program', 'latin1'));
  assert.equal(fake.status, 400);
  assert.equal(fake.body.error.code, 'UNSUPPORTED_FILE');
  const up = await upload(accountant, pdf);
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const inv = await accountant.post('/payables/invoices', {
    id: uuid(),
    supplierId: roasterId,
    invoiceNo: 'INV-١٢٣',
    invoiceDate: today(),
    supplierTotal: 28290 + 31050 + 1,
    receiptIds: [receipt1, receipt2],
    fileId: up.body.fileId,
  });
  assert.equal(inv.status, 200, JSON.stringify(inv.body));
  const file = await fetch(`${ctx.base}/payables/invoices/${inv.body.id}/file`, { headers: { cookie: owner.cookie!, 'x-requested-with': 'tasanad' } });
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'application/pdf');
  assert.equal(file.headers.get('cache-control'), 'private, no-store');
  assert.equal(Buffer.from(await file.arrayBuffer()).length, pdf.length);
  const leak = await fetch(`${ctx.base}/payables/invoices/${inv.body.id}/file`, { headers: { cookie: other.merchant.cookie!, 'x-requested-with': 'tasanad' } });
  assert.equal(leak.status, 404, 'منشأة ثانية ما توصل لمرفقاتنا');
  const receiptPhoto = await clerk.post('/expenses/receipt-files', { fileName: 'إيصال.pdf', contentBase64: Buffer.from('%PDF-1.4\n% expense\n%%EOF\n', 'latin1').toString('base64') });
  assert.equal(receiptPhoto.status, 200, JSON.stringify(receiptPhoto.body));
  const wrongPurpose = await accountant.put(`/payables/invoices/${inv.body.id}`, { fileId: receiptPhoto.body.fileId });
  assert.equal(wrongPurpose.status, 400, 'مرفق مصروف ما يُربط بفاتورة مورد');
  assert.equal(wrongPurpose.body.error.code, 'INVALID_ATTACHMENT');
  assert.equal(inv.body.invoiceNo, 'INV-123', 'الأرقام العربية تتوحد');
  assert.equal(inv.body.receiptsTotal, 28290 + 31050);
  assert.equal(inv.body.variance, 1, 'فرق مبلغ الفاتورة عن الاستلامات يظهر للمتابعة');
  assert.equal(inv.body.status, 'OPEN');
  const dup = await accountant.post('/payables/invoices', { id: uuid(), supplierId: roasterId, invoiceNo: ' inv-123 ', invoiceDate: today(), supplierTotal: 100, receiptIds: [receipt1] });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error.code, 'DUPLICATE_INVOICE');
  const relink = await accountant.post('/payables/invoices', { id: uuid(), supplierId: roasterId, invoiceNo: 'INV-999', invoiceDate: today(), supplierTotal: 100, receiptIds: [receipt1] });
  assert.equal(relink.status, 409);
  assert.equal(relink.body.error.code, 'RECEIPT_ALREADY_INVOICED');
  assert.equal((await manager.post('/payables/invoices', { id: uuid(), supplierId: roasterId, invoiceNo: 'X1', invoiceDate: today(), supplierTotal: 1, receiptIds: [receipt1] })).status, 403);
  const guard = await ctx.admin.query(`UPDATE purchase_receipts SET total = total + 1 WHERE id=$1`, [receipt1]).catch((e: Error) => e);
  assert.ok(guard instanceof Error && /APPEND_ONLY/.test(guard.message), 'الاستلام سجل ثابت');
});

test('الدفعات: من البنك ومن درج الوردية، بدون تجاوز المستحق حتى مع دفعتين متزامنتين', async () => {
  const before = await accountant.get(`/suppliers/${roasterId}`);
  const balance = before.body.balance as number;
  assert.equal(balance, 28290 + 31050 + 7935, 'المستحق = الاستلامات الثلاثة');
  const bank = await accountant.post('/payables/payments', { id: uuid(), supplierId: roasterId, amount: 20000, method: 'BANK_TRANSFER', branchId: b0, reference: 'TRF-1' });
  assert.equal(bank.status, 200, JSON.stringify(bank.body));
  assert.equal(bank.body.balanceAfter, balance - 20000);
  assert.deepEqual(await journalOf('SUPPLIER_PAYMENT', bank.body.id, 'PAYMENT'), [
    { code: '1030', debit: 0, credit: 20000 },
    { code: '2000', debit: 20000, credit: 0 },
  ]);
  const over = await accountant.post('/payables/payments', { id: uuid(), supplierId: roasterId, amount: balance, method: 'BANK_TRANSFER', branchId: b0 });
  assert.equal(over.status, 409);
  assert.equal(over.body.error.code, 'OVERPAYMENT');

  // من درج وردية مفتوحة: يخرج من النقد المتوقع بدون قيد ثانٍ
  const shift = await openShift(owner, b0, 15000);
  const tooMuch = await owner.post('/payables/payments', { id: uuid(), supplierId: roasterId, amount: 15001, method: 'CASH', shiftId: shift });
  assert.equal(tooMuch.status, 400);
  assert.equal(tooMuch.body.error.code, 'INSUFFICIENT_CASH');
  const cash = await owner.post('/payables/payments', { id: uuid(), supplierId: roasterId, amount: 10000, method: 'CASH', shiftId: shift });
  assert.equal(cash.status, 200, JSON.stringify(cash.body));
  assert.equal(cash.body.branchId, b0);
  const s = await owner.get(`/pos/shifts/${shift}`);
  assert.equal(s.body.expectedCash, 5000, 'الدرج نقص بمبلغ الدفعة');
  const cashJournals = await ctx.admin.query(`SELECT count(*)::int AS n FROM journal_entries WHERE tenant_id=$1 AND source_type='CASH_MOVEMENT'`, [shop.tenantId]);
  assert.equal(cashJournals.rows[0].n, 0, 'خروج النقد من الدرج ما يُقيد مرة ثانية');

  const rest = balance - 30000;
  const pay = () => accountant.post('/payables/payments', { id: uuid(), supplierId: roasterId, amount: rest, method: 'BANK_TRANSFER', branchId: b0 });
  const [a, b] = await Promise.all([pay(), pay()]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409], JSON.stringify([a.body, b.body]));
  const afterAll = await accountant.get(`/suppliers/${roasterId}`);
  assert.equal(afterAll.body.balance, 0, 'المستحق انسدد مرة وحدة فقط');
  const inv = await accountant.get('/payables/invoices?status=PAID');
  assert.equal(inv.body.items.length, 1, 'الفاتورة صارت مسددة بالتوزيع على الأقدم');
});

test('المرتجع للمورد: يخرج من المخزون بتكلفة الشراء وينقص المستحق، وما يتجاوز المستلم أو الموجود', async () => {
  const receipt = (await owner.get(`/purchase-orders/${po1}`)).body.receipts.find((r: any) => r.id === receipt1);
  const coffeeLine = receipt.lines.find((l: any) => l.itemId === coffeeId);
  const milkLine = receipt.lines.find((l: any) => l.itemId === milkId);
  const tooMany = await storekeeper.post(`/purchase-receipts/${receipt1}/returns`, { id: uuid(), reason: 'زيادة', lines: [{ receiptLineId: coffeeLine.id, quantity: 3 }] });
  assert.equal(tooMany.status, 409);
  assert.equal(tooMany.body.error.code, 'OVER_RETURN');
  const coffeeBefore = await onHand(b0, coffeeId);
  const id = uuid();
  const r = await storekeeper.post(`/purchase-receipts/${receipt1}/returns`, { id, reason: 'تحميص غير مطابق', lines: [{ receiptLineId: coffeeLine.id, quantity: 1 }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.total, 10350);
  assert.equal(await onHand(b0, coffeeId), coffeeBefore - 1000);
  assert.deepEqual(await journalOf('SUPPLIER_RETURN', id, 'RETURN'), [
    { code: '1200', debit: 0, credit: 9000 },
    { code: '1300', debit: 0, credit: 1350 },
    { code: '2000', debit: 10350, credit: 0 },
  ]);
  const s = await accountant.get(`/suppliers/${roasterId}`);
  assert.equal(s.body.balance, -10350, 'بعد السداد الكامل صار المورد مدينًا لنا بقيمة المرتجع');
  // الحليب: نستهلك أغلبه ثم نحاول إرجاع كرتون كامل
  const waste = await owner.post('/catalog/inventory/adjustments', { id: uuid(), branchId: b0, itemId: milkId, kind: 'WASTE', quantity: -20000, note: 'تلف' });
  assert.equal(waste.status, 200, JSON.stringify(waste.body));
  const noStock = await storekeeper.post(`/purchase-receipts/${receipt1}/returns`, { id: uuid(), reason: 'تالف', lines: [{ receiptLineId: milkLine.id, quantity: 1 }] });
  assert.equal(noStock.status, 409);
  assert.equal(noStock.body.error.code, 'INSUFFICIENT_STOCK');
});

// ─────────────── المصروفات ───────────────

test('المصروفات: الضريبة، الاعتماد بحدود الأدوار، منع اعتماد المصروف لنفسه، والقيد عند الاعتماد فقط', async () => {
  const badVat = await manager.post('/expenses', { id: uuid(), branchId: b0, category: 'ELECTRICITY', description: 'فاتورة', amount: 11500, vat: 2000, expenseDate: today(), paymentMethod: 'CASH' });
  assert.equal(badVat.status, 400);
  assert.equal(badVat.body.error.code, 'INVALID_VAT');
  assert.equal(badVat.body.error.details.max, 1500);
  const e = await manager.post('/expenses', { id: uuid(), branchId: b0, category: 'ELECTRICITY', description: 'فاتورة الكهرباء', amount: 23000, vat: 3000, expenseDate: today(), payee: 'الكهرباء', paymentMethod: 'CASH' });
  assert.equal(e.status, 200, JSON.stringify(e.body));
  assert.equal(e.body.status, 'PENDING_APPROVAL');
  assert.deepEqual(await journalOf('EXPENSE', e.body.id, 'EXPENSE'), [], 'ما فيه قيد قبل الاعتماد');
  assert.equal((await manager.post(`/expenses/${e.body.id}/approve`)).status, 403);
  await settings({ expenseLimits: { ACCOUNTANT: 10000 } });
  const limit = await accountant.post(`/expenses/${e.body.id}/approve`);
  assert.equal(limit.status, 409);
  assert.equal(limit.body.error.code, 'APPROVAL_LIMIT');
  await settings({});
  const ok = await accountant.post(`/expenses/${e.body.id}/approve`);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.status, 'APPROVED');
  assert.deepEqual(await journalOf('EXPENSE', e.body.id, 'EXPENSE'), [
    { code: '1000', debit: 0, credit: 23000 },
    { code: '1300', debit: 3000, credit: 0 },
    { code: '6300', debit: 20000, credit: 0 },
  ]);
  const guard = await ctx.admin.query(`UPDATE expenses SET amount = 1 WHERE id=$1`, [e.body.id]).catch((x: Error) => x);
  assert.ok(guard instanceof Error && /APPEND_ONLY/.test(guard.message), 'المصروف المعتمد ما يتعدل');

  const mine = await accountant.post('/expenses', { id: uuid(), branchId: b0, category: 'FEES', description: 'رسوم بلدية', amount: 5000, vat: 0, expenseDate: today(), paymentMethod: 'BANK' });
  const self = await accountant.post(`/expenses/${mine.body.id}/approve`);
  assert.equal(self.status, 409);
  assert.equal(self.body.error.code, 'SELF_APPROVAL');
  const rej = await owner.post(`/expenses/${mine.body.id}/reject`, { reason: 'مكرر مع فاتورة الشهر' });
  assert.equal(rej.body.status, 'REJECTED');
  const ownerExp = await owner.post('/expenses', { id: uuid(), branchId: b0, category: 'MARKETING', description: 'إعلان', amount: 15000, vat: 0, expenseDate: today(), paymentMethod: 'BANK' });
  assert.equal(ownerExp.body.status, 'APPROVED');
  assert.equal(ownerExp.body.approvalMode, 'OWNER_SELF');
  await settings({ expenseAutoApproveMax: 5000 });
  const small = await manager.post('/expenses', { id: uuid(), branchId: b0, category: 'OTHER', description: 'أدوات نظافة', amount: 4000, vat: 0, expenseDate: today(), paymentMethod: 'CASH' });
  assert.equal(small.body.approvalMode, 'AUTO_LIMIT');
  await settings({});
  assert.equal((await cashier.post('/expenses', { id: uuid(), branchId: b0, category: 'OTHER', description: 'شي', amount: 100, vat: 0, expenseDate: today(), paymentMethod: 'CASH' })).status, 403);
});

test('اكتشاف التكرار: نفس المبلغ والجهة خلال ٣ أيام أو نفس صورة الفاتورة، ويُسجل فقط بعد التأكيد', async () => {
  const base = { branchId: b0, category: 'MAINTENANCE', description: 'صيانة مكينة القهوة', amount: 30000, vat: 0, paymentMethod: 'CASH', payee: 'ورشة النخبة' };
  const first = await manager.post('/expenses', { ...base, id: uuid(), expenseDate: today() });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const second = await manager.post('/expenses', { ...base, id: uuid(), payee: 'ورشة  النخبة', expenseDate: today() });
  assert.equal(second.status, 409);
  assert.equal(second.body.error.code, 'POSSIBLE_DUPLICATE');
  assert.equal(second.body.error.details.duplicate.id, first.body.id);
  const confirmed = await manager.post('/expenses', { ...base, id: uuid(), expenseDate: today(), confirmDuplicate: true });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.body.duplicateOf, first.body.id, 'المؤكد يبقى معلّمًا للمراجعة');
  // صورة فاتورة مرفوعة (PNG صغير)
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
  const up = await clerk.post('/expenses/receipt-files', { fileName: 'فاتورة.png', contentBase64: png.toString('base64') });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const withFile = await clerk.post('/expenses', { id: uuid(), branchId: b0, category: 'OTHER', description: 'قرطاسية', amount: 2500, vat: 0, expenseDate: today(), paymentMethod: 'CASH', fileId: up.body.fileId });
  assert.equal(withFile.status, 200, JSON.stringify(withFile.body));
  const file = await fetch(`${ctx.base}/expenses/${withFile.body.id}/file`, { headers: { cookie: clerk.cookie!, 'x-requested-with': 'tasanad' } });
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await file.arrayBuffer()).length, png.length);
  const again = await clerk.post('/expenses/receipt-files', { fileName: 'نفسها.png', contentBase64: png.toString('base64') });
  assert.equal(again.body.duplicate, true);
  const reuse = await clerk.post('/expenses', { id: uuid(), branchId: b0, category: 'OTHER', description: 'قرطاسية ثانية', amount: 9900, vat: 0, expenseDate: today(), paymentMethod: 'CASH', fileId: again.body.fileId });
  assert.equal(reuse.status, 409);
  assert.equal(reuse.body.error.details.duplicate.reason, 'SAME_FILE');
  // من يسجل فقط يشوف مصروفاته هو
  const list = await clerk.get('/expenses');
  assert.ok(list.body.items.every((x: any) => x.id === withFile.body.id), JSON.stringify(list.body.items));
  assert.equal((await clerk.get(`/expenses/${first.body.id}`)).status, 404);
  assert.equal((await other.merchant.get(`/expenses/${first.body.id}`)).status, 404, 'عزل المنشآت');
  const cancel = await clerk.post(`/expenses/${withFile.body.id}/cancel`);
  assert.equal(cancel.body.status, 'CANCELLED');
});

test('العهد: صرف، مصروفات صاحبها، ما تُسوّى وعليها مصروف معلق، وتسوية مرة وحدة', async () => {
  const id = uuid();
  const holders = await accountant.get(`/expenses/advance-holders?branchId=${b0}`);
  assert.equal(holders.status, 200, JSON.stringify(holders.body));
  assert.ok(holders.body.some((h: any) => h.userId === cashierId), 'الكاشير يظهر ضمن من يستلم العهدة');
  assert.ok(holders.body.every((h: any) => Object.keys(h).sort().join() === 'fullName,role,userId'), 'الاسم والدور فقط');
  assert.equal((await cashier.get(`/expenses/advance-holders?branchId=${b0}`)).status, 403);
  // رفع صورة الفاتورة لمن يقدر يسجل مصروفًا فقط: الكاشير بدون عهدة مفتوحة يُرفض
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
  const upload = () => cashier.post('/expenses/receipt-files', { fileName: 'ثلج.png', contentBase64: png.toString('base64') });
  assert.equal((await upload()).status, 403, 'بدون عهدة ولا صلاحية تسجيل');
  const adv = await accountant.post('/expenses/advances', { id, branchId: b0, holderId: cashierId, amount: 50000, fundedFrom: 'CASH', purpose: 'مشتريات يومية صغيرة' });
  assert.equal(adv.status, 200, JSON.stringify(adv.body));
  assert.equal((await upload()).status, 200, 'صاحب العهدة يرفق فاتورة ما صرفه');
  assert.deepEqual(await journalOf('CASH_ADVANCE', id, 'ISSUE'), [
    { code: '1000', debit: 0, credit: 50000 },
    { code: '1400', debit: 50000, credit: 0 },
  ]);
  const e = await cashier.post('/expenses', { id: uuid(), branchId: b0, category: 'RAW_MATERIALS', description: 'ثلج وليمون', amount: 12000, vat: 0, expenseDate: today(), paymentMethod: 'PETTY_CASH', advanceId: id });
  assert.equal(e.status, 200, 'صاحب العهدة يسجل مصروفاتها');
  assert.equal(e.body.status, 'PENDING_APPROVAL');
  const early = await accountant.post(`/expenses/advances/${id}/settle`, { method: 'CASH' });
  assert.equal(early.status, 409);
  assert.equal(early.body.error.code, 'ADVANCE_HAS_PENDING');
  await accountant.post(`/expenses/${e.body.id}/approve`);
  assert.deepEqual(await journalOf('EXPENSE', e.body.id, 'EXPENSE'), [
    { code: '1400', debit: 0, credit: 12000 },
    { code: '5000', debit: 12000, credit: 0 },
  ]);
  const mine = await cashier.get(`/expenses/advances/${id}`);
  assert.equal(mine.body.remaining, 38000);
  const settled = await accountant.post(`/expenses/advances/${id}/settle`, { method: 'CASH' });
  assert.equal(settled.status, 200, JSON.stringify(settled.body));
  assert.equal(settled.body.settlementAmount, 38000);
  assert.deepEqual(await journalOf('CASH_ADVANCE', id, 'SETTLE'), [
    { code: '1000', debit: 38000, credit: 0 },
    { code: '1400', debit: 0, credit: 38000 },
  ]);
  assert.equal((await accountant.post(`/expenses/advances/${id}/settle`, { method: 'CASH' })).status, 409);
  assert.equal((await upload()).status, 403, 'بعد التسوية ما عنده عهدة مفتوحة');
  const late = await cashier.post('/expenses', { id: uuid(), branchId: b0, category: 'OTHER', description: 'بعد التسوية', amount: 100, vat: 0, expenseDate: today(), paymentMethod: 'PETTY_CASH', advanceId: id });
  assert.equal(late.status, 409);
  assert.equal(late.body.error.code, 'ADVANCE_SETTLED');
});

test('الميزانيات: تنبيه عند ٨٠٪ وعند التجاوز مرة وحدة لكل مستوى، وتظهر في صفحة الميزانيات', async () => {
  assert.equal((await owner.put('/expenses/budgets', { branchId: b1, category: null, monthlyAmount: 10000 })).status, 200);
  const spend = (amount: number, vat: number) => owner.post('/expenses', { id: uuid(), branchId: b1, category: 'MAINTENANCE', description: 'صيانة', amount, vat, expenseDate: today(), paymentMethod: 'CASH' });
  const alerts = async () =>
    (await ctx.admin.query(`SELECT payload->>'level' AS level FROM notification_outbox WHERE tenant_id=$1 AND template='BUDGET_ALERT' ORDER BY created_at`, [shop.tenantId])).rows.map((r) => r.level);
  await spend(9200, 1200); // صافي ٨٠ ريال = ٨٠٪
  assert.deepEqual(await alerts(), ['WARN']);
  await spend(4600, 600); // ١٢٠ ريال > ١٠٠
  assert.deepEqual(await alerts(), ['WARN', 'OVER']);
  await spend(1150, 150);
  assert.deepEqual(await alerts(), ['WARN', 'OVER'], 'ما يتكرر التنبيه لنفس المستوى في نفس الشهر');
  const owner0 = (await ctx.admin.query(`SELECT u.phone FROM tenants t JOIN users u ON u.id=t.owner_user_id WHERE t.id=$1`, [shop.tenantId])).rows[0].phone;
  const rec = (await ctx.admin.query(`SELECT recipient FROM notification_outbox WHERE tenant_id=$1 AND template='BUDGET_ALERT' LIMIT 1`, [shop.tenantId])).rows[0].recipient;
  assert.equal(rec, owner0, 'التنبيه لجوال صاحب المنشأة');
  const page = await accountant.get('/expenses/budgets');
  const row = page.body.items.find((b: any) => b.branchId === b1 && b.category === null);
  assert.equal(row.spent, 13000);
  assert.equal(row.level, 'OVER');
  assert.equal((await manager.put('/expenses/budgets', { branchId: b0, category: null, monthlyAmount: 1 })).status, 403);
});

test('المصروفات المتكررة: تتولد كل فترة مرة وحدة حتى لو اشتغل العامل مرتين بنفس اللحظة', async () => {
  const day = Number(today().slice(8, 10));
  const frequency = day <= 28 ? 'MONTHLY' : 'WEEKLY';
  const r = await owner.post('/expenses/recurring', { branchId: b0, category: 'RENT', description: 'إيجار المحل', amount: 500000, vat: 0, paymentMethod: 'BANK', frequency, nextDate: today() });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  // نرجّع تاريخ القالب ثلاث فترات للخلف كأن العامل كان متوقفًا
  const back = frequency === 'MONTHLY' ? `'3 months'` : `'21 days'`;
  await ctx.admin.query(`UPDATE recurring_expenses SET next_date = next_date - interval ${back} WHERE id=$1`, [r.body.id]);
  const svc = ctx.app.get(ExpensesService);
  const [a, b] = await Promise.all([svc.generateDue(), svc.generateDue()]);
  assert.equal(a + b, 4, `generated ${a}+${b}`);
  assert.equal(await svc.generateDue(), 0, 'التشغيل الثالث ما يولد شيئًا');
  const rows = await ctx.admin.query(`SELECT status, approval_mode FROM expenses WHERE recurring_id=$1`, [r.body.id]);
  assert.equal(rows.rows.length, 4);
  assert.ok(rows.rows.every((x) => x.status === 'APPROVED' && x.approval_mode === 'OWNER_SELF'), 'قالب صاحب المنشأة يُعتمد تلقائيًا');
  const tpl = (await owner.get('/expenses/recurring')).body.find((x: any) => x.id === r.body.id);
  assert.ok(tpl.nextDate > today());
});

test('المصروف الآجل يدخل مستحقات المورد، والتقارير ونقطة التعادل ومطابقة الدفاتر', async () => {
  const payable = await owner.post('/expenses', { id: uuid(), branchId: b0, category: 'MAINTENANCE', description: 'صيانة آجلة', amount: 11500, vat: 1500, expenseDate: today(), supplierId: roaster2Id, paymentMethod: 'PAYABLE' });
  assert.equal(payable.status, 200, JSON.stringify(payable.body));
  assert.equal(payable.body.dueDate, today(), 'مدة سداد المورد صفر');
  const s2 = await accountant.get(`/suppliers/${roaster2Id}`);
  assert.equal(s2.body.balance, 11500);

  const summary = await accountant.get('/payables/summary');
  assert.equal(summary.status, 200, JSON.stringify(summary.body));
  assert.equal(summary.body.reconciliation.difference, 0, JSON.stringify(summary.body.reconciliation));
  assert.equal(summary.body.reconciliation.ledgerBalance, summary.body.totals.balance, 'مجموع أرصدة الموردين = حساب الذمم الدائنة');

  // الطارئ: يتقدم طابور الاعتماد، ويُحسب في التقرير بعد اعتماده
  const urgent = await manager.post('/expenses', { id: uuid(), branchId: b0, category: 'MAINTENANCE', description: 'تسريب ماء', amount: 34500, vat: 4500, expenseDate: today(), payee: 'سباك الحي', paymentMethod: 'CASH', emergency: true });
  assert.equal(urgent.status, 200, JSON.stringify(urgent.body));
  assert.equal(urgent.body.status, 'PENDING_APPROVAL');
  const queue = await accountant.get('/expenses?status=PENDING_APPROVAL');
  assert.ok(queue.body.items.length > 1, 'فيه مصروفات معلقة غيره');
  assert.equal(queue.body.items[0].id, urgent.body.id, 'الطارئ أول الطابور حتى لو غيره أقدم');
  assert.equal((await accountant.post(`/expenses/${urgent.body.id}/approve`)).status, 200);

  const month = today().slice(0, 7);
  const report = await accountant.get(`/expenses/report?month=${month}`);
  assert.equal(report.status, 200, JSON.stringify(report.body));
  const electricity = report.body.byCategory.find((c: any) => c.category === 'ELECTRICITY');
  assert.equal(electricity.amount, 20000, 'التقرير بدون الضريبة القابلة للاسترداد');
  assert.equal(report.body.months.length, 6);
  assert.deepEqual(report.body.emergency, { count: 1, amount: 30000 }, 'الطارئ المعتمد بدون الضريبة القابلة للاسترداد');
  assert.equal((await manager.get(`/expenses/break-even`)).status, 403, 'نقطة التعادل تحتاج صلاحية الأرباح');
  const be = await owner.get(`/expenses/break-even?from=${month}-01&to=${today()}`);
  assert.equal(be.status, 200, JSON.stringify(be.body));
  const fixed = await ctx.admin.query(
    `SELECT coalesce(sum(l.debit - l.credit),0)::bigint AS v FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id JOIN accounts a ON a.id=l.account_id
     WHERE l.tenant_id=$1 AND a.code BETWEEN '6100' AND '6800' AND e.entry_date BETWEEN $2 AND $3`,
    [shop.tenantId, `${month}-01`, today()],
  );
  assert.equal(be.body.fixedCosts, fixed.rows[0].v);
  assert.ok(['NO_SALES', 'OK', 'NEGATIVE_MARGIN'].includes(be.body.status));

  const tb = await ctx.admin.query(`SELECT sum(debit)::bigint AS d, sum(credit)::bigint AS c FROM journal_lines WHERE tenant_id=$1`, [shop.tenantId]);
  assert.equal(tb.rows[0].d, tb.rows[0].c, 'ميزان المراجعة متوازن');
  const otherRows = await ctx.admin.query(`SELECT count(*)::int AS n FROM expenses WHERE tenant_id=$1`, [other.tenantId]);
  assert.equal(otherRows.rows[0].n, 0);
});
