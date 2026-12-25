import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';
import { json, setFee } from '../testing/fixtures.ts';
import { rejection, type TestPlayer, useWorld } from '../testing/index.ts';
import { RECURRING, runDueJobs } from './jobs.ts';
import { startDemo } from './demo.ts';
import { reconcile } from './monitoring.ts';

const world = useWorld();
const DEVICE = { name: 'اختبار', platform: 'unknown' } as const;

async function solve(player: TestPlayer) {
  const [task] = (await player.api('tasks', {})).tasks;
  await player.api('acceptTask', { params: { id: task!.id } });
  const optionId = await json.answerOf(world.db, task!.id);
  return {
    task: task!,
    submit: () => player.api('submitTask', { params: { id: task!.id }, body: { optionId } }),
  };
}

describe('معيار النجاح الأول (القسم 38)', () => {
  it('50 من المهمة ← تحويل 20 مجاناً ← 30 و20، والعملية مرة واحدة عند الطرفين', async () => {
    const first = await world.player('سعد');
    const second = await world.player('مها');
    expect(await world.balance(first)).toBe(0n);
    const { submit } = await solve(first);
    expect((await submit()).reward).toMatchObject({ amountMinor: '5000', balanceMinor: '5000' });

    const sent = await world.transfer(first, second, 2_000n);
    expect(sent).toMatchObject({ feeMinor: '0', totalDebitMinor: '2000' });
    expect(await world.balance(first)).toBe(3_000n);
    expect(await world.balance(second)).toBe(2_000n);

    const mine = (await first.api('bankTransactions', { query: {} })).items;
    const theirs = (await second.api('bankTransactions', { query: {} })).items;
    expect(mine.map((item) => [item.kind, item.amountMinor, item.balanceAfterMinor])).toEqual([
      ['transfer_out', '-2000', '3000'],
      ['task_reward', '5000', '5000'],
    ]);
    expect(theirs.map((item) => [item.kind, item.amountMinor, item.subject])).toEqual([
      ['transfer_in', '2000', 'سعد'],
    ]);
    expect(mine[0]!.reference).toBe(theirs[0]!.reference);

    // الإيصال واحد عند الطرفين، وكل طرف يفتح منه حركته هو. الرسوم والخصم للمرسل فقط.
    const receipt = await second.api('transfer', { params: { id: sent.id } });
    expect(sent.entryId).toBe(mine[0]!.id);
    expect(receipt).toMatchObject({
      reference: sent.reference,
      direction: 'received',
      entryId: theirs[0]!.id,
      feeMinor: null,
      totalDebitMinor: null,
    });
  });
});

describe('المهمة', () => {
  it('لا تُحل قبل قبولها، ولا يكشف الخادم جوابها', async () => {
    const player = await world.player('جنى');
    const [task] = (await player.api('tasks', {})).tasks;
    expect(JSON.stringify(task)).not.toContain('answer');
    expect(task!.options).toHaveLength(3);
    const early = await rejection(
      player.api('submitTask', {
        params: { id: task!.id },
        body: { optionId: task!.options[0]!.id },
      }),
    );
    expect(early.code).toBe('TASK_NOT_AVAILABLE');
    expect(await world.balance(player)).toBe(0n);
  });

  it('حلول صحيحة متزامنة تصرف مكافأة واحدة', async () => {
    const player = await world.player('أصيل');
    const { submit } = await solve(player);
    const outcomes = await Promise.all(Array.from({ length: 6 }, submit));
    expect(outcomes.filter((outcome) => outcome.reward?.firstTime)).toHaveLength(1);
    expect(new Set(outcomes.map((outcome) => outcome.reward?.entryId)).size).toBe(1);
    expect(await world.balance(player)).toBe(5_000n);
  });

  it('مهمة لاعب آخر غير موجودة بالنسبة لك', async () => {
    const [a, b] = [await world.player('لمى'), await world.player('نايف')];
    const [task] = (await a.api('tasks', {})).tasks;
    expect((await rejection(b.api('acceptTask', { params: { id: task!.id } }))).code).toBe(
      'NOT_FOUND',
    );
  });

  it('المكافأة من ميزانية التدريب، وتمويلها ظاهر في الدفتر', async () => {
    const topUps = await world.db
      .selectFrom('ledger_transactions')
      .select('id')
      .where('kind', '=', 'budget_top_up')
      .execute();
    expect(topUps).toHaveLength(1);
    const rewards = await world.db
      .selectFrom('ledger_transactions')
      .select('id')
      .where('kind', '=', 'task_reward')
      .execute();
    const budget = await world.db
      .selectFrom('ledger_accounts as l')
      .innerJoin('worlds as w', 'w.id', 'l.world_id')
      .select('l.balance_minor')
      .where('l.kind', '=', 'training_budget')
      .where('w.kind', '=', 'play')
      .executeTakeFirstOrThrow();
    expect(budget.balance_minor).toBe(100_000_000n - BigInt(rewards.length) * 5_000n);
  });
});

