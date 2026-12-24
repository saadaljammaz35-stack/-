import { ACHIEVEMENTS, DAILY_GOALS, REFERRAL_POLICY } from '@sumu/economy';
import { describe, expect, it } from 'vitest';
import { transact } from '../db/tx.ts';
import { once, useBusiness } from '../testing/business.ts';
import { fundForTest } from '../testing/fund.ts';
import { PASSWORD, rejection, type TestPlayer, useWorld } from '../testing/index.ts';
import { adminLogin, createAdmin } from './admin.ts';
import { moveGems } from './gems.ts';
import { applyStoreEvent, type StoreEvent } from './subscriptions.ts';

const world = useWorld();
const { work } = useBusiness(world);
const DAY = 86_400_000;

const buy = (player: TestPlayer, tier: 'silver' | 'gold' | 'diamond', key = once()) =>
  player.api('simulateMembership', { body: { tier, period: 'month' } }, key);
const give = (player: TestPlayer, amount: number, sourceKey: string) =>
  transact(world.deps, (trx) =>
    moveGems(trx, world.deps, {
      worldId: player.me.world.id,
      characterId: player.characterId,
      kind: 'earn',
      amount,
      title: 'اختبار',
      sourceKey,
    }),
  );
const subscriptionOf = (player: TestPlayer) =>
  world.db
    .selectFrom('subscriptions')
    .selectAll()
    .where('character_id', '=', player.characterId)
    .orderBy('created_at', 'desc')
    .executeTakeFirstOrThrow();
const periodsOf = (player: TestPlayer) =>
  world.db
    .selectFrom('memberships')
    .selectAll()
    .where('character_id', '=', player.characterId)
    .orderBy('starts_at')
    .execute();
/** إشعار كأنه وصل من المتجر نفسه. */
const send = (event: StoreEvent) =>
  transact(world.deps, (trx) => applyStoreEvent(trx, world.deps, event));
const now = () => world.clock.now();

