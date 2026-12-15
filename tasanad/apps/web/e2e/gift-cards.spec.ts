import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { apiLogin, CSRF, openPos, randomPhone, requireEnv } from './helpers';

/**
 * بطاقات الهدايا (القسم 29 والسيناريو 14) من الواجهة:
 * بيع بطاقة في نقطة البيع ← استخدامها جزئيًا مع كاش ← صفحة المستلم تعرض الرصيد ←
 * المتجر الإلكتروني: بطاقة تغطي الطلب كامل، وبطاقة جزئية مع «الدفع عند الاستلام» ثم التحصيل من صفحة الطلب ←
 * المطابقة مع الدفاتر وإلغاء البطاقة.
 * سباق الجهازين على آخر رصيد مغطى في اختبارات الخادم (gift-cards.test.ts) لأنه يحتاج قفلًا متحكمًا فيه.
 */
const owner = () => ({ id: requireEnv('E2E_OWNER_IDENTIFIER'), pw: requireEnv('E2E_OWNER_PASSWORD') });

interface Product {
  nameAr: string;
  price: number;
  variants: unknown[];
  modifierGroupIds: string[];
}

async function posProduct(request: APIRequestContext, branchIds: string[] | null) {
  const dash = (await (await request.get('/api/dashboard', { headers: CSRF })).json()) as { branches: { id: string }[] };
  const branchId = dash.branches.find((b) => !branchIds || branchIds.includes(b.id))!.id;
  const menu = (await (await request.get(`/api/pos/menu?branchId=${branchId}`, { headers: CSRF })).json()) as { products: Product[] };
  const p = menu.products.find((x) => x.variants.length === 0 && x.modifierGroupIds.length === 0 && x.price >= 200);
  expect(p, 'need a simple product priced at 2 SAR or more').toBeTruthy();
  return { branchId, product: p! };
}

/** بطاقة عبر الواجهة البرمجية (تحويل بنكي: لا تحتاج وردية). الرمز يرجع مرة واحدة. */
async function issueByApi(request: APIRequestContext, branchId: string, amount: number) {
  const r = await request.post('/api/gift-cards', {
    headers: CSRF,
    data: { id: crypto.randomUUID(), branchId, amount, design: 'BIRTHDAY', payment: { method: 'BANK_TRANSFER', reference: 'E2E' } },
  });
  expect(r.ok(), await r.text()).toBeTruthy();
  const card = (await r.json()) as { id: string; code: string; link: string };
  expect(card.code).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/);
  return card;
}

const halalas = (text: string) => Math.round(parseFloat(text.replace(/[^\d.]/g, '')) * 100);

async function addToStoreCart(page: Page, slug: string, productName: string) {
  await page.goto(`/store/${slug}`);
  await page.getByTestId('store-product').filter({ hasText: productName }).first().click();
  await page.getByTestId('store-checkout').click();
  await page.getByTestId('cust-name').fill('عميل بطاقة هدية');
}

