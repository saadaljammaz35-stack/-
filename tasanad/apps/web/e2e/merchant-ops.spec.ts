import { expect, test } from '@playwright/test';
import { apiLogin, openPos, requireEnv, sell, simpleProduct } from './helpers';

/** يحتاج مالك منشأة فيها منتج بسيط ونشاط فيه شاشة مطبخ (مثل مالك مقهى سهم التجريبي محليًا). */
const owner = () => ({ id: requireEnv('E2E_OWNER_IDENTIFIER'), pw: requireEnv('E2E_OWNER_PASSWORD') });

test('scenario 13 (UI): card sale then full refund from the order page', async ({ page }) => {
  const { id, pw } = owner();
  const active = await apiLogin(page.request, id, pw);
  expect(active.permissions).toContain('pos.refund');
  const { productName } = await simpleProduct(page.request, active.branchIds);

  await openPos(page);
  await sell(page, productName, 'CARD_TERMINAL');
  await page.getByTestId('receipt-order-link').click();

  await expect(page.getByTestId('payment-status')).toHaveText('مدفوع');
  await page.getByTestId('refund-open').click();
  await page.getByTestId('refund-qty-1').fill('1');
  await page.getByTestId('refund-qty-1').press('Tab');
  await page.getByTestId('refund-reason').fill('العميل غيّر رأيه');
  await page.getByTestId('refund-confirm').click();

  await expect(page.getByTestId('payment-status')).toHaveText('مسترجع');
  await expect(page.getByText('تم تسجيل الاسترجاع وإصدار إشعار دائن.')).toBeVisible();
  await expect(page.getByTestId('refund-open')).toHaveCount(0);
});

test('devices: pair KDS + pickup screens, ticket flows from POS to ready', async ({ page, browser }) => {
  const { id, pw } = owner();
  const active = await apiLogin(page.request, id, pw);
  const { productName } = await simpleProduct(page.request, active.branchIds);

  async function pairScreen(kindLabel: string, name: string) {
    await page.goto('/app/devices');
    await page.getByTestId('new-pairing').click();
    await page.locator('#k').selectOption({ label: kindLabel });
    await page.getByTestId('device-name').fill(name);
    await page.getByTestId('create-pairing').click();
    const code = (await page.getByTestId('pairing-code').innerText()).trim();
    expect(code).toMatch(/^[A-Z0-9]{8}$/);
    await page.getByRole('button', { name: 'تم' }).click();

    // جهاز مستقل (سياق متصفح جديد بدون جلسة مستخدم)
    const ctx = await browser.newContext({ locale: 'ar-SA' });
    const screen = await ctx.newPage();
    await screen.goto('/device');
    await screen.getByTestId('pair-code').fill(code);
    await screen.getByTestId('pair-submit').click();
    return { ctx, screen };
  }

  const kds = await pairScreen('شاشة المطبخ', `مطبخ e2e ${Date.now()}`);
  await expect(kds.screen.getByTestId('kds')).toBeVisible();
  // البث الحي يمر عبر الوكيل (وإلا تعمل الشاشة بالتحديث الدوري فقط)
  await expect(kds.screen.getByText('تحديث فوري')).toBeVisible({ timeout: 10_000 });
  const pickup = await pairScreen('شاشة الاستلام', `استلام e2e ${Date.now()}`);
  await expect(pickup.screen.getByTestId('pickup')).toBeVisible();

  await openPos(page);
  await sell(page, productName, 'CASH');
  const seq = (await page.getByTestId('receipt').locator('p.num.text-4xl').innerText()).trim();
  // رقم الطلب اليومي يتكرر بين الأيام (وبعد منتصف الليل يبدأ من ١)، فالتذكرة تُطابق بمعرف الطلب
  const orderId = (await page.getByTestId('receipt-order-link').getAttribute('href'))!.split('/').pop()!;

  const ticket = kds.screen.locator(`[data-testid="kds-ticket"][data-order-id="${orderId}"]`);
  await expect(ticket).toContainText(`#${seq}`, { timeout: 20_000 });
  await expect(ticket).toBeVisible({ timeout: 20_000 });
  await ticket.getByTestId('kds-advance').click(); // ابدأ التحضير
  await expect(ticket.getByTestId('kds-advance')).toHaveText('جاهز');
  await ticket.getByTestId('kds-advance').click(); // جاهز

  await expect(pickup.screen.getByTestId('pickup-ready').getByText(seq, { exact: true })).toBeVisible({ timeout: 20_000 });

  await kds.ctx.close();
  await pickup.ctx.close();
});
