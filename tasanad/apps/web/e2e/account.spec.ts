import { expect, test, type APIRequestContext } from '@playwright/test';
import { apiLogin, CSRF, latestOtp, login, randomPhone, requireEnv, toE164 } from './helpers';

/**
 * أمان الحساب من الواجهة: «نسيت كلمة المرور» برمز الجوال، وصفحة «حسابي» (تغيير كلمة المرور والأجهزة المسجّل دخولها).
 * كل اختبار يسجّل حسابًا جديدًا عشان ما تتغير كلمة مرور حسابات التجربة ولا تُلغى جلساتها.
 */

async function registerUser(request: APIRequestContext) {
  const phone = randomPhone();
  const email = `acct${phone.slice(-8)}@e2e.tasanad.local`;
  const password = `Acct-${Date.now()}a1`;
  const reg = await request.post('/api/auth/register', { headers: CSRF, data: { fullName: 'حساب اختبار الأمان', email, phone, password, acceptTerms: true } });
  expect(reg.ok(), await reg.text()).toBeTruthy();
  const code = await latestOtp(request, toE164(phone));
  const verified = await request.post('/api/auth/verify-otp', { headers: CSRF, data: { phone, code } });
  expect(verified.ok(), await verified.text()).toBeTruthy();
  return { phone, e164: toE164(phone), email, password };
}

/** جهاز ثاني: سياق طلبات مستقل بكوكي جلسة خاص فيه. */
async function newDevice(make: () => Promise<APIRequestContext>, identifier: string, password: string) {
  const device = await make();
  const r = await device.post('/api/auth/login', { headers: CSRF, data: { identifier, password } });
  expect(r.ok(), await r.text()).toBeTruthy();
  return device;
}

const loginStatus = async (request: APIRequestContext, identifier: string, password: string) => (await request.post('/api/auth/login', { headers: CSRF, data: { identifier, password } })).status();

test('forgot password: SMS code, wrong code counted, new password signs out every other device', async ({ page, request, playwright, baseURL }) => {
  const user = await registerUser(request);

  await page.goto('/login');
  await page.getByTestId('forgot-link').click();
  await expect(page).toHaveURL(/\/forgot$/);
  await page.getByTestId('forgot-identifier').fill(user.phone);
  await page.getByTestId('forgot-submit').click();
  await expect(page.getByTestId('forgot-sent')).toBeVisible();
  // إعادة الإرسال بعد ٤٥ ثانية: عدّاد بدل الزر
  await expect(page.getByTestId('resend-wait')).toBeVisible();
  await expect(page.getByTestId('resend-code')).toHaveCount(0);

  const code = await latestOtp(request, user.e164, 'PASSWORD_RESET_OTP');
  const newPassword = `Reset-${Date.now()}b2`;
  await page.getByTestId('reset-code').fill(code === '000000' ? '111111' : '000000');
  await page.getByTestId('reset-password').fill(newPassword);
  await page.getByTestId('reset-confirm').fill(newPassword);
  await page.getByTestId('reset-submit').click();
  await expect(page.getByText('باقي لك 4 محاولات')).toBeVisible();

  await page.getByTestId('reset-code').fill(code);
  await page.getByTestId('reset-confirm').fill(`${newPassword}x`);
  await page.getByTestId('reset-submit').click();
  await expect(page.getByText('كلمتا المرور مو متطابقتين')).toBeVisible();

  await page.getByTestId('reset-confirm').fill(newPassword);
  await page.getByTestId('reset-submit').click();
  // جلسة جديدة لهذا الجهاز: لوحة التاجر (حساب بدون منشأة يشوف «اختر المنشأة»)
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByText('ما عندك منشأة مرتبطة بحسابك للحين.')).toBeVisible();

  // الجهاز اللي سجّل منه الحساب خرج، والكلمة القديمة ما تنفع
  expect((await request.get('/api/auth/me', { headers: CSRF })).status()).toBe(401);
  const probe = await playwright.request.newContext({ baseURL });
  expect(await loginStatus(probe, user.phone, user.password)).toBe(401);
  expect(await loginStatus(probe, user.phone, newPassword)).toBe(200);
  await probe.dispose();
});

