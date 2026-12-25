import { expect, test } from '@playwright/test';
import { CREDIT_POLICY } from '@sumu/economy';
import { characterId, fund, hurry, sql } from './database.ts';
import { browserFontScale, layoutProblems } from './layout.ts';
import { Phone } from './phone.ts';
import { inspect, segment, visit } from './steps.ts';

const { points } = CREDIT_POLICY;

const gone = (phone: Phone, testId: string) =>
  expect(phone.page.getByTestId(testId)).toHaveCount(0);

/** شخصية برصيد جاهز، وفاحص شاشات يجمع الملاحظات كلها. */
async function start(phone: Phone, name: string, amountMinor: bigint) {
  const { username } = await phone.register(name);
  await fund(username, amountMinor);
  await phone.enterHome();
  const problems: string[] = [];
  const check = async (screen: string, names: readonly string[] = []) => {
    problems.push(...(await inspect(phone, screen, [name, ...names])));
  };
  return { username, id: await characterId(username), api: await phone.client(), problems, check };
}

test('السفر من الشاشة: حجز لجدة وعدّاد على الرئيسية ووصول، ومركبة وخدمات حكومية وصرف عملة', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const phone = await Phone.open(browser);
  const { id, api, problems, check } = await start(phone, 'سلطان', 80_000_000n);

  await visit(phone, '/travel', 'travel');
  await check('travel');
  await phone.tap('city-london');
  await phone.see('destination');
  await check('destination-closed');
  await visit(phone, '/travel/jeddah', 'destination');
  await check('destination');
  await phone.page.locator('[data-testid^="flight-"]').filter({ visible: true }).first().click();
  await phone.see('book-sheet');
  await check('book-sheet');
  await phone.tap('sheet-action');
  await phone.see('trip');
  await check('trip');
  expect((await api('travel', {})).open).toHaveLength(1);
  await visit(phone, '/', 'home-trip');
  await check('home-trip');
  await sql(
    `update trips set departs_at = now() - interval '2 hours', arrives_at = now() - interval '1 minute'
      where character_id = $1`,
    [id],
  );
  await hurry('trips.land');
  await expect
    .poll(async () => (await api('travel', {})).city.id, { timeout: 20_000 })
    .toBe('jeddah');
  await visit(phone, '/travel', 'travel');
  await expect(phone.id('where-now')).toContainText('جدة');

  await visit(phone, '/garage', 'garage');
  await check('garage-empty');
  await visit(phone, '/garage?tab=market', 'garage');
  await phone.see('offer-nasma');
  await check('garage-market');
  await phone.tap('offer-nasma');
  await phone.see('buy-vehicle-sheet');
  await check('buy-vehicle');
  await phone.tap('sheet-action');
  await gone(phone, 'buy-vehicle-sheet');
  const [car] = (await api('garage', { query: {} })).items;
  expect(car).toBeDefined();
  await visit(phone, `/garage/${car!.id}`, 'vehicle');
  await check('vehicle');
  for (const action of ['sell', 'repair', 'insure', 'inspect', 'move']) {
    const button = phone.page.getByTestId(`vehicle-${action}`).filter({ visible: true });
    if ((await button.count()) === 0 || !(await button.last().isEnabled())) continue;
    await button.last().click();
    await phone.see(`${action}-sheet`);
    await check(`${action}-sheet`);
    if (action === 'insure') {
      await phone.tap('sheet-action');
      await gone(phone, 'insure-sheet');
    } else {
      await phone.page.keyboard.press('Escape');
      await gone(phone, `${action}-sheet`);
    }
  }

  await visit(phone, '/government', 'government');
  await check('government');
  await phone.tap('service-passport');
  await phone.see('service-sheet');
  await check('service-sheet');
  await phone.tap('sheet-action');
  await gone(phone, 'service-sheet');
  await sql(
    `update service_requests set due_at = now() - interval '1 second' where character_id = $1`,
    [id],
  );
  await hurry('government.decide');
  await expect
    .poll(async () => (await api('government', {})).documents.map(({ kind }) => kind), {
      timeout: 20_000,
    })
    .toContain('passport');
  await visit(phone, '/government', 'government');
  for (const tab of await phone.page.getByRole('radio').filter({ visible: true }).all()) {
    await tab.click();
    await check(`government-${await tab.innerText()}`);
  }

  await visit(phone, '/bank/fx', 'fx');
  await check('fx-one-account');
  await api(
    'openAccount',
    { body: { name: 'حساب الدرهم', currency: 'AED' } },
    { idempotencyKey: crypto.randomUUID() },
  );
  await visit(phone, '/bank/fx', 'fx');
  await phone.fill('fx-amount', '1000');
  await check('fx');
  await phone.tap('fx-quote');
  await phone.see('fx-sheet');
  await check('fx-sheet');
  await phone.tap('sheet-action');
  await gone(phone, 'fx-sheet');
  const dirham = (await api('bankAccounts', {})).accounts.find(
    ({ currency }) => currency === 'AED',
  );
  expect(BigInt(dirham!.availableMinor)).toBeGreaterThan(90_000n);
  await visit(phone, '/perks?kind=health', 'perks-health');
  await check('perks-health');
  await phone.page.locator('[data-testid^="perk-"]').filter({ visible: true }).first().click();
  await phone.see('perk-sheet');
  await check('perk-sheet');
  await phone.tap('sheet-action');
  await gone(phone, 'perk-sheet');
  await visit(phone, '/perks?kind=hospitality', 'perks-hospitality');
  await check('perks-hospitality');
  await visit(phone, '/perks?kind=telecom', 'perks-telecom');
  await check('perks-telecom');
  await visit(phone, '/documents', 'documents');
  await check('documents');
  await visit(phone, '/city', 'city');
  await check('city');
  expect(problems).toEqual([]);
  await phone.close();
});

