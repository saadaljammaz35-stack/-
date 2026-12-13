import { expect, test } from '@playwright/test';
import { apiLogin, CSRF, latestOtp, randomPhone, requireEnv, toE164 } from './helpers';

/**
 * الموظفون (القسمان 11 و26): المالك يدعو كاشير بصلاحيات مخصصة، والكاشير ينضم برمز تحقق على جواله،
 * ثم يوقفه المالك فينقطع وصوله من الطلب التالي.
 */
const owner = () => ({ id: requireEnv('E2E_OWNER_IDENTIFIER'), pw: requireEnv('E2E_OWNER_PASSWORD') });

test('staff: invite with custom permissions → join with a code → disable cuts access', async ({ page, browser }) => {
  const { id, pw } = owner();
  const active = await apiLogin(page.request, id, pw);
  expect(active.permissions).toContain('staff.manage');
  const name = `ريم الكاشير ${Date.now() % 100000}`;
  const phone = randomPhone();

  await page.goto('/app/staff');
  await page.getByTestId('invite-staff').click();
  await page.getByTestId('invite-phone').fill(phone);
  await page.getByTestId('invite-name').fill(name);
  await page.getByTestId('staff-role').selectOption('CASHIER');
  await page.getByTestId('perm-pos.refund').check();
  await page.getByTestId('perm-customers.view').uncheck();
  await page.getByTestId('discount-custom').check();
  await page.getByTestId('discount-pct').fill('5');
  await page.getByTestId('invite-submit').click();

  const link = await page.getByTestId('invite-link').inputValue();
  expect(link).toMatch(/\/invite\/[\w-]{20,}$/);
  await page.getByRole('button', { name: 'تم' }).click();
  await expect(page.getByTestId('invitation-row').filter({ hasText: name })).toBeVisible();

  // الموظف على جهازه (سياق متصفح مستقل بدون جلسة)
  const ctx = await browser.newContext({ locale: 'ar-SA' });
  const staff = await ctx.newPage();
  await staff.goto(new URL(link).pathname);
  await expect(staff.getByTestId('invite-role')).toContainText('كاشير');
  await expect(staff.getByTestId('accept-name')).toHaveValue(name);
  await staff.getByTestId('accept-password').fill('ReemPass2026x');
  await staff.getByTestId('accept-send-code').click();
  const code = await latestOtp(staff.request, toE164(phone));
  await staff.getByTestId('accept-code').fill(code);
  await staff.getByTestId('accept-submit').click();
  await staff.waitForURL('**/app');
  await expect(staff.getByRole('link', { name: 'نقطة البيع' }).first()).toBeVisible();
  await expect(staff.getByRole('link', { name: 'الموظفون' })).toHaveCount(0);
  const me = await (await staff.request.get('/api/auth/me')).json();
  expect(me.active.role).toBe('CASHIER');
  expect(me.active.permissions).toContain('pos.refund');
  expect(me.active.permissions).not.toContain('customers.view');
  expect(me.active.maxDiscountBp).toBe(500);

  // الرابط لمرة وحدة
  const reuse = await browser.newContext({ locale: 'ar-SA' });
  const again = await reuse.newPage();
  await again.goto(new URL(link).pathname);
  await expect(again.getByText('الرابط غير صالح')).toBeVisible();
  await reuse.close();

  // المالك يشوفه في الفريق ويوقفه
  await page.reload();
  const row = page.getByTestId('member-row').filter({ hasText: name });
  await expect(row).toBeVisible();
  await expect(row.getByTestId('custom-perms')).toBeVisible();
  await row.getByTestId('member-disable').click();
  await page.getByTestId('confirm-toggle').click();
  await expect(row.getByText('موقوف')).toBeVisible();

  expect((await staff.request.get('/api/catalog/products')).status()).toBe(403);
  await ctx.close();
});

test('staff: someone with an existing account signs in from the invite link, then joins', async ({ page, browser }) => {
  const { id, pw } = owner();
  const active = await apiLogin(page.request, id, pw);

  // شخص عنده حساب في تسنّد من قبل (بدون منشأة)
  const phone = toE164(randomPhone());
  const email = `staff${Date.now()}@e2e.tasanad.local`;
  const password = 'Existing2026x';
  const pre = await browser.newContext();
  const reg = await pre.request.post('/api/auth/register', { headers: CSRF, data: { fullName: 'هند المحاسبة', email, phone, password, acceptTerms: true } });
  expect(reg.ok(), await reg.text()).toBeTruthy();
  const code = await latestOtp(pre.request, phone);
  const verified = await pre.request.post('/api/auth/verify-otp', { headers: CSRF, data: { phone, code, purpose: 'VERIFY_PHONE' } });
  expect(verified.ok(), await verified.text()).toBeTruthy();
  await pre.close();

  const inv = await page.request.post('/api/staff/invitations', { headers: CSRF, data: { phone, fullName: 'هند المحاسبة', role: 'ACCOUNTANT' } });
  expect(inv.ok(), await inv.text()).toBeTruthy();
  const { link } = (await inv.json()) as { link: string };

  const ctx = await browser.newContext({ locale: 'ar-SA' });
  const p = await ctx.newPage();
  await p.goto(new URL(link).pathname);
  // رمز الدعوة وحده ما يفتح دخولًا لحساب موجود
  await expect(p.getByTestId('accept-send-code')).toHaveCount(0);
  await p.getByTestId('invite-login').click();
  await p.waitForURL('**/login?next=**');
  await p.getByTestId('login-identifier').fill(email);
  await p.getByTestId('login-password').fill(password);
  await p.getByTestId('login-submit').click();
  await p.waitForURL('**/invite/**');
  await p.getByTestId('invite-join').click();
  await p.waitForURL('**/app');
  const me = await (await p.request.get('/api/auth/me')).json();
  expect(me.activeTenantId).toBe(active.tenantId);
  expect(me.active.role).toBe('ACCOUNTANT');
  await expect(p.getByRole('link', { name: 'المحاسبة' }).first()).toBeVisible();
  await ctx.close();
});
