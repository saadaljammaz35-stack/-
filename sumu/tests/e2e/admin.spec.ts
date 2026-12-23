import { type Browser, expect, type Page, test } from '@playwright/test';
import { Phone, url } from './phone.ts';

async function panel(browser: Browser, role: 'owner' | 'support' | 'auditor'): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1180, height: 900 },
    isMobile: false,
  });
  context.setDefaultTimeout(10_000);
  const page = await context.newPage();
  await page.goto(`${url()}/panel/`);
  await page.getByLabel('اسم المستخدم').fill(`e2e_${role}`);
  await page.getByLabel('كلمة المرور').fill(process.env['E2E_ADMIN_PASSWORD']!);
  await page.getByRole('button', { name: 'دخول' }).click();
  await expect(page.getByRole('button', { name: 'خروج' })).toBeVisible();
  return page;
}

async function openPlayer(page: Page, publicNo: string): Promise<void> {
  await page.getByRole('link', { name: 'اللاعبون' }).click();
  await page.getByPlaceholder('رقم اللاعب أو اسمه').fill(publicNo);
  await page.getByRole('link', { name: publicNo }).click();
  await expect(page.getByRole('heading', { name: 'الخط الزمني' })).toBeVisible();
}

test('المالك: يوقف لاعباً فيطلع من جواله فوراً برسالة من النظام، ثم يرجّعه', async ({ browser }) => {
  const phone = await Phone.open(browser);
  const { username } = await phone.register('مزعج');
  await phone.enterHome();
  const publicNo = await phone.publicNo();
  const page = await panel(browser, 'owner');
  await openPlayer(page, publicNo);
  await page.getByRole('button', { name: 'إيقاف الحساب' }).click();
  await page.getByLabel('السبب').fill('إزعاج متكرر للاعبين');
  await page.getByRole('button', { name: 'أوقف الحساب' }).click();
  await expect(page.getByRole('status')).toContainText('توقف الحساب');

  await phone.see('signed-out-suspended');
  await expect(phone.id('signed-out-suspended')).toContainText('النظام أوقف حسابك');
  await phone.login(username);
  await expect(phone.id('login-error')).toContainText('النظام أوقف حسابك');

  await page.getByRole('button', { name: 'تفعيل الحساب' }).click();
  await page.getByLabel('السبب').fill('تعهد بعدم التكرار');
  await page.getByRole('button', { name: 'فعّل الحساب' }).click();
  await expect(page.getByRole('status')).toContainText('رجع الحساب');
  await phone.tap('submit-login');
  await phone.see('home');
  await phone.close();
});

test('التعويض: قيد ببلاغ يوصل اللاعب مباشرة، والدفتر يبقى مطابقاً', async ({ browser }) => {
  const phone = await Phone.open(browser);
  await phone.register('متضرر');
  await phone.enterHome();
  const publicNo = await phone.publicNo();
  const page = await panel(browser, 'owner');
  await openPlayer(page, publicNo);
  await page.getByRole('button', { name: 'تعويض ببلاغ' }).click();
  await page.getByLabel('المبلغ بالريال').fill('75.5');
  await page.getByLabel('رقم البلاغ').fill('T-1001');
  await page.getByLabel('السبب').fill('عطل أثناء تسليم المهمة');
  await page.getByRole('button', { name: /سجّل تعويض .*75\.50/ }).dblclick();
  await expect(page.getByRole('status')).toContainText('نزل التعويض بمرجع');
  await phone.shows('home-balance', '75.50 ر.س');
  await page.getByRole('link', { name: 'الحالة' }).click();
  await page.getByRole('button', { name: 'افحص الدفتر الآن' }).click();
  await expect(page.getByRole('status')).toContainText('كل رصيد يطابق قيوده');
  await phone.close();
});

test('الدعم يشوف اللي صار بلا أي رصيد ولا أزرار مالية', async ({ browser }) => {
  const phone = await Phone.open(browser);
  await phone.register('مستفسر');
  await phone.earnFifty();
  await phone.tap('back-home');
  const publicNo = await phone.publicNo();
  const page = await panel(browser, 'support');
  for (const hidden of ['الحالة', 'الدفتر', 'المهام', 'الإعدادات', 'السجل'])
    await expect(page.getByRole('link', { name: hidden, exact: true })).toHaveCount(0);
  await openPlayer(page, publicNo);
  await expect(page.getByText('أكمل مهمة: طلب متجر الحي')).toBeVisible();
  await expect(page.getByRole('button', { name: 'تعويض ببلاغ' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'إيقاف الحساب' })).toHaveCount(0);
  expect(await page.locator('body').innerText()).not.toMatch(/50\s*ر\.س/);
  await phone.close();
});

test('الإعدادات: تغيير بسبب وإصدار، ثم رجوع للقيمة السابقة، وكل شي في السجل', async ({
  browser,
}) => {
  const page = await panel(browser, 'owner');
  await page.getByRole('link', { name: 'الإعدادات' }).click();
  const row = page.locator('li[data-key="demo.world_hours"]');
  await row.getByRole('button', { name: 'غيّر القيمة' }).click();
  await expect(page.getByRole('button', { name: 'القيمة نفسها' })).toBeDisabled();
  await page.getByLabel('القيمة').fill('48');
  await page.getByLabel('السبب').fill('تقليل عوالم العرض المفتوحة');
  await page.getByRole('button', { name: 'احفظ إصدار جديد' }).click();
  await expect(row.locator('p').first()).toHaveText('48');
  await row.locator('summary').click();
  await row.getByRole('button', { name: 'رجّع هذه القيمة' }).click();
  await expect(page.getByLabel('القيمة')).toHaveValue('72');
  await page.getByLabel('السبب').fill('رجوع للقيمة الأولى');
  await page.getByRole('button', { name: 'احفظ إصدار جديد' }).click();
  await expect(row.locator('p').first()).toHaveText('72');
  await expect(
    page.locator('li[data-key="start.balance_minor"]').getByRole('button', { name: 'غيّر القيمة' }),
  ).toHaveCount(0);
  await page.getByRole('link', { name: 'السجل' }).click();
  await expect(page.getByText('رجوع للقيمة الأولى')).toBeVisible();

  const auditor = await panel(browser, 'auditor');
  await auditor.getByRole('link', { name: 'الإعدادات' }).click();
  await expect(auditor.getByText('عمر عالم العرض بالساعات')).toBeVisible();
  await expect(auditor.getByRole('button', { name: 'غيّر القيمة' })).toHaveCount(0);
});