test('التمويل والبنوك من الشاشة: عرض وعقد وقسط، وبنك خاص يفتحه لاعب ويديره', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const phone = await Phone.open(browser);
  const { id, api, problems, check } = await start(phone, 'منيرة', 12_000_000_000n);

  await visit(phone, '/bank/finance', 'finance');
  await check('finance');
  await phone.tap('open-credit');
  await phone.see('credit');
  await check('credit');
  // بدون دخل مسجل ما فيه تمويل شخصي، والسبب مكتوب. تمويل العقار ضمانه العقار نفسه.
  await visit(phone, '/bank/finance/apply?product=personal', 'apply');
  await check('apply-blocked');
  const { items } = await api('properties', { query: { cityId: 'riyadh' } });
  const studio = items
    .filter((item) => item.type === 'studio' && item.priceMinor !== null)
    .toSorted((a, b) => Number(BigInt(a.priceMinor!) - BigInt(b.priceMinor!)))[0]!;
  await visit(phone, `/property/${studio.id}`, 'property-page');
  await phone.tap('finance-property');
  await phone.see('apply');
  await phone.fill('loan-amount', String(Number(BigInt(studio.priceMinor!) / 200n)));
  await check('apply');
  await phone.tap('quote-loan');
  await phone.see('contract-sheet');
  await check('contract-sheet');
  await phone.tap('sheet-action');
  await gone(phone, 'contract-sheet');
  await phone.see('loan');
  await check('loan');
  const [loan] = (await api('financing', { query: {} })).loans;
  expect(loan).toMatchObject({ product: 'property', currency: 'SAR' });
  await phone.tap('pay-loan');
  await phone.see('pay-loan-sheet');
  await check('pay-loan-sheet');
  await phone.tap('sheet-action');
  await gone(phone, 'pay-loan-sheet');
  const paid = (await api('financing', { query: {} })).loans[0]!;
  expect(BigInt(paid.leftMinor)).toBeLessThan(BigInt(loan!.leftMinor));
  for (const sheet of ['settle', 'reschedule'] as const) {
    const button = phone.page.getByTestId(`${sheet}-loan`).filter({ visible: true });
    if ((await button.count()) === 0) continue;
    await button.last().click();
    await phone.see(`${sheet}-sheet`);
    await check(`${sheet}-sheet`);
    await phone.page.keyboard.press('Escape');
    await gone(phone, `${sheet}-sheet`);
  }
  await visit(phone, '/contracts', 'contracts');
  await phone.see(`loan-${loan!.reference}`);
  await check('contracts');

  await visit(phone, '/bank/banks', 'banks');
  await check('banks');
  await visit(phone, '/bank/banks/mada', 'bank-page');
  await phone.see('open-account-here');
  await check('bank-page');
  await phone.tap('open-account-here');
  await phone.see('new-account');
  await check('new-account-here');

  // قبل السجل الممتاز الزر مقفل وتحته السبب.
  await visit(phone, '/bank/banks/new', 'found-bank-screen');
  await phone.fill('bank-name', 'بنك الديرة');
  await expect(phone.id('confirm-found')).toBeDisabled();
  await sql(
    `insert into credit_events
       (id, world_id, party_kind, party_id, kind, subject, points, source_key, created_at)
     select gen_random_uuid(), world_id, 'character', id, kind, 'سجل للاختبار', points,
            'e2e:' || id || kind || turn, now()
       from characters, generate_series(1, 30) as turn,
            (values ('instalment_paid', $2::int), ('loan_closed', $3::int)) as event (kind, points)
      where id = $1`,
    [id, points.instalment_paid, points.loan_closed],
  );
  await visit(phone, '/bank/banks/new', 'found-bank-screen');
  await phone.fill('bank-name', 'بنك الديرة');
  await phone.fill('bank-slogan', 'قريب منك');
  await check('found-bank');
  await phone.tap('confirm-found');
  await phone.see('confirm-sheet');
  await check('confirm-found', ['بنك الديرة']);
  await phone.tap('confirm-action');
  await expect
    .poll(async () => (await api('banks', {})).items.some(({ managed }) => managed))
    .toBe(true);
  const mine = (await api('banks', {})).items.find((bank) => bank.managed)!;
  await visit(phone, `/bank/banks/desk/${mine.id}`, 'bank-desk');
  await check('bank-desk', ['بنك الديرة']);
  for (const sheet of ['prices', 'tellers', 'capital', 'branch', 'manager'] as const) {
    await phone.tap(`desk-${sheet}`);
    await phone.see(`${sheet}-sheet`);
    await check(`desk-${sheet}`, ['بنك الديرة']);
    await phone.page.keyboard.press('Escape');
    await gone(phone, `${sheet}-sheet`);
  }
  // بطاقات البنك بشروط صاحبه.
  await phone.tap('bank-card-gold');
  await phone.see('card-terms-sheet');
  await phone.fill('card-terms-name', 'الصقر');
  await phone.tap('card-terms-cashback-more');
  await check('desk-card', ['بنك الديرة', 'الصقر']);
  await phone.tap('sheet-action');
  await gone(phone, 'card-terms-sheet');
  await expect
    .poll(
      async () =>
        (await api('bank', { params: { id: mine.id } })).cards.map(({ name, cashbackBps }) => [
          name,
          cashbackBps,
        ])[0],
    )
    .toEqual(['الصقر', 60]);
  await visit(phone, `/bank/banks/${mine.id}`, 'bank-page');
  await check('my-bank-page', ['بنك الديرة']);
  expect(problems).toEqual([]);
  await phone.close();
});

