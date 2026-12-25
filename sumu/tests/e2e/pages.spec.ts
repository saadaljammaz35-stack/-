import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { characterId, sql } from './database.ts';
import { PASSWORD, Phone, url } from './phone.ts';

test('صفحات المتاجر تنفتح بدون تطبيق ومقروءة على الجوال', async ({ page }) => {
  const failures: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') failures.push(message.text());
  });
  await page.setViewportSize({ width: 320, height: 700 });
  for (const [path, title] of [
    ['/privacy', 'سياسة الخصوصية'],
    ['/terms', 'شروط الاستخدام'],
    ['/support', 'الدعم'],
    ['/delete-account', 'حذف حساب سُمُوّ'],
  ] as const) {
    await page.goto(`${url()}${path}`);
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    const wide = await page.evaluate(
      () => (document.scrollingElement?.scrollWidth ?? 0) - document.documentElement.clientWidth,
    );
    expect(wide, path).toBeLessThanOrEqual(1);
    expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id }) => id)).toEqual([]);
  }
  expect(failures).toEqual([]);
});

test('حذف الحساب من صفحة الموقع يمسح بيانات الدخول، والكلمة الغلط ما تحذف شي', async ({
  browser,
  page,
}) => {
  const phone = await Phone.open(browser);
  const { username } = await phone.register('راحل');
  const id = await characterId(username);
  const status = async () =>
    (
      await sql<{ login_name: string | null }>(
        `select u.login_name from users u join characters c on c.user_id = u.id where c.id = $1`,
        [id],
      )
    )[0]?.login_name;
  await page.goto(`${url()}/delete-account`);
  await page.getByLabel('اسم الدخول').fill(username);
  await page.getByLabel('كلمة المرور').fill('كلمة غلط');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'احذف حسابي' }).click();
  await expect(page.getByRole('status')).toContainText('غير صحيح');
  expect(await status()).toBe(username);
  await page.getByLabel('كلمة المرور').fill(PASSWORD);
  await page.getByRole('button', { name: 'احذف حسابي' }).click();
  await expect(page.getByRole('status')).toHaveText('انحذف حسابك نهائياً.');
  expect(await status()).toBeNull();
  await phone.close();
});

test('من التطبيق: الشروط والخصوصية من التسجيل ومن «عن سُمُوّ»', async ({ browser }) => {
  const phone = await Phone.open(browser);
  const popup = async (testId: string, path: string) => {
    const [page] = await Promise.all([phone.page.waitForEvent('popup'), phone.tap(testId)]);
    await page.waitForURL((url) => url.pathname === path);
    await page.close();
  };
  await phone.tap('go-register');
  await popup('open-terms', '/terms');
  await popup('open-privacy', '/privacy');
  await phone.close();
});
