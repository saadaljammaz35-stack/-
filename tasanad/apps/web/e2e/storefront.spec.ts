import { expect, test, type APIRequestContext } from '@playwright/test';
import { apiLogin, CSRF, randomPhone, requireEnv } from './helpers';

/**
 * سيناريو 8: طلب أونلاين مدفوع إلكترونيًا ← عمولة تسنّد 1 ر.س.
 * سيناريو 9: طلب «الدفع عند الاستلام» ← عمولة صفر.
 * العميل يطلب من المتجر بدون حساب، والمالك يقرأ العمولة من تقاريره.
 */
function riyadhToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

async function commissions(request: APIRequestContext) {
  const d = riyadhToday();
  const r = await request.get(`/api/reports/overview?from=${d}&to=${d}`, { headers: CSRF });
  expect(r.ok()).toBeTruthy();
  return ((await r.json()) as { platformCommissions: { amount: number; orders: number } }).platformCommissions;
}

test('scenarios 8 & 9 (UI): storefront orders — online paid = 1 SAR commission, pay at pickup = 0', async ({ page, request }) => {
  const slug = requireEnv('E2E_STORE_SLUG');
  await apiLogin(request, requireEnv('E2E_OWNER_IDENTIFIER'), requireEnv('E2E_OWNER_PASSWORD'));

  const store = (await (await request.get(`/api/store/${slug}`, { headers: CSRF })).json()) as { branches: { id: string }[] };
  const menu = (await (await request.get(`/api/store/${slug}/menu?branchId=${store.branches[0]!.id}`, { headers: CSRF })).json()) as {
    products: { nameAr: string; variants: unknown[]; modifierGroupIds: string[] }[];
  };
  const product = menu.products.find((p) => p.variants.length === 0 && p.modifierGroupIds.length === 0)!;
  expect(product).toBeTruthy();

  async function order(method: 'ONLINE_GATEWAY' | 'PAY_AT_PICKUP') {
    await page.goto(`/store/${slug}`);
    await page.getByTestId('store-product').filter({ hasText: product.nameAr }).first().click();
    await page.getByTestId('store-checkout').click();
    await page.getByTestId('cust-name').fill('عميل تجربة');
    await page.getByTestId('cust-phone').fill(randomPhone());
    await page.getByTestId(`pay-${method}`).click();
    await page.getByTestId('place-order').click();
  }

  // ── 8: دفع إلكتروني (بوابة تجريبية) ──
  const before = await commissions(request);
  await order('ONLINE_GATEWAY');
  await expect(page.getByTestId('simulate-paid')).toBeVisible();
  await page.getByTestId('simulate-paid').click();
  await expect(page.getByTestId('track')).toBeVisible();
  await expect(page.getByTestId('track-payment')).toHaveText('مدفوع');
  await expect(page.getByTestId('track-steps')).toBeVisible();
  const afterPaid = await commissions(request);
  expect(afterPaid.amount - before.amount).toBe(100);
  expect(afterPaid.orders - before.orders).toBe(1);

  // ── 9: الدفع عند الاستلام ──
  await order('PAY_AT_PICKUP');
  await expect(page.getByTestId('track')).toBeVisible();
  await expect(page.getByTestId('track-payment')).toHaveText('الدفع عند الاستلام');
  const afterPickup = await commissions(request);
  expect(afterPickup).toEqual(afterPaid);
});
