import { type Browser, expect, type Page, test } from '@playwright/test';
import { characterId, fund, sql } from './database.ts';
import { Phone, url } from './phone.ts';
import { inspect, segment, visit } from './steps.ts';

const key = () => ({ idempotencyKey: crypto.randomUUID() });

async function panel(browser: Browser, role: 'owner' | 'auditor'): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1180, height: 900 } });
  context.setDefaultTimeout(10_000);
  const page = await context.newPage();
  await page.goto(`${url()}/panel/`);
  await page.getByLabel('اسم المستخدم').fill(`e2e_${role}`);
  await page.getByLabel('كلمة المرور').fill(process.env['E2E_ADMIN_PASSWORD']!);
  await page.getByRole('button', { name: 'دخول' }).click();
  await expect(page.getByRole('button', { name: 'خروج' })).toBeVisible();
  return page;
}

test('شكل الجوال: الخلفية وترتيب البطاقات والقفل تنحفظ بعد إعادة الفتح', async ({ browser }) => {
  const phone = await Phone.open(browser);
  await phone.register('ذويق');
  await phone.enterHome();
  await expect(phone.page.getByTestId('wallpaper')).toHaveCount(0);
  await visit(phone, '/settings', 'settings');
  await phone.tap('open-look');
  await phone.see('look');
  const problems = await inspect(phone, 'شكل الجوال');
  await phone.tap('wallpaper-dunes');
  await phone.tap('widget-toggle-news');
  await phone.tap('widget-up-news');
  await phone.tap('lock-toggle');
  const api = await phone.client();
  await expect
    .poll(async () => {
      const { phone: saved } = await api('home', {});
      return [saved.wallpaper, saved.widgets, saved.lockScreen];
    })
    .toEqual(['dunes', ['trip', 'contest', 'news', 'income'], true]);

  // المحفوظ في الجهاز ينكتب بعد لحظة من التغيير.
  await expect
    .poll(() => phone.page.evaluate(() => JSON.stringify({ ...localStorage })))
    .toMatch(/lockScreen[\\"]*:true/);

  // الفتح من جديد يبدأ بالقفل وما يكشف رصيد، ثم الرئيسية بخلفيتها وبطاقاتها.
  await phone.reopen();
  await phone.see('lock-screen');
  expect(await phone.text('lock-screen')).not.toMatch(/ر\.س/);
  problems.push(...(await inspect(phone, 'القفل')));
  await phone.tap('unlock');
  await expect(phone.page.getByTestId('lock-screen')).toHaveCount(0);
  await phone.see('home');
  await expect(phone.id('wallpaper')).toBeVisible();
  await phone.see('widget-news');
  problems.push(...(await inspect(phone, 'الرئيسية')));
  expect(problems).toEqual([]);

  await visit(phone, '/settings/look', 'look');
  await phone.tap('unlock');
  await phone.tap('lock-toggle');
  await phone.tap('wallpaper-none');
  await expect.poll(async () => (await api('home', {})).phone.lockScreen).toBe(false);
  await phone.reopen();
  await phone.see('home');
  await expect(phone.page.getByTestId('lock-screen')).toHaveCount(0);
  await phone.close();
});

test('الأصوات: مقفلة من البداية، وتشغيلها يحمّل الصوت بدون أخطاء', async ({ browser }) => {
  const phone = await Phone.open(browser);
  const sounds: number[] = [];
  phone.page.on('response', (response) => {
    if (response.url().includes('.wav')) sounds.push(response.status());
  });
  await phone.register('سميع');
  await phone.enterHome();
  await visit(phone, '/settings', 'settings');
  expect(sounds).toEqual([]);
  await phone.tap('sounds');
  await expect.poll(() => sounds.length).toBeGreaterThan(0);
  expect(sounds.every((status) => status === 200 || status === 206)).toBe(true);
  await phone.close();
});

test('الملاحظات: تنكتب وتنبحث وتنعدل وتنحذف، والخروج يسأل قبل ضياع الكلام', async ({ browser }) => {
  const phone = await Phone.open(browser);
  await phone.register('كاتب');
  await visit(phone, '/notes', 'notes');
  const problems = await inspect(phone, 'الملاحظات الفاضية');
  await phone.tap('add-note');
  await phone.see('note-editor');
  problems.push(...(await inspect(phone, 'كتابة ملاحظة')));
  await phone.fill('note-body', 'مورد القهوة\nيرد بعد العصر');
  await phone.tap('back');
  await phone.see('confirm-sheet');
  await phone.page.keyboard.press('Escape');
  await phone.tap('pin-note');
  await phone.tap('save-note');
  await phone.see('notes');
  await expect(phone.id('note-row')).toContainText('مورد القهوة');
  await expect(phone.id('note-row')).toContainText('يرد بعد العصر');
  await phone.fill('notes-search', 'شاي');
  await expect(phone.page.getByTestId('note-row').filter({ visible: true })).toHaveCount(0);
  await phone.fill('notes-search', 'قهوة');
  problems.push(...(await inspect(phone, 'الملاحظات')));
  await phone.tap('note-row');
  await phone.fill('note-body', 'مورد الشاي');
  await phone.tap('save-note');
  await phone.see('notes');
  const api = await phone.client();
  expect((await api('notes', {})).items).toMatchObject([{ body: 'مورد الشاي', pinned: true }]);
  await phone.fill('notes-search', '');
  await phone.tap('note-row');
  await phone.tap('delete-note');
  await phone.tap('confirm-action');
  await phone.see('notes');
  await expect.poll(async () => (await api('notes', {})).items).toEqual([]);
  expect(problems).toEqual([]);
  await phone.close();
});

test('أدوات التاجر: أرقامها نفس أرقام الخادم والمعادلات', async ({ browser }) => {
  const phone = await Phone.open(browser);
  await phone.register('حاسب');
  await visit(phone, '/trader', 'trader');
  await phone.fill('trader-cost', '40');
  await phone.fill('trader-price', '55');
  await phone.fill('trader-extra', '30');
  await phone.shows('trader-profit', '120 ر.س');
  const problems = await inspect(phone, 'حاسبة الربح');
  await phone.tap('trader-players');
  const api = await phone.client();
  const { feeBps } = await api('listings', { query: { kind: 'belonging' } });
  const after = 120 - (550 * feeBps) / 10_000;
  await expect
    .poll(async () => Number((await phone.text('trader-profit')).replace(/[^0-9.]/g, '')))
    .toBeCloseTo(after, 2);

  await segment(phone, 'الموردين');
  await phone.see('supplier-local');
  await phone.see('supplier-international');
  problems.push(...(await inspect(phone, 'الموردين')));
  await phone.tap('pick-good');
  await phone.see('good-sheet');
  await phone.tap('pick-coffee');
  await expect(phone.id('pick-good')).toContainText('قهوة');

  await segment(phone, 'الأسعار');
  const { goods } = await api('cityMarket', {});
  await expect(phone.page.locator('[data-testid^="price-"]').filter({ visible: true })).toHaveCount(
    goods.length,
  );
  problems.push(...(await inspect(phone, 'الأسعار')));

  await segment(phone, 'العملات');
  await phone.fill('trader-fx', '1000');
  await phone.see('trader-fx-result');
  problems.push(...(await inspect(phone, 'العملات')));
  expect(problems).toEqual([]);
  await phone.close();
});

test('الألعاب: الكاشير يحسب الصح والغلط، والرصيد ما يتغير', async ({ browser }) => {
  const phone = await Phone.open(browser);
  await phone.register('لعّيب');
  await visit(phone, '/games', 'games');
  const problems = await inspect(phone, 'الألعاب');
  await phone.tap('open-cashier');
  await phone.see('cashier');
  await phone.tap('cashier-start');
  await phone.see('cashier-due');
  problems.push(...(await inspect(phone, 'الكاشير')));
  const riyals = async (id: string) => Number((await phone.text(id)).replace(/[^0-9.]/g, ''));
  for (let customer = 1; customer <= 3; customer += 1) {
    let left = (await riyals('cashier-paid')) - (await riyals('cashier-due'));
    if (customer === 1) {
      await phone.tap('note-100');
      await phone.tap('give-change');
      await expect(phone.id('cashier-given')).toBeVisible();
      await expect(phone.page.getByText(/^(زايد|ناقص)/).last()).toBeVisible();
      await phone.tap('clear-notes');
    }
    for (const note of [100, 50, 20, 10, 5, 2, 1]) {
      while (left >= note) {
        await phone.tap(`note-${note}`);
        left -= note;
      }
    }
    await phone.tap('give-change');
    await expect(phone.id('cashier-score')).toContainText(
      ['نقطة', 'نقطتين', '3 نقاط'][customer - 1]!,
    );
  }
  const api = await phone.client();
  expect((await api('home', {})).account.ledgerMinor).toBe('0');
  await phone.tap('back');
  await phone.see('games');
  await phone.tap('open-practice');
  await phone.see('contest-play');
  expect(problems).toEqual([]);
  await phone.close();
});

test('طلب شراء: المشتري يحجز الثمن، والبائع يبيعه من بضاعته، والفلوس توصل', async ({ browser }) => {
  const [buyer, seller] = [await Phone.open(browser), await Phone.open(browser)];
  const [{ username }, { username: sellerName }] = await Promise.all([
    buyer.register('طالب'),
    seller.register('عنده بضاعة'),
  ]);
  await Promise.all([fund(username, 100_000n), fund(sellerName, 1_000_000n)]);
  const shop = await seller.client();
  const { goods } = await shop('cityMarket', {});
  const good = goods.find(({ id }) => id === 'coffee')!;
  await shop(
    'buyGood',
    {
      body: {
        goodId: good.id,
        quantity: 5,
        unitMinor: good.priceMinor,
        branchId: null,
        delivery: false,
      },
    },
    key(),
  );

  await visit(buyer, '/market?tab=wanted', 'market');
  const problems = await inspect(buyer, 'طلبات الشراء');
  await buyer.tap('add-wanted');
  await buyer.tap('pick-coffee');
  await buyer.see('ask-sheet');
  await buyer.fill('ask-quantity', '3');
  await buyer.fill('ask-price', '20');
  problems.push(...(await inspect(buyer, 'طلب جديد')));
  await buyer.tap('sheet-action');
  await expect(buyer.id('wanted-row')).toContainText('مفتوح');
  const api = await buyer.client();
  expect((await api('home', {})).account.availableMinor).toBe('94000');

  await visit(seller, '/market?tab=wanted', 'market');
  const row = seller.page
    .getByTestId('wanted-row')
    .filter({ visible: true, hasText: 'طالب' })
    .first();
  await row.click();
  await seller.see('wanted-sheet');
  await seller.tap('wanted-quantity-more');
  problems.push(...(await inspect(seller, 'بيع لطلب')));
  const before = BigInt((await shop('home', {})).account.ledgerMinor);
  await seller.tap('sheet-action');
  await expect(seller.page.getByTestId('wanted-sheet')).toHaveCount(0);
  const { feeBps } = await shop('wantedList', { query: {} });
  const net = 4_000n - (4_000n * BigInt(feeBps)) / 10_000n;
  expect(BigInt((await shop('home', {})).account.ledgerMinor) - before).toBe(net);

  await expect(buyer.id('wanted-row')).toContainText('1');
  await buyer.tap('wanted-row');
  await buyer.see('wanted-mine');
  await buyer.tap('sheet-action');
  await expect.poll(async () => (await api('home', {})).account.availableMinor).toBe('96000');
  expect((await api('belongings', {})).items).toMatchObject([{ goodId: 'coffee', quantity: 2 }]);
  expect(problems).toEqual([]);
  await Promise.all([buyer.close(), seller.close()]);
});

test('الإيقاف المؤقت: اللاعب يشوف النص بدل خطأ، والقراءة تشتغل، والتشغيل يرجعها', async ({
  browser,
}) => {
  const phone = await Phone.open(browser);
  const { username } = await phone.register('زائر');
  await fund(username, 100_000n);
  await phone.enterHome();
  const page = await panel(browser, 'owner');
  await page.getByRole('link', { name: 'الوحدات', exact: true }).click();
  const row = page.locator('[data-area="perks"]');
  await row.getByRole('button', { name: 'أوقف' }).click();
  await page.getByLabel('النص اللي يقرأه اللاعب').fill('نحدّث الخدمة ونرجع بعد ساعة');
  await page.getByLabel('السبب').fill('صيانة مجدولة للخدمة');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^إيقاف/ })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await phone.reopen();
  await expect(phone.id('paused-notice')).toContainText('نحدّث الخدمة ونرجع بعد ساعة');
  const problems = await inspect(phone, 'الرئيسية مع وحدة موقفة');
  await visit(phone, '/perks?kind=telecom', 'perks-telecom');
  await phone.page.locator('[data-testid^="perk-"]').filter({ visible: true }).first().click();
  await phone.see('perk-sheet');
  await phone.tap('sheet-action');
  await expect(phone.id('perk-sheet')).toContainText('نحدّث الخدمة ونرجع بعد ساعة');

  await row.getByRole('button', { name: 'رجّعها' }).click();
  await page.getByLabel('السبب').fill('خلصت الصيانة');
  await page.getByRole('dialog').getByRole('button', { name: /^رجوع/ }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await phone.tap('sheet-action');
  await expect(phone.page.getByTestId('perk-sheet')).toHaveCount(0);
  await visit(phone, '/', 'home');
  await expect(phone.page.getByTestId('paused-notice')).toHaveCount(0);
  expect(problems).toEqual([]);
  await phone.close();
});

test('المراجعة الثانية: تعويض كبير ينتظر، وصاحبه ما يعتمده، والرفض ما يحرّك ريال', async ({
  browser,
}) => {
  const phone = await Phone.open(browser);
  const { username } = await phone.register('متضرر كبير');
  await phone.enterHome();
  const publicNo = await phone.publicNo();
  const page = await panel(browser, 'owner');
  await page.getByRole('link', { name: 'اللاعبون' }).click();
  await page.getByPlaceholder('رقم اللاعب أو اسمه').fill(publicNo);
  await page.getByRole('link', { name: publicNo }).click();
  await page.getByRole('button', { name: 'تعويض ببلاغ' }).click();
  await page.getByLabel('المبلغ بالريال').fill('250000');
  await page.getByLabel('رقم البلاغ').fill('T-9001');
  await page.getByLabel('السبب').fill('تعويض كبير يحتاج مراجعة');
  await page.getByRole('dialog').getByRole('button').last().click();
  await expect(page.getByRole('status')).toBeVisible();
  const entries = () =>
    sql(
      `select 1 from ledger_transactions t join ledger_postings p on p.transaction_id = t.id
       join bank_accounts b on b.ledger_account_id = p.account_id where b.character_id = $1`,
      [id],
    );
  const id = await characterId(username);
  expect(await entries()).toEqual([]);

  await page.getByRole('link', { name: 'المراجعة', exact: true }).click();
  const row = page.locator('[data-approval]').filter({ hasText: 'تعويض كبير يحتاج مراجعة' });
  await expect(row).toBeVisible();
  await expect(row.getByRole('button', { name: 'اعتمد' })).toHaveCount(0);
  const auditor = await panel(browser, 'auditor');
  await auditor.getByRole('link', { name: 'المراجعة', exact: true }).click();
  await expect(auditor.locator('[data-approval]').first()).toBeVisible();
  await expect(auditor.locator('[data-approval]').getByRole('button')).toHaveCount(0);
  await row.getByRole('button').last().click();
  await page.getByLabel('السبب').fill('المبلغ غير صحيح');
  await page.getByRole('dialog').getByRole('button').last().click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await entries()).toEqual([]);
  await phone.close();
});
