import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { CSRF, latestOtp, login, randomPhone, requireEnv, toE164 } from './helpers';

/**
 * سيناريو ١٨ من المتصفح: شريك ينضم من صفحة «شركاء تسنّد» ويأخذ رابطه، تاجر يدخل من الرابط ويسجّل
 * ويدفع باقة النمو (١٬٦٨٠ بدون ضريبة في بيانات الاختبار) فتظهر للشريك عمولة ١٦٨ ريال، يضيف حسابه البنكي
 * بكلمة المرور ويطلب السحب، والمؤسس يعتمد ثم يسجّل التحويل البنكي، ويشوفه الشريك محوّل.
 * فترة الانتظار تُصفّر من إعدادات المؤسس للاختبار وترجع كما كانت بعده.
 */
const PASSWORD = 'Test-pass-12345';

let founderApi: APIRequestContext;
let originalProgram: Record<string, unknown> | null = null;

test.beforeAll(async ({ playwright }, info) => {
  founderApi = await playwright.request.newContext({ baseURL: info.project.use.baseURL });
  const r = await founderApi.post('/api/auth/login', { headers: CSRF, data: { identifier: requireEnv('E2E_FOUNDER_EMAIL'), password: requireEnv('E2E_FOUNDER_PASSWORD') } });
  expect(r.ok(), await r.text()).toBeTruthy();
  const settings = (await (await founderApi.get('/api/os/settings', { headers: CSRF })).json()) as Record<string, Record<string, unknown>>;
  originalProgram = settings['partners.program'] ?? null;
  expect(originalProgram, 'partners.program setting').toBeTruthy();
});

test.afterAll(async () => {
  // إرجاع فترة الانتظار كما كانت حتى لو فشل الاختبار في النص
  if (originalProgram) {
    const r = await founderApi.put('/api/os/settings/partners.program', { headers: CSRF, data: originalProgram });
    expect(r.ok(), await r.text()).toBeTruthy();
  }
  await founderApi.dispose();
});

async function fillSignup(page: Page, name: string, phone: string, referralCode?: string) {
  await page.locator('#fullName').fill(name);
  await page.locator('#phone').fill(phone);
  await page.locator('#email').fill(`e2e-${phone}@example.test`);
  await page.locator('#password').fill(PASSWORD);
  await page.getByTestId('signup-referral').fill(referralCode ?? '');
  await page.locator('input[name="acceptTerms"]').check();
  await page.getByTestId('signup-submit').click();
}

async function verifyPhone(page: Page, phone: string) {
  await expect(page).toHaveURL(/\/verify\?phone=/);
  const code = await latestOtp(page.request, toE164(phone));
  await page.getByTestId('otp-code').fill(code);
  await page.getByTestId('otp-submit').click();
}

