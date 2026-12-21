import { crc32 } from 'node:zlib';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { apiLogin, CSRF, requireEnv } from './helpers';

/**
 * الموردون والمشتريات والمصروفات (القسمان ٤١ و٤٢) من الواجهة، بحساب مالك المقهى التجريبي:
 * مورد جديد وسعر صنف ← أمر شراء ← اعتماد صاحب المنشأة ← إرسال ← استلام جزئي يحدّث المخزون والمستحقات ←
 * فاتورة المورد ← دفعة كاملة والدفاتر مطابقة.
 * ثم المصروفات: ميزانية ← مصروف بصورة فاتورته ← تنبيه التكرار والتأكيد ← عهدة للكاشير يصرف منها ←
 * اعتماد صاحب المنشأة ← تسوية العهدة ← التقرير.
 * كل الأسماء فريدة لكل تشغيل، فالاختبار يتكرر على نفس القاعدة بدون تعارض.
 */
const owner = () => ({ id: requireEnv('E2E_OWNER_IDENTIFIER'), pw: requireEnv('E2E_OWNER_PASSWORD') });
const run = () => Date.now().toString().slice(-6);
/** ‎PNG ١×١ لصورة الفاتورة */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
/** نفس الصورة مرفقة بمصروف سابق تُعتبر تكرارًا، فكل تشغيل يضيف للصورة سطر نص (tEXt) برقمه قبل نهايتها */
function receiptPng(tag: string): Buffer {
  // النوع ثم البيانات (مفتاح\0قيمة)، والطول للبيانات فقط، والبصمة على النوع والبيانات
  const body = Buffer.concat([Buffer.from('tEXt', 'latin1'), Buffer.from(`run\0${tag}`, 'latin1')]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length - 4);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([PNG.subarray(0, PNG.length - 12), len, body, crc, PNG.subarray(PNG.length - 12)]);
}

async function getJson<T>(request: APIRequestContext, path: string): Promise<T> {
  const r = await request.get(`/api${path}`, { headers: CSRF });
  expect(r.ok(), `${path}: ${await r.text()}`).toBeTruthy();
  return (await r.json()) as T;
}