test('الأسهم من الشاشة: شراء وبيع ومحفظة وتنبيه، وطرح شركة لاعب', async ({ browser }) => {
  test.setTimeout(180_000);
  const phone = await Phone.open(browser);
  const { id, api, problems, check } = await start(phone, 'بدر', 800_000_000n);

  await visit(phone, '/stocks', 'stocks');
  await phone.see('index-value');
  await check('stocks');
  const { items } = await api('stocks', { query: { exchange: 'riyadh' } });
  const stock = items.find(({ status }) => status === 'listed')!;
  expect(stock).toBeDefined();
  await visit(phone, `/stocks/${stock.id}`, 'stock');
  await check('stock');
  await phone.tap('buy-stock');
  await phone.see('order-sheet');
  await phone.fill('order-shares', '10');
  await expect(phone.id('order-cash')).toBeVisible();
  await check('order-sheet');
  await phone.tap('sheet-action');
  await gone(phone, 'order-sheet');
  await expect
    .poll(async () => (await api('stock', { params: { id: stock.id } })).position?.shares, {
      timeout: 20_000,
    })
    .toBe('10');
  await phone.tap('stock-alert');
  await phone.see('alert-sheet');
  await check('alert-sheet');
  await phone.page.keyboard.press('Escape');
  await gone(phone, 'alert-sheet');
  await visit(phone, '/stocks/portfolio', 'portfolio');
  await phone.see(`holding-${stock.code}`);
  await check('portfolio');
  for (const tab of ['offers', 'news']) {
    await visit(phone, `/stocks?tab=${tab}`, 'stocks');
    await check(`stocks-${tab}`);
  }

  const company = await api(
    'foundCompany',
    {
      body: {
        name: 'ديرة التقنية',
        form: 'llc',
        sector: 'tech',
        logo: 'laptop',
        colour: '#0B7A5E',
        contributionMinor: '300000000',
        partners: [],
        sharePpm: 1_000_000,
      },
    },
    { idempotencyKey: crypto.randomUUID() },
  );
  await sql(`update companies set activated_at = now() - interval '5 days' where id = $1`, [
    company.id,
  ]);
  await visit(phone, `/company/${company.id}?tab=owners`, 'company');
  await phone.tap('open-ipo');
  await phone.see('ipo');
  await check('ipo', ['ديرة التقنية']);
  await phone.tap('propose-ipo');
  await expect
    .poll(async () => (await api('company', { params: { id: company.id } })).stock?.status, {
      timeout: 20_000,
    })
    .toBe('offering');
  await visit(phone, `/company/${company.id}?tab=owners`, 'company');
  await phone.see('open-stock');
  await check('company-owners-offering', ['ديرة التقنية']);
  await visit(phone, '/stocks?tab=offers', 'stocks');
  await check('stocks-offers-live', ['ديرة التقنية']);
  expect(id).toBeTruthy();
  expect(problems).toEqual([]);
  await phone.close();
});

