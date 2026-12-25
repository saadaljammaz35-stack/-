import { type Browser, expect, type Page, test } from '@playwright/test';
import { fund } from './database.ts';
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
  await page.getByLabel('القيمة').fill('60');
  await page.getByLabel('السبب').fill('تقليل عوالم العرض المفتوحة');
  await page.getByRole('button', { name: 'احفظ إصدار جديد' }).click();
  await expect(row.locator('p').first()).toHaveText('60');
  await row.locator('summary').click();
  await row.getByRole('button', { name: 'رجّع هذه القيمة' }).click();
  await expect(page.getByLabel('القيمة')).toHaveValue('72');
  await page.getByLabel('السبب').fill('رجوع للقيمة الأولى');
  await page.getByRole('button', { name: 'احفظ إصدار جديد' }).click();
  await expect(row.locator('p').first()).toHaveText('72');

  await row.getByRole('button', { name: 'غيّر القيمة' }).click();
  await page.getByLabel('القيمة').fill('36');
  await page.getByLabel('السبب').fill('تغيير واسع يحتاج مشرف ثاني');
  await page.getByRole('button', { name: 'احفظ إصدار جديد' }).click();
  await expect(row.getByText('ينتظر مشرف ثاني')).toBeVisible();
  await expect(row.locator('p').first()).toHaveText('72');
  await page.getByRole('link', { name: 'المراجعة', exact: true }).click();
  const request = page.getByRole('row').filter({ hasText: 'تغيير واسع يحتاج مشرف ثاني' });
  await expect(request.getByRole('button', { name: 'اعتمد' })).toHaveCount(0);
  await request.getByRole('button', { name: 'اسحب الطلب' }).click();
  await page.getByRole('dialog').getByRole('textbox').fill('تراجعت عن التغيير');
  await page.getByRole('button', { name: 'رفض القرار' }).click();
  await expect(request.getByRole('button', { name: 'اسحب الطلب' })).toHaveCount(0);
  await page.getByRole('link', { name: 'الإعدادات' }).click();
  await expect(row.getByText('ينتظر مشرف ثاني')).toHaveCount(0);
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

test('كل صفحات اللوحة تفتح للمالك، والمراجع يقرأ بدون أزرار قرار', async ({ browser }) => {
  const player = await Phone.open(browser);
  const { username } = await player.register('مالك نادي');
  await fund(username, 40_000_000n);
  await player.enterHome();
  const api = await player.client();
  const key = () => ({ idempotencyKey: crypto.randomUUID() });
  const { founding } = await api('clubs', {});
  await api(
    'foundClub',
    {
      body: {
        name: 'نادي اللوحة',
        crest: 'star',
        colour: '#0B7A5E',
        discipline: 'pitch',
        capitalMinor: '10000000',
        licenceMinor: founding.licenceMinor,
      },
    },
    key(),
  );
  const page = await panel(browser, 'owner');
  const failures: string[] = [];
  page.on('pageerror', (error) => failures.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') failures.push(message.text());
  });
  for (const [name, heading] of [
    ['البنوك', /بنوك|البنوك/],
    ['الأسهم', /الأسهم|الشركات|الأسواق/],
    ['البلاغات والقضايا', 'بلاغات تنتظر'],
    ['المحتوى', 'طلبات التوثيق'],
    ['الفعاليات', 'صناديق الجوائز'],
    ['الأندية', 'الأندية'],
    ['المتجر', 'آخر إشعارات المتاجر'],
    ['المهام', /المهام/],
    ['السوق', 'السوق والمخزون'],
    ['الوحدات', 'حالة الوحدات'],
    ['المراجعة', 'المراجعة الثانية'],
  ] as const) {
    await page.getByRole('link', { name, exact: true }).click();
    await expect(page.getByRole('heading', { name: heading }).first()).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
    for (const width of [1180, 760]) {
      await page.setViewportSize({ width, height: 900 });
      const wide = await page.evaluate(
        () => (document.scrollingElement?.scrollWidth ?? 0) - document.documentElement.clientWidth,
      );
      if (wide > 1) failures.push(`${name} ${width}: أعرض من الشاشة بـ${wide}`);
    }
    await page.setViewportSize({ width: 1180, height: 900 });
  }
  expect(failures).toEqual([]);

  await page.getByRole('link', { name: 'الأندية', exact: true }).click();
  const row = page.getByRole('row').filter({ hasText: 'نادي اللوحة' });
  await row.getByRole('button', { name: 'غيّر الاسم' }).click();
  await page.getByLabel('الاسم الجديد').fill('نادي النخيل');
  await page.getByLabel('السبب').fill('الاسم مخالف لشروط التسمية');
  await page.getByRole('dialog').getByRole('button', { name: 'غيّر الاسم' }).click();
  await expect(page.getByRole('cell', { name: 'نادي النخيل' })).toBeVisible();
  expect((await api('clubs', {})).mine[0]?.club.name).toBe('نادي النخيل');

  const auditor = await panel(browser, 'auditor');
  await auditor.getByRole('link', { name: 'الأندية', exact: true }).click();
  await expect(auditor.getByRole('cell', { name: 'نادي النخيل' })).toBeVisible();
  await expect(auditor.getByRole('button', { name: 'غيّر الاسم' })).toHaveCount(0);
  await player.close();
});

test('منشور ينزال بسبب، وصاحبه يعترض من جواله، والقبول يرجعه', async ({ browser }) => {
  const phone = await Phone.open(browser);
  await phone.register('كاتب');
  await phone.enterHome();
  const api = await phone.client();
  const { id } = await api(
    'createPost',
    { body: { body: 'منشور للمراجعة في اللوحة' } },
    { idempotencyKey: crypto.randomUUID() },
  );
  const page = await panel(browser, 'owner');
  await page.getByRole('link', { name: 'المحتوى', exact: true }).click();
  const row = page.getByRole('row').filter({ hasText: 'منشور للمراجعة في اللوحة' });
  await row.getByRole('button', { name: 'إزالة' }).click();
  await page.getByLabel('السبب').fill('يخالف شروط النشر في المجتمع');
  await page.getByRole('button', { name: 'أزل المنشور' }).click();
  await expect(row.getByText('منزال')).toBeVisible();

  await phone.page.goto(`${url()}/community/post/${id}`);
  await phone.tap('appeal-post');
  await phone.fill('note', 'أشوف المنشور سليم وما خالف شي');
  await phone.tap('sheet-action');
  await page.reload();
  const appeal = page.getByRole('row').filter({ hasText: 'أشوف المنشور سليم' });
  await appeal.getByRole('button', { name: 'رد' }).click();
  await page.getByLabel('السبب').fill('راجعناه وطلع سليم فعلاً');
  await page.getByRole('button', { name: 'رجّع المنشور' }).click();
  await expect(appeal).toHaveCount(0);
  expect((await api('post', { params: { id }, query: {} })).post.status).toBe('live');
  await phone.close();
});
