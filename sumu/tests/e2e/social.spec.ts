import { expect, test } from '@playwright/test';
import { characterId, fund, hurry, sql } from './database.ts';
import { Phone, url } from './phone.ts';
import { inspect, segment, visit } from './steps.ts';

/** شخصية جديدة بجوالها، وفاحص يجمع ملاحظات الشاشات كلها مرة وحدة. */
async function start(phone: Phone, name: string, amountMinor = 0n) {
  const { username } = await phone.register(name);
  if (amountMinor > 0n) await fund(username, amountMinor);
  await phone.enterHome();
  const problems: string[] = [];
  const api = await phone.client();
  const { publicNo } = (await api('home', {})).character;
  return {
    username,
    api,
    publicNo,
    problems,
    id: await characterId(username),
    check: async (screen: string, names: readonly string[] = []) => {
      problems.push(...(await inspect(phone, screen, [name, ...names])));
    },
  };
}

test('المجتمع بين لاعبين: منشور باستطلاع، إعجاب ورد وتصويت ومتابعة، والحظر يخفي كل شي', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const [first, second] = await Promise.all([Phone.open(browser), Phone.open(browser)]);
  const [a, b] = await Promise.all([start(first, 'شهد'), start(second, 'مازن')]);

  await visit(first, '/community', 'community');
  await a.check('community-empty');
  await first.tap('write-post');
  await first.see('new-post');
  await first.fill('post-body', 'أي حي أفضل لأول فرع؟ #الرياض');
  await first.tap('add-poll');
  await first.fill('poll-0', 'العليا');
  await first.fill('poll-1', 'الياسمين');
  await a.check('new-post');
  await first.tap('publish');
  await first.see('post');
  await a.check('post-mine');

  await visit(second, '/community', 'community');
  const post = second.page.locator('[data-testid^="post-"]').filter({ hasText: 'أول فرع' });
  await expect(post.first()).toBeVisible();
  await b.check('community', ['شهد']);
  const id = (await b.api('feed', { query: { tab: 'latest' } })).items[0]!.id;
  await visit(second, `/community/post/${id}`, 'post');
  await second.tap('like');
  await second.tap('vote-0');
  await expect
    .poll(async () => {
      const { post: seen } = await b.api('post', { params: { id }, query: {} });
      return [seen.liked, seen.poll?.mine];
    })
    .toEqual([true, 0]);
  await second.tap('write-reply');
  await second.see('new-post');
  await second.fill('post-body', 'العليا أكيد');
  await second.tap('publish');
  await second.see('post');
  await b.check('post', ['شهد']);

  // صفحة اللاعب، والمتابعة توصل للطرف الثاني.
  await visit(second, `/community/player/${a.publicNo}`, 'player-page');
  await second.tap('follow');
  await expect
    .poll(async () => (await a.api('home', {})).unreadNotifications, { timeout: 15_000 })
    .toBeGreaterThan(1);
  await b.check('player-page', ['شهد']);
  await visit(first, `/community/player/${a.publicNo}`, 'player-page');
  await first.tap('open-followers');
  await first.see(`person-${b.publicNo}`);
  await a.check('people', ['مازن']);
  await visit(first, '/community/settings', 'social-settings');
  await first.fill('bio', 'أبني أول شركة');
  await first.tap('save-bio');
  await expect
    .poll(async () => (await b.api('playerPage', { params: { publicNo: a.publicNo } })).bio)
    .toBe('أبني أول شركة');
  await a.check('social-settings', ['مازن']);
  await visit(first, '/community/studio', 'studio');
  await a.check('studio');
  await visit(first, `/community/campaign?id=${id}`, 'campaign');
  await a.check('campaign');

  // الحظر يقطع كل الطرق: الصفحة والموجز والمتابعة.
  await visit(first, `/community/player/${b.publicNo}`, 'player-page');
  await first.tap('page-options');
  await first.see('page-menu');
  await a.check('page-menu', ['مازن']);
  await first.tap('block');
  await first.page.getByTestId('confirm-action').filter({ visible: true }).click();
  await expect
    .poll(async () =>
      (await b.api('feed', { query: { tab: 'latest' } })).items.some((post) => post.id === id),
    )
    .toBe(false);
  await visit(second, `/community/post/${id}`, 'post').catch(() => undefined);
  await expect(second.page.getByText('أي حي أفضل')).toHaveCount(0);
  expect([...a.problems, ...b.problems]).toEqual([]);
  await Promise.all([first.close(), second.close()]);
});