test('البناء والطيران من الشاشة: أرض تصير مبنى بعقد ومراحل، وشركة تفتح خط طيران', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const phone = await Phone.open(browser);
  const { api, problems, check } = await start(phone, 'خالد', 40_000_000_000n);
  const { items } = await api('properties', { query: { cityId: 'riyadh' } });
  const land = items
    .filter((item) => item.type === 'land' && item.priceMinor !== null)
    .toSorted((a, b) => Number(BigInt(a.priceMinor!) - BigInt(b.priceMinor!)))[0]!;
  await visit(phone, `/property/${land.id}`, 'property-page');
  await phone.tap('buy-property');
  await phone.see('property-sheet');
  await phone.tap('sheet-action');
  await gone(phone, 'property-sheet');
  await visit(phone, '/projects', 'projects');
  await check('projects-land');
  await phone.tap('land-0');
  await phone.see('new-project');
  await check('new-project');
  const option = (await api('buildOptions', { params: { id: land.id } })).items.find(
    ({ problem }) => problem === null,
  )!;
  await phone.tap(`build-${option.kind}`);
  await phone.see('build-sheet');
  await check('build-sheet');
  await phone.tap('sheet-action');
  await phone.see('project');
  await check('project-permit');
  const [project] = (await api('projects', { query: {} })).items;
  await sql(`update construction_projects set due_at = now() - interval '1 second' where id = $1`, [
    project!.id,
  ]);
  await hurry('construction.rounds');
  await expect
    .poll(async () => (await api('project', { params: { id: project!.id } })).status, {
      timeout: 20_000,
    })
    .toBe('plan');
  await visit(phone, `/projects/${project!.id}`, 'project');
  await phone.see('choose-plan');
  await check('project-plan');
  await phone.tap('choose-plan');
  await phone.see('choose-offer');
  await check('project-offers');
  await phone.tap('choose-offer');
  await phone.see('sign-build');
  await check('project-contract');
  await phone.tap('sign-build');
  await expect
    .poll(async () => (await api('project', { params: { id: project!.id } })).status, {
      timeout: 20_000,
    })
    .toBe('building');
  await check('project-building');
  await visit(phone, '/projects', 'projects');
  await check('projects-live');

  const company = await api(
    'foundCompany',
    {
      body: {
        name: 'أجنحة نجد',
        form: 'sole',
        sector: 'transport',
        logo: 'plane',
        colour: '#0B7A5E',
        contributionMinor: '20000000000',
        partners: [],
        sharePpm: 1_000_000,
      },
    },
    { idempotencyKey: crypto.randomUUID() },
  );
  await visit(phone, '/travel?tab=airlines', 'found-airline');
  await check('airline-found', ['أجنحة نجد']);
  await phone.tap('found-airline');
  await phone.see('found-airline-sheet');
  await phone.fill('airline-name', 'طيران الديرة');
  await phone.fill('airline-code', 'DR');
  await check('found-airline-sheet', ['أجنحة نجد']);
  await phone.tap('sheet-action');
  await gone(phone, 'found-airline-sheet');
  const airline = (await api('airlines', {})).items.find(({ code }) => code === 'DR')!;
  expect(airline.name).toBe('طيران الديرة');
  await visit(phone, `/airline/${airline.id}`, 'airline');
  await check('airline-new', ['طيران الديرة']);
  await segment(phone, /الأسطول/);
  await phone.tap('add-plane');
  await phone.see('add-plane-sheet');
  await check('add-plane');
  await phone.tap('sheet-action');
  await gone(phone, 'add-plane-sheet');
  await check('airline-fleet');
  await visit(phone, `/airline/plan?id=${airline.id}`, 'route-plan');
  await check('route-plan');
  await expect(phone.id('confirm-route')).toBeEnabled();
  await phone.tap('confirm-route');
  await phone.see('airline');
  await visit(phone, `/airline/${airline.id}`, 'airline');
  await check('airline-routes', ['طيران الديرة']);
  expect(company.id).toBeTruthy();
  expect(problems).toEqual([]);
  await phone.close();
});

