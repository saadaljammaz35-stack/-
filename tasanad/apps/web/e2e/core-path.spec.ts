import { expect, test } from '@playwright/test';
import { latestOtp, login, randomPhone, requireEnv, toE164 } from './helpers';

/**
 * المسار الأساسي من المتصفح: الأسعار ← التسجيل ← التحقق ← الدفع التجريبي ← بيانات التجهيز ←
 * فريق تسنّد يجهز ويسلّم ← لوحة التاجر تعمل. ثم السيناريو ١٩: التاجر لا يفتح /os.
 * يحتاج API و Web يعملان، وحساب منصة: E2E_FOUNDER_EMAIL و E2E_FOUNDER_PASSWORD.
 */
test('signup → pay → onboarding → delivery → dashboard; merchant cannot open /os', async ({ browser, page }) => {
  const founderEmail = requireEnv('E2E_FOUNDER_EMAIL');
  const founderPassword = requireEnv('E2E_FOUNDER_PASSWORD');
  const phone = randomPhone();
  const email = `e2e-${phone}@example.test`;
  const businessName = `مقهى اختبار ${phone.slice(-4)}`;

  // ── الأسعار: الحساب من الخادم ──
  await page.goto('/pricing');
  await page.getByTestId('plan-GROWTH').click();
  await page.getByTestId('branches').fill('2');
  await page.getByTestId('cameras').fill('2');
  await expect(page.getByTestId('quote-summary')).toContainText('2,918.00');
  await page.getByTestId('subscribe').click();

  // ── التسجيل والتحقق ──
  await expect(page).toHaveURL(/\/signup\?next=/);
  await page.locator('#fullName').fill('تاجر اختبار');
  await page.locator('#phone').fill(phone);
  await page.locator('#email').fill(email);
  await page.locator('#password').fill('Test-pass-12345');
  await page.locator('input[name="acceptTerms"]').check();
  await page.getByTestId('signup-submit').click();
  await expect(page).toHaveURL(/\/verify\?phone=/);
  const code = await latestOtp(page.request, toE164(phone));
  await page.getByTestId('otp-code').fill(code);
  await page.getByTestId('otp-submit').click();

  // ── الدفع التجريبي ──
  await expect(page).toHaveURL(/\/checkout\?/);
  await expect(page.getByTestId('quote-summary')).toContainText('2,918.00');
  await page.getByTestId('business-name').fill(businessName);
  await page.getByTestId('business-type').selectOption('CAFE');
  await page.getByTestId('pay').click();
  await expect(page).toHaveURL(/\/checkout\/gateway\?/);
  await expect(page.getByText('بوابة دفع تجريبية')).toBeVisible();
  await page.getByTestId('simulate-paid').click();
  await expect(page.getByTestId('checkout-paid')).toBeVisible();
  await expect(page.getByTestId('checkout-paid')).toContainText('2,918.00');

  // ── بيانات التجهيز ──
  await page.getByRole('link', { name: 'ابدأ إرسال البيانات' }).click();
  await expect(page).toHaveURL(/\/app\/onboarding/);
  await expect(page.getByTestId('onboarding-stage')).toHaveText('بانتظار بياناتك');
  await page.locator('#b-city').fill('الرياض');
  await page.getByTestId('save-business').click();
  await expect(page.getByText('انحفظت ✓').first()).toBeVisible();

  await page.locator('#br-0-name').fill('الفرع الرئيسي');
  await page.locator('#br-0-city').fill('الرياض');
  await page.getByRole('button', { name: 'أضف فرع' }).click();
  await page.locator('#br-1-name').fill('فرع الملقا');
  await page.getByTestId('save-branches').click();
  await expect(page.getByText('انحفظت ✓').nth(1)).toBeVisible();

  const csv = 'name_ar,category,price\nقهوة عربية,ساخن,12\nلاتيه,ساخن,abc\nموكا,ساخن,18.5\n';
  await page.getByTestId('file-input').setInputFiles({ name: 'products.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
  const preview = page.getByTestId('import-preview');
  await expect(preview).toBeVisible();
  await expect(preview).toContainText('الصالحة: 2');
  await expect(preview).toContainText('فيها أخطاء: 1');

  await page.getByTestId('submit-onboarding').click();
  await expect(page.getByTestId('onboarding-stage')).toHaveText('استلمنا البيانات');

  // ── فريق تسنّد: المراجعة والتجهيز والتسليم ──
  const ctx = await browser.newContext();
  const os = await ctx.newPage();
  await login(os, founderEmail, founderPassword);
  await expect(os).toHaveURL(/\/os/);
  await os.goto('/os/onboarding');
  await os.getByTestId('os-onboarding-row').filter({ hasText: businessName }).getByRole('link').click();
  for (const stage of ['UNDER_REVIEW', 'CONFIGURING', 'IMPORTING_PRODUCTS']) {
    await os.getByTestId(`to-${stage}`).click();
    await expect(os.getByText('تم نقل المرحلة')).toBeVisible();
  }
  await os.getByTestId('import-batch').click();
  await expect(os.getByText('تم استيراد الصفوف الصالحة')).toBeVisible();
  for (const stage of ['TESTING', 'READY_FOR_DELIVERY']) {
    await os.getByTestId(`to-${stage}`).click();
    await expect(os.getByTestId(`to-${stage}`)).toHaveCount(0);
  }
  await os.getByTestId('deliver').click();
  await expect(os.getByText(/^تم التسليم\. الاشتراك من/)).toBeVisible();
  await ctx.close();

  // ── التاجر: النظام نشط ──
  await page.goto('/app');
  await expect(page.getByTestId('today-stats')).toBeVisible();
  await page.goto('/app/catalog');
  await expect(page.getByText('قهوة عربية')).toBeVisible();
  await expect(page.getByText('موكا')).toBeVisible();

  // ── السيناريو ١٩: التاجر لا يفتح لوحة المؤسس ──
  await page.goto('/os');
  await expect(page.getByTestId('forbidden')).toBeVisible();
  const r = await page.request.get('/api/os/overview');
  expect(r.status()).toBe(403);
});
