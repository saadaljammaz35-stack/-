import { expect, test } from '@playwright/test';
import { goodOf } from '@sumu/economy';
import { characterId, fund, hurry, sql } from './database.ts';
import { browserFontScale, layoutProblems } from './layout.ts';
import { Phone, url } from './phone.ts';

const GOODS = { shoes: goodOf('shoes')!.name };
const WIDTHS = [320, 414, 768] as const;

/** يفحص الشاشة الحالية على أصغر مقاس والمعتمد والجهاز اللوحي، ويرجع للمعتمد. */
async function inspect(phone: Phone, screen: string, names: readonly string[] = []) {
  const found: string[] = [];
  for (const width of WIDTHS) {
    await phone.page.setViewportSize({ width, height: width === 320 ? 568 : 896 });
    await phone.page.waitForTimeout(200);
    const problems = await layoutProblems(phone.page, { mayShorten: names });
    found.push(...problems.map((problem) => `${screen} ${width}: ${problem}`));
  }
  await phone.page.setViewportSize({ width: 414, height: 896 });
  return found;
}

const segment = (phone: Phone, name: string) =>
  phone.page.getByRole('radio', { name, exact: true }).filter({ visible: true }).last().click();

const visit = async (phone: Phone, path: string, testId: string) => {
  await phone.page.goto(`${url()}${path}`);
  await phone.see(testId);
};

