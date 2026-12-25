import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { characterId, fund, hurry, sql } from './database.ts';
import { Phone } from './phone.ts';
import { inspect, visit } from './steps.ts';

const once = () => ({ idempotencyKey: randomUUID() });

test('ملف الموظف بين جوالين: نشر بدلات، توظيف، حضور، ترقية، خصم واعتراض، إجازة، تقييم، فصل', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const [boss, worker] = await Promise.all([Phone.open(browser), Phone.open(browser)]);
  const [{ username }, { username: other }] = await Promise.all([
    boss.register('ماجد'),
    worker.register('سارة'),
  ]);
  await fund(username, 60_000_000n);
  await Promise.all([boss.enterHome(), worker.enterHome()]);
  const names = ['ماجد', 'سارة', 'قهوة الدرب'];
  const problems: string[] = [];
  const look = async (phone: Phone, screen: string) =>
    problems.push(...(await inspect(phone, screen, names)));

  // الشركة والفرع من الواجهة البرمجية، لأن تأسيسهم من الشاشات له اختباره.
  const owner = await boss.client();
  const company = await owner(
    'foundCompany',
    {
      body: {
        name: 'قهوة الدرب',
        sector: 'food',
        form: 'sole',
        logo: 'store',
        colour: '#0B7A5E',
        bio: '',
        contributionMinor: '30000000',
        sharePpm: 1_000_000,
        partners: [],
      },
    },
    once(),
  );
  const place = { params: { id: company.id }, query: { districtId: 'riyadh_malaz' } };
  const { setupMinor } = await owner('branchForecast', place);
  await owner(
    'openBranch',
    {
      params: { id: company.id },
      body: { name: 'فرع الملز', districtId: 'riyadh_malaz', setupMinor },
    },
    once(),
  );
  await sql(`update branches set opens_at = now() - interval '1 minute' where company_id = $1`, [
    company.id,
  ]);
  await hurry('business.open');

  // نشر الوظيفة: أقل من الحد ما يرضى، والبدلات والعمولة اختيارية.
  await visit(boss, `/company/${company.id}?tab=team`, 'company');
  await boss.tap('post-job');
  await boss.fill('job-title', 'باريستا');
  await boss.fill('job-wage', '50');
  await expect(boss.id('sheet-action')).toBeDisabled();
  await boss.fill('job-wage', '400');
  await boss.tap('job-extras');
  await boss.fill('job-housing', '60');
  await boss.fill('job-transport', '40');
  await boss.tap('job-commission-more');
  await look(boss, 'job-sheet');
  await boss.tap('sheet-action');
  await expect(boss.page.getByTestId('job-sheet')).toHaveCount(0);

  // التقديم، وصاحب العمل يعرض عليه مباشرة من الموارد البشرية.
  const staff = await worker.client();
  const [job] = await sql<{ id: string }>('select id from job_openings where company_id = $1', [
    company.id,
  ]);
  const application = await staff('applyForJob', { body: { openingId: job!.id } }, once());
  await visit(boss, `/company/people?id=${company.id}`, 'people');
  await look(boss, 'people-applicant');
  await boss.tap('applicant');
  await boss.see('applicant-sheet');
  await look(boss, 'applicant-sheet');
  await boss.tap('sheet-action');
  await expect(boss.page.getByTestId('applicant-sheet')).toHaveCount(0);
  const contract = await staff(
    'acceptOffer',
    { params: { id: application.id }, body: { leaveCurrent: false } },
    once(),
  );

  // العقد عند الموظف: السكن والنقل والعمولة والتأمين كل واحد في سطره.
  await visit(worker, `/jobs/contract/${contract.id}`, 'contract');
  for (const text of ['بدل سكن', 'بدل نقل', 'عمولة المبيعات', 'تأمين صحي']) {
    await expect(worker.page.getByText(text, { exact: true }).last()).toBeVisible();
  }
  await look(worker, 'contract');

  // ترقية: ما يتغير شي قبل موافقته.
  await visit(boss, `/company/employee/${contract.id}`, 'employee-file');
  await look(boss, 'employee-file');
  await boss.tap('offer-change');
  await boss.see('change-offer');
  await boss.fill('offer-title', 'مشرف باريستا');
  await boss.fill('offer-wage', '500');
  await look(boss, 'change-offer');
  await boss.tap('sheet-action');
  await expect(boss.page.getByTestId('change-offer')).toHaveCount(0);
  await boss.see('sent-change');
  await worker.see('offer-change');
  await look(worker, 'contract-offer');
  await worker.tap('accept-offer');
  await expect(worker.page.getByTestId('offer-change')).toHaveCount(0);

  // مكافأة تنتظر الكشف، وخصم يثبته يوم غياب مسجل.
  await boss.tap('give-bonus');
  await boss.fill('bonus-amount', '100');
  await boss.fill('bonus-reason', 'شغل مرتب');
  await look(boss, 'bonus-sheet');
  await boss.tap('sheet-action');
  await expect(boss.page.getByTestId('bonus-sheet')).toHaveCount(0);
  await boss.tap('deduct-pay');
  await boss.see('deduct-sheet');
  await expect(boss.page.getByText('السجل ما يثبت سبب للخصم هالأسبوع')).toBeVisible();
  await boss.page.keyboard.press('Escape');
  const day = new Date(Date.now() + 3 * 3_600_000 - 86_400_000).toISOString().slice(0, 10);
  await sql(
    `insert into work_days (contract_id, world_id, character_id, day_key, status, created_at)
     select id, world_id, character_id, $2, 'away', now() from employment_contracts where id = $1`,
    [contract.id, day],
  );
  await boss.reopen();
  await visit(boss, `/company/employee/${contract.id}`, 'employee-file');
  await boss.tap('deduct-pay');
  await boss.fill('deduct-amount', '50');
  await boss.fill('deduct-reason', 'غبت أمس بدون إجازة');
  await look(boss, 'deduct-sheet');
  await boss.tap('sheet-action');
  await expect(boss.page.getByTestId('deduct-sheet')).toHaveCount(0);

  // الموظف يشوف السبب ويعترض، والسجل يحكم.
  await visit(worker, `/jobs/contract/${contract.id}?tab=pay`, 'contract');
  await worker.see('change-deduction');
  await look(worker, 'contract-pay');
  await worker.tap('change-deduction');
  await worker.see('change-sheet');
  await expect(worker.page.getByText('غبت أمس بدون إجازة')).toBeVisible();
  await look(worker, 'change-sheet');
  await worker.tap('sheet-action');
  await worker.see('note-sheet');
  await worker.fill('note', 'كنت موجود في المدينة');
  await worker.tap('sheet-action');
  await expect(worker.page.getByTestId('note-sheet')).toHaveCount(0);
  await worker.see('outcome');
  await worker.page.keyboard.press('Escape');

  // إجازة من رصيده، وصاحب العمل يوافق.
  await sql('update employment_contracts set paid_days = 15 where id = $1', [contract.id]);
  await visit(worker, `/jobs/contract/${contract.id}?tab=leave`, 'contract');
  await worker.tap('request-leave');
  await worker.tap('leave-from-more');
  await worker.tap('leave-days-more');
  await look(worker, 'leave-sheet');
  await worker.tap('sheet-action');
  await expect(worker.page.getByTestId('leave-sheet')).toHaveCount(0);
  await worker.see('leave-requested');
  await visit(boss, `/company/people?id=${company.id}`, 'people');
  await look(boss, 'people');
  await boss.tap('objection');
  await boss.see('change-sheet');
  await boss.page.keyboard.press('Escape');
  await boss.tap('approve-leave');
  await worker.see('leave-approved');
  await look(worker, 'contract-leave');

  // تقييم واحد بالأسبوع، والموظف له يعترض عليه.
  await visit(boss, `/company/employee/${contract.id}`, 'employee-file');
  await boss.tap('review-employee');
  await boss.tap('star-2');
  await boss.fill('review-note', 'يتأخر في الطلبات');
  await look(boss, 'review-sheet');
  await boss.tap('sheet-action');
  await expect(boss.page.getByTestId('review-sheet')).toHaveCount(0);
  await visit(worker, `/jobs/contract/${contract.id}?tab=reviews`, 'contract');
  await worker.see('review');
  await look(worker, 'contract-reviews');
  await worker.tap('object-review');
  await worker.fill('note', 'شغلي كله صحيح');
  await worker.tap('sheet-action');
  await expect(worker.page.getByTestId('object-review')).toHaveCount(0);

  // تدريب وإضافي: النوافذ تفتح بأرقامها، والعرض ينسحب.
  await boss.tap('offer-training');
  await boss.see('training-sheet');
  await look(boss, 'training-sheet');
  await boss.tap('sheet-action');
  await expect(boss.page.getByTestId('training-sheet')).toHaveCount(0);
  await boss.tap('withdraw-offer');
  await expect(boss.page.getByTestId('sent-training')).toHaveCount(0);
  await boss.tap('offer-overtime');
  await boss.see('overtime-sheet');
  await look(boss, 'overtime-sheet');
  await boss.page.keyboard.press('Escape');

  // الإنهاء بدون سبب مثبت: تعويضه ومستحقاته توصله، والعقد ينتهي عنده.
  await boss.tap('dismiss');
  await boss.see('dismiss-sheet');
  await expect(boss.id('cause-absence')).toBeDisabled();
  await look(boss, 'dismiss-sheet');
  await boss.tap('sheet-action');
  await expect(boss.page.getByTestId('dismiss-sheet')).toHaveCount(0);
  await expect(worker.page.getByText('منتهي', { exact: true }).last()).toBeVisible();
  await visit(worker, `/jobs/contract/${contract.id}?tab=pay`, 'contract');
  await worker.tap('payslip');
  await worker.see('slip-compensation');
  await look(worker, 'slip');
  expect(await characterId(other)).toBeTruthy();
  expect(problems).toEqual([]);
  await Promise.all([boss.close(), worker.close()]);
});
