import type { ContestCardDto } from '@sumu/contracts';
import {
  bestDeal,
  CONTEST_PRIZES,
  contestDeals,
  contestPoints,
  contestScore,
  dealNet,
  distributePrizes,
} from '@sumu/economy';
import { describe, expect, it } from 'vitest';
import { once, useBusiness } from '../testing/business.ts';
import { fundForTest, setBalance } from '../testing/fund.ts';
import { PASSWORD, rejection, type TestPlayer, useWorld } from '../testing/index.ts';
import { createAdmin } from './admin.ts';
import { runDueJobs } from './jobs.ts';

const world = useWorld();
const { work, shopWith } = useBusiness(world);
const code = async (promise: Promise<unknown>) => (await rejection(promise)).code;
const daily = CONTEST_PRIZES.daily;
const table = distributePrizes({
  poolMinor: BigInt(daily.poolMinor),
  slots: daily.slots,
  firstMinor: BigInt(daily.firstMinor),
});

const upcoming = async (player: TestPlayer, cycle: ContestCardDto['cycle'] = 'daily') =>
  (await player.api('contests', {})).upcoming.find((card) => card.cycle === cycle)!;
const join = (player: TestPlayer, id: string) =>
  player.api('joinContest', { params: { id }, body: {} }, once());
const round = (player: TestPlayer, id: string) => player.api('contestRound', { params: { id } });
const answer = (player: TestPlayer, id: string, index: number, offerId: string) =>
  player.api('answerContest', { params: { id }, body: { round: index, offerId } }, once());
const page = (player: TestPlayer, id: string) => player.api('contest', { params: { id } });
const at = (iso: string, seconds = 0) =>
  world.clock.set(new Date(new Date(iso).getTime() + seconds * 1_000).toISOString());

const planOf = async (id: string) =>
  world.db.selectFrom('contests').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
const fund = async (cycle: 'daily' | 'weekly') =>
  (
    await world.db
      .selectFrom('contest_funds as f')
      .innerJoin('ledger_accounts as l', 'l.id', 'f.ledger_account_id')
      .select('l.balance_minor')
      .where('f.cycle', '=', cycle)
      .executeTakeFirstOrThrow()
  ).balance_minor;

/**
 * صندوق اليومي سليم: رصيده يساوي اللي انحجز له ناقص اللي انصرف منه، ويغطي المعلن كامل.
 * الحجز والصرف شغلتين مستقلتين، فأي وحدة تسبق ما تفرق.
 */
async function expectSoundFund(paidMinor: bigint) {
  const moved = async (sign: '>' | '<') => {
    const { total } = await world.db
      .selectFrom('ledger_postings as p')
      .innerJoin('contest_funds as f', 'f.ledger_account_id', 'p.account_id')
      .select((eb) => eb.fn.sum<bigint>('p.amount_minor').as('total'))
      .where('f.cycle', '=', 'daily')
      .where('p.amount_minor', sign, 0n)
      .executeTakeFirstOrThrow();
    return BigInt(total ?? 0);
  };
  const { announced } = await world.db
    .selectFrom('contests')
    .select((eb) => eb.fn.sum<bigint>('pool_minor').as('announced'))
    .where('cycle', '=', 'daily')
    .where('status', '=', 'open')
    .executeTakeFirstOrThrow();
  const balance = await fund('daily');
  expect(-(await moved('<'))).toBe(paidMinor);
  expect(balance).toBe((await moved('>')) - paidMinor);
  expect(balance).toBeGreaterThanOrEqual(BigInt(announced));
  expect(BigInt(announced)).toBe(BigInt(daily.poolMinor));
}