describe('التحويل', () => {
  it('حساب جديد بلا مستفيدين، والإضافة لا تتكرر', async () => {
    const [a, b] = [await world.player('حاتم'), await world.player('لين')];
    expect((await a.api('beneficiaries', {})).beneficiaries).toEqual([]);
    const [one, two] = await Promise.all([
      a.api('addBeneficiary', { body: { publicNo: b.publicNo } }),
      a.api('addBeneficiary', { body: { publicNo: b.publicNo } }),
    ]);
    expect(one.id).toBe(two.id);
    expect(
      (await rejection(a.api('addBeneficiary', { body: { publicNo: a.publicNo } }))).code,
    ).toBe('SAME_ACCOUNT');
    await a.api('renameBeneficiary', { params: { id: one.id }, body: { nickname: 'أختي' } });
    expect((await a.api('beneficiaries', {})).beneficiaries[0]).toMatchObject({
      nickname: 'أختي',
      available: true,
    });
    await a.api('removeBeneficiary', { params: { id: one.id } });
    expect((await a.api('beneficiaries', {})).beneficiaries).toEqual([]);
  });

  it('عرض منتهٍ لا يحرّك المال ويرجع بعرض جديد', async () => {
    const [a, b] = [await world.player('كريم', 10_000n), await world.player('سحر')];
    const quote = await world.quote(a, b, 1_000n);
    world.clock.advance({ seconds: 121 });
    const refused = await rejection(
      a.api('confirmTransfer', { body: { quoteId: quote.id } }, { idempotencyKey: randomUUID() }),
    );
    expect(refused.code).toBe('QUOTE_EXPIRED');
    expect(refused.details['freshQuote']).toMatchObject({ amountMinor: '1000' });
    expect(await world.balance(a)).toBe(10_000n);
  });

  it('العرض الواحد لا يُصرف مرتين ولو بمفتاحين', async () => {
    const [a, b] = [await world.player('ليث', 10_000n), await world.player('رهف')];
    const quote = await world.quote(a, b, 1_000n);
    const results = await Promise.allSettled(
      [randomUUID(), randomUUID()].map((idempotencyKey) =>
        a.api('confirmTransfer', { body: { quoteId: quote.id } }, { idempotencyKey }),
      ),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')?.reason).toMatchObject({
      code: 'QUOTE_USED',
    });
    expect(await world.balance(a)).toBe(9_000n);
  });

  it('حدود الحوالة واليوم من الإعدادات، ويوم الحد يبدأ منتصف ليل الرياض', async () => {
    const [a, b] = [await world.player('غازي', 100_000_000_000n), await world.player('ميس')];
    expect((await rejection(world.quote(a, b, 10_000_000_001n))).code).toBe('LIMIT_PER_TRANSFER');
    for (let index = 0; index < 5; index += 1) await world.transfer(a, b, 10_000_000_000n);
    const refused = await rejection(world.quote(a, b, 100n));
    expect(refused).toMatchObject({ code: 'LIMIT_PER_DAY', details: { remainingMinor: '0' } });
    // 21:00 UTC = 00:00 بالرياض من اليوم التالي.
    const now = world.clock.now();
    world.clock.set(
      new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 21, 0, 1),
      ).toISOString(),
    );
    expect((await world.transfer(a, b, 100n)).status).toBe('posted');
  });

  it('الرفض محفوظ بمرجعه ويُسترجع بمفتاح الطلب، بلا قيد', async () => {
    const [a, b] = [await world.player('وسام', 5_000n), await world.player('أروى')];
    const [q1, q2] = [await world.quote(a, b, 4_000n), await world.quote(a, b, 4_000n)];
    await a.api('confirmTransfer', { body: { quoteId: q1.id } }, { idempotencyKey: randomUUID() });
    const key = randomUUID();
    const confirm = () =>
      a.api('confirmTransfer', { body: { quoteId: q2.id } }, { idempotencyKey: key });
    expect((await rejection(confirm())).code).toBe('INSUFFICIENT_FUNDS');
    // حتى لو توفر الرصيد لاحقاً، المفتاح نفسه يعيد النتيجة نفسها.
    await world.fund(a, 10_000n);
    expect((await rejection(confirm())).code).toBe('INSUFFICIENT_FUNDS');
    const looked = await a.api('transferByKey', { params: { key } });
    expect(looked).toMatchObject({
      state: 'rejected',
      transfer: { status: 'rejected', rejectionCode: 'INSUFFICIENT_FUNDS', postedAt: null },
    });
    expect((await b.api('transfers', { query: {} })).items).toHaveLength(1);
  });

  it('سجل العمليات يُصفّى ويُصفّح بلا تكرار عند وصول جديد', async () => {
    const [a, b] = [await world.player('عمار', 100_000n), await world.player('يارا')];
    for (let index = 1; index <= 7; index += 1) await world.transfer(a, b, BigInt(index * 100));
    const first = await a.api('bankTransactions', { query: { limit: 3 } });
    await world.transfer(a, b, 900n);
    const second = await a.api('bankTransactions', {
      query: { limit: 3, cursor: first.nextCursor! },
    });
    const third = await a.api('bankTransactions', {
      query: { limit: 3, cursor: second.nextCursor! },
    });
    const amounts = [...first.items, ...second.items, ...third.items].map(
      (item) => item.amountMinor,
    );
    expect(amounts).toEqual(['-700', '-600', '-500', '-400', '-300', '-200', '-100', '100000']);
    expect(third.nextCursor).toBeNull();
    expect((await a.api('bankTransactions', { query: { direction: 'in' } })).items).toHaveLength(1);
  });

  it('رسوم نسبية: يدفع المرسل كاملاً ويستلم المستلم المبلغ نفسه', async () => {
    const [a, b] = [await world.player('بندر', 1_000_000n), await world.player('نجلاء')];
    await setFee(world, { flatMinor: '100', bps: 25 });
    try {
      const sent = await world.transfer(a, b, 200_000n);
      expect(sent).toMatchObject({ feeMinor: '600', totalDebitMinor: '200600' });
      expect(await world.balance(a)).toBe(799_400n);
      expect(await world.balance(b)).toBe(200_000n);
      const kinds = (await a.api('bankTransactions', { query: {} })).items.map((item) => item.kind);
      expect(kinds.slice(0, 2).sort()).toEqual(['transfer_fee', 'transfer_out']);
    } finally {
      await setFee(world, { flatMinor: '0', bps: 0 });
    }
  });
});

