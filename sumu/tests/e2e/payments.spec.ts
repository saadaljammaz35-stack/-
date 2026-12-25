import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { characterId, fund, hurry, sql } from './database.ts';
import { Phone } from './phone.ts';
import { inspect, segment, visit } from './steps.ts';

const once = () => ({ idempotencyKey: randomUUID() });

test('تحويل مجدول من الشاشة: ما ينخصم قبل موعده، ويتنفذ مرة، ويتلغي', async ({ browser }) => {
  test.setTimeout(120_000);
  const [sender, receiver] = await Promise.all([Phone.open(browser), Phone.open(browser)]);
  const [{ username }] = await Promise.all([sender.register('هشام'), receiver.register('لينا')]);
  await fund(username, 100_000n);
  await Promise.all([sender.enterHome(), receiver.enterHome()]);
  const no = await receiver.publicNo();
  const problems: string[] = [];
  await sender.openTransfer();
  await sender.addBeneficiary(no);
  problems.push(...(await inspect(sender, 'transfer', ['لينا'])));
  await sender.tap('open-schedules');
  await sender.see('schedules');
  problems.push(...(await inspect(sender, 'schedules-empty')));

  await sender.tap('new-schedule');
  await sender.see('schedule-new');
  await expect(sender.id('sheet-action')).toBeDisabled();
  await segment(sender, /لينا/);
  await sender.fill('schedule-amount', '150');
  await segment(sender, 'كل يوم');
  await sender.tap('schedule-day-more');
  problems.push(...(await inspect(sender, 'schedule-new', ['لينا'])));
  await sender.tap('sheet-action');
  await expect(sender.page.getByTestId('schedule-new')).toHaveCount(0);
  await expect.poll(() => sender.rows('schedule-row')).toHaveLength(1);
  expect((await sender.rows('schedule-row'))[0]).toContain('كل يوم');
  problems.push(...(await inspect(sender, 'schedules', ['لينا'])));
  const client = await sender.client();
  const balance = async () => (await client('bankAccounts', {})).accounts[0]!.availableMinor;
  expect(await balance()).toBe('100000');

  // نقدّم الموعد نفسه، والعامل الحقيقي ينفذه.
  const owner = await characterId(username);
  await sql(
    `update transfer_schedules set next_at = now() - interval '1 minute' where owner_id = $1`,
    [owner],
  );
  await hurry('transfers.scheduled');
  await receiver.see('toast');
  await receiver.shows('home-balance', '150 ر.س');
  expect(await balance()).toBe('85000');
  await sender.tap('schedule-row');
  await sender.see('schedule-sheet');
  await expect(sender.page.getByText(/آخر موعد .*: تنفذ/).last()).toBeVisible();
  problems.push(...(await inspect(sender, 'schedule-sheet', ['لينا'])));
  await sender.tap('sheet-action');
  await sender.page.getByText('إلغاء الجدولة', { exact: true }).last().click();
  await expect(sender.page.getByText('انلغت الجدولة').last()).toBeVisible();
  await receiver.reopen();
  await receiver.shows('home-balance', '150 ر.س');
  expect(problems).toEqual([]);
  await Promise.all([sender.close(), receiver.close()]);
});