test('من رأس المال إلى أول بيعة: شركة وفرع وطلب وشحنة وبيع ورواتب من الشاشات', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const phone = await Phone.open(browser);
  const { username } = await phone.register('سلطان');
  await fund(username, 60_000_000n);
  await phone.enterHome();
  await phone.shows('home-balance', '600,000 ر.س');
  const problems: string[] = [];

  await visit(phone, '/company', 'companies');
  problems.push(...(await inspect(phone, 'companies-empty')));
  await phone.tap('found-company');
  await phone.tap('sector-trade');
  problems.push(...(await inspect(phone, 'found-1')));
  await phone.tap('found-next');
  await phone.fill('company-name', 'ديرة التجارة');
  problems.push(...(await inspect(phone, 'found-2')));
  await phone.tap('found-next');
  await phone.fill('contribution', '200000');
  problems.push(...(await inspect(phone, 'found-3')));
  await phone.tap('found-next');
  await phone.see('review-left');
  problems.push(...(await inspect(phone, 'found-4')));
  await phone.tap('found-next');
  await phone.see('company');
  // 200,000 رأس مال ناقص 2,000 رسوم السجل.
  await phone.shows('company-cash', '198,000 ر.س');
  problems.push(...(await inspect(phone, 'company-new', ['ديرة التجارة'])));
  await phone.reopen();
  await phone.shows('home-balance', '400,000 ر.س');

  const id = await characterId(username);
  const [company] = await sql<{ id: string }>(
    `select company_id as id from company_shares where holder_id = $1`,
    [id],
  );
  await visit(phone, `/company/branch/new?company=${company!.id}`, 'new-branch');
  await phone.see('forecast-profit');
  problems.push(...(await inspect(phone, 'new-branch')));
  await phone.tap('place-riyadh_olaya');
  await phone.see('forecast-profit');
  await expect(phone.page.getByTestId('open-branch').last()).toBeEnabled();
  await phone.tap('open-branch');
  await phone.see('branch');
  await sql(`update branches set opens_at = now() - interval '1 minute' where company_id = $1`, [
    company!.id,
  ]);
  await hurry('business.open');
  await expect(phone.page.getByText('فاتح', { exact: true }).last()).toBeVisible({
    timeout: 15_000,
  });
  problems.push(...(await inspect(phone, 'branch-sales')));

  // طلب توريد: السعر ظاهر قبل التأكيد، والشحنة تجي للفرع نفسه.
  await phone.tap('order-stock');
  await phone.see('order-sheet');
  await segment(phone, GOODS.shoes);
  await phone.fill('order-quantity', '40');
  await expect(phone.id('sheet-action')).toContainText('اطلب بـ');
  problems.push(...(await inspect(phone, 'order-sheet')));
  await phone.tap('sheet-action');
  await expect(phone.page.getByTestId('order-sheet')).toHaveCount(0);
  await sql(
    `update shipments set due_at = now() - interval '1 minute', delay_minutes = 1
      where buyer_company = $1`,
    [company!.id],
  );
  await hurry('shipments.arrive');
  await visit(phone, '/shipments', 'shipments');
  const parcel = phone.page.locator('[data-testid^="shipment-"]').filter({ visible: true }).last();
  await expect(parcel).toContainText('وصلت', { timeout: 20_000 });
  problems.push(...(await inspect(phone, 'shipments')));
  await parcel.click();
  await phone.see('shipment-sheet');
  problems.push(...(await inspect(phone, 'shipment-sheet')));
  await phone.tap('sheet-action');
  await expect(phone.page.getByTestId('shipment-sheet')).toHaveCount(0);
  // المستلمة تنتقل لقائمة السابقة، وما تنضاف للمخزون إلا مرة.
  await phone.page
    .getByRole('radio', { name: /^السابقة/ })
    .filter({ visible: true })
    .click();
  await expect(parcel).toContainText('مستلمة');

  // ساعتين من البيع: نرجّع وقت آخر حساب، والخادم يبيع بنفسه.
  await sql(
    `update branches set ticked_through = ticked_through - interval '3 hours' where company_id = $1`,
    [company!.id],
  );
  await hurry('business.tick');
  const [branch] = await sql<{ id: string }>('select id from branches where company_id = $1', [
    company!.id,
  ]);
  await visit(phone, `/company/branch/${branch!.id}`, 'branch');
  for (const tab of ['المخزون', 'التشغيل', 'الأرقام']) {
    await segment(phone, tab);
    await phone.page.waitForTimeout(150);
    problems.push(...(await inspect(phone, `branch-${tab}`)));
  }
  await segment(phone, 'التشغيل');
  await phone.tap('staff-more');
  await phone.tap('save-branch');
  await expect(phone.page.getByTestId('save-branch')).toHaveCount(0);
  await phone.tap('upgrade');
  await phone.see('upgrade-sheet');
  problems.push(...(await inspect(phone, 'upgrade-sheet')));
  await phone.reopen();
  for (const [tab, name] of [
    ['overview', 'النظرة'],
    ['branches', 'الفروع'],
    ['team', 'الفريق'],
    ['owners', 'الملاك'],
    ['money', 'المال'],
  ] as const) {
    await visit(phone, `/company/${company!.id}?tab=${tab}`, 'company');
    await phone.page.waitForTimeout(150);
    problems.push(...(await inspect(phone, `company-${name}`, ['ديرة التجارة', 'سلطان'])));
  }
  await visit(phone, `/company/${company!.id}?tab=team`, 'company');
  await phone.tap('post-job');
  await phone.fill('job-title', 'بائع');
  await phone.fill('job-wage', '300');
  problems.push(...(await inspect(phone, 'job-sheet')));
  await phone.tap('sheet-action');
  await expect(phone.page.getByTestId('job-sheet')).toHaveCount(0);
  await expect(phone.page.getByText('بائع').last()).toBeVisible();
  await visit(phone, `/company/${company!.id}?tab=owners`, 'company');
  await phone.tap('decide');
  await phone.see('decide-sheet');
  await phone.fill('decision-amount', '1000');
  await phone.tap('sheet-action');
  await expect(phone.page.getByTestId('decide-sheet')).toHaveCount(0);
  await expect(phone.page.getByTestId('proposal').last()).toContainText('تنفّذ');
  expect(problems).toEqual([]);
  await phone.close();
});

