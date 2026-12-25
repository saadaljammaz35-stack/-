import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, test } from '@playwright/test';
import { browserFontScale, type LayoutOptions, layoutProblems } from './layout.ts';
import { Phone, url } from './phone.ts';

const OUT = join(import.meta.dirname, '../../test-results/screens');
mkdirSync(OUT, { recursive: true });

interface Tour extends LayoutOptions {
  readonly name: string;
  readonly accessibility?: boolean;
}

/** يمر على كل شاشات المرحلة الأولى ويجمع ملاحظات كل شاشة، فيظهر النقص كله مرة واحدة. */
async function tour(phone: Phone, options: Tour): Promise<string[]> {
  const found: string[] = [];
  const look = async (screen: string, waitFor?: string) => {
    if (waitFor !== undefined) await phone.see(waitFor);
    await phone.page.waitForTimeout(280);
    const problems = await layoutProblems(phone.page, options);
    found.push(...problems.map((problem) => `${screen}: ${problem}`));
    if (options.accessibility === true) {
      const { violations } = await new AxeBuilder({ page: phone.page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze();
      for (const { id, nodes } of violations)
        found.push(`${screen}: ${id} (${nodes.length}) ${nodes[0]?.html.slice(0, 160)}`);
    }
    await phone.page.screenshot({ path: join(OUT, `${options.name}-${screen}.png`) });
  };
  const go = async (path: string, screen: string, waitFor: string) => {
    await phone.page.goto(`${url()}${path}`);
    await phone.see(waitFor);
    await look(screen);
  };

  await look('welcome', 'welcome');
  await go('/register', 'register', 'submit-register');
  await go('/login', 'login', 'submit-login');
  await go('/recover', 'recover', 'submit-recover');
  await phone.page.goto(url());
  await phone.tap('start-demo');
  await phone.see('home');
  await go('/', 'home', 'home');
  await go('/arrange', 'arrange', 'arrange');
  await go('/apps', 'all-apps', 'all-apps');
  await go('/bank', 'bank', 'bank');
  await go('/bank/accounts', 'accounts', 'accounts');
  await go('/bank/more', 'more', 'bank-more');
  await go('/bank/salary', 'salary', 'salary');
  await go('/bank/transactions', 'statement', 'transactions');
  await phone.tap('entry-row');
  await look('entry', 'transaction-details');
  await go('/transfer/add', 'beneficiaries', 'beneficiaries');
  await go('/transfer', 'transfer', 'transfer');
  await phone.tap('preset-1000');
  await expect(phone.id('review-transfer')).toBeEnabled();
  await look('transfer-ready');
  await phone.tap('review-transfer');
  await look('review', 'review');
  await phone.tap('confirm-transfer');
  await look('receipt', 'receipt');
  await go('/transfer/history', 'transfer-history', 'transfer-history');
  await go('/inbox', 'inbox', 'inbox');
  await go('/profile', 'profile', 'profile');
  await go('/city', 'city', 'city');
  await go('/about', 'about', 'about');
  await go('/settings', 'settings', 'settings');
  await go('/settings/look', 'look', 'look');
  await go('/property/market', 'property-market', 'property-market');
  await go('/bank/banks/mada', 'bank-page', 'bank-page');
  await go('/notes', 'notes', 'notes');
  await go('/notes/new', 'note-editor', 'note-editor');
  await go('/trader', 'trader', 'trader');
  await go('/games', 'games', 'games');
  await go('/games/cashier', 'cashier', 'cashier');
  await go('/market?tab=wanted', 'wanted', 'market');
  await go('/freelance', 'freelance', 'freelance');
  await go('/membership', 'membership', 'membership');
  await go('/jobs?tab=open', 'jobs-open', 'jobs');
  await go('/jobs?tab=mine', 'jobs-mine', 'jobs');
  await phone.tap('open-contract');
  await look('contract', 'contract');
  await go('/study', 'study', 'study');
  await go('/bank/cards', 'cards', 'cards');
  await go('/bank/savings', 'savings', 'savings');
  await go('/bank/manager', 'manager', 'manager');
  await go('/bank/new-account', 'new-account', 'new-account');
  await go('/contracts', 'contracts', 'contracts');
  await go('/documents', 'documents', 'documents');
  return found;
}

/** أول دخول للاعب حقيقي: الإنشاء والبداية والمهمة ومكافأتها. */
async function firstDay(phone: Phone, options: Tour): Promise<string[]> {
  const found: string[] = [];
  const look = async (screen: string, waitFor: string) => {
    await phone.see(waitFor);
    await phone.page.waitForTimeout(280);
    found.push(
      ...(await layoutProblems(phone.page, options)).map((problem) => `${screen}: ${problem}`),
    );
    await phone.page.screenshot({ path: join(OUT, `${options.name}-${screen}.png`) });
  };
  await phone.tap('go-register');
  await phone.fill('username', `scr_${randomBytes(5).toString('hex')}`);
  await phone.fill('password', 'roof-olive-41');
  await phone.tap('submit-register');
  await look('recovery-code', 'recovery-code-value');
  await phone.tap('code-saved');
  await phone.fill('display-name', 'ماجد');
  await look('create-1', 'create-step-1');
  for (const step of [2, 3, 4]) {
    await phone.tap('create-next');
    await look(`create-${step}`, `create-step-${step}`);
  }
  await phone.tap('create-submit');
  await look('start', 'start');
  await phone.tap('start-task');
  await look('task', 'accept-task');
  await phone.tap('accept-task');
  await phone.see('submit-task');
  const { right, wrong } = await phone.shipments();
  await phone.tap(wrong);
  await phone.tap('submit-task');
  await look('task-wrong', 'task-wrong');
  await phone.tap(right);
  await phone.tap('submit-task');
  await look('reward', 'task-completed');
  await phone.tap('back-home');
  await look('home-new', 'home');
  await phone.tap('home-balance-card');
  await look('bank-new', 'bank');
  await phone.tap('bank-tile-transfer');
  await look('transfer-empty', 'transfer');
  await phone.page.goto(`${url()}/freelance`);
  await phone.tap('start-freelance');
  await look('freelance-new', 'freelance-ready');
  await phone.tap('upgrade-skill');
  await look('upgrade-sheet', 'upgrade-sheet');
  await phone.page.goto(`${url()}/jobs`);
  await look('jobs-new', 'job-search');
  await phone.tap('opening-باريستا');
  await look('opening-locked', 'opening');
  await phone.page.goto(`${url()}/bank/manager`);
  await look('manager-new', 'net-worth');
  await phone.page.goto(url());
  await look('home-income', 'home-freelance-ready');
  return found;
}

const SIZES = [
  { name: '320', width: 320, height: 568 },
  { name: '375', width: 375, height: 667 },
  { name: '390', width: 390, height: 844 },
  { name: '414', width: 414, height: 896 },
  { name: '430', width: 430, height: 932 },
  { name: 'tablet', width: 768, height: 1024 },
] as const;

const open = (browser: Browser, { width, height }: { width: number; height: number }) =>
  Phone.open(browser, { width, height });

for (const size of SIZES) {
  test(`كل الشاشات على مقاس ${size.name}`, async ({ browser }) => {
    test.setTimeout(90_000);
    const [visitor, player] = await Promise.all([open(browser, size), open(browser, size)]);
    const [demo, first] = await Promise.all([
      tour(visitor, { name: size.name }),
      firstDay(player, { name: size.name }),
    ]);
    expect([...demo, ...first]).toEqual([]);
    await Promise.all([visitor.close(), player.close()]);
  });
}

test('خط مكبّر مرة ونصف على أصغر مقاس وعلى المقاس المعتمد', async ({ browser }) => {
  test.setTimeout(120_000);
  const found = await Promise.all(
    [SIZES[0], SIZES[3]].map(async (size) => {
      const [visitor, player] = await Promise.all([open(browser, size), open(browser, size)]);
      for (const { page } of [visitor, player]) {
        await browserFontScale(page, 1.5);
        await page.reload();
        expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(
          '24px',
        );
      }
      const options = { name: `font-${size.name}` };
      const problems = await Promise.all([tour(visitor, options), firstDay(player, options)]);
      await Promise.all([visitor.close(), player.close()]);
      return problems.flat().map((problem) => `${size.name} ${problem}`);
    }),
  );
  expect(found.flat()).toEqual([]);
});

test('سهولة الوصول: أسماء مقروءة وأدوار صحيحة وتباين كافٍ في كل شاشة', async ({ browser }) => {
  test.setTimeout(120_000);
  const phone = await open(browser, SIZES[3]);
  expect(await tour(phone, { name: 'a11y', accessibility: true })).toEqual([]);
  await phone.close();
});

test('اسم طويل مختلط ورصيد بالمليارات على أصغر مقاس', async ({ browser }) => {
  const long = 'عبدالرحمن بن عبدالعزيز Al-Mansour 2026';
  const phone = await open(browser, SIZES[0]);
  await phone.context.route('**/v1/**', async (route) => {
    const response = await route.fetch();
    const type = response.headers()['content-type'] ?? '';
    if (!type.includes('json') || route.request().method() !== 'GET')
      return route.fulfill({ response });
    const text = (await response.text())
      .replaceAll('"3675000"', '"987654321099"')
      .replaceAll('لاعب العرض', long)
      .replaceAll('"فهد"', `"${long}"`);
    return route.fulfill({ response, body: text });
  });
  const found: string[] = [];
  const check = async (screen: string) => {
    await phone.page.waitForTimeout(280);
    const problems = await layoutProblems(phone.page, { mayShorten: [long] });
    found.push(...problems.map((problem) => `${screen}: ${problem}`));
    await phone.page.screenshot({ path: join(OUT, `extreme-${screen}.png`) });
  };
  await phone.tap('start-demo');
  await phone.shows('home-balance', '9,876,543,210.99 ر.س');
  await check('home');
  for (const [path, id] of [
    ['/bank', 'bank'],
    ['/bank/accounts', 'accounts'],
    ['/transfer', 'transfer'],
    ['/transfer/add', 'beneficiaries'],
    ['/profile', 'profile'],
  ] as const) {
    await phone.page.goto(`${url()}${path}`);
    await phone.see(id);
    await check(id);
  }
  expect(found).toEqual([]);
  await phone.close();
});