test('طلب دفع برمز: فتحه ما يخصم، والدفع بمراجعة وإيصال مرة وحدة', async ({ browser }) => {
  test.setTimeout(120_000);
  const [owner, payer] = await Promise.all([Phone.open(browser), Phone.open(browser)]);
  const [, { username }] = await Promise.all([owner.register('مشاري'), payer.register('جود')]);
  await fund(username, 50_000n);
  await Promise.all([owner.enterHome(), payer.enterHome()]);
  const problems: string[] = [];
  await owner.openTransfer();
  await owner.tap('open-requests');
  await owner.see('requests');
  problems.push(...(await inspect(owner, 'requests-empty')));
  await owner.tap('new-request');
  await owner.fill('request-amount', '120');
  await owner.fill('request-note', 'نصيبك من الرحلة');
  problems.push(...(await inspect(owner, 'request-new')));
  await owner.tap('sheet-action');
  await owner.see('share-request');
  const code = await owner.text('request-code-value');
  expect(code).toMatch(/[0-9A-HJKMNP-TV-Z]{8}/);
  problems.push(...(await inspect(owner, 'request-mine')));

  await payer.openTransfer();
  await payer.tap('open-requests');
  // يقبل الرمز بحروف صغيرة مثل ما ينكتب من الجوال.
  await payer.fill('request-code', code.match(/[0-9A-HJKMNP-TV-Z]{8}/)![0].toLowerCase());
  await payer.tap('open-request');
  await payer.shows('request-to', 'مشاري');
  await payer.shows('request-total', '120 ر.س');
  problems.push(...(await inspect(payer, 'request-pay')));
  await payer.tap('pay-request');
  await payer.see('review');
  await payer.shows('review-name', 'مشاري');
  await payer.see('nothing-debited');
  await payer.tap('confirm-transfer');
  await payer.see('receipt');
  await owner.see('toast');
  await expect(owner.page.getByText('مكتمل', { exact: true }).last()).toBeVisible();
  await owner.reopen();
  await owner.shows('home-balance', '120 ر.س');
  await payer.reopen();
  await payer.shows('home-balance', '380 ر.س');
  expect(problems).toEqual([]);
  await Promise.all([owner.close(), payer.close()]);
});

test('خزينة الشركة: عميل يدفع لها، والمالك يحوّل منها، وكل عملية باسم من نفذها', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const [boss, customer] = await Promise.all([Phone.open(browser), Phone.open(browser)]);
  const [bossAccount, customerAccount] = await Promise.all([
    boss.register('أبو خالد'),
    customer.register('ريما'),
  ]);
  await fund(bossAccount.username, 60_000_000n);
  await fund(customerAccount.username, 200_000n);
  await Promise.all([boss.enterHome(), customer.enterHome()]);
  const customerNo = await customer.publicNo();
  const client = await boss.client();
  const name = `رواد ${randomUUID().slice(0, 6)}`;
  await client(
    'foundCompany',
    {
      body: {
        name,
        sector: 'trade',
        form: 'sole',
        logo: 'store',
        colour: '#0B7A5E',
        bio: '',
        contributionMinor: '20000000',
        sharePpm: 1_000_000,
        partners: [],
      },
    },
    once(),
  );
  const { companies } = await client('companies', {});
  const company = companies[0]!;
  const problems: string[] = [];

  await customer.openTransfer();
  await customer.tap('open-pay-company');
  await customer.fill('company-search', name);
  await customer.tap(`pay-company-${company.publicNo}`);
  await customer.fill('pay-value', '500');
  await customer.fill('pay-note', 'فاتورة 12');
  problems.push(...(await inspect(customer, 'pay-form', [name])));
  await customer.tap('sheet-action');
  await customer.see('pay-sheet');
  await expect(customer.id('sheet-action')).toBeEnabled();
  problems.push(...(await inspect(customer, 'pay-sheet', [name])));
  await customer.tap('sheet-action');
  await expect(customer.page.getByTestId('pay-sheet')).toHaveCount(0);
  await customer.reopen();
  await customer.shows('home-balance', '1,500 ر.س');

  await visit(boss, `/company/treasury?id=${company.id}`, 'treasury');
  await expect.poll(() => boss.rows('treasury-row')).toHaveLength(0);
  await expect(boss.page.getByText(/نفذها ريما/).last()).toBeVisible();
  await boss.tap('treasury-send');
  await boss.see('send-money');
  problems.push(...(await inspect(boss, 'send-money')));
  await boss.fill('player-search', customerNo);
  await boss.tap(`player-${customerNo}`);
  await boss.fill('pay-value', '1000');
  await boss.tap('sheet-action');
  await boss.see('pay-sheet');
  await expect(boss.id('sheet-action')).toBeEnabled();
  await boss.tap('sheet-action');
  await expect(boss.page.getByTestId('pay-sheet')).toHaveCount(0);
  await expect(boss.page.getByText(/نفذها أبو خالد/).last()).toBeVisible();
  problems.push(...(await inspect(boss, 'treasury', ['ريما', name])));
  await customer.shows('home-balance', '2,500 ر.س');
  expect(problems).toEqual([]);
  await Promise.all([boss.close(), customer.close()]);
});