test('سوق المدينة والعقار: شراء وبيع، ومقر، وعرض لاعب يشتريه لاعب ثاني بنفس السعر', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const [seller, buyer] = await Promise.all([Phone.open(browser), Phone.open(browser)]);
  const [{ username: sellerName }, { username: buyerName }] = await Promise.all([
    seller.register('نواف'),
    buyer.register('ريان'),
  ]);
  await Promise.all([fund(sellerName, 40_000_000n), fund(buyerName, 40_000_000n)]);
  const problems: string[] = [];

  await visit(seller, '/market', 'market');
  problems.push(...(await inspect(seller, 'market')));
  await seller.tap('good-dates');
  await seller.see('good');
  problems.push(...(await inspect(seller, 'good')));
  await seller.tap('buy-good');
  await seller.see('buy-sheet');
  problems.push(...(await inspect(seller, 'buy-sheet')));
  await seller.tap('sheet-action');
  await expect(seller.page.getByTestId('buy-sheet')).toHaveCount(0);
  await seller.see('good-owned');

  await visit(seller, '/market?tab=mine', 'market');
  await seller.tap('belonging-dates');
  await seller.see('belonging-sheet');
  problems.push(...(await inspect(seller, 'belonging-sheet')));
  await seller.tap('list-it');
  await seller.see('list-sheet');
  await seller.fill('list-price', '55');
  await seller.tap('sheet-action');
  await expect(seller.page.getByTestId('list-sheet')).toHaveCount(0);

  await visit(buyer, '/market?tab=players', 'market');
  const offer = buyer.page
    .locator('[data-testid^="listing-"]:not([data-testid="listing-search"])')
    .filter({ visible: true })
    .filter({ hasText: 'نواف' })
    .first();
  await expect(offer).toBeVisible();
  problems.push(...(await inspect(buyer, 'player-market', ['نواف'])));
  const sellerApi = await seller.client();
  const [before] = (await sellerApi('bankAccounts', {})).accounts;
  await offer.click();
  await buyer.see('listing-sheet');
  problems.push(...(await inspect(buyer, 'listing-sheet', ['نواف'])));
  await buyer.tap('sheet-action');
  await expect(buyer.page.getByTestId('listing-sheet')).toHaveCount(0);
  const [after] = (await sellerApi('bankAccounts', {})).accounts;
  // 55 ناقص عمولة 2%.
  expect(BigInt(after!.availableMinor) - BigInt(before!.availableMinor)).toBe(5_390n);

  // العقار: أرخص استوديو، مقر، ثم عرض للتأجير.
  await visit(seller, '/property', 'property');
  problems.push(...(await inspect(seller, 'property-list')));
  await segment(seller, 'خريطة');
  await seller.see('district-riyadh_olaya');
  problems.push(...(await inspect(seller, 'property-map')));
  const { items } = await sellerApi('properties', { query: { cityId: 'riyadh' } });
  const studio = items
    .filter((item) => item.type === 'studio' && item.priceMinor !== null)
    .toSorted((a, b) => Number(BigInt(a.priceMinor!) - BigInt(b.priceMinor!)))[0]!;
  await visit(seller, `/property/${studio.id}`, 'property-page');
  problems.push(...(await inspect(seller, 'property-page')));
  await seller.tap('buy-property');
  await seller.see('property-sheet');
  problems.push(...(await inspect(seller, 'property-sheet')));
  await seller.tap('sheet-action');
  await expect(seller.page.getByTestId('property-sheet')).toHaveCount(0);
  await seller.tap('set-hq');
  await expect(seller.page.getByText('مقرك').first()).toBeVisible();
  problems.push(...(await inspect(seller, 'property-mine')));
  await visit(seller, '/property?tab=mine', 'property');
  await seller.see('property-value');
  problems.push(...(await inspect(seller, 'property-tab-mine')));
  expect(problems).toEqual([]);
  await Promise.all([seller.close(), buyer.close()]);
});