test('scenario 18: partner link → merchant pays → 168 SAR commission → payout approved and transferred', async ({ browser, page }) => {
  // ── الشريك: من الصفحة العامة إلى البوابة ──
  const partnerPhone = randomPhone();
  await page.goto('/partners');
  await expect(page.getByTestId('program-terms')).toContainText('10٪');
  // مثال الأرباح من الأسعار الحية: ١٠٪ من ١٬٦٨٠ = ١٦٨
  await expect(page.getByTestId('partner-example-GROWTH')).toContainText('168.00');
  await page.getByTestId('partners-cta').click();
  await expect(page).toHaveURL(/\/signup\?next=%2Fpartner/);
  await fillSignup(page, 'شريك اختبار', partnerPhone);
  await verifyPhone(page, partnerPhone);
  await expect(page).toHaveURL(/\/partner$/);
  await expect(page.getByTestId('partner-join')).toBeDisabled();
  await page.getByTestId('partner-accept').check();
  await page.getByTestId('partner-join').click();
  const link = (await page.getByTestId('partner-link').textContent())!.trim();
  const code = (await page.getByTestId('partner-code').textContent())!.trim();
  expect(code).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{7}$/);
  expect(new URL(link).pathname).toBe(`/r/${code}`);
  await expect(page.getByTestId('partner-stats')).toContainText('—'); // ما فيه زيارات للحين

  // ── المؤسس: تصفير فترة الانتظار من الإعدادات (عشان تصير العمولة متاحة فورًا) ──
  const osCtx = await browser.newContext();
  const os = await osCtx.newPage();
  await login(os, requireEnv('E2E_FOUNDER_EMAIL'), requireEnv('E2E_FOUNDER_PASSWORD'));
  await expect(os).toHaveURL(/\/os/);
  await os.goto('/os/settings');
  const programCard = os.locator('section', { has: os.locator('#p-hold') });
  await programCard.locator('#p-hold').fill('0');
  await programCard.getByRole('button', { name: 'احفظ' }).click();
  await expect(programCard.getByText('انحفظ ✓')).toBeVisible();

  // ── التاجر: يدخل من رابط الشريك، يسجّل، ويدفع باقة النمو ──
  const merchantCtx = await browser.newContext();
  const m = await merchantCtx.newPage();
  await m.goto(new URL(link).pathname);
  await m.waitForURL((u) => u.pathname === '/');
  const refCookie = (await merchantCtx.cookies()).find((c) => c.name === 'tsn_ref');
  expect(refCookie?.value).toBe(code);
  expect(refCookie?.httpOnly).toBe(true);

  await m.goto('/pricing');
  await m.getByTestId('plan-GROWTH').click();
  await expect(m.getByTestId('quote-summary')).toContainText('1,680.00');
  await m.getByTestId('subscribe').click();
  await expect(m).toHaveURL(/\/signup\?next=/);
  const merchantPhone = randomPhone();
  // كود مكتوب غلط يوقف التسجيل ويظهر عند الحقل نفسه
  await fillSignup(m, 'تاجر من شريك', merchantPhone, 'NOPE999');
  await expect(m.getByTestId('signup-referral')).toHaveAttribute('aria-invalid', 'true');
  await expect(m).toHaveURL(/\/signup/);
  // بدون كود: الإحالة من كوكي الرابط
  await m.getByTestId('signup-referral').fill('');
  await m.getByTestId('signup-submit').click();
  await verifyPhone(m, merchantPhone);
  await expect(m).toHaveURL(/\/checkout\?/);
  await m.getByTestId('business-name').fill(`مقهى الشريك ${merchantPhone.slice(-4)}`);
  await m.getByTestId('business-type').selectOption('CAFE');
  await m.getByTestId('pay').click();
  await expect(m).toHaveURL(/\/checkout\/gateway\?/);
  await m.getByTestId('simulate-paid').click();
  await expect(m.getByTestId('checkout-paid')).toContainText('1,680.00');
  await merchantCtx.close();

  // ── الشريك: الأرقام والعمولة ──
  await page.reload();
  const stats = page.getByTestId('partner-stats');
  await expect(stats).toContainText('100.0'); // ١ مشترك ÷ ١ زيارة
  await expect(page.getByTestId('partner-balances')).toContainText('168.00');
  await page.goto('/partner/referrals');
  await expect(page.getByTestId('referral-row')).toHaveCount(1);
  await expect(page.getByTestId('referral-row')).toContainText('مشترك (مؤهلة)');
  await expect(page.getByTestId('referral-row')).not.toContainText('تاجر من شريك'); // بدون اسم التاجر

  // ── الشريك: الحساب البنكي بكلمة المرور ثم طلب السحب ──
  await page.goto('/partner/payouts');
  await expect(page.getByText('أضف حسابك البنكي أول.')).toBeVisible();
  await page.getByTestId('payout-iban-input').fill('sa32 1000 0000 0000 0012 3456');
  await page.getByTestId('payout-name-input').fill('شريك اختبار');
  await page.getByTestId('payout-password-input').fill('wrong-password-1');
  await page.getByTestId('payout-account-save').click();
  await expect(page.getByText('كلمة المرور غير صحيحة')).toBeVisible();
  await page.getByTestId('payout-password-input').fill(PASSWORD);
  await page.getByTestId('payout-account-save').click();
  await expect(page.getByTestId('payout-account-iban')).toHaveText('SA•• •••• •••• •••• •••• 3456');
  await expect(page.getByTestId('payout-amount')).toHaveValue('168.00');
  await page.getByTestId('payout-request').click();
  await expect(page.getByText('انرسل طلب السحب')).toBeVisible();
  await expect(page.getByTestId('payout-row')).toContainText('بانتظار الاعتماد');

  // ── المؤسس: القائمة، ثم طابور السحب: اعتماد وتسجيل التحويل ──
  await os.goto('/os/partners');
  await expect(os.getByTestId('partner-row').filter({ hasText: code })).toBeVisible();
  await os.getByTestId('open-payouts-link').click();
  await expect(os).toHaveURL(/\/os\/partners\/payouts/);
  const row = os.getByTestId('payout-queue-row').filter({ hasText: code });
  await expect(row).toContainText('SA3210000000000000123456');
  await expect(row.getByTestId('payout-account-changed')).toBeVisible(); // الحساب أُضيف قبل الطلب بدقائق
  await row.getByTestId('payout-approve').click();
  await expect(row).toContainText('معتمد، بانتظار التحويل');
  await row.getByTestId('payout-paid').click();
  await os.getByTestId('payout-paid-input').fill('TRX-E2E-0001');
  await os.getByTestId('payout-paid-confirm').click();
  await expect(os.getByTestId('payout-queue-row').filter({ hasText: code })).toHaveCount(0); // ما عاد مفتوح
  await os.getByTestId('payout-filter').selectOption('PAID');
  await expect(os.getByTestId('payout-queue-row').filter({ hasText: code })).toContainText('TRX-E2E-0001');

  // تفاصيل الشريك للفريق: الآيبان كامل واسم المنشأة المحالة
  await os.getByTestId('payout-queue-row').filter({ hasText: code }).getByRole('link').first().click();
  await expect(os.getByTestId('partner-iban')).toHaveText('SA3210000000000000123456');
  await expect(os.getByTestId('os-referral-row')).toContainText(`مقهى الشريك ${merchantPhone.slice(-4)}`);
  await osCtx.close();

  // ── الشريك: محوّل ومسجل في سجل العمليات ──
  await page.reload();
  await expect(page.getByTestId('payout-row')).toContainText('حُوّل');
  await expect(page.getByTestId('payout-row')).toContainText('TRX-E2E-0001');
  await expect(page.getByTestId('partner-balances')).toContainText('168.00');
  await page.goto('/partner/activity');
  await expect(page.getByTestId('ledger-row')).toHaveCount(2); // عمولة + سحب
  await page.goto('/partner/library');
  await expect(page.getByTestId('message-short-ar')).toContainText(link);
  await expect(page.getByTestId('message-code-ar')).toContainText(code);
  const logo = await page.request.get('/brand/tasanad-logo.png');
  expect(logo.ok()).toBeTruthy();
});
