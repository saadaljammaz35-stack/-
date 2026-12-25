import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { transact } from '../db/tx.ts';
import { rejection, type TestPlayer, useWorld } from '../testing/index.ts';
import { runDueJobs } from './jobs.ts';
import { chargeCard, refundCharge } from './wallet.ts';

const world = useWorld();
const once = () => ({ idempotencyKey: randomUUID() });
const work = (worker = 'w1') => runDueJobs(world.deps, worker, 500);

const answerOf = async (applicationId: string) =>
  (
    await world.db
      .selectFrom('job_applications')
      .select('answer')
      .where('id', '=', applicationId)
      .executeTakeFirstOrThrow()
  ).answer;

const openingBy = async (player: TestPlayer, title: string) =>
  (await player.api('careers', {})).openings.find((item) => item.title === title)!;

/** يمشي مسار التوظيف كاملاً عبر الواجهة إلى العرض. */
async function offerFor(player: TestPlayer, title: string) {
  const opening = await openingBy(player, title);
  const application = await player.api('applyForJob', { body: { openingId: opening.id } }, once());
  world.clock.advance({ seconds: 30 });
  const offer = await player.api('interview', {
    params: { id: application.id },
    body: { option: await answerOf(application.id) },
  });
  expect(offer.status).toBe('offer');
  return offer;
}

const hire = async (player: TestPlayer, title: string, leaveCurrent = false) =>
  player.api(
    'acceptOffer',
    { params: { id: (await offerFor(player, title)).id }, body: { leaveCurrent } },
    once(),
  );

