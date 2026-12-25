import { expect, test } from '@playwright/test';
import { characterId, hurry, sql } from './database.ts';
import { Phone, url } from './phone.ts';
import { segment } from './steps.ts';

/** يرجّع بداية المحطة للوراء كأن اللاعب غاب، والخادم يحسب الدورات بنفسه. */
const away = (id: string, hours: number) =>
  sql(
    `update freelance_profiles
        set settled_at = settled_at - make_interval(hours => $2),
            full_at = full_at - make_interval(hours => $2)
      where character_id = $1`,
    [id, hours],
  );

test('العمل الحر من الشاشة: غياب 5 ساعات يعطي 200، والجمع مرة، ثم ترقية وعضوية', async ({
  browser,
}) => {
  const phone = await Phone.open(browser);
  const { username } = await phone.register('سعد');
  const id = await characterId(username);
  await phone.tap('start-freelance-choice');
  await phone.tap('start-freelance');
  await phone.see('freelance-ready');
  await phone.shows('freelance-ready-amount', '0 ر.س');
  await expect(phone.id('collect-freelance')).toBeDisabled();

  await away(id, 5);
  await phone.reopen();
  await phone.shows('home-freelance-ready', '200 ر.س');
  await phone.tap('home-collect');
  await phone.shows('home-freelance-ready', '0 ر.س');
  await phone.shows('home-balance', '200 ر.س');
  await expect(phone.id('home-collect')).toBeDisabled();

  await away(id, 9);
  await phone.page.goto(`${url()}/freelance`);
  await phone.shows('freelance-ready-amount', '200 ر.س');
  await phone.tap('collect-freelance');
  await phone.shows('freelance-ready-amount', '0 ر.س');
  await phone.tap('upgrade-storage');
  await phone.see('upgrade-sheet');
  await phone.tap('sheet-action');
  await expect(phone.page.getByTestId('upgrade-sheet')).toHaveCount(0);
  await expect(phone.id('upgrade-storage')).toContainText('المستوى 1 من 50');

  // المفتاح يودّي غير المشترك للباقات، والتجربة المجانية تشغّله بلا ريال واحد.
  await phone.tap('auto-collect');
  await phone.see('membership');
  await phone.tap('start-trial');
  await expect(phone.page.getByTestId('start-trial')).toHaveCount(0);
  await phone.page.goto(`${url()}/freelance`);
  await phone.tap('auto-collect');
  await expect(phone.id('auto-collect')).toHaveAttribute('aria-checked', 'true');
  await phone.close();
});

test('وظيفة كاملة من الشاشة: تقديم ومقابلة وتفاوض وتوقيع ومهمة دوام وراتب', async ({ browser }) => {
  const phone = await Phone.open(browser);
  const { username } = await phone.register('نورة');
  const id = await characterId(username);
  await phone.tap('start-job');
  await phone.see('jobs');
  await phone.fill('job-search', 'مضيف');
  await phone.tap('opening-مضيف مطعم');
  await phone.see('opening');
  await phone.tap('apply');
  await phone.see('application');
  await sql(`update job_applications set review_until = now() where character_id = $1`, [id]);
  await phone.page.reload();
  await phone.see('send-answer');
  await expect(phone.id('send-answer')).toBeDisabled();
  const [application] = await sql<{ answer: number }>(
    `select answer from job_applications where character_id = $1`,
    [id],
  );
  await phone.tap(`answer-${application!.answer}`);
  await phone.tap('send-answer');
  await phone.see('offer-wage');
  expect(await phone.text('offer-wage')).toContain('270');
  await phone.tap('negotiate');
  await expect.poll(() => phone.text('offer-wage')).toContain('278.10');
  await expect(phone.page.getByTestId('negotiate')).toHaveCount(0);
  await phone.tap('sign-offer');
  await phone.tap('sheet-action');
  await phone.see('salary-countdown');
  expect(await phone.text('salary-countdown')).toMatch(/^\d{1,2}:\d{2}(:\d{2})?$/);

  await phone.tap('do-work-task');
  await phone.see('send-work-answer');
  const [task] = await sql<{ answer: number }>(
    `select answer from work_tasks where character_id = $1 and status = 'open'`,
    [id],
  );
  await phone.tap(`answer-${task!.answer}`);
  await phone.tap('send-work-answer');
  await phone.see('work-correct');
  await phone.page.goto(url());
  await phone.see('home-salary');

  // نرجّع بداية العقد يومين كاملين، والعامل الحقيقي يصرف الراتب من نفسه.
  await sql(
    `update employment_contracts
        set starts_at = starts_at - interval '1 day', paid_through = paid_through - interval '1 day'
      where character_id = $1`,
    [id],
  );
  await hurry('payroll.run');
  await phone.see('toast');
  await expect.poll(() => phone.text('home-balance')).not.toBe('0 ر.س');
  await phone.tap('home-salary');
  await phone.tap('open-contract');
  await segment(phone, 'الراتب');
  await phone.see('payslip');
  await segment(phone, 'العقد');
  await phone.tap('resign');
  await phone.tap('sheet-action');
  await expect(phone.page.getByTestId('resign')).toHaveCount(0);
  await phone.close();
});