test('الرسائل: طلب من شخص ما تعرفه، قبول ورد، وعداد بالرئيسية، ومجموعة', async ({ browser }) => {
  test.setTimeout(120_000);
  const [first, second] = await Promise.all([Phone.open(browser), Phone.open(browser)]);
  const [a, b] = await Promise.all([start(first, 'لطيفة'), start(second, 'بندر')]);

  await visit(second, `/community/player/${a.publicNo}`, 'player-page');
  await second.tap('message-player');
  await second.see('thread');
  await second.fill('chat-text', 'السلام عليكم، عندك عرض عقار؟');
  await second.tap('chat-send');
  await second.see('message-1');
  await b.check('thread-request', ['لطيفة']);

  await visit(first, '/messages', 'messages');
  await a.check('messages-request', ['بندر']);
  const [request] = (await a.api('threads', { query: { tab: 'request' } })).items;
  await visit(first, `/messages/${request!.id}`, 'thread');
  await a.check('thread-incoming', ['بندر']);
  await first.tap('accept-request');
  await first.fill('chat-text', 'وعليكم السلام، تعال شفه');
  await first.tap('chat-send');
  await expect
    .poll(async () => (await b.api('home', {})).unreadMessages, { timeout: 10_000 })
    .toBe(0);
  await second.page.goto(url());
  await second.see('home');
  await first.fill('chat-text', 'بكرة الساعة 5 مناسب؟');
  await first.tap('chat-send');
  await expect(second.id('app-messages')).toContainText('1', { timeout: 20_000 });
  await second.page.setViewportSize({ width: 414, height: 896 });
  await visit(second, '/messages', 'messages');
  await b.check('messages', ['لطيفة']);

  await visit(first, '/messages/new', 'new-thread');
  await a.check('new-thread', ['بندر']);
  expect([...a.problems, ...b.problems]).toEqual([]);
  await Promise.all([first.close(), second.close()]);
});