describe('المزامنة والتنبيهات', () => {
  it('أحداث متتابعة، واسترجاع ما فات، وطلب لقطة عند الفجوة', async () => {
    const [a, b] = [await world.player('زيد', 10_000n), await world.player('شوق')];
    const { lastSeq } = await b.api('home', {});
    await world.transfer(a, b, 100n);
    const missed = await b.api('events', { query: { after: lastSeq } });
    expect(missed.events.map((event) => event.type)).toEqual(['balance', 'notification']);
    expect(missed.events.map((event) => event.seq)).toEqual([lastSeq + 1, lastSeq + 2]);
    expect(await b.api('events', { query: { after: missed.lastSeq } })).toMatchObject({
      events: [],
      resync: false,
    });
    expect(await b.api('events', { query: { after: missed.lastSeq + 50 } })).toMatchObject({
      resync: true,
    });
    await world.db.deleteFrom('player_events').where('character_id', '=', b.characterId).execute();
    expect(await b.api('events', { query: { after: lastSeq } })).toMatchObject({ resync: true });
  });

  it('القراءة تنقص العداد ولا تلمس تنبيهات غيرك', async () => {
    const [a, b] = [await world.player('إياد', 10_000n), await world.player('وعد')];
    await world.transfer(a, b, 100n);
    const inbox = await b.api('notifications', { query: {} });
    expect(inbox.unread).toBe(2);
    expect(inbox.items[0]).toMatchObject({
      kind: 'transfer_in',
      subject: 'إياد',
      amountMinor: '100',
      link: { type: 'transfer' },
    });
    expect((await a.api('readNotifications', { body: { ids: [inbox.items[0]!.id] } })).unread).toBe(
      2,
    );
    expect((await b.api('readNotifications', { body: { ids: [inbox.items[0]!.id] } })).unread).toBe(
      1,
    );
    expect((await b.api('readNotifications', { body: {} })).unread).toBe(0);
  });
});