test('purchasing (UI): supplier → PO → approve → send → partial receipt → invoice → payment', async ({ page }) => {
  test.setTimeout(180_000);
  const { id, pw } = owner();
  const active = await apiLogin(page.request, id, pw);
  expect(active.permissions).toEqual(expect.arrayContaining(['purchasing.manage', 'purchasing.approve', 'purchasing.receive', 'purchasing.pay']));
  const items = await getJson<{ id: string; nameAr: string; onHand: number }[]>(page.request, '/catalog/inventory');
  const item = items.find((i) => i.nameAr === 'حليب كامل الدسم') ?? items[0]!;

  // ── مورد جديد من الواجهة، وسعر صنف عنده ──
  const name = `e2e مورد ${run()}`;
  await page.goto('/app/purchasing/suppliers');
  await page.getByTestId('sup-new').click();
  await page.getByTestId('sup-name').fill(name);
  await page.getByTestId('sup-terms').fill('15');
  await page.getByTestId('sup-save').click();
  await expect(page).toHaveURL(/\/app\/purchasing\/suppliers\/[0-9a-f-]{36}$/);
  const supplierId = page.url().split('/').pop()!;
  await expect(page.getByRole('heading', { name })).toBeVisible();

  await page.getByTestId('si-add').click();
  await page.getByTestId('si-item').selectOption(item.id);
  await page.getByTestId('si-pack').fill('كرتون');
  await page.getByTestId('si-size').fill('12000');
  await page.getByTestId('si-price').fill('60');
  await page.getByTestId('si-save').click();
  await expect(page.getByTestId('si-row').filter({ hasText: item.nameAr })).toContainText('60.00');

  // ── أمر شراء منه: السعر من قائمة المورد ──
  await page.getByTestId('sup-order').click();
  await expect(page).toHaveURL(/\/app\/purchasing\/new\?supplierId=/);
  await expect(page.getByTestId('po-supplier')).toHaveValue(supplierId);
  // النموذج يبدأ بسطر واحد فاضي
  await expect(page.getByTestId('po-line')).toHaveCount(1);
  const line = page.getByTestId('po-line').first();
  await line.getByTestId('po-line-item').selectOption(item.id);
  await expect(line.getByTestId('po-line-price')).toHaveValue('60');
  await line.getByTestId('po-line-qty').fill('3');
  await page.getByTestId('po-save').click();
  await expect(page).toHaveURL(/\/app\/purchasing\/orders\/[0-9a-f-]{36}$/);
  const poId = page.url().split('/').pop()!;
  const status = page.getByTestId('po-status');
  await expect(status).toHaveAttribute('data-status', 'DRAFT');

  // صاحب المنشأة: الرفع للاعتماد يعتمده مباشرة، ثم الإرسال (تسند ما يراسل المورد بنفسه)
  await page.getByTestId('po-submit').click();
  await expect(status).toHaveAttribute('data-status', 'APPROVED');
  await page.getByTestId('po-send').click();
  await page.getByTestId('send-via').selectOption('PHONE');
  await page.getByTestId('send-confirm').click();
  await expect(status).toHaveAttribute('data-status', 'SENT');
  await expect(page.getByTestId('po-event')).toHaveCount(3);

  // ── استلام جزئي: ٢ من ٣ ──
  await page.getByTestId('po-receive').click();
  await page.getByTestId('receive-qty').first().fill('2');
  await page.getByTestId('receive-rating').selectOption('4');
  await page.getByTestId('receive-submit').click();
  await expect(status).toHaveAttribute('data-status', 'PARTIALLY_RECEIVED');
  await expect(page.getByTestId('receipt-card')).toHaveCount(1);

  const po = await getJson<{ receipts: { id: string; total: number; lines: { baseQuantity: number }[] }[] }>(page.request, `/purchase-orders/${poId}`);
  const receipt = po.receipts[0]!;
  expect(receipt.lines[0]!.baseQuantity).toBe(24000);
  // المخزون زاد بالكمية المستلمة فعليًا (كرتونين × ١٢٠٠٠)
  const after = await getJson<{ id: string; onHand: number }[]>(page.request, '/catalog/inventory');
  expect(after.find((i) => i.id === item.id)!.onHand).toBe(item.onHand + 24000);
  const sar = (h: number) => (h / 100).toFixed(2);

  // المستحق للمورد = قيمة الاستلام
  await page.goto(`/app/purchasing/suppliers/${supplierId}`);
  await expect(page.getByTestId('sup-balance')).toContainText(sar(receipt.total));
  await expect(page.getByTestId('statement-row')).toHaveCount(1);

  // ── فاتورة المورد على الاستلام ──
  const invoiceNo = `E2E-${run()}`;
  await page.goto('/app/purchasing/payables');
  await page.getByTestId('inv-new').click();
  await page.getByTestId('inv-supplier').selectOption(supplierId);
  await page.getByTestId('inv-receipt').first().check();
  await page.getByTestId('inv-no').fill(invoiceNo);
  await page.getByTestId('inv-save').click();
  await expect(page.getByTestId('invoice-row').filter({ hasText: invoiceNo })).toBeVisible();

  // ── دفعة كاملة من البنك ──
  await page.getByTestId('pay-new').click();
  await page.getByTestId('pay-supplier').selectOption(supplierId);
  await page.getByTestId('pay-amount').fill(sar(receipt.total));
  await page.getByTestId('pay-from').selectOption('BANK');
  await page.getByTestId('pay-save').click();
  await expect(page.getByTestId('payment-row').filter({ hasText: name })).toBeVisible();
  await expect(page.getByTestId('payables-reconciled')).toBeVisible();

  await page.goto(`/app/purchasing/suppliers/${supplierId}`);
  await expect(page.getByTestId('sup-balance')).toContainText('0.00');
  await expect(page.getByTestId('statement-row')).toHaveCount(2);
});