describe('الاشتراك (القسم 28)', () => {
  it('شراء تجريبي بلا أي خصم، وتجديد قبل النهاية بدون فجوة ولا تكرار مع أربع عمال', async () => {
    const player = await world.player('مشترك');
    const bought = await buy(player, 'gold');
    expect(bought).toMatchObject({ tier: 'gold', source: 'simulated', renews: true });
    expect(bought.subscription).toMatchObject({ period: 'month', renews: true });
    expect(await world.balance(player)).toBe(0n);
    await player.api('startFreelance', {});
    await player.api('autoCollect', { body: { on: true } });

    // قبل النهاية بنص ساعة.
    world.clock.advance({ hours: 30 * 24 - 0.5 });
    await Promise.all(['a', 'b', 'c', 'd'].map(work));
    const periods = await periodsOf(player);
    expect(periods).toHaveLength(2);
    expect(periods[1]!.starts_at).toEqual(periods[0]!.ends_at);
    expect(periods[1]!.ends_at.getTime() - periods[1]!.starts_at.getTime()).toBe(30 * DAY);
    world.clock.advance({ hours: 2 });
    await work();
    expect(await player.api('membership', {})).toMatchObject({ tier: 'gold', renews: true });
    expect((await player.api('freelance', {})).autoCollect).toBe(true);
  });

  it('الخادم كان متوقف وقت التجديد: الجمع التلقائي ما ينطفي والمدة تكمل من نهايتها', async () => {
    const player = await world.player('غايب');
    await buy(player, 'silver');
    await player.api('startFreelance', {});
    await player.api('autoCollect', { body: { on: true } });
    world.clock.advance({ hours: 30 * 24 + 10 });
    // قراءة قبل ما يمشي أي عامل ما تقفل الجمع.
    expect((await player.api('freelance', {})).autoCollect).toBe(true);
    await work();
    await work();
    const periods = await periodsOf(player);
    expect(periods[1]!.starts_at).toEqual(periods[0]!.ends_at);
    expect((await player.api('freelance', {})).autoCollect).toBe(true);
    // ثلاثين يوم وعشر ساعات بدون ساعة ضايعة: 730 دورة بخمسين ريال.
    expect(await world.balance(player)).toBe(730n * 5_000n);
  });

  it('الإلغاء يبقي الميزة لين تخلص المدة، والرجوع عنه يرجّع التجديد، والانتهاء ينبه مرة وحدة', async () => {
    const player = await world.player('ملغي');
    await buy(player, 'gold');
    expect(await player.api('cancelMembership', {})).toMatchObject({ tier: 'gold', renews: false });
    world.clock.advance({ seconds: 5 });
    expect(await player.api('resumeMembership', {})).toMatchObject({ renews: true });
    world.clock.advance({ seconds: 5 });
    await player.api('cancelMembership', {});
    await player.api('equipItem', { body: { kind: 'frame', itemId: 'frame_gold' } });
    await player.api('equipItem', { body: { kind: 'card', itemId: 'card_wine' } });
    expect((await player.api('home', {})).phone.looks.card).toBe('card_wine');
    world.clock.advance({ hours: 30 * 24 + 1 });
    await Promise.all([work('a'), work('b')]);
    world.clock.advance({ minutes: 6 });
    await work();
    expect(await player.api('membership', {})).toMatchObject({ tier: null, subscription: null });
    expect((await subscriptionOf(player)).status).toBe('ended');
    expect(await periodsOf(player)).toHaveLength(1);
    // أشكال الباقة ترجع للأصلي.
    expect((await player.api('home', {})).phone.looks.card).toBeNull();
    const { items } = await player.api('store', {});
    expect(items.filter((item) => item.equipped)).toEqual([]);
    const notices = (await player.api('notifications', { query: {} })).items.filter(
      (item) => item.kind === 'membership_ended',
    );
    expect(notices).toHaveLength(1);
    expect((await rejection(player.api('resumeMembership', {}))).code).toBe('NOT_FOUND');
  });

  it('رد العملية يقفل المدة ويبقي ما انجمع قبلها', async () => {
    const player = await world.player('مسترد');
    await buy(player, 'silver');
    await player.api('startFreelance', {});
    await player.api('autoCollect', { body: { on: true } });
    world.clock.advance({ hours: 24 });
    await work();
    expect(await world.balance(player)).toBe(24n * 5_000n);
    const after = await player.api('sandboxMembership', { body: { action: 'refund' } }, once());
    expect(after).toMatchObject({ tier: null, subscription: null });
    world.clock.advance({ hours: 7 });
    await work();
    expect(await world.balance(player)).toBe(24n * 5_000n);
    expect((await player.api('freelance', {})).autoCollect).toBe(false);
    expect((await subscriptionOf(player)).status).toBe('refunded');
    const [period] = await periodsOf(player);
    expect(period!.refunded_at).not.toBeNull();
  });

  it('إشعار مكرر أو قديم أو لاشتراك مربوط بلاعب ثاني ما يغير شي', async () => {
    const owner = await world.player('صاحب الاشتراك');
    const other = await world.player('لاعب غيره');
    const purchase: StoreEvent = {
      store: 'sandbox',
      eventId: 'evt-1',
      kind: 'purchase',
      originalId: 'orig-1',
      transactionId: 'txn-1',
      occurredAt: now(),
      worldId: owner.me.world.id,
      characterId: owner.characterId,
      tier: 'gold',
      period: 'month',
      periodEndsAt: new Date(now().getTime() + 30 * DAY),
    };
    const answers = await Promise.all([send(purchase), send(purchase), send(purchase)]);
    expect(answers.map((answer) => answer.outcome).sort()).toEqual([
      'applied',
      'duplicate',
      'duplicate',
    ]);
    expect(await periodsOf(owner)).toHaveLength(1);

    const renewal: StoreEvent = {
      ...purchase,
      eventId: 'evt-2',
      kind: 'renewal',
      transactionId: 'txn-2',
      periodEndsAt: new Date(now().getTime() + 60 * DAY),
    };
    expect((await send(renewal)).outcome).toBe('applied');
    // نفس العملية بإشعار ثاني، ومدة أقدم من المسجلة.
    expect(await send({ ...renewal, eventId: 'evt-3' })).toMatchObject({ outcome: 'ignored' });
    expect(await send({ ...renewal, eventId: 'evt-4', transactionId: 'txn-2' })).toMatchObject({
      outcome: 'ignored',
      note: 'هذي المدة مسجلة',
    });
    expect(await periodsOf(owner)).toHaveLength(2);

    // إلغاء وصل متأخر وتاريخه قبل آخر حالة.
    expect(
      await send({
        ...purchase,
        eventId: 'evt-5',
        kind: 'cancel',
        occurredAt: new Date(now().getTime() - DAY),
      }),
    ).toMatchObject({ outcome: 'ignored', note: 'أقدم من آخر حالة' });
    expect((await owner.api('membership', {})).renews).toBe(true);

    // نفس الاشتراك من حساب ثاني.
    expect(
      await send({
        ...purchase,
        eventId: 'evt-6',
        kind: 'restore',
        characterId: other.characterId,
      }),
    ).toMatchObject({ outcome: 'ignored', note: 'مربوط بلاعب ثاني' });
    expect((await other.api('membership', {})).tier).toBeNull();
    // انتهاء قبل وقته.
    expect(await send({ ...purchase, eventId: 'evt-7', kind: 'expire' })).toMatchObject({
      outcome: 'ignored',
    });
    // رد أول مدة ما يقفل الثانية.
    expect(
      await send({ ...purchase, eventId: 'evt-8', kind: 'refund', transactionId: 'txn-1' }),
    ).toMatchObject({ outcome: 'applied' });
    expect((await subscriptionOf(owner)).status).toBe('active');
  });

  it('استعادة بعد ضياع إشعار التجديد، والاستحقاق نفسه من جهاز ثاني', async () => {
    const player = await world.player('جهاز جديد');
    const base = {
      store: 'sandbox',
      originalId: 'orig-restore',
      worldId: player.me.world.id,
      characterId: player.characterId,
      tier: 'diamond',
      period: 'month',
    } as const;
    await send({
      ...base,
      eventId: 'r-1',
      kind: 'purchase',
      transactionId: 'r-txn-1',
      occurredAt: now(),
      periodEndsAt: new Date(now().getTime() + 30 * DAY),
    });
    await send({ ...base, eventId: 'r-2', kind: 'cancel', occurredAt: now() });
    world.clock.advance({ hours: 31 * 24 });
    await work();
    expect((await player.api('membership', {})).tier).toBeNull();
    // المتجر يقول إن اللاعب جدد والإشعار ضاع.
    const restore: StoreEvent = {
      ...base,
      eventId: 'r-3',
      kind: 'restore',
      transactionId: 'r-txn-2',
      occurredAt: now(),
      periodEndsAt: new Date(now().getTime() + 29 * DAY),
    };
    expect((await send(restore)).outcome).toBe('applied');
    expect((await send(restore)).outcome).toBe('duplicate');
    const { token } = await world.api(null)('login', {
      body: {
        username: player.username,
        password: PASSWORD,
        device: { name: 'جهاز ثاني', platform: 'web' },
      },
    });
    expect(await world.api(token)('membership', {})).toMatchObject({
      tier: 'diamond',
      renews: true,
    });
  });

  it('تبديل الباقة ينهي السابقة، والتجربة ما تشتغل فوق اشتراك', async () => {
    const player = await world.player('مبدّل');
    await buy(player, 'diamond');
    await player.api('equipItem', { body: { kind: 'frame', itemId: 'frame_diamond' } });
    expect(
      (await rejection(player.api('startTrial', { body: { tier: 'gold' } }, once()))).code,
    ).toBe('MEMBERSHIP_ACTIVE');
    world.clock.advance({ minutes: 1 });
    const lower = await buy(player, 'silver');
    expect(lower.tier).toBe('silver');
    const { items } = await player.api('store', {});
    // إطار الماسية ما عاد من حقه.
    expect(items.find((item) => item.id === 'frame_diamond')).toMatchObject({
      usable: false,
      equipped: false,
    });
    const active = await world.db
      .selectFrom('subscriptions')
      .select('id')
      .where('character_id', '=', player.characterId)
      .where('status', '=', 'active')
      .execute();
    expect(active).toHaveLength(1);
  });

  it('المحاكاة مقفلة بالإنتاج', async () => {
    const player = await world.player('إنتاج');
    const { config } = world.deps;
    const production = { ...world.deps, config: { ...config, env: 'production' as const } };
    const { simulateMembership, sandboxMembership } = await import('./subscriptions.ts');
    const actor = {
      userId: '',
      sessionId: '',
      worldId: player.me.world.id,
      characterId: player.characterId,
    } as unknown as Parameters<typeof simulateMembership>[1];
    expect(
      (
        await rejection(
          simulateMembership(production, actor, 'k', { tier: 'gold', period: 'year' }),
        )
      ).code,
    ).toBe('STORE_CLOSED');
    expect((await rejection(sandboxMembership(production, actor, 'k', 'renew'))).code).toBe(
      'STORE_CLOSED',
    );
  });
});