test('المحاكم والبلاغات من الشاشة: دعوى تحويل مكرر برقم قضية وحكم مسبب، وبلاغ يوصل النظام', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const [phone, other] = await Promise.all([Phone.open(browser), Phone.open(browser)]);
  const [{ api, problems, check }] = await Promise.all([
    start(phone, 'نايف', 2_000_000n),
    start(other, 'ماجد', 2_000_000n),
  ]);
  const publicNo = await other.publicNo();
  const beneficiary = await api('addBeneficiary', { body: { publicNo } });
  const [account] = (await api('bankAccounts', {})).accounts;
  for (let turn = 0; turn < 2; turn += 1) {
    const quote = await api('quoteTransfer', {
      body: {
        fromAccountId: account!.id,
        beneficiaryId: beneficiary.id,
        amountMinor: '100000',
        currency: 'SAR',
      },
    });
    await api(
      'confirmTransfer',
      { body: { quoteId: quote.id } },
      { idempotencyKey: crypto.randomUUID() },
    );
  }
  await visit(phone, '/courts', 'courts');
  await check('courts-empty');
  await visit(phone, '/courts?tab=file', 'courts');
  await phone.see('ground-double_transfer');
  await check('courts-file', ['ماجد']);
  await phone.tap('ground-double_transfer');
  await phone.see('file-case');
  await phone.fill('statement', 'حولت له نفس المبلغ مرتين بالغلط وأبي الثاني يرجع');
  await check('file-case', ['ماجد']);
  await phone.tap('send-case');
  await phone.see('court-case');
  await check('court-case', ['ماجد']);
  const [item] = (await api('justice', {})).cases;
  expect(item).toMatchObject({ claim: 'double_transfer', side: 'plaintiff' });

  await visit(other, `/courts/${item!.id}`, 'court-case');
  await other.tap('reply-case');
  await other.see('note-sheet');
  await other.fill('note', 'ما انتبهت للتحويل الثاني، والقرار لكم');
  problems.push(...(await inspect(other, 'reply-sheet', ['نايف', 'ماجد'])));
  await other.tap('sheet-action');
  await gone(other, 'note-sheet');
  await sql(`update court_cases set next_at = now() - interval '1 second' where id = $1`, [
    item!.id,
  ]);
  await hurry('courts.rounds');
  await visit(phone, `/courts/${item!.id}`, 'court-case');
  await phone.see('verdict-1');
  await check('court-verdict', ['ماجد']);
  await phone.reopen();

  await visit(phone, '/courts?tab=reports', 'courts');
  await phone.tap('new-report');
  await phone.see('file-report');
  await check('file-report');
  await visit(phone, `/courts/report?publicNo=${publicNo}&name=ماجد`, 'file-report');
  await phone.fill('report-note', 'يرسل عروض وهمية ويطلب تحويل قبل التسليم');
  await check('file-report-target', ['ماجد']);
  await phone.tap('send-report');
  await expect.poll(async () => (await api('justice', {})).reports.length).toBe(1);
  await visit(phone, '/courts?tab=reports', 'courts');
  await check('courts-reports', ['ماجد']);
  expect(problems).toEqual([]);
  await Promise.all([phone.close(), other.close()]);
});