test('الأندية من الصفر: تأسيس وتوقيع وتشكيلة وبطولة تجريبية بنتيجتها', async ({ browser }) => {
  test.setTimeout(170_000);
  const phone = await Phone.open(browser);
  const { api, problems, check } = await start(phone, 'عبدالإله', 60_000_000n);

  await visit(phone, '/clubs', 'clubs');
  await check('clubs-empty');
  await phone.tap('found-club');
  await phone.see('new-club');
  await phone.fill('club-name', 'نادي القمة');
  await phone.tap('crest-palm');
  await phone.tap('discipline-pitch');
  await phone.fill('club-capital', '300000');
  await check('new-club', ['نادي القمة']);
  await phone.tap('create-club');
  await phone.see('club');
  await check('club', ['نادي القمة']);
  const home = await api('clubs', {});
  const club = home.mine[0]!.club;
  const team = (await api('club', { params: { id: club.id } })).teams[0]!;

  await visit(phone, `/clubs/team/${team.id}?tab=squad`, 'team');
  await check('team-empty', ['نادي القمة']);
  await phone.tap('open-market');
  await phone.see('club-market');
  await check('club-market', ['نادي القمة']);
  for (let count = 0; count < 4; count += 1) {
    await phone.page
      .locator('[data-testid^="person-"]')
      .filter({ visible: true })
      .nth(count)
      .click();
    await phone.see('sign-sheet');
    if (count === 0) await check('sign-sheet', ['نادي القمة']);
    await phone.tap('sheet-action');
    await expect(phone.page.getByTestId('sign-sheet')).toHaveCount(0);
  }
  await visit(phone, `/clubs/team/${team.id}`, 'team');
  await phone.tap('arrange');
  await expect
    .poll(
      async () =>
        (await api('team', { params: { id: team.id } })).slots.filter(
          ({ personId }) => personId === null,
        ).length,
    )
    .toBe(0);
  await check('team-lineup', ['نادي القمة']);
  await phone.tap('slot-0');
  await phone.see('slot-sheet');
  await check('slot-sheet', ['نادي القمة']);
  await phone.page.keyboard.press('Escape');
  await phone.tap('open-tactics');
  await phone.see('tactics-sheet');
  await check('tactics', ['نادي القمة']);
  await phone.page.keyboard.press('Escape');
  await visit(phone, `/clubs/team/${team.id}?tab=matches`, 'team');
  await phone.tap('enter-trial');
  await phone.see('tournament');
  await check('tournament', ['نادي القمة']);

  for (const tab of ['الفرق', 'الفلوس', 'الطاقم', 'الرعاة']) {
    await visit(phone, `/clubs/${club.id}`, 'club');
    await segment(phone, tab);
    await check(`club-${tab}`, ['نادي القمة']);
  }
  await segment(phone, 'الفلوس');
  await phone.tap('club-deposit');
  await phone.see('club-funds');
  await phone.fill('club-amount', '1000');
  await check('club-deposit', ['نادي القمة']);
  await phone.tap('sheet-action');
  await expect(phone.page.getByTestId('club-funds')).toHaveCount(0);

  // نقدم موعد المباراة الأولى، والعامل الحقيقي هو اللي يلعبها ويكشف أحداثها.
  const tournament = (await api('tournaments', { query: { discipline: 'pitch' } })).items.find(
    ({ mine }) => mine,
  );
  await sql(`update tournaments set starts_at = now() - interval '10 minutes' where id = $1`, [
    tournament!.id,
  ]);
  await hurry('clubs.draw');
  await expect
    .poll(async () => (await api('team', { params: { id: team.id } })).matches.length, {
      timeout: 20_000,
    })
    .toBe(3);
  await hurry('clubs.kickoff');
  await expect
    .poll(
      async () =>
        (await api('team', { params: { id: team.id } })).matches.find(({ round }) => round === 1)
          ?.status,
      { timeout: 20_000 },
    )
    .toBe('done');
  const played = (await api('team', { params: { id: team.id } })).matches.find(
    ({ round }) => round === 1,
  )!;
  await visit(phone, `/clubs/match/${played.id}`, 'match');
  await phone.see('match-events');
  await check('match', ['نادي القمة']);
  await visit(phone, '/clubs/athlete', 'athlete');
  await check('athlete-start');
  await phone.tap('start-athlete');
  await phone.tap('train');
  await check('athlete');
  await visit(phone, '/clubs', 'clubs');
  for (const tab of ['المباريات', 'التصنيف', 'كل الأندية']) {
    await segment(phone, tab);
    await check(`clubs-${tab}`, ['نادي القمة']);
  }
  expect(problems).toEqual([]);
  await phone.close();
});