test('gift cards (UI): sell at POS → partial redemption → recipient page → reconciliation → cancel', async ({ page, browser }) => {
  const { id, pw } = owner();
  const active = await apiLogin(page.request, id, pw);
  expect(active.permissions).toContain('giftcards.manage');
  const { product } = await posProduct(page.request, active.branchIds);
  // نصف سعر المنتج بالريال الكامل: البطاقة ما تغطي الطلب، فيُدفع الباقي كاش
  const giftAmount = Math.max(100, Math.floor(product.price / 2 / 100) * 100);

  // ── البيع في نقطة البيع (كاش مع باقي) ──
  await openPos(page);
  await page.getByTestId('pos-sell-gift').click();
  await page.getByTestId('gc-amount').fill(String(giftAmount / 100));
  await page.getByTestId('gc-design-RAMADAN').click();
  await page.getByTestId('gc-sender').fill('سارة');
  await page.getByTestId('gc-recipient').fill('نورة');
  await page.getByTestId('gc-message').fill('رمضان كريم');
  await page.getByTestId('gc-tendered').fill(String(giftAmount / 100 + 5));
  await page.getByTestId('gc-issue').click();
  const codeEl = page.getByTestId('gc-code');
  await expect(codeEl).toBeVisible();
  const code = (await codeEl.textContent())!.trim();
  expect(code).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){3}$/);
  const link = (await page.getByTestId('gc-link').textContent())!.trim();
  expect(link).toContain(`/gift/${code.replace(/-/g, '')}`);
  await expect(page.getByText('الباقي للعميل')).toBeVisible();
  await page.getByTestId('gc-done').click();

  // ── صفحة المستلم قبل الاستخدام (متصفح مستقل بدون جلسة) ──
  const ctx = await browser.newContext({ locale: 'ar-SA' });
  const recipient = await ctx.newPage();
  const giftPath = new URL(link).pathname;
  const res = await recipient.goto(giftPath);
  expect(res?.headers()['referrer-policy']).toBe('no-referrer');
  await expect(recipient.getByTestId('gift-message')).toHaveText('رمضان كريم');
  await expect(recipient.getByText('سارة أهداك بطاقة هدية')).toBeVisible();
  expect(halalas((await recipient.getByTestId('gift-public-balance').textContent())!)).toBe(giftAmount);

  // ── استخدام البطاقة في نقطة البيع: البطاقة + الباقي كاش ──
  await page.getByTestId('pos-product').filter({ hasText: product.nameAr }).first().click();
  const total = halalas((await page.getByTestId('cart-total').textContent())!);
  expect(total).toBeGreaterThan(giftAmount);
  await page.getByTestId('pay-open').click();
  await page.getByTestId('method-GIFT_CARD').click();
  // الرمز بأحرف صغيرة وبدون شرطات: الخادم يطابقه
  await page.getByTestId('gift-code').fill(code.replace(/-/g, '').toLowerCase());
  await page.getByTestId('gift-check').click();
  expect(halalas((await page.getByTestId('gift-balance').textContent())!)).toBe(giftAmount);
  await page.getByTestId('rest-CASH').click();
  await page.getByTestId('pay-confirm').click();
  await expect(page.getByTestId('receipt-gift')).toBeVisible();
  await expect(page.getByTestId('receipt-gift')).toContainText('0.00');
  await page.getByTestId('receipt-order-link').click();
  await expect(page.getByTestId('payment-row').filter({ hasText: 'بطاقة هدية' })).toContainText(code.slice(-4));
  await expect(page.getByTestId('payment-row').filter({ hasText: 'كاش' })).toBeVisible();

  // ── نفس البطاقة مرة ثانية: الرصيد خلصان، والدفع ممنوع ──
  await page.goto('/app/pos');
  await page.getByTestId('pos-product').filter({ hasText: product.nameAr }).first().click();
  await page.getByTestId('pay-open').click();
  await page.getByTestId('method-GIFT_CARD').click();
  await page.getByTestId('gift-code').fill(code);
  await page.getByTestId('gift-check').click();
  await expect(page.getByText('رصيد البطاقة خلصان')).toBeVisible();
  await expect(page.getByTestId('pay-confirm')).toBeDisabled();

  // صفحة المستلم بعد الاستخدام
  await recipient.reload();
  expect(halalas((await recipient.getByTestId('gift-public-balance').textContent())!)).toBe(0);

  // ── لوحة التاجر: المطابقة، الحركات، الإلغاء ──
  await page.goto('/app/gift-cards');
  await expect(page.getByTestId('gift-reconciled')).toBeVisible();
  await page.getByTestId('gift-row').filter({ hasText: code.slice(-4) }).first().getByRole('link').click();
  await expect(page.getByTestId('gift-tx')).toHaveCount(2); // إصدار + استخدام
  await page.getByTestId('gift-cancel-open').click();
  await page.getByTestId('gift-cancel-reason').fill('اختبار الإلغاء');
  await page.getByTestId('gift-cancel-confirm').click();
  await expect(page.getByText('أُلغيت البطاقة')).toBeVisible();
  await recipient.reload();
  await expect(recipient.getByText('هذي البطاقة ملغاة')).toBeVisible();
  await ctx.close();
});