test('شاشات المرحلة الرابعة بخط مكبّر مرة ونصف على أصغر مقاس، وفي عالم العرض', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const small = { width: 320, height: 568 };
  const [phone, demo] = await Promise.all([Phone.open(browser, small), Phone.open(browser, small)]);
  const { username } = await phone.register('جود');
  await fund(username, 40_000_000n);
  await browserFontScale(phone.page, 1.5);
  await demo.tap('start-demo');
  await demo.see('home');
  const problems: string[] = [];
  const tour = async (screen: Phone, name: string) => {
    for (const [path, id] of [
      ['/travel', 'travel'],
      ['/travel/dubai', 'destination'],
      ['/garage', 'garage'],
      ['/government', 'government'],
      ['/bank/fx', 'fx'],
      ['/bank/finance', 'finance'],
      ['/bank/credit', 'credit'],
      ['/bank/finance/apply?product=personal', 'apply'],
      ['/bank/banks', 'banks'],
      ['/bank/banks/mada', 'bank-page'],
      ['/stocks', 'stocks'],
      ['/stocks/portfolio', 'portfolio'],
      ['/projects', 'projects'],
      ['/courts', 'courts'],
      ['/courts/report', 'file-report'],
      ['/perks?kind=health', 'perks-health'],
      ['/perks?kind=hospitality', 'perks-hospitality'],
      ['/travel?tab=airlines', 'airline-company'],
      ['/travel?tab=trips', 'travel'],
    ] as const) {
      await visit(screen, path, id).catch((error: unknown) => {
        problems.push(`${name} ${path}: ما فتحت (${String(error).slice(0, 120)})`);
      });
      await screen.page.waitForTimeout(350);
      problems.push(
        ...(await layoutProblems(screen.page, {})).map((problem) => `${name} ${path}: ${problem}`),
      );
    }
  };
  await Promise.all([tour(phone, 'مكبّر'), tour(demo, 'العرض')]);
  expect(problems).toEqual([]);
  await Promise.all([phone.close(), demo.close()]);
});