test('expenses (UI): budget → receipt photo → duplicate warning → cashier spends from an advance → approval → settle → report', async ({ page, browser, baseURL }) => {
  test.setTimeout(240_000);
  const { id, pw } = owner();
  await apiLogin(page.request, id, pw);
  const dash = await getJson<{ tenant: { vatRegistered: boolean } }>(page.request, '/dashboard');

  // الكاشير التجريبي: بدون صلاحيات المصروفات، فرعه الأول
  const cashier = await browser.newContext({ baseURL });
  const cashierActive = await apiLogin(cashier.request, requireEnv('E2E_POS_IDENTIFIER'), requireEnv('E2E_POS_PASSWORD'));
  expect(cashierActive.permissions.some((p) => p.startsWith('expenses.'))).toBe(false);
  const cashierMe = await getJson<{ user: { id: string } }>(cashier.request, '/auth/me');
  const branchId = cashierActive.branchIds?.[0] ?? (await getJson<{ branches: { id: string }[] }>(page.request, '/dashboard')).branches[0]!.id;
  const tag = run();

  // ── ميزانية صيانة شهرية للفرع ──
  await page.goto('/app/expenses/budgets');
  await page.getByTestId('budget-new').click();
  await page.getByTestId('budget-branch').selectOption(branchId);
  await page.getByTestId('budget-category').selectOption('MAINTENANCE');
  await page.getByTestId('budget-amount').fill('100');
  await page.getByTestId('budget-save').click();
  await expect(page.getByTestId('budget-row').filter({ hasText: 'صيانة' }).first()).toBeVisible();

  // ── مصروف صيانة بصورة فاتورته: صاحب المنشأة يُعتمد مباشرة ──
  const payee = `فني صيانة e2e ${tag}`;
  const record = async (withFile: boolean) => {
    await page.getByTestId('ex-new').click();
    await page.getByTestId('ex-branch').selectOption(branchId);
    await page.getByTestId('ex-category').selectOption('MAINTENANCE');
    await page.getByTestId('ex-desc').fill(`صيانة مكيف ${tag}`);
    await page.getByTestId('ex-amount').fill('230');
    if (dash.tenant.vatRegistered) {
      await page.getByTestId('ex-vat-calc').click();
      await expect(page.getByTestId('ex-vat')).toHaveValue('30');
    }
    await page.getByTestId('ex-method').selectOption('CASH');
    await page.getByTestId('ex-payee').fill(payee);
    if (withFile) {
      await page.getByTestId('ex-file').setInputFiles({ name: `فاتورة-${tag}.png`, mimeType: 'image/png', buffer: receiptPng(tag) });
      await expect(page.getByTestId('ex-file-name')).toContainText(`فاتورة-${tag}.png`);
    }
    await page.getByTestId('ex-save').click();
  };
  await page.goto('/app/expenses');
  await record(true);
  await expect(page.getByTestId('ex-saved')).toContainText('اعتُمد');

  // نفس المبلغ والجهة: تنبيه تكرار، والتسجيل بعد التأكيد فقط
  await record(false);
  await expect(page.getByTestId('ex-confirm-duplicate')).toBeVisible();
  await page.getByTestId('ex-confirm-duplicate').click();
  await expect(page.getByTestId('ex-saved')).toContainText('اعتُمد');
  const mine = page.getByTestId('ex-row').filter({ hasText: `صيانة مكيف ${tag}` });
  await expect(mine).toHaveCount(2);
  await expect(mine.filter({ hasText: 'أُكد إنه مو مكرر' })).toHaveCount(1);

  // صورة الفاتورة تنفتح من تفاصيل المصروف
  await mine.last().click();
  const fileLink = page.getByTestId('ex-file-link');
  await expect(fileLink).toBeVisible();
  const file = await page.request.get(new URL((await fileLink.getAttribute('href'))!, baseURL).toString(), { headers: CSRF });
  expect(file.status()).toBe(200);
  expect(file.headers()['content-type']).toBe('image/png');
  await page.keyboard.press('Escape');

  // الميزانية تجاوزت (٢٠٠ ريال صيانة بدون الضريبة مقابل ١٠٠)
  await page.goto('/app/expenses/budgets');
  await expect(page.getByTestId('budget-row').filter({ hasText: 'صيانة' }).first()).toContainText('تجاوز الميزانية');

  // ── عهدة للكاشير ──
  const purpose = `مشتريات يومية e2e ${tag}`;
  await page.goto('/app/expenses/advances');
  await page.getByTestId('adv-new').click();
  await page.getByTestId('adv-branch').selectOption(branchId);
  await page.getByTestId('adv-holder').selectOption(cashierMe.user.id);
  await page.getByTestId('adv-amount').fill('300');
  await page.getByTestId('adv-purpose').fill(purpose);
  await page.getByTestId('adv-save').click();
  await expect(page.getByTestId('adv-row').filter({ hasText: purpose })).toBeVisible();
  const advances = await getJson<{ id: string; purpose: string }[]>(page.request, '/expenses/advances');
  const advanceId = advances.find((a) => a.purpose === purpose)!.id;

  // ── الكاشير: تظهر له المصروفات لأنه صاحب عهدة، ويصرف منها ──
  const cp = await cashier.newPage();
  await cp.goto('/app');
  await expect(cp.getByRole('link', { name: 'المصروفات', exact: true })).toBeVisible();
  await cp.goto('/app/expenses');
  await cp.getByTestId('ex-new').click();
  await expect(cp.getByTestId('ex-method')).toHaveValue('PETTY_CASH');
  await cp.getByTestId('ex-advance').selectOption(advanceId);
  await cp.getByTestId('ex-category').selectOption('RAW_MATERIALS');
  await cp.getByTestId('ex-desc').fill(`ثلج وليمون ${tag}`);
  await cp.getByTestId('ex-amount').fill('45');
  // جهة فريدة لكل تشغيل: نفس المبلغ والفئة بدون جهة خلال ٣ أيام يُعتبر تكرارًا لتشغيل سابق
  await cp.getByTestId('ex-payee').fill(`بقالة الحي e2e ${tag}`);
  await cp.getByTestId('ex-save').click();
  await expect(cp.getByTestId('ex-saved')).toContainText('ينتظر الاعتماد');
  // الكاشير يشوف مصروفاته هو فقط
  await expect(cp.getByTestId('ex-row').filter({ hasText: `صيانة مكيف ${tag}` })).toHaveCount(0);
  await cashier.close();

  // ── صاحب المنشأة يعتمد ──
  await page.goto('/app/expenses');
  await page.getByTestId('ex-show-pending').click();
  await page
    .getByTestId('ex-row')
    .filter({ hasText: `ثلج وليمون ${tag}` })
    .click();
  await page.getByTestId('ex-approve').click();
  await expect(page.getByRole('dialog').getByText('معتمد', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  // ── تسوية العهدة: يرجع ٢٥٥ ريال للصندوق ──
  await page.goto('/app/expenses/advances');
  await page.getByTestId('adv-row').filter({ hasText: purpose }).click();
  await expect(page.getByRole('dialog')).toContainText('255.00');
  await page.getByTestId('adv-settle-method').selectOption('CASH');
  await page.getByTestId('adv-settle').click();
  await expect(page.getByRole('dialog').getByText('مسوّاة', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  const settled = await getJson<{ status: string; spentAmount: number; settlementAmount: number }>(page.request, `/expenses/advances/${advanceId}`);
  expect(settled).toMatchObject({ status: 'SETTLED', spentAmount: 4500, settlementAmount: 25500 });

  // ── التقرير: الصيانة والمواد الخام ضمن مصروفات الشهر ──
  const report = await getJson<{ total: number; byCategory: { category: string; amount: number }[] }>(page.request, '/expenses/report');
  expect(report.byCategory.find((c) => c.category === 'MAINTENANCE')!.amount).toBeGreaterThanOrEqual(dash.tenant.vatRegistered ? 40000 : 46000);
  expect(report.byCategory.find((c) => c.category === 'RAW_MATERIALS')!.amount).toBeGreaterThanOrEqual(4500);
  await page.goto('/app/expenses/reports');
  await expect(page.getByTestId('report-category').filter({ hasText: 'الصيانة' })).toBeVisible();
  await expect(page.getByTestId('report-category').filter({ hasText: 'المواد الخام' })).toBeVisible();
  await expect(page.getByTestId('report-total')).toContainText(new Intl.NumberFormat('en-US', { minimumFractionDigits: 2 }).format(report.total / 100));
});