test('gift cards (UI): online store — card covers the order, partial card + pay at pickup → collect', async ({ page }) => {
  const slug = requireEnv('E2E_STORE_SLUG');
  const request = page.request;
  const { id, pw } = owner();
  await apiLogin(request, id, pw);
  const store = (await (await request.get(`/api/store/${slug}`, { headers: CSRF })).json()) as { branches: { id: string }[] };
  const branchId = store.branches[0]!.id;
  const menu = (await (await request.get(`/api/store/${slug}/menu?branchId=${branchId}`, { headers: CSRF })).json()) as { products: Product[] };
  const product = menu.products.find((p) => p.variants.length === 0 && p.modifierGroupIds.length === 0 && p.price >= 200)!;
  expect(product).toBeTruthy();

  // ── بطاقة تغطي الطلب كامل ──
  const big = await issueByApi(request, branchId, 50_000);
  await addToStoreCart(page, slug, product.nameAr);
  await page.getByTestId('cust-phone').fill(randomPhone());
  await page.getByTestId('gift-toggle').click();
  await page.getByTestId('store-gift-code').fill(big.code);
  await page.getByTestId('store-gift-apply').click();
  await expect(page.getByTestId('gift-applied')).toBeVisible();
  await expect(page.getByText('بطاقة الهدية تغطي الطلب كامل')).toBeVisible();
  const total = halalas((await page.getByTestId('checkout-total').textContent())!);
  await page.getByTestId('place-order').click();
  await expect(page.getByTestId('track')).toBeVisible();
  await expect(page.getByTestId('track-payment')).toHaveText('مدفوع');
  const bigAfter = (await (await request.get(`/api/gift-cards/${big.id}`, { headers: CSRF })).json()) as { balance: number };
  expect(bigAfter.balance).toBe(50_000 - total);

  // ── بطاقة جزئية + الدفع عند الاستلام ثم التحصيل من صفحة الطلب ──
  const small = await issueByApi(request, branchId, 100);
  const phone = randomPhone();
  await addToStoreCart(page, slug, product.nameAr);
  await page.getByTestId('cust-phone').fill(phone);
  await page.getByTestId('gift-toggle').click();
  await page.getByTestId('store-gift-code').fill(small.code);
  await page.getByTestId('store-gift-apply').click();
  const due = halalas((await page.getByTestId('checkout-due').textContent())!);
  expect(due).toBe(halalas((await page.getByTestId('checkout-total').textContent())!) - 100);
  await page.getByTestId('pay-PAY_AT_PICKUP').click();
  await page.getByTestId('place-order').click();
  await expect(page.getByTestId('track')).toBeVisible();

  // المالك يحصّل الباقي من صفحة الطلب (يحتاج وردية مفتوحة في فرع الطلب)
  await openPos(page);
  const list = (await (await request.get(`/api/orders?search=${phone}&pageSize=5&page=1`, { headers: CSRF })).json()) as { items: { id: string }[] };
  expect(list.items).toHaveLength(1);
  await page.goto(`/app/orders/${list.items[0]!.id}`);
  await expect(page.getByTestId('payment-status')).toHaveText('مدفوع جزئيًا');
  await page.getByTestId('collect-open').click();
  await page.getByTestId('collect-CASH').click();
  await page.getByTestId('collect-confirm').click();
  await expect(page.getByTestId('payment-status')).toHaveText('مدفوع');
  await expect(page.getByTestId('payment-row').filter({ hasText: 'بطاقة هدية' })).toContainText(small.code.slice(-4));
});

test('gift cards (UI): cancelling an online order paid partly by gift card returns the hold to the card', async ({ page }) => {
  const slug = requireEnv('E2E_STORE_SLUG');
  const request = page.request;
  const { id, pw } = owner();
  await apiLogin(request, id, pw);
  const store = (await (await request.get(`/api/store/${slug}`, { headers: CSRF })).json()) as { branches: { id: string }[] };
  const branchId = store.branches[0]!.id;
  const menu = (await (await request.get(`/api/store/${slug}/menu?branchId=${branchId}`, { headers: CSRF })).json()) as { products: Product[] };
  const product = menu.products.find((p) => p.variants.length === 0 && p.modifierGroupIds.length === 0 && p.price >= 200)!;

  const card = await issueByApi(request, branchId, 100);
  const phone = randomPhone();
  await addToStoreCart(page, slug, product.nameAr);
  await page.getByTestId('cust-phone').fill(phone);
  await page.getByTestId('gift-toggle').click();
  await page.getByTestId('store-gift-code').fill(card.code);
  await page.getByTestId('store-gift-apply').click();
  await page.getByTestId('pay-PAY_AT_PICKUP').click();
  await page.getByTestId('place-order').click();
  await expect(page.getByTestId('track')).toBeVisible();
  expect(((await (await request.get(`/api/gift-cards/${card.id}`, { headers: CSRF })).json()) as { balance: number }).balance).toBe(0);

  const list = (await (await request.get(`/api/orders?search=${phone}&pageSize=5&page=1`, { headers: CSRF })).json()) as { items: { id: string }[] };
  await page.goto(`/app/orders/${list.items[0]!.id}`);
  await page.getByTestId('cancel-open').click();
  await page.getByTestId('cancel-reason').fill('العميل ما حضر');
  await page.getByTestId('cancel-confirm').click();
  await expect(page.getByText('أُلغي الطلب ورجع المبلغ المحجوز لبطاقة الهدية')).toBeVisible();
  expect(((await (await request.get(`/api/gift-cards/${card.id}`, { headers: CSRF })).json()) as { balance: number }).balance).toBe(100);
});
