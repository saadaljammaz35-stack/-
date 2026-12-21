import { expect, type APIRequestContext, type Page } from '@playwright/test';

export function randomPhone(): string {
  return `05${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
}

export function toE164(local: string): string {
  return `+966${local.slice(1)}`;
}

/** يقرأ آخر رمز من صندوق الرسائل التجريبي (متاح في التطوير فقط). `template`: رمز التوثيق العام أو رمز استعادة كلمة المرور. */
export async function latestOtp(request: APIRequestContext, phoneE164: string, template: 'OTP' | 'PASSWORD_RESET_OTP' = 'OTP'): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const r = await request.get('/api/dev/outbox');
    expect(r.ok(), 'dev outbox must be enabled for e2e').toBeTruthy();
    const body = (await r.json()) as { messages: { recipient: string; template: string; payload: { code?: string } }[] };
    const m = body.messages.find((x) => x.recipient === phoneE164 && x.template === template && x.payload.code);
    if (m?.payload.code) return m.payload.code;
    await new Promise((res) => setTimeout(res, 250));
  }
  throw new Error(`no OTP for ${phoneE164}`);
}

export async function login(page: Page, identifier: string, password: string) {
  await page.goto('/login');
  await page.getByTestId('login-identifier').fill(identifier);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
}

/** لا تمرير أفقي: لا قص ولا تداخل يخرج عن عرض الصفحة. */
export async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `horizontal overflow on ${page.url()}`).toBeLessThanOrEqual(1);
}

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is required for this e2e test`);
  return v;
}

export const CSRF = { 'x-requested-with': 'tasanad' };

/** دخول عبر الواجهة البرمجية في سياق المتصفح نفسه، واختيار أول منشأة إذا لم تكن هناك منشأة نشطة. */
export async function apiLogin(request: APIRequestContext, identifier: string, password: string) {
  const r = await request.post('/api/auth/login', { headers: CSRF, data: { identifier, password } });
  expect(r.ok(), await r.text()).toBeTruthy();
  let me = (await (await request.get('/api/auth/me', { headers: CSRF })).json()) as {
    memberships: { tenantId: string }[];
    active: { tenantId: string; branchIds: string[] | null; permissions: string[] } | null;
  };
  if (!me.active) {
    const tenantId = me.memberships[0]?.tenantId;
    expect(tenantId, 'user has no tenant').toBeTruthy();
    expect((await request.post('/api/auth/switch-tenant', { headers: CSRF, data: { tenantId } })).ok()).toBeTruthy();
    me = await (await request.get('/api/auth/me', { headers: CSRF })).json();
  }
  return me.active!;
}

/** أول فرع مسموح + منتج بسيط (بلا أحجام ولا إضافات) من منيو نقطة البيع. */
export async function simpleProduct(request: APIRequestContext, branchIds: string[] | null) {
  const dash = (await (await request.get('/api/dashboard', { headers: CSRF })).json()) as { branches: { id: string }[] };
  const branchId = dash.branches.find((b) => !branchIds || branchIds.includes(b.id))!.id;
  const menu = (await (await request.get(`/api/pos/menu?branchId=${branchId}`, { headers: CSRF })).json()) as {
    products: { nameAr: string; variants: unknown[]; modifierGroupIds: string[] }[];
  };
  const p = menu.products.find((x) => x.variants.length === 0 && x.modifierGroupIds.length === 0);
  expect(p, 'need a product without variants/modifiers').toBeTruthy();
  return { branchId, productName: p!.nameAr };
}

/** يفتح نقطة البيع ويفتح وردية إذا ما فيه وردية مفتوحة. */
export async function openPos(page: Page) {
  await page.goto('/app/pos');
  await expect(page.getByTestId('pos')).toBeVisible();
  const openShift = page.getByTestId('open-shift');
  const product = page.getByTestId('pos-product').first();
  await expect(openShift.or(product)).toBeVisible();
  if (await openShift.isVisible()) await openShift.click();
  await expect(product).toBeVisible();
}

export async function sell(page: Page, productName: string, method: 'CASH' | 'CARD_TERMINAL') {
  await page.getByTestId('pos-product').filter({ hasText: productName }).first().click();
  await page.getByTestId('pay-open').click();
  await page.getByTestId(`method-${method}`).click();
  await page.getByTestId('pay-confirm').click();
  await expect(page.getByTestId('receipt')).toBeVisible();
}