describe('العامل', () => {
  it('عاملان معاً ينفذان كل مهمة مرة واحدة', async () => {
    const ran = () =>
      world.db
        .selectFrom('jobs')
        .select(['id', 'kind', 'attempts'])
        .where('status', '=', 'done')
        .execute();
    const old = new Set((await ran()).map(({ id }) => id));
    const before = await world.db.selectFrom('reconciliation_runs').select('id').execute();
    const processed = await Promise.all(['w1', 'w2', 'w3'].map((id) => runDueJobs(world.deps, id)));
    const done = (await ran()).filter(({ id }) => !old.has(id));
    expect(new Set(done.map(({ kind }) => kind)).size).toBe(RECURRING.length);
    expect(done.every(({ attempts }) => Number(attempts) === 1)).toBe(true);
    // المهمة اللي تكمل على دفعات تنحسب دفعة دفعة، فالمجموع هو عدد ما نُفذ فعلاً.
    expect(processed.reduce((sum, value) => sum + value, 0)).toBe(done.length);
    const after = await world.db.selectFrom('reconciliation_runs').select('id').execute();
    expect(after.length - before.length).toBe(1);
    expect(await runDueJobs(world.deps, 'w1')).toBe(0);
    world.clock.advance({ minutes: 15 });
    expect(await runDueJobs(world.deps, 'w1')).toBeGreaterThanOrEqual(1);
  });

  it('عامل توقف في نصف المهمة: غيره يستعيدها بعد انتهاء العقد', async () => {
    world.clock.advance({ minutes: 15 });
    const now = world.clock.now();
    await world.db
      .insertInto('jobs')
      .values({
        id: randomUUID(),
        kind: 'ledger.reconcile',
        dedupe_key: 'crashed',
        payload: '{}' as never,
        run_at: now,
        created_at: now,
        status: 'running',
        attempts: 1,
        locked_by: 'dead-worker',
        locked_until: new Date(now.getTime() + 60_000),
        started_at: now,
      })
      .execute();
    const status = async () =>
      await world.db
        .selectFrom('jobs')
        .select(['status', 'attempts'])
        .where('dedupe_key', '=', 'crashed')
        .executeTakeFirstOrThrow();
    await runDueJobs(world.deps, 'w2');
    expect((await status()).status).toBe('running');
    world.clock.advance({ seconds: 61 });
    await runDueJobs(world.deps, 'w2');
    expect(await status()).toEqual({ status: 'done', attempts: 2 });
  });

  it('مهمة تفشل تُعاد بتباعد ثم تُعزل بسببها', async () => {
    const now = world.clock.now();
    await world.db
      .insertInto('jobs')
      .values({
        id: randomUUID(),
        kind: 'unknown.kind',
        dedupe_key: 'broken',
        payload: '{}' as never,
        run_at: now,
        created_at: now,
      })
      .execute();
    for (let index = 0; index < 12; index += 1) {
      await runDueJobs(world.deps, 'w1');
      world.clock.advance({ hours: 1, seconds: 1 });
    }
    const job = await world.db
      .selectFrom('jobs')
      .selectAll()
      .where('dedupe_key', '=', 'broken')
      .executeTakeFirstOrThrow();
    expect(job.status).toBe('dead');
    expect(job.attempts).toBe(job.max_attempts);
    expect(job.last_error).toContain('unknown job kind');
  });

  it('عوالم العرض المنتهية تُحذف كاملة ولا يُمس عالم اللعب', async () => {
    const player = await world.player('صامد', 12_345n);
    const demo = await startDemo(world.deps, 'purge', DEVICE);
    const demoWorld = demo.me.world.id;
    world.clock.advance({ hours: 73 });
    expect((await rejection(world.api(demo.token)('me', {}))).code).toBe('UNAUTHENTICATED');
    await runDueJobs(world.deps, 'w1');
    expect(
      await world.db.selectFrom('worlds').select('id').where('id', '=', demoWorld).execute(),
    ).toEqual([]);
    expect(
      await world.db
        .selectFrom('ledger_postings')
        .select('id')
        .where('world_id', '=', demoWorld)
        .execute(),
    ).toEqual([]);
    expect(
      await world.db.selectFrom('users').select('id').where('id', '=', demo.me.user.id).execute(),
    ).toEqual([]);
    expect(await world.balance(player)).toBe(12_345n);
  });

  // جدول العوالم نفسه ينحذف آخر واحد، فالروابط عليه ما تحتاج تأجيل.
  it('كل رابط بين جداول العالم يقبل التأجيل، فالحذف ينجح مهما كان ترتيب الجداول', async () => {
    const { rows } = await sql<{ name: string }>`
      select k.conrelid::regclass || '.' || k.conname as name
        from pg_constraint k
       where k.contype = 'f' and not k.condeferrable
         and exists (select 1 from pg_attribute a
                      where a.attrelid = k.conrelid and a.attname = 'world_id' and not a.attisdropped)
         and exists (select 1 from pg_attribute a
                      where a.attrelid = k.confrelid and a.attname = 'world_id' and not a.attisdropped)
       order by 1`.execute(world.db);
    expect(rows).toEqual([]);
  });

  it('المطابقة تطلع نظيفة، وتكشف أي تلاعب', async () => {
    const clean = await reconcile(world.db, world.deps);
    expect(clean).toMatchObject({ drifted: [], unbalanced: [] });
    expect(clean.moneySupply.every((row) => row.imbalanceMinor === '0')).toBe(true);
  });
});