test('الدراسة: دورة مجانية تكتمل وأنت غايب وتفتح وظيفة وتنضاف للوثائق', async ({ browser }) => {
  const phone = await Phone.open(browser);
  const { username } = await phone.register('ريان');
  const id = await characterId(username);
  await phone.page.goto(`${url()}/study`);
  await phone.tap('course-it_basics');
  await phone.see('course-sheet');
  await phone.tap('sheet-action');
  await phone.see('current-course');
  await sql(
    `update enrolments set starts_at = starts_at - interval '3 hours', ends_at = ends_at - interval '3 hours'
      where character_id = $1`,
    [id],
  );
  await hurry('study.finish');
  // التنبيه يوصل والشاشة مفتوحة، والدورة تنتقل للمكتملة بلا تحديث يدوي.
  await expect(phone.page.getByTestId('current-course')).toHaveCount(0);
  await phone.page.goto(`${url()}/documents`);
  await phone.see('certificate');
  await phone.page.goto(`${url()}/jobs?tab=open`);
  await phone.fill('job-search', 'دعم فني');
  await phone.tap('opening-دعم فني');
  await phone.see('apply');
  await phone.close();
});

test('البطاقة والادخار والحسابات والمدير المالي على رصيد حقيقي', async ({ browser }) => {
  const phone = await Phone.open(browser);
  const { username } = await phone.register('ليان');
  const id = await characterId(username);
  await phone.tap('start-freelance-choice');
  await phone.tap('start-freelance');
  await phone.see('freelance-ready');
  await away(id, 5);
  await phone.page.goto(`${url()}/freelance`);
  await phone.shows('freelance-ready-amount', '200 ر.س');
  await phone.tap('collect-freelance');
  await phone.shows('freelance-ready-amount', '0 ر.س');

  await phone.page.goto(`${url()}/bank`);
  await phone.tap('bank-tile-cards');
  await phone.see('card-basic-active');
  await phone.tap('card-freeze');
  await phone.see('card-basic-frozen');
  await phone.tap('card-freeze');
  await phone.see('card-basic-active');
  await phone.tap('card-name');
  await phone.fill('card-label', 'بطاقة الحي');
  await phone.tap('sheet-action');
  await expect(phone.page.getByText('بطاقة الحي').last()).toBeVisible();
  await phone.tap('card-limit');
  await phone.fill('amount', '1500');
  await phone.tap('sheet-action');
  await expect(phone.page.getByText(/من .*1,500/).last()).toBeVisible();

  await phone.page.goto(`${url()}/bank/savings`);
  await phone.page.getByText('هدف جديد').last().click();
  await phone.fill('goal-name', 'أول سيارة');
  await phone.fill('goal-target', '100');
  await phone.tap('sheet-action');
  await phone.tap('goal');
  await phone.fill('goal-amount', '100');
  await phone.tap('sheet-action');
  await phone.shows('savings-total', '100 ر.س');
  await expect(phone.id('goal')).toContainText('وصلت هدفك!');

  await phone.page.goto(`${url()}/bank/new-account`);
  await phone.fill('account-name', 'مصاريف البيت');
  await phone.tap('open-account');
  await phone.see('accounts');
  await phone.tap('move-money');
  await phone.see('move');
  await phone.page.locator('[data-testid^="to-"]').last().click();
  await phone.fill('move-amount', '40');
  await phone.tap('confirm-move');
  await phone.see('accounts');

  // النقل بين حساباتك والادخار ما هو دخل ولا مصروف: الداخل يبقى 200 والثروة 200.
  await phone.page.goto(`${url()}/bank/manager`);
  await phone.shows('net-worth', '200 ر.س');
  await expect(phone.id('flow-in')).toContainText('200');
  await expect(phone.id('flow-out')).toContainText('0');
  await phone.close();
});