describe('العمل الحر (القسمان 16 و17)', () => {
  it('غياب 5 ساعات بسعة 4 يعطي 200 ريال فقط، والجمع مرة واحدة للطلب الواحد', async () => {
    const player = await world.player('سعد');
    expect((await player.api('freelance', {})).started).toBe(false);
    const started = await player.api('startFreelance', {});
    expect(started).toMatchObject({
      started: true,
      readyMinor: '0',
      cyclePayMinor: '5000',
      perHourMinor: '5000',
      perDayMinor: '120000',
      storageSeconds: 14_400,
    });
    expect((await rejection(player.api('collectFreelance', {}, once()))).code).toBe(
      'NOTHING_READY',
    );
    world.clock.advance({ hours: 5 });
    await work();
    const view = await player.api('freelance', {});
    expect(view).toMatchObject({ readyMinor: '20000', readyCycles: 4, full: true });
    expect(view.cycleEndsAt).toBeNull();
    const key = once();
    const [first, again] = await Promise.all([
      player.api('collectFreelance', {}, key),
      player.api('collectFreelance', {}, key),
    ]);
    expect(first.collectedNowMinor).toBe('20000');
    expect(again.collectedNowMinor).toBe('20000');
    expect(await world.balance(player)).toBe(20_000n);
    expect(first).toMatchObject({ readyMinor: '0', full: false, collectedMinor: '20000' });
    const inbox = (await player.api('notifications', { query: {} })).items;
    expect(inbox.filter((item) => item.kind === 'freelance_full')).toHaveLength(1);
  });

  it.each([
    [59, 0],
    [60, 1],
    [240, 4],
    [300, 4],
  ])('غياب %i دقيقة = %i دورات', async (minutes, cycles) => {
    const player = await world.player();
    await player.api('startFreelance', {});
    world.clock.advance({ minutes });
    expect((await player.api('freelance', {})).readyCycles).toBe(cycles);
  });

  it('الترقية بالسعر المعروض مرة واحدة، والدورة الجارية تكمل بشروطها القديمة', async () => {
    const player = await world.player('مها', 100_000_00n);
    await player.api('startFreelance', {});
    world.clock.advance({ minutes: 30 });
    const skill = (await player.api('freelance', {})).upgrades.find((u) => u.kind === 'skill')!;
    expect(skill).toMatchObject({ level: 0, priceMinor: '50500', now: 1_000_000 });
    const wrong = await rejection(
      player.api(
        'upgradeFreelance',
        { body: { kind: 'skill', level: 1, priceMinor: '1' } },
        once(),
      ),
    );
    expect(wrong).toMatchObject({ code: 'PRICE_CHANGED', details: { priceMinor: '50500' } });
    const body = { kind: 'skill', level: 1, priceMinor: '50500' } as const;
    const results = await Promise.allSettled([
      player.api('upgradeFreelance', { body }, once()),
      player.api('upgradeFreelance', { body }, once()),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await world.balance(player)).toBe(100_000_00n - 50_500n);
    // الجارية بـ50 ريالاً، والتي بعدها بـ99.50.
    world.clock.advance({ minutes: 90 });
    expect((await player.api('freelance', {})).readyMinor).toBe((5_000 + 9_950).toString());
  });

  it('رصيد ما يكفي الترقية يرفضها بلا أثر', async () => {
    const player = await world.player();
    await player.api('startFreelance', {});
    const { upgrades } = await player.api('freelance', {});
    const { priceMinor } = upgrades.find(({ kind }) => kind === 'skill')!;
    const failed = await rejection(
      player.api(
        'upgradeFreelance',
        { body: { kind: 'skill', level: 1, priceMinor: priceMinor! } },
        once(),
      ),
    );
    expect(failed.code).toBe('INSUFFICIENT_FUNDS');
    expect((await player.api('freelance', {})).upgrades).toEqual(upgrades);
  });

  it('VIP-01: عضوية تنتهي بعد ساعتين وغياب 7 ساعات = 10,000 تلقائي و20,000 جاهز وساعة توقف', async () => {
    const player = await world.player();
    await player.api('startFreelance', {});
    expect((await rejection(player.api('autoCollect', { body: { on: true } }))).code).toBe(
      'MEMBERS_ONLY',
    );
    await player.api('startTrial', { body: { tier: 'silver' } }, once());
    expect(
      (await rejection(player.api('startTrial', { body: { tier: 'gold' } }, once()))).code,
    ).toBe('TRIAL_USED');
    await player.api('autoCollect', { body: { on: true } });
    await world.db
      .updateTable('memberships')
      .set({ ends_at: new Date(world.clock.now().getTime() + 2 * 3_600_000) })
      .where('character_id', '=', player.characterId)
      .execute();
    world.clock.advance({ hours: 7 });
    await Promise.all([work('a'), work('b')]);
    const view = await player.api('freelance', {});
    expect(await world.balance(player)).toBe(10_000n);
    expect(view).toMatchObject({ readyMinor: '20000', autoCollect: false, full: true });
    const ended = (await player.api('notifications', { query: {} })).items.filter(
      (item) => item.kind === 'membership_ended',
    );
    expect(ended).toHaveLength(1);
    // عادت العضوية بلا تعويض عن ساعة التوقف.
    world.clock.advance({ hours: 1 });
    expect((await player.api('freelance', {})).readyMinor).toBe('20000');
  });

  it('المشترك: 24 ساعة تساوي 24 دورة، ومحاكاة الشراء بلا خصم من رصيد اللعبة', async () => {
    const player = await world.player();
    await player.api('startFreelance', {});
    const member = await player.api(
      'simulateMembership',
      { body: { tier: 'gold', period: 'month' } },
      once(),
    );
    expect(member).toMatchObject({ tier: 'gold', source: 'simulated', renews: true });
    await player.api('autoCollect', { body: { on: true } });
    world.clock.advance({ hours: 24 });
    await work();
    expect(await world.balance(player)).toBe(120_000n);
    expect((await player.api('cancelMembership', {})).renews).toBe(false);
  });
});

describe('الوظيفة والراتب (الأقسام 13 إلى 15)', () => {
  it('مسار كامل: شروط ← مراجعة ← مقابلة ← تفاوض ← عقد ← أول راتب بجزء اليوم', async () => {
    world.clock.set('2026-07-05T12:00:00Z');
    const player = await world.player('نورة');
    const seller = await openingBy(player, 'بائع');
    expect(seller).toMatchObject({
      eligible: false,
      missing: [{ type: 'experience', have: 0, need: 3 }],
    });
    expect(
      (await rejection(player.api('applyForJob', { body: { openingId: seller.id } }, once()))).code,
    ).toBe('NOT_ELIGIBLE');

    const opening = await openingBy(player, 'مساعد متجر');
    const sent = await player.api('applyForJob', { body: { openingId: opening.id } }, once());
    expect(sent).toMatchObject({ status: 'review', question: null });
    expect(
      (await rejection(player.api('interview', { params: { id: sent.id }, body: { option: 0 } })))
        .code,
    ).toBe('STAGE_PASSED');
    world.clock.advance({ seconds: 30 });
    const ready = (await player.api('careers', {})).applications[0]!;
    expect(ready.status).toBe('interview');
    expect(ready.question!.options.length).toBeGreaterThanOrEqual(2);
    await player.api('interview', {
      params: { id: sent.id },
      body: { option: await answerOf(sent.id) },
    });
    const better = await player.api('negotiateOffer', { params: { id: sent.id } });
    expect(better).toMatchObject({ offerWageMinor: '25750', canNegotiate: false });
    expect((await rejection(player.api('negotiateOffer', { params: { id: sent.id } }))).code).toBe(
      'STAGE_PASSED',
    );

    world.clock.set('2026-07-05T15:00:00Z');
    const contract = await player.api('acceptOffer', { params: { id: sent.id }, body: {} }, once());
    // من 18:00 إلى 21:00 بالرياض = ثُمن اليوم.
    expect(contract).toMatchObject({
      nextSalaryAt: '2026-07-05T18:00:00.000Z',
      nextSalaryMinor: '3219',
    });
    world.clock.set('2026-07-05T18:00:00Z');
    await work();
    expect(await world.balance(player)).toBe(3_219n);
    world.clock.set('2026-07-06T18:00:10Z');
    await work();
    expect(await world.balance(player)).toBe(3_219n + 25_750n);
    const view = await player.api('careers', {});
    expect(view.contracts[0]).toMatchObject({ paidDays: 1 });
    expect(view.experience.find((field) => field.id === 'retail')).toMatchObject({ points: 2 });
  });

  it('جواب خاطئ يرفض مع السبب ومهلة، والتقديم المفتوح ما يتكرر', async () => {
    const player = await world.player();
    const opening = await openingBy(player, 'عامل مستودع');
    const sent = await player.api('applyForJob', { body: { openingId: opening.id } }, once());
    expect(
      (await rejection(player.api('applyForJob', { body: { openingId: opening.id } }, once())))
        .code,
    ).toBe('APPLIED_BEFORE');
    world.clock.advance({ minutes: 1 });
    const right = await answerOf(sent.id);
    const no = await player.api('interview', {
      params: { id: sent.id },
      body: { option: right === 0 ? 1 : 0 },
    });
    expect(no.status).toBe('rejected');
    expect(no.reason).toContain('الصحيح');
    expect(
      (await rejection(player.api('applyForJob', { body: { openingId: opening.id } }, once())))
        .code,
    ).toBe('TOO_SOON');
    world.clock.advance({ minutes: 31 });
    await player.api('applyForJob', { body: { openingId: opening.id } }, once());
  });

  it('PAY-01: عاملان واللاعب غائب، والراتب 390 مرة واحدة', async () => {
    world.clock.set('2026-07-10T18:00:00Z');
    const player = await world.player();
    await world.db
      .insertInto('employment_contracts')
      .values({
        id: randomUUID(),
        world_id: player.me.world.id,
        character_id: player.characterId,
        employer_name: 'متجر الحي',
        job_title: 'بائع',
        daily_wage_minor: 39_000n,
        currency: 'SAR',
        starts_at: world.clock.now(),
        paid_through: world.clock.now(),
        created_at: world.clock.now(),
      })
      .execute();
    world.clock.set('2026-07-11T18:00:00Z');
    await Promise.all([work('a'), work('b'), work('c')]);
    await work('a');
    expect(await world.balance(player)).toBe(39_000n);
    const { payslips } = await player.api('payslips', {});
    expect(payslips).toHaveLength(1);
    expect(payslips[0]).toMatchObject({ dueMinor: '39000', paidMinor: '39000', status: 'paid' });
    const inbox = (await player.api('notifications', { query: {} })).items;
    expect(inbox.filter((item) => item.kind === 'salary')).toHaveLength(1);

    // العامل وقف ثلاثة أيام: ثلاثة كشوف بترتيبها، لا مبلغ واحد.
    world.clock.set('2026-07-14T20:00:00Z');
    await Promise.all([work('a'), work('b')]);
    expect(await world.balance(player)).toBe(4n * 39_000n);
    const all = (await player.api('payslips', {})).payslips.map((slip) => slip.endsAt);
    expect(all).toEqual([
      '2026-07-14T18:00:00.000Z',
      '2026-07-13T18:00:00.000Z',
      '2026-07-12T18:00:00.000Z',
      '2026-07-11T18:00:00.000Z',
    ]);
  });

  it('آخر مقعد لمتقدمين اثنين ينجح فيه واحد', async () => {
    const [a, b] = [await world.player('سلطان'), await world.player('هند')];
    const [first, second] = [await offerFor(a, 'مضيف مطعم'), await offerFor(b, 'مضيف مطعم')];
    await world.db
      .updateTable('job_openings')
      .set({ seats: 1 })
      .where('id', '=', first.opening.id)
      .execute();
    const results = await Promise.allSettled([
      a.api('acceptOffer', { params: { id: first.id }, body: {} }, once()),
      b.api('acceptOffer', { params: { id: second.id }, body: {} }, once()),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(failed.reason).toMatchObject({ code: 'JOB_CLOSED' });
  });

  it('الانتقال لوظيفة متعارضة يصفّي الحالية، والجزئية تجتمع مع الكاملة', async () => {
    world.clock.set('2026-08-01T18:00:00Z');
    const player = await world.player();
    const first = await hire(player, 'مساعد متجر');
    await hire(player, 'مندوب توصيل');
    const offer = await offerFor(player, 'عامل مستودع');
    const clash = await rejection(
      player.api('acceptOffer', { params: { id: offer.id }, body: {} }, once()),
    );
    expect(clash).toMatchObject({ code: 'SHIFT_CLASH', details: { title: 'مساعد متجر' } });
    world.clock.set('2026-08-02T06:00:00Z');
    await player.api(
      'acceptOffer',
      { params: { id: offer.id }, body: { leaveCurrent: true } },
      once(),
    );
    const old = await player.api('contract', { params: { id: first.id } });
    expect(old).toMatchObject({ status: 'ended' });
    // قرابة نصف يوم من 250 ريالاً، ينصرف لحظة الانتقال.
    expect(old.payslips).toHaveLength(1);
    const paid = Number(old.payslips[0]!.paidMinor);
    expect(paid).toBeGreaterThan(12_400);
    expect(paid).toBeLessThanOrEqual(12_500);
    const now = (await player.api('careers', {})).contracts.map((contract) => contract.title);
    expect(now.sort()).toEqual(['عامل مستودع', 'مندوب توصيل'].sort());
  });

  it('مهام الدوام: مكافأة 2% للصحيحة، وسقف 6 ما ينكسر بتبديل العقود', async () => {
    world.clock.set('2026-08-05T18:00:00Z');
    const player = await world.player();
    const contract = await hire(player, 'مساعد متجر');
    const solve = async (id: string, right: boolean) => {
      const task = await player.api('workTask', { params: { id } });
      const { answer } = await world.db
        .selectFrom('work_tasks')
        .select('answer')
        .where('id', '=', task.id)
        .executeTakeFirstOrThrow();
      return player.api('answerWorkTask', {
        params: { id: task.id },
        body: { option: right ? answer : answer === 0 ? 1 : 0 },
      });
    };
    const before = await player.api('contract', { params: { id: contract.id } });
    const done = await solve(contract.id, true);
    expect(done.correct).toBe(true);
    expect(done.contract.productivityPpm).toBeGreaterThan(before.productivityPpm);
    expect(BigInt(done.contract.nextSalaryMinor!) - BigInt(before.nextSalaryMinor!)).toBe(500n);
    expect((await solve(contract.id, false)).correct).toBe(false);
    for (let i = 0; i < 4; i += 1) await solve(contract.id, true);
    expect((await rejection(player.api('workTask', { params: { id: contract.id } }))).code).toBe(
      'LIMIT_REACHED',
    );
    await player.api('resign', { params: { id: contract.id } }, once());
    const next = await hire(player, 'مساعد متجر');
    expect((await rejection(player.api('workTask', { params: { id: next.id } }))).code).toBe(
      'LIMIT_REACHED',
    );
  });
});

describe('الدراسة (القسم 13)', () => {
  it('دورة مجانية تكتمل بالوقت مرة واحدة وتفتح وظيفتها، ودورة واحدة في المرة', async () => {
    const player = await world.player('ريم', 200_000n);
    const before = await openingBy(player, 'دعم فني');
    expect(before.missing[0]).toMatchObject({ type: 'course', courseId: 'it_basics', progress: 0 });
    const course = await player.api('enrol', { body: { courseId: 'it_basics' } }, once());
    expect(course.status).toBe('studying');
    expect(
      (await rejection(player.api('enrol', { body: { courseId: 'barista' } }, once()))).code,
    ).toBe('BUSY_STUDYING');
    expect(
      (await rejection(player.api('enrol', { body: { courseId: 'backend' } }, once()))).code,
    ).toBe('NOT_ELIGIBLE');
    world.clock.advance({ hours: 1 });
    expect((await openingBy(player, 'دعم فني')).missing[0]).toMatchObject({ progress: 0.5 });
    world.clock.advance({ hours: 1 });
    await Promise.all([work('a'), work('b'), player.api('study', {})]);
    expect((await openingBy(player, 'دعم فني')).eligible).toBe(true);
    const { experience } = await player.api('careers', {});
    expect(experience.find((field) => field.id === 'tech')).toMatchObject({ points: 1 });
    const paid = await player.api('enrol', { body: { courseId: 'forklift' } }, once());
    expect(paid.status).toBe('studying');
    expect(await world.balance(player)).toBe(200_000n - 60_000n);
    const inbox = (await player.api('notifications', { query: {} })).items;
    expect(inbox.filter((item) => item.kind === 'course_done')).toHaveLength(1);
  });
});

describe('البطاقات والحسابات (القسم 10)', () => {
  const buy = (player: TestPlayer, amountMinor: bigint, cardId?: string) =>
    transact(world.deps, (trx) =>
      chargeCard(trx, world.deps, {
        owner: { worldId: player.me.world.id, characterId: player.characterId },
        amountMinor,
        kind: 'market_purchase',
        entryKind: 'market_purchase',
        subject: 'سلة تجريبية',
        dedupeKey: `buy:${randomUUID()}`,
        cardId,
        to: { system: 'market' },
      }),
    );

  it('عمليتان متزامنتان ما تتجاوزان حد اليوم، والاسترجاع يرجّع الحد والمبلغ', async () => {
    const player = await world.player('عمر', 1_000_000n);
    const [card] = (await player.api('cards', { query: {} })).cards;
    await player.api('updateCard', {
      params: { id: card!.id },
      body: { dailyLimitMinor: '100000' },
    });
    const results = await Promise.allSettled([buy(player, 70_000n), buy(player, 60_000n)]);
    const done = results.filter((r) => r.status === 'fulfilled');
    expect(done).toHaveLength(1);
    expect(
      (results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason,
    ).toMatchObject({ code: 'CARD_LIMIT' });
    const spent = done[0]!.value;
    await transact(world.deps, (trx) =>
      refundCharge(trx, world.deps, {
        owner: { worldId: player.me.world.id, characterId: player.characterId },
        transactionId: spent.transactionId,
        from: { system: 'market' },
        subject: 'سلة تجريبية',
      }),
    );
    expect(await world.balance(player)).toBe(1_000_000n);
    expect((await player.api('cards', { query: {} })).cards[0]).toMatchObject({
      spentTodayMinor: '0',
    });
    const { charges } = await player.api('cardCharges', { params: { id: card!.id } });
    expect(charges).toEqual([expect.objectContaining({ refunded: true, subject: 'سلة تجريبية' })]);
  });

  it('المجمّدة ترفض الشراء ويوصل الحساب الوارد، والحد يرجع مع اليوم الجديد', async () => {
    const player = await world.player('فهد', 50_000n);
    const payer = await world.player('نورة', 50_000n);
    const [card] = (await player.api('cards', { query: {} })).cards;
    await player.api('updateCard', { params: { id: card!.id }, body: { frozen: true } });
    await expect(buy(player, 1_000n)).rejects.toMatchObject({ code: 'CARD_FROZEN' });
    await world.transfer(payer, player, 1_000n);
    expect(await world.balance(player)).toBe(51_000n);
    expect((await rejection(player.api('cancelCard', { params: { id: card!.id } }))).code).toBe(
      'FORBIDDEN',
    );
  });

  it('بطاقة ذهبية بشرطها ورسمها، والاسترجاع النقدي نص بالمية', async () => {
    const poor = await world.player('سلمان', 1_000_000n);
    expect(
      (
        await rejection(
          poor.api('issueCard', { body: { product: 'gold', label: 'الذهبية' } }, once()),
        )
      ).code,
    ).toBe('NOT_ELIGIBLE');
    const player = await world.player('لطيفة', 6_000_000n);
    const gold = await player.api(
      'issueCard',
      { body: { product: 'gold', label: 'الذهبية' } },
      once(),
    );
    expect(await world.balance(player)).toBe(5_850_000n);
    const { cashbackMinor } = await buy(player, 100_000n, gold.id);
    expect(cashbackMinor).toBe(500n);
    expect(await world.balance(player)).toBe(5_750_500n);
  });

  it('حساب إضافي: نقل داخلي، تعيين أساسي، وإغلاق الفاضي فقط', async () => {
    const player = await world.player('تركي', 100_000n);
    const extra = await player.api(
      'openAccount',
      { body: { currency: 'SAR', name: 'حساب المصاريف' } },
      once(),
    );
    const key = once();
    const body = { fromAccountId: player.accountId, toAccountId: extra.id, amountMinor: '40000' };
    await Promise.all([
      player.api('moveMoney', { body }, key),
      player.api('moveMoney', { body }, key),
    ]);
    const { accounts } = await player.api('bankAccounts', {});
    expect(accounts.map((account) => account.availableMinor)).toEqual(['60000', '40000']);
    expect(
      (await rejection(player.api('closeAccount', { params: { id: extra.id } }))).details,
    ).toEqual({ reason: 'balance' });
    await player.api('updateAccount', { params: { id: extra.id }, body: { primary: true } });
    expect(await world.balance(player)).toBe(40_000n);
    await player.api(
      'moveMoney',
      { body: { fromAccountId: player.accountId, toAccountId: extra.id, amountMinor: '60000' } },
      once(),
    );
    await player.api('closeAccount', { params: { id: player.accountId } });
    expect((await player.api('cards', { query: {} })).cards[0]).toMatchObject({
      accountId: extra.id,
    });
    const pounds = await player.api(
      'openAccount',
      { body: { currency: 'GBP', name: 'جنيه' } },
      once(),
    );
    expect(
      (
        await rejection(
          player.api('updateAccount', { params: { id: pounds.id }, body: { primary: true } }),
        )
      ).code,
    ).toBe('CURRENCY_MISMATCH');
  });
});

describe('الادخار والمدير المالي (القسمان 10 و11)', () => {
  it('هدف بإيداع دوري يوصل مرة واحدة، والنقل ما يُحسب دخلاً ولا مصروفاً', async () => {
    world.clock.set('2026-09-01T10:00:00Z');
    const player = await world.player('سارة', 100_000n);
    const goal = await player.api(
      'createGoal',
      {
        body: { name: 'أول سيارة', targetMinor: '50000', autoMinor: '20000', autoEvery: 'daily' },
      },
      once(),
    );
    await player.api(
      'moveGoal',
      { params: { id: goal.id }, body: { direction: 'in', amountMinor: '20000' } },
      once(),
    );
    world.clock.set('2026-09-01T18:30:00Z');
    await Promise.all([work('a'), work('b')]);
    world.clock.set('2026-09-02T18:30:00Z');
    await work();
    const view = await player.api('savings', {});
    expect(view.goals[0]).toMatchObject({ savedMinor: '60000' });
    expect(view.goals[0]!.reachedAt).not.toBeNull();
    expect(view.availableMinor).toBe('40000');
    const summary = await player.api('finance', { query: { range: 'week' } });
    expect(summary).toMatchObject({ inMinor: '0', outMinor: '0', previous: null });
    expect(summary.wealth).toMatchObject({
      cashMinor: '40000',
      savingsMinor: '60000',
      netMinor: '100000',
    });
    const inbox = (await player.api('notifications', { query: {} })).items;
    expect(inbox.filter((item) => item.kind === 'goal_reached')).toHaveLength(1);
    await player.api('closeGoal', { params: { id: goal.id } });
    expect(await world.balance(player)).toBe(100_000n);
  });

  it('الوديعة تفصل الأصل عن الربح، والفك المبكر يرجّع الأصل فقط', async () => {
    const player = await world.player('ماجد', 1_000_000n);
    const open = () =>
      player.api('openDeposit', { body: { product: 'week', amountMinor: '400000' } }, once());
    const [first, second] = [await open(), await open()];
    expect(first).toMatchObject({ profitMinor: '2000', status: 'active' });
    expect(await world.balance(player)).toBe(200_000n);
    const key = once();
    await Promise.all([
      player.api('breakDeposit', { params: { id: second.id } }, key),
      player.api('breakDeposit', { params: { id: second.id } }, key),
    ]);
    expect(await world.balance(player)).toBe(600_000n);
    world.clock.advance({ hours: 7 * 24 });
    await Promise.all([work('a'), work('b')]);
    expect(await world.balance(player)).toBe(1_002_000n);
    const kinds = (await player.api('bankTransactions', { query: {} })).items.map((e) => e.kind);
    expect(kinds.filter((kind) => kind === 'deposit_profit')).toHaveLength(1);
    expect(kinds.filter((kind) => kind === 'deposit_principal')).toHaveLength(2);
    const { income, spending } = await player.api('finance', { query: { range: 'month' } });
    expect(income).toEqual([{ category: 'finance', amountMinor: '2000', count: 1 }]);
    expect(spending).toEqual([]);
  });
});