describe('الجواهر والمتجر', () => {
  it('شراء مرة وحدة مع ضغطتين، والسعر المتغير والرصيد الناقص يرفضون بلا أثر', async () => {
    const player = await world.player('مشتري');
    expect(
      (
        await rejection(
          player.api('buyItem', { params: { id: 'frame_palm' }, body: { gems: 60 } }, once()),
        )
      ).code,
    ).toBe('NOT_ENOUGH_GEMS');
    await give(player, 100, 'test-1');
    expect((await give(player, 100, 'test-1')).duplicate).toBe(true);
    expect(
      (
        await rejection(
          player.api('buyItem', { params: { id: 'frame_palm' }, body: { gems: 5 } }, once()),
        )
      ).details,
    ).toMatchObject({ gems: 60 });
    const results = await Promise.allSettled([
      player.api('buyItem', { params: { id: 'frame_palm' }, body: { gems: 60 } }, once()),
      player.api('buyItem', { params: { id: 'frame_palm' }, body: { gems: 60 } }, once()),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const shop = await player.api('store', {});
    expect(shop.gems).toBe(40);
    expect(shop.items.find((item) => item.id === 'frame_palm')).toMatchObject({
      owned: true,
      equipped: true,
    });
    // الإطار يشوفه الناس، والجواهر ما تدخل بالثروة ولا الرصيد.
    const friend = await world.player('صديق المشتري');
    const { players } = await friend.api('searchPlayers', { query: { q: player.publicNo } });
    expect(players[0]!.frame).toBe('frame_palm');
    expect(await world.balance(player)).toBe(0n);
    const { wealth } = await player.api('finance', { query: { range: 'week' } });
    expect(wealth.netMinor).toBe('0');
  });

  it('الاسترجاع خلال يوم مرة وحدة لكل مقتنى، والسجل ما ينمسح', async () => {
    const player = await world.player('متراجع');
    await give(player, 200, 'test-1');
    const params = { params: { id: 'theme_sand' } };
    await player.api('buyItem', { ...params, body: { gems: 50 } }, once());
    expect((await player.api('home', {})).phone.looks.theme).toBe('theme_sand');
    world.clock.advance({ hours: 2 });
    expect((await player.api('refundItem', params, once())).gems).toBe(200);
    expect((await player.api('home', {})).phone.looks.theme).toBeNull();
    await player.api('buyItem', { ...params, body: { gems: 50 } }, once());
    expect((await rejection(player.api('refundItem', params, once()))).code).toBe('STAGE_PASSED');
    world.clock.advance({ seconds: 1 });
    await player.api('buyItem', { params: { id: 'card_night' }, body: { gems: 80 } }, once());
    world.clock.advance({ hours: 24 });
    expect(
      (await rejection(player.api('refundItem', { params: { id: 'card_night' } }, once()))).code,
    ).toBe('STAGE_PASSED');
    const log = await player.api('gems', { query: { limit: 2 } });
    expect(log).toMatchObject({ balance: 70, items: [{ amount: -80, balanceAfter: 70 }, {}] });
    const rest = await player.api('gems', { query: { cursor: log.nextCursor! } });
    expect(rest.items.map((item) => item.kind)).toEqual(['refund', 'spend', 'earn']);
    await expect(
      world.db.deleteFrom('gem_entries').where('character_id', '=', player.characterId).execute(),
    ).rejects.toThrow('append-only');
  });

  it('شكل الباقة ما ينلبس بدونها، والمقتنى المشترى يبقى بعد نهايتها', async () => {
    const player = await world.player('أنيق');
    expect(
      (await rejection(player.api('equipItem', { body: { kind: 'icons', itemId: 'icons_ring' } })))
        .code,
    ).toBe('MEMBERS_ONLY');
    expect(
      (
        await rejection(
          player.api('buyItem', { params: { id: 'icons_ring' }, body: { gems: 1 } }, once()),
        )
      ).code,
    ).toBe('MEMBERS_ONLY');
    expect(
      (await rejection(player.api('equipItem', { body: { kind: 'icons', itemId: 'icons_round' } })))
        .code,
    ).toBe('NOT_FOUND');
    await player.api('startTrial', { body: { tier: 'gold' } }, once());
    await player.api('equipItem', { body: { kind: 'icons', itemId: 'icons_ring' } });
    await give(player, 60, 'test');
    await player.api('buyItem', { params: { id: 'frame_sand' }, body: { gems: 60 } }, once());
    world.clock.advance({ hours: 73 });
    await work();
    const home = await player.api('home', {});
    expect(home.member).toBeNull();
    expect(home.phone.looks.icons).toBeNull();
    const { items } = await player.api('store', {});
    expect(items.filter((item) => item.equipped).map((item) => item.id)).toEqual(['frame_sand']);
    expect(
      (await player.api('equipItem', { body: { kind: 'frame', itemId: null } })).items.some(
        (item) => item.equipped,
      ),
    ).toBe(false);
  });
});

describe('الأهداف والإنجازات', () => {
  it('الهدف ينفتح من فعل حقيقي وينستلم مرة وحدة، واليومي يتجدد بكرة', async () => {
    const player = await world.player('مجتهد');
    const start = await player.api('goals', {});
    expect(start.items).toHaveLength(ACHIEVEMENTS.length);
    expect(start.daily).toHaveLength(DAILY_GOALS.length);
    expect(start.items.every((goal) => goal.state === 'open')).toBe(true);
    const claim = (id: string) => player.api('claimGoal', { params: { id } }, once());
    expect((await rejection(claim('first_collect'))).code).toBe('NOTHING_READY');
    await player.api('startFreelance', {});
    world.clock.advance({ hours: 2 });
    await player.api('collectFreelance', {}, once());
    const results = await Promise.allSettled([claim('first_collect'), claim('first_collect')]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const after = await claim('collect');
    expect(after.gems).toBe(12);
    expect((await rejection(claim('collect'))).code).toBe('STAGE_PASSED');
    expect((await rejection(claim('مو موجود'))).code).toBe('NOT_FOUND');
    world.clock.advance({ hours: 24 });
    expect((await player.api('goals', {})).daily[0]).toMatchObject({ state: 'open' });
    await player.api('collectFreelance', {}, once());
    expect((await claim('collect')).gems).toBe(14);
  });

  it('الثروة والسجل الائتماني ينحسبون من مصادرهم', async () => {
    const player = await world.player('ثري', 1_000_000_00n);
    const { items } = await player.api('goals', {});
    expect(items.find((goal) => goal.id === 'wealth_million')).toMatchObject({
      have: 1_000_000,
      state: 'ready',
    });
    expect(items.find((goal) => goal.id === 'excellent_credit')).toMatchObject({ have: 0 });
  });
});

describe('دعوة الأصدقاء', () => {
  it('المكافأة للاثنين بعد شغل فعلي ومرة وحدة، والتحويلات ما تنحسب', async () => {
    const inviter = await world.player('الداعي');
    world.clock.advance({ minutes: 1 });
    const invitee = await world.player('المدعو');
    const use = (player: TestPlayer, code: string) => player.api('useReferral', { body: { code } });
    expect((await rejection(use(invitee, invitee.publicNo))).code).toBe('VALIDATION');
    expect((await rejection(use(inviter, invitee.publicNo))).code).toBe('NOT_FOUND');
    const joined = await use(invitee, inviter.publicNo);
    expect(joined.inviter!.publicNo).toBe(inviter.publicNo);
    expect((await rejection(use(invitee, inviter.publicNo))).code).toBe('STAGE_PASSED');
    // رصيد كبير من غير شغل ما يفتح المكافأة.
    await fundForTest(world.deps, invitee.characterId, 5_000_00n);
    world.clock.advance({ minutes: 6 });
    await work();
    expect(await world.balance(inviter)).toBe(0n);
    expect((await inviter.api('referral', {})).invited[0]).toMatchObject({
      state: 'waiting',
      progressPpm: 0,
    });
    await buy(invitee, 'silver');
    await invitee.api('startFreelance', {});
    await invitee.api('autoCollect', { body: { on: true } });
    world.clock.advance({ hours: 51 });
    await work();
    world.clock.advance({ minutes: 6 });
    await Promise.all(['a', 'b', 'c', 'd'].map(work));
    const reward = BigInt(REFERRAL_POLICY.rewardMinor);
    expect(await world.balance(inviter)).toBe(reward);
    const paid = (await invitee.api('bankTransactions', { query: {} })).items.filter(
      (entry) => entry.kind === 'referral_reward',
    );
    expect(paid).toHaveLength(1);
    const view = await inviter.api('referral', {});
    expect(view).toMatchObject({ rewarded: 1, invited: [{ state: 'rewarded' }] });
    const notices = (await inviter.api('notifications', { query: {} })).items;
    expect(notices.filter((item) => item.kind === 'referral')).toHaveLength(1);
  });

  it('بعد أسبوع ما ينقبل رمز، والسقف يوقف مكافأة الداعي بس', async () => {
    const inviter = await world.player('كثير الدعوات');
    const late = await world.player('متأخر');
    world.clock.advance({ hours: 24 * 7 + 1 });
    expect(
      (await rejection(late.api('useReferral', { body: { code: inviter.publicNo } }))).code,
    ).toBe('STAGE_PASSED');
    const guests = await Promise.all(['أول', 'ثاني'].map((name) => world.player(`ضيف ${name}`)));
    for (const guest of guests) {
      await guest.api('useReferral', { body: { code: inviter.publicNo } });
    }
    await world.db
      .insertInto('economy_settings')
      .values({
        key: 'referral.policy',
        version: 99,
        value: JSON.stringify({ ...REFERRAL_POLICY, max: 1, needMinor: '5000' }),
        status: 'proposed',
        effective_from: now(),
        reason: 'اختبار السقف',
        created_at: now(),
      } as never)
      .execute();
    for (const guest of guests) {
      await guest.api('startFreelance', {});
    }
    world.clock.advance({ hours: 2 });
    for (const guest of guests) await guest.api('collectFreelance', {}, once());
    world.clock.advance({ minutes: 6 });
    await Promise.all([work('a'), work('b')]);
    expect(await world.balance(inviter)).toBe(BigInt(REFERRAL_POLICY.rewardMinor));
    const view = await inviter.api('referral', {});
    expect(view.rewarded).toBe(1);
    expect(view.invited.map((item) => item.state).sort()).toEqual(['capped', 'rewarded']);
    for (const guest of guests) {
      expect(await world.balance(guest)).toBe(BigInt(REFERRAL_POLICY.rewardMinor) + 10_000n);
    }
  });
});

describe('الإدارة وحذف الحساب', () => {
  it('ملخص المتجر لصاحب الصلاحية بس، وبدون أسماء', async () => {
    const login = async (role: 'finance' | 'support') => {
      const username = `store${role}`;
      await createAdmin(world.deps, {
        username,
        password: PASSWORD,
        name: role,
        roles: [role],
        origin: 'dev',
      });
      const { token } = await adminLogin(world.deps, '10.0.0.1', { username, password: PASSWORD });
      return world.api(token);
    };
    const finance = await login('finance');
    const support = await login('support');
    const view = await finance('adminStore', {});
    expect(view.gems.earned - view.gems.spent + view.gems.refunded).toBe(view.gems.held);
    expect(view.subscriptions.late).toBe(0);
    expect(view.events.length).toBeGreaterThan(5);
    expect((await rejection(support('adminStore', {}))).code).toBe('FORBIDDEN');
  });

  it('حذف الحساب يوقف التجديد ويقفل الدعوة المفتوحة', async () => {
    const inviter = await world.player('داعي باقي');
    world.clock.advance({ minutes: 1 });
    const leaver = await world.player('راحل');
    await leaver.api('useReferral', { body: { code: inviter.publicNo } });
    await buy(leaver, 'gold');
    await leaver.api(
      'deleteAccount',
      { body: { password: PASSWORD, confirm: 'احذف حسابي' } },
      once(),
    );
    expect(await subscriptionOf(leaver)).toMatchObject({ status: 'ended', auto_renew: false });
    expect((await inviter.api('referral', {})).invited).toEqual([]);
    world.clock.advance({ hours: 31 * 24 });
    await work();
    expect(await periodsOf(leaver)).toHaveLength(1);
  });
});