test('مزاد بين لاعبين من الشاشة: مزايدة وتسوية مرة وحدة، والأصل عند الفايز', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const [seller, buyer] = await Promise.all([Phone.open(browser), Phone.open(browser)]);
  const [{ username: sellerName }, { username: buyerName }] = await Promise.all([
    seller.register('فيصل'),
    buyer.register('هيا'),
  ]);
  await Promise.all([fund(sellerName, 10_000_000n), fund(buyerName, 10_000_000n)]);
  const problems: string[] = [];
  await visit(seller, '/market/watch', 'good');
  await seller.tap('buy-good');
  await seller.tap('sheet-action');
  await expect(seller.page.getByTestId('buy-sheet')).toHaveCount(0);
  await visit(seller, '/market?tab=mine', 'market');
  await seller.tap('belonging-watch');
  await seller.tap('auction-it');
  await seller.see('auction-sheet');
  await seller.fill('auction-start', '500');
  await seller.fill('auction-reserve', '550');
  problems.push(...(await inspect(seller, 'auction-sheet')));
  await seller.tap('auction-hours-6');
  await seller.tap('sheet-action');
  await expect(seller.page.getByTestId('auction-sheet')).toHaveCount(0);

  await visit(buyer, '/auctions', 'auctions');
  problems.push(...(await inspect(buyer, 'auctions')));
  const buyerApi = await buyer.client();
  const mine = (await buyerApi('auctions', {})).open.find((item) => item.seller === 'فيصل')!;
  await buyer.tap(`auction-${mine.reference}`);
  await buyer.see('auction');
  problems.push(...(await inspect(buyer, 'auction')));
  await buyer.tap('bid');
  await buyer.see('bid-sheet');
  await buyer.fill('bid-amount', '600');
  problems.push(...(await inspect(buyer, 'bid-sheet')));
  await buyer.tap('sheet-action');
  await expect(buyer.page.getByTestId('bid-sheet')).toHaveCount(0);
  await buyer.shows('auction-top', '600 ر.س');

  const id = await characterId(sellerName);
  await sql(
    `update auctions set ends_at = now() - interval '1 second'
      where seller_id = $1 and status = 'open'`,
    [id],
  );
  await hurry('auctions.close');
  await visit(buyer, '/market?tab=mine', 'market');
  await expect
    .poll(async () => (await buyerApi('belongings', {})).items.map((item) => item.goodId), {
      timeout: 20_000,
    })
    .toContain('watch');
  // 100,000 بداية: دفع 600 ورسوم الفوز 5%.
  const { accounts } = await buyerApi('bankAccounts', {});
  expect(accounts[0]!.ledgerMinor).toBe(String(10_000_000 - 63_000));
  expect(problems).toEqual([]);
  await Promise.all([seller.close(), buyer.close()]);
});

test('شاشات الاقتصاد بخط مكبّر مرة ونصف على أصغر مقاس', async ({ browser }) => {
  test.setTimeout(120_000);
  const phone = await Phone.open(browser, { width: 320, height: 568 });
  const { username } = await phone.register('جود');
  await fund(username, 40_000_000n);
  await browserFontScale(phone.page, 1.5);
  const problems: string[] = [];
  for (const [path, id] of [
    ['/market', 'market'],
    ['/market/coffee', 'good'],
    ['/market?tab=players', 'market'],
    ['/market?tab=mine', 'market'],
    ['/market?tab=trades', 'market'],
    ['/property', 'property'],
    ['/auctions', 'auctions'],
    ['/company', 'companies'],
    ['/company/new', 'found'],
    ['/shipments', 'shipments'],
  ] as const) {
    await visit(phone, path, id);
    await phone.page.waitForTimeout(350);
    problems.push(...(await layoutProblems(phone.page)).map((problem) => `${path}: ${problem}`));
  }
  expect(problems).toEqual([]);
  await phone.close();
});