test('my account: sign out one device, sign out the others, change password', async ({ page, request, playwright, baseURL }) => {
  const user = await registerUser(request);
  await login(page, user.email, user.password);
  await expect(page).toHaveURL(/\/app$/);
  await page.getByTestId('account-link').click();
  await expect(page).toHaveURL(/\/account\?back=(%2F|\/)app$/);
  await expect(page.getByRole('heading', { name: 'حسابي' })).toBeVisible();

  // جهازان: هذا المتصفح + جهاز التسجيل
  const rows = page.getByTestId('session-row');
  await expect(rows).toHaveCount(2);
  await expect(page.locator('[data-testid="session-row"][data-current="true"]')).toContainText('هذا الجهاز');
  await page.getByTestId('revoke-session').click();
  await expect(page.getByTestId('sessions-notice')).toBeVisible();
  await expect(rows).toHaveCount(1);
  expect((await request.get('/api/auth/me', { headers: CSRF })).status()).toBe(401);
  await expect(page.getByTestId('revoke-others')).toBeDisabled();

  // جهاز جديد ثم «خروج من الأجهزة الأخرى»
  const second = await newDevice(() => playwright.request.newContext({ baseURL }), user.email, user.password);
  await page.reload();
  await expect(rows).toHaveCount(2);
  await page.getByTestId('revoke-others').click();
  await expect(page.getByTestId('sessions-notice')).toContainText('1');
  await expect(rows).toHaveCount(1);
  expect((await second.get('/api/auth/me', { headers: CSRF })).status()).toBe(401);
  await second.dispose();

  // تغيير كلمة المرور: الحالية غلط، ثم غير متطابقة، ثم صحيحة (وجهاز ثالث يخرج)
  const third = await newDevice(() => playwright.request.newContext({ baseURL }), user.email, user.password);
  const changed = `Changed-${Date.now()}c3`;
  await page.getByTestId('current-password').fill('Wrong-pass-123');
  await page.getByTestId('new-password').fill(changed);
  await page.getByTestId('confirm-password').fill(changed);
  await page.getByTestId('change-password-submit').click();
  await expect(page.getByText('كلمة المرور الحالية غير صحيحة')).toBeVisible();
  await page.getByTestId('current-password').fill(user.password);
  await page.getByTestId('confirm-password').fill(`${changed}x`);
  await page.getByTestId('change-password-submit').click();
  await expect(page.getByText('كلمتا المرور الجديدة مو متطابقتين')).toBeVisible();
  await page.getByTestId('confirm-password').fill(changed);
  await page.getByTestId('change-password-submit').click();
  await expect(page.getByTestId('password-changed')).toContainText('1');
  await expect(page.getByTestId('current-password')).toHaveValue('');
  expect((await third.get('/api/auth/me', { headers: CSRF })).status()).toBe(401);
  await third.dispose();

  // هذا الجهاز باقي مسجّل، والكلمة الجديدة هي اللي تنفع
  await page.reload();
  await expect(rows).toHaveCount(1);
  const probe = await playwright.request.newContext({ baseURL });
  expect(await loginStatus(probe, user.email, user.password)).toBe(401);
  expect(await loginStatus(probe, user.email, changed)).toBe(200);
  await probe.dispose();

  await page.getByTestId('account-back').click();
  await expect(page).toHaveURL(/\/app$/);
});

test('my account link from the merchant dashboard returns to the same page (view only)', async ({ page }) => {
  await apiLogin(page.request, requireEnv('E2E_OWNER_IDENTIFIER'), requireEnv('E2E_OWNER_PASSWORD'));
  await page.goto('/app/orders');
  await page.getByTestId('account-link').click();
  await expect(page).toHaveURL(/\/account\?back=%2Fapp%2Forders$/);
  await expect(page.locator('[data-testid="session-row"][data-current="true"]')).toContainText('هذا الجهاز');
  await page.getByTestId('account-back').click();
  await expect(page).toHaveURL(/\/app\/orders$/);
});