/** يلعب فعالية كاملة: كل لاعب يختار بترتيب جودة ثابت (0 = الأعلى دائماً). */
async function play(card: ContestCardDto, choices: readonly (readonly [TestPlayer, number])[]) {
  const row = await planOf(card.id);
  for (let index = 0; index < card.rounds; index += 1) {
    at(card.startsAt, index * (card.answerSeconds + card.pauseSeconds) + 5);
    const deals = contestDeals(row.seed, index, {
      offers: card.offers,
      budgetMinor: BigInt(card.budgetMinor),
    }).sort((a, b) => Number(dealNet(b) - dealNet(a)));
    for (const [player, rank] of choices) await answer(player, card.id, index, deals[rank]!.id);
  }
  at(card.endsAt, 5);
}

describe('الفعاليات', () => {
  it('كل دورة لها فعالية معلنة بصندوقها المحجوز، وعاملان ما يكررونها', async () => {
    const player = await world.player('منال');
    await Promise.all([runDueJobs(world.deps, 'w1', 200), runDueJobs(world.deps, 'w2', 200)]);
    const { upcoming: cards, official, record } = await player.api('contests', {});
    expect(official).toBe(true);
    expect(cards.map((card) => card.cycle).sort()).toEqual([
      'daily',
      'monthly',
      'weekly',
      'yearly',
    ]);
    expect(record).toEqual({ joined: 0, best: null, topTen: 0, wins: 0, prizesMinor: '0' });
    const card = cards.find((item) => item.cycle === 'daily')!;
    expect(card).toMatchObject({
      name: 'صفقة الليلة',
      status: 'open',
      startsAt: '2026-07-01T18:00:00.000Z',
      registerAt: '2026-06-30T21:00:00.000Z',
      poolMinor: daily.poolMinor,
      firstMinor: daily.firstMinor,
      slots: 100,
      mine: null,
    });
    expect(await fund('daily')).toBe(BigInt(daily.poolMinor));
    const details = await page(player, card.id);
    expect(details.reservedMinor).toBe(daily.poolMinor);
    expect(details.prizes[0]).toMatchObject({ from: 1, to: 1, topMinor: daily.firstMinor });
    expect(details.prizes.at(-1)).toMatchObject({ to: 100 });
    // مثال القسم 25: الثاني أعلى مع أن سعر بيعه أقل.
    expect(details.example.deals.map((deal) => deal.netMinor)).toEqual(['15000', '24000']);
    expect(details.example.bestId).toBe('b');
  });

  it('نفس العروض للكل، والصافي ما يظهر قبل الإقفال، وكل جولة لها جواب واحد بمهلتها', async () => {
    const [a, b, outsider] = [
      await world.player('سلطان'),
      await world.player('ريما'),
      await world.player('بدون تسجيل'),
    ];
    const card = await upcoming(a);
    expect((await join(a, card.id)).mine).not.toBeNull();
    await join(a, card.id);
    await join(b, card.id);
    expect((await upcoming(a)).entries).toBe(2);
    expect((await a.api('home', {})).contest).toMatchObject({ id: card.id, joined: true });
    expect((await outsider.api('home', {})).contest).toMatchObject({ joined: false });
    expect(await code(round(outsider, card.id))).toBe('NOT_REGISTERED');
    expect((await round(a, card.id)).phase).toBe('waiting');
    expect(await code(answer(a, card.id, 0, 'a'))).toBe('ROUND_CLOSED');

    // قبل البداية بعشر دقائق يوصل التذكير مرة وحدة.
    at(card.startsAt, -300);
    await work();
    await work();
    const notes = (await a.api('notifications', { query: {} })).items;
    expect(notes.filter((item) => item.kind === 'contest_soon')).toHaveLength(1);

    at(card.startsAt, 5);
    const [mine, hers] = await Promise.all([round(a, card.id), round(b, card.id)]);
    expect(mine).toMatchObject({ phase: 'deal', round: 0, answer: null, last: null });
    expect(mine.deals).toHaveLength(4);
    expect(hers.deals).toEqual(mine.deals);
    expect(JSON.stringify(mine)).not.toMatch(/netMinor|bestId/);
    expect(await code(answer(outsider, card.id, 0, 'a'))).toBe('NOT_REGISTERED');
    expect(await code(answer(a, card.id, 1, 'a'))).toBe('ROUND_CLOSED');
    expect(await code(answer(a, card.id, 0, 'zz'))).toBe('VALIDATION');
    await answer(a, card.id, 0, 'b');
    expect(await code(answer(a, card.id, 0, 'a'))).toBe('ANSWERED');
    // انقطع ورجع: قراره محفوظ.
    expect((await round(a, card.id)).answer).toBe('b');

    at(card.startsAt, 41);
    expect(await code(answer(b, card.id, 0, 'a'))).toBe('ROUND_CLOSED');
    const pause = await round(a, card.id);
    const row = await planOf(card.id);
    const deals = contestDeals(row.seed, 0, { offers: 4, budgetMinor: 1_000_000n });
    expect(pause).toMatchObject({ phase: 'pause', deals: [] });
    expect(pause.last).toMatchObject({ round: 0, mineId: 'b', bestId: bestDeal(deals).id });
    expect(pause.totalMinor).toBe(dealNet(deals[1]!).toString());

    // المتأخر يدخل لين تقفل الجولة الثانية، وبعدها لا.
    at(card.startsAt, 60);
    await join(outsider, card.id);
    expect((await round(outsider, card.id)).last?.mineId).toBeNull();
    at(card.startsAt, 90);
    const late = await world.player('متأخر');
    expect(await code(join(late, card.id))).toBe('REGISTRATION_CLOSED');
    expect((await late.api('home', {})).contest).toBeNull();
  });

  it('النتيجة من القرارات المسجلة، والصرف مرة وحدة، والباقي يبقى بصندوقه', async () => {
    at('2026-07-02T10:00:00Z');
    await work();
    const players = await Promise.all(
      ['خالد', 'نجود', 'تركي', 'هيا'].map((name) => world.player(name)),
    );
    const [first, second, third, silent] = players as [
      TestPlayer,
      TestPlayer,
      TestPlayer,
      TestPlayer,
    ];
    const card = await upcoming(first);
    expect(card.startsAt).toBe('2026-07-02T18:00:00.000Z');
    // فاز أمس واحد بس. الباقي بقي بالصندوق وينحسب من ضمن حجز الجاية.
    await expectSoundFund(table[0]!);
    for (const player of players) await join(player, card.id);
    await play(card, [
      [first, 0],
      [second, 1],
      [third, 3],
    ]);
    expect((await page(first, card.id)).status).toBe('counting');
    // ثلاثة عمّال مع بعض، وبعدهم إعادة كاملة.
    await Promise.all(['w1', 'w2', 'w3'].map((name) => runDueJobs(world.deps, name, 200)));
    world.clock.advance({ minutes: 1 });
    await work();
    const row = await planOf(card.id);
    expect(row.status).toBe('final');
    const answers = async (player: TestPlayer) =>
      (
        await world.db
          .selectFrom('contest_answers')
          .selectAll()
          .where('contest_id', '=', card.id)
          .where('character_id', '=', player.characterId)
          .execute()
      ).map((item) => ({ round: item.round, offerId: item.offer_id, tookMs: item.took_ms }));
    const { items, total } = await first.api('contestResults', {
      params: { id: card.id },
      query: {},
    });
    expect(total).toBe(3);
    expect(items.map((item) => item.player.publicNo)).toEqual([
      first.publicNo,
      second.publicNo,
      third.publicNo,
    ]);
    for (const [index, player] of [first, second, third].entries()) {
      const score = contestScore(row.seed, row.plan, await answers(player), 3);
      expect(items[index]).toMatchObject({
        place: index + 1,
        netMinor: score.netMinor.toString(),
        tookMs: score.tookMs,
        right: score.right,
        prizeMinor: table[index]!.toString(),
      });
      expect(await world.balance(player)).toBe(table[index]);
    }
    expect(items[0]!.right).toBe(8);
    expect(await world.balance(silent)).toBe(0n);
    expect((await page(silent, card.id)).mine).toMatchObject({ place: null, prizeMinor: '0' });
    const prizes = (await first.api('notifications', { query: {} })).items.filter(
      (item) => item.kind === 'prize',
    );
    expect(prizes).toHaveLength(1);
    expect(prizes[0]).toMatchObject({ amountMinor: table[0]!.toString() });
    expect((await first.api('contests', {})).record).toMatchObject({ joined: 1, best: 1, wins: 1 });
    // المركز الأول ياخذ حصته كاملة مع أن ثلاثة بس تأهلوا.
    expect(table[0]).toBe(BigInt(daily.firstMinor));
    const paid = table.slice(0, 3).reduce((sum, prize) => sum + prize, 0n);
    // الصندوق فيه جائزة بكرة كاملة، والباقي من مراكز فاضية محفوظ للي بعدها.
    await expectSoundFund(table[0]! + paid);
  });

  it('التصحيح بعد اعتراض: فرق موثق، والمستبعد ترجع جائزته، وما أحد يستلم مرتين', async () => {
    at('2026-07-03T10:00:00Z');
    await work();
    const [cheat, honest, other] = [
      await world.player('مخالف'),
      await world.player('أمينة'),
      await world.player('ثالث'),
    ];
    const card = await upcoming(cheat);
    for (const player of [cheat, honest, other]) await join(player, card.id);
    await play(card, [
      [cheat, 0],
      [honest, 1],
      [other, 2],
    ]);
    await work();
    world.clock.advance({ minutes: 1 });
    await work();
    expect(await world.balance(honest)).toBe(table[1]);
    // صرف جزء من جائزته قبل القرار.
    await setBalance(world.deps, cheat.characterId, 100_000_000n);

    await createAdmin(world.deps, {
      username: 'events_admin',
      password: PASSWORD,
      name: 'مشرف الفعاليات',
      roles: ['events'],
      origin: 'dev',
    });
    const { token } = await world.api()('adminLogin', {
      body: { username: 'events_admin', password: PASSWORD },
    });
    const admin = world.api(token);
    const note = 'اللاعب الأول كان يلعب بحسابين';
    await honest.api('appealContest', { params: { id: card.id }, body: { note } }, once());
    expect(
      await code(honest.api('appealContest', { params: { id: card.id }, body: { note } }, once())),
    ).toBe('CASE_EXISTS');
    const { appeals, items } = await admin('adminContests', {});
    expect(appeals).toMatchObject([{ kind: 'contest', note, contestId: card.id }]);
    expect(items.find((item) => item.id === card.id)).toMatchObject({ duePrizes: 0, revision: 1 });
    await admin('adminDecideAppeal', {
      params: { id: appeals[0]!.id },
      body: { accepted: true, decision: 'ثبت استعمال حساب ثاني' },
    });
    const correction = {
      publicNo: cheat.publicNo,
      action: 'exclude',
      reason: 'ثبت استعمال حساب ثاني',
    } as const;
    expect(
      await admin('adminCorrectContest', { params: { id: card.id }, body: correction }),
    ).toEqual({ changed: 3 });
    expect(
      await code(admin('adminCorrectContest', { params: { id: card.id }, body: correction })),
    ).toBe('STAGE_PASSED');
    world.clock.advance({ minutes: 1 });
    await work();
    // كل واحد بمركزه الجديد وجائزته كاملة بلا زيادة.
    expect(await world.balance(honest)).toBe(table[0]);
    expect(await world.balance(other)).toBe(table[1]);
    expect(await world.balance(cheat)).toBe(0n);
    const [fine] = (await cheat.api('government', {})).fines;
    expect(BigInt(fine!.amountMinor)).toBe(table[0]! - 100_000_000n);
    const mine = await page(honest, card.id);
    expect(mine.mine).toMatchObject({ place: 1, prizeMinor: table[0]!.toString(), paid: true });
    expect(mine.corrections).toMatchObject([
      { fromPlace: 2, toPlace: 1, deltaMinor: (table[0]! - table[1]!).toString() },
    ]);
    expect(mine.appeal).toMatchObject({ status: 'accepted', open: false });
    expect((await page(cheat, card.id)).mine?.excluded).toBe('ثبت استعمال حساب ثاني');

    // اتضح إنه مظلوم: يرجع لمركزه وياخذ جائزته، والثاني ما يرجع منه شي.
    expect(
      await admin('adminCorrectContest', {
        params: { id: card.id },
        body: { publicNo: cheat.publicNo, action: 'restore', reason: 'الحساب الثاني لأخوه' },
      }),
    ).toEqual({ changed: 3 });
    const before = await world.balance(cheat);
    world.clock.advance({ minutes: 1 });
    await Promise.all(['w1', 'w2'].map((name) => runDueJobs(world.deps, name, 500)));
    await work();
    expect((await page(cheat, card.id)).mine).toMatchObject({
      place: 1,
      excluded: null,
      prizeMinor: table[0]!.toString(),
    });
    const back = (await world.balance(cheat)) - before;
    // جائزته كاملة، والباقي اللي صرفه أول مرة يبقى عليه، فما ياخذها مرتين.
    expect(back).toBe(table[0]);
    expect((await cheat.api('government', {})).fines).toMatchObject([
      { amountMinor: (table[0]! - 100_000_000n).toString() },
    ]);
    expect(await world.balance(honest)).toBe(table[0]);
    expect((await page(honest, card.id)).mine).toMatchObject({ place: 2 });
  });

  it('التدريب لصاحبه وحده وبدون جوائز، ويشرح كل جولة', async () => {
    const player = await world.player('متدربة');
    const card = await player.api('startPractice', { body: {} }, once());
    expect(card).toMatchObject({ cycle: 'practice', poolMinor: '0', slots: 0, rounds: 4 });
    expect((await player.api('startPractice', { body: {} }, once())).id).toBe(card.id);
    expect(await code(page(await world.player('غريب'), card.id))).toBe('NOT_FOUND');
    at(card.startsAt, 1);
    const live = await round(player, card.id);
    expect(live.phase).toBe('deal');
    await answer(player, card.id, 0, live.deals[0]!.id);
    at(card.endsAt, 1);
    expect(await round(player, card.id)).toMatchObject({ phase: 'over', round: 4 });
    const { rounds } = await player.api('contestReview', { params: { id: card.id } });
    expect(rounds).toHaveLength(4);
    expect(rounds[0]!.mineId).toBe(live.deals[0]!.id);
    expect((await page(player, card.id)).status).toBe('final');
    expect((await player.api('contests', {})).record.joined).toBe(0);
  });

  it('إلغاء قبل البداية بسبب معلن، وبعدها مرفوض', async () => {
    const player = await world.player('وليد');
    await work();
    const card = await upcoming(player, 'weekly');
    at(card.registerAt, 10);
    await join(player, card.id);
    const { token } = await world.api()('adminLogin', {
      body: { username: 'events_admin', password: PASSWORD },
    });
    const admin = world.api(token);
    await admin('adminCancelContest', {
      params: { id: card.id },
      body: { reason: 'صيانة مجدولة وقت الفعالية' },
    });
    expect((await page(player, card.id)).status).toBe('cancelled');
    expect((await round(player, card.id)).phase).toBe('over');
    expect(await code(join(await world.player('جديد'), card.id))).toBe('REGISTRATION_CLOSED');
    const [note] = (await player.api('notifications', { query: {} })).items;
    expect(note).toMatchObject({ kind: 'system' });
    expect(note!.subject).toContain('صيانة مجدولة');
  });
});