test('المتجر: إنجاز يعطي جواهر، وإطار ينشرى ويتلبس ويرجع، والباقة تتوقف وترجع وتنتهي', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const phone = await Phone.open(browser);
  const { api, problems, check, publicNo } = await start(phone, 'هيا', 120_000_000n);

  await visit(phone, '/store', 'store');
  await check('store-empty');
  await visit(phone, '/store/goals', 'goals');
  await check('goals');
  await phone.tap('claim-wealth_million');
  await expect.poll(async () => (await api('store', {})).gems).toBe(60);
  await visit(phone, '/store', 'store');
  await phone.tap('item-frame_palm');
  await phone.see('item-sheet');
  await check('item-buy');
  await phone.tap('sheet-action');
  await expect(phone.page.getByTestId('item-sheet')).toHaveCount(0);
  const frame = async () =>
    (await api('playerPage', { params: { publicNo } })).player?.frame ?? null;
  await expect.poll(frame).toBe('frame_palm');
  await phone.tap('item-frame_palm');
  await phone.tap('refund-item');
  await expect.poll(async () => (await api('store', {})).gems).toBe(60);
  expect(await frame()).toBeNull();
  await expect(phone.id('sheet-action')).toHaveText('خذه بـ60 جوهرة');
  await visit(phone, '/store/gems', 'gems');
  await expect(phone.page.getByText('أول مليون')).toBeVisible();
  await check('gems');
  await visit(phone, '/store/referral', 'referral');
  await check('referral');
  for (const [name, item] of [
    ['بطاقات', 'card_night'],
    ['ثيمات', 'theme_sand'],
    ['أيقونات', 'icons_round'],
  ] as const) {
    await visit(phone, '/store', 'store');
    await segment(phone, name);
    await phone.see(`item-${item}`);
    await check(`store-${item}`);
  }

  await visit(phone, '/membership', 'membership');
  await phone.tap('tier-diamond');
  await check('membership');
  await phone.tap('simulate-membership');
  await phone.tap('cancel-membership');
  await phone.page.getByTestId('confirm-action').filter({ visible: true }).click();
  await phone.tap('resume-membership');
  await phone.see('cancel-membership');
  await check('membership-active');
  for (const [kind, itemId] of [
    ['card', 'card_royal'],
    ['theme', 'theme_sky'],
    ['icons', 'icons_ring'],
  ] as const) {
    await api('equipItem', { body: { kind, itemId } });
  }
  await visit(phone, '/', 'home');
  await check('home-dressed');
  await visit(phone, '/bank/manager', 'manager');
  await check('manager-comparison');
  await visit(phone, '/membership', 'membership');
  await phone.tap('sandbox-refund');
  await expect.poll(async () => (await api('membership', {})).tier).toBeNull();
  expect((await api('home', {})).phone.looks).toEqual({ card: null, theme: null, icons: null });
  expect(problems).toEqual([]);
  await phone.close();
});

test('الفعالية: تدريب كامل بجولاته ونتيجته، والصدارة والأخبار', async ({ browser }) => {
  test.setTimeout(170_000);
  const phone = await Phone.open(browser);
  const { api, problems, check } = await start(phone, 'راشد');

  await visit(phone, '/', 'contest-now');
  await check('home-contest');
  await visit(phone, '/contests', 'contests');
  await check('contests');
  await phone.tap('open-next');
  await phone.see('contest');
  await check('contest');
  await visit(phone, '/contests', 'contests');
  await phone.tap('practice');
  await phone.see('contest-play');
  await phone.page.locator('[data-testid^="deal-"]').filter({ visible: true }).first().click();
  await phone.tap('confirm-deal');
  await check('contest-play');
  await visit(phone, '/leaders', 'leaders');
  await check('leaders');
  await segment(phone, 'محلي').catch(() => undefined);
  await visit(phone, '/news', 'news');
  await check('news');
  expect((await api('contests', {})).upcoming.length).toBeGreaterThan(0);
  expect(problems).toEqual([]);
  await phone.close();
});

test('عالم العرض: المجتمع والأندية والمتجر فيها محتوى جاهز', async ({ browser }) => {
  test.setTimeout(120_000);
  const phone = await Phone.open(browser);
  await phone.tap('start-demo');
  await phone.see('home');
  const problems: string[] = [];
  const names = ['لاعب العرض', 'فهد', 'نورة', 'عمر', 'ريم', 'نادي الواحة', 'حيّاك الله'];
  for (const [path, testId] of [
    ['/', 'home'],
    ['/apps', 'all-apps'],
    ['/community', 'community'],
    ['/messages', 'messages'],
    ['/news', 'news'],
    ['/clubs', 'clubs'],
    ['/store', 'store'],
    ['/leaders', 'leaders'],
  ] as const) {
    await visit(phone, path, testId);
    problems.push(...(await inspect(phone, `demo${path}`, names)));
  }
  expect(problems).toEqual([]);
  await phone.close();
});