describe('الصدارة', () => {
  it('لقطة وحدة تطابق المدير المالي، والمحول بين لاعبين ما يتكرر', async () => {
    const rich = await world.player('ثري', 90_000_000_000n);
    const next = await world.player('الثاني', 80_000_000_000n);
    const hidden = await world.player('مستبعد', 95_000_000_000n);
    await world.db
      .updateTable('characters')
      .set({ unranked: true })
      .where('id', '=', hidden.characterId)
      .execute();
    await world.transfer(rich, next, 1_000_000n);
    world.clock.advance({ minutes: 5 });
    await work();
    const board = await rich.api('leaders', { query: {} });
    expect(board.items[0]).toMatchObject({ place: 1, me: true });
    expect(board.items[0]!.player).toMatchObject({ publicNo: rich.publicNo, honour: 1 });
    expect(board.items.some((row) => row.player.publicNo === hidden.publicNo)).toBe(false);
    const summary = await rich.api('finance', { query: {} });
    expect(board.items[0]!.value).toBe(summary.wealth.netMinor);
    expect(board.items[0]!.title).toBe('كبير التجار');
    expect(board.honours[0]).toMatchObject({ name: 'صقر سُمُوّ الذهبي' });
    const his = await next.api('leaders', { query: {} });
    expect(his.me).toMatchObject({ place: 2 });
    expect(his.ahead).toMatchObject({
      place: 1,
      gap: (BigInt(board.items[0]!.value) - BigInt(his.me!.value)).toString(),
    });
    expect((await hidden.api('leaders', { query: {} })).me).toBeNull();

    // الثاني يعدّي الأول: المركز والإطار يتبدلون مع اللقطة التالية.
    await fundForTest(world.deps, next.characterId, 20_000_000_000n);
    world.clock.advance({ minutes: 5 });
    await work();
    const after = await next.api('leaders', { query: {} });
    expect(after.me).toMatchObject({ place: 1, change: 1 });
    expect(after.items[1]!.player.honour).toBe(2);
    const standing = await next.api('leaderStanding', {});
    expect(standing.places.find((row) => row.category === 'wealth')).toMatchObject({
      global: 1,
      city: 1,
    });
    expect(standing).toMatchObject({ title: 'ملياردير', next: { name: 'ركن الاقتصاد' } });
  });

  it('التجارة تنحسب من زباين المدينة بس، ونقاط الفعاليات من مراكزها', async () => {
    const owner = await world.player('تاجر', 100_000_000n);
    const shop = await shopWith(owner, 'coffee', 50);
    const buyer = await world.player('مشتري', 10_000_000n);
    void shop;
    void buyer;
    await world.db
      .insertInto('branch_sales')
      .values({
        world_id: owner.me.world!.id,
        branch_id: shop.branch.id,
        product_id: 'coffee',
        day_key: '2026-07-04',
        revenue_minor: 900_000n,
        crowd_minor: 600_000n,
      })
      .onConflict((oc) => oc.doNothing())
      .execute();
    world.clock.advance({ minutes: 5 });
    await work();
    const board = await owner.api('leaders', { query: { category: 'trade' } });
    expect(BigInt(board.me!.value)).toBeGreaterThanOrEqual(600_000n);
    expect(BigInt(board.me!.value)).toBeLessThan(900_000n);
    const events = await owner.api('leaders', { query: { category: 'events' } });
    expect(events).toMatchObject({ unit: 'points', me: null });
    expect(events.items[0]!.value).toBe(contestPoints(1, 'daily').toString());
  });

  it('اعتراض التقييم يرفق أرقام صاحبه وحده', async () => {
    const player = await world.player('معترض', 5_000_000n);
    const body = { category: 'property', note: 'تقييم أرضي أقل من سعر الحي' } as const;
    const { reference } = await player.api('appealValuation', { body }, once());
    expect(await code(player.api('appealValuation', { body }, once()))).toBe('CASE_EXISTS');
    expect((await player.api('leaderStanding', {})).appeals).toMatchObject([
      { reference, status: 'open' },
    ]);
  });
});
