/**
 * حالات docs/spec/qa/acceptance.json. كل اختبار يحمل معرّف الحالة نفسه، والحالات التي تحتاج أنظمة
 * مراحل لاحقة تُسجَّل todo صراحة. الاختبار الأخير يضمن ألا تسقط حالة من الملف بصمت.
 */
import { randomUUID } from 'node:crypto';
import { contestDeals, dealNet, distributePrizes, parseAmountInput } from '@sumu/economy';
import { runDueJobs, startDemo } from '@sumu/server';
import { transact } from '../../packages/server/src/db/tx.ts';
import { orderBank } from '../../packages/server/src/modules/banks.ts';
import { writeTerms } from '../../packages/server/src/modules/bank-terms.ts';
import { payContests, rankContests } from '../../packages/server/src/modules/contests.ts';
import { openLedgerAccount } from '../../packages/server/src/modules/ledger.ts';
import { once, setupOf, useBusiness } from '../../packages/server/src/testing/business.ts';
import { json, setFee } from '../../packages/server/src/testing/fixtures.ts';
import { rejection, type TestPlayer, useWorld } from '@sumu/server/testing';
import { describe, expect, it } from 'vitest';
import acceptance from '../../docs/spec/qa/acceptance.json' with { type: 'json' };

const world = useWorld();
const { work, shopWith, shortCompany } = useBusiness(world);
const sum = (values: readonly string[]) =>
  values.reduce((total, value) => total + BigInt(value), 0n);
const DEVICE = { name: 'اختبار', platform: 'unknown' } as const;

const DONE: Record<string, () => Promise<void>> = {
  'REG-01': async () => {
    const session = await world.api()('register', {
      body: { username: 'reg_one', password: 'nakhla-4-roof', device: DEVICE },
    });
    const api = world.api(session.token);
    const idempotencyKey = randomUUID();
    const input = { body: { displayName: 'سعود', avatar: 'falcon', cityId: 'riyadh' } } as const;
    const [first, second] = await Promise.all([
      api('createCharacter', input, { idempotencyKey }),
      api('createCharacter', input, { idempotencyKey }),
    ]);
    expect(second.character?.id).toBe(first.character?.id);
    const { accounts } = await api('bankAccounts', {});
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ ledgerMinor: '0', availableMinor: '0', primary: true });
    const characterId = first.character!.id;
    const cards = await world.db
      .selectFrom('cards')
      .select('is_free_basic')
      .where('character_id', '=', characterId)
      .execute();
    expect(cards).toEqual([{ is_free_basic: true }]);
    const characters = await world.db
      .selectFrom('characters')
      .select('id')
      .where('user_id', '=', session.me.user.id)
      .execute();
    expect(characters).toHaveLength(1);
  },

  'REG-02': async () => {
    const player = await world.player('ليان');
    const [task] = (await player.api('tasks', {})).tasks;
    expect(task!.rewardMinor).toBe('5000');
    await player.api('acceptTask', { params: { id: task!.id } });
    const answer = await json.answerOf(world.db, task!.id);
    const wrong = task!.options.find((option) => option.id !== answer)!;

    const failed = await player.api('submitTask', {
      params: { id: task!.id },
      body: { optionId: wrong.id },
    });
    expect(failed.correct).toBe(false);
    expect(failed.differences.length).toBeGreaterThan(0);
    expect(failed.reward).toBeNull();
    expect(await world.balance(player)).toBe(0n);

    const passed = await player.api('submitTask', {
      params: { id: task!.id },
      body: { optionId: answer },
    });
    expect(passed.reward).toMatchObject({
      amountMinor: '5000',
      balanceMinor: '5000',
      firstTime: true,
    });
    const again = await player.api('submitTask', {
      params: { id: task!.id },
      body: { optionId: answer },
    });
    expect(again.reward).toMatchObject({ entryId: passed.reward!.entryId, firstTime: false });

    expect(await world.balance(player)).toBe(5_000n);
    const { items } = await player.api('bankTransactions', { query: {} });
    expect(items.map((item) => [item.kind, item.amountMinor])).toEqual([['task_reward', '5000']]);
  },

  'TX-01': async () => {
    const a = await world.player('فيصل', 5_000n);
    const b = await world.player('هند');
    const sent = await world.transfer(a, b, 2_000n);
    // إعادة فتح التطبيق = جلسة جديدة بلا أي ذاكرة محلية.
    const reopen = async (username: string) =>
      world.api(
        (
          await world.api()('login', {
            body: { username, password: 'nakhla-4-roof', device: DEVICE },
          })
        ).token,
      );
    const [apiA, apiB] = [await reopen(a.username), await reopen(b.username)];
    expect(await world.balance({ ...a, api: apiA })).toBe(3_000n);
    expect(await world.balance({ ...b, api: apiB })).toBe(2_000n);
    const [forA, forB] = [
      await apiA('transfer', { params: { id: sent.id } }),
      await apiB('transfer', { params: { id: sent.id } }),
    ];
    expect(forA.reference).toBe(sent.reference);
    expect(forB.reference).toBe(sent.reference);
    expect([forA.direction, forB.direction]).toEqual(['sent', 'received']);
    expect(
      (await apiA('bankTransactions', { query: { kind: 'transfer_out' } })).items,
    ).toHaveLength(1);
    expect((await apiB('bankTransactions', { query: {} })).items).toHaveLength(1);
  },

  'TX-02': async () => {
    const demo = await startDemo(world.deps, 'tx-02', DEVICE);
    const api = world.api(demo.token);
    const { accounts } = await api('bankAccounts', {});
    expect(accounts[0]).toMatchObject({ availableMinor: '3675000', last4: '4826' });
    const { items } = await api('bankTransactions', { query: {} });
    expect(items.map((item) => [item.kind, item.amountMinor, item.balanceAfterMinor])).toEqual([
      ['salary', '39000', '3675000'],
      ['rent_income', '36000', '3636000'],
      ['property_purchase', '-6400000', '3600000'],
      ['opening', '10000000', '10000000'],
    ]);
  },

  'TX-03': async () => {
    const a = await world.player('أنس', 3_675_000n);
    const b = await world.player('بدر');
    const quote = await world.quote(a, b, 100_000n);
    expect(quote).toMatchObject({
      feeMinor: '0',
      balanceBeforeMinor: '3675000',
      balanceAfterMinor: '3575000',
    });
    expect(await world.balance(a)).toBe(3_675_000n);
    expect(await world.balance(b)).toBe(0n);
    expect((await a.api('transfers', { query: {} })).items).toHaveLength(0);
  },

  'TX-04': async () => {
    const a = await world.player('تركي', 3_675_000n);
    const b = await world.player('جواهر');
    const quote = await world.quote(a, b, 100_000n);
    const idempotencyKey = randomUUID();
    const confirm = () =>
      a.api('confirmTransfer', { body: { quoteId: quote.id } }, { idempotencyKey });
    const [first, second] = await Promise.all([confirm(), confirm()]);
    const third = await confirm();
    expect(new Set([first.id, second.id, third.id]).size).toBe(1);
    expect(await world.balance(a)).toBe(3_575_000n);
    expect(await world.balance(b)).toBe(100_000n);
    const posted = await world.db
      .selectFrom('ledger_transactions')
      .select('id')
      .where('dedupe_key', '=', `transfer:${quote.id}`)
      .execute();
    expect(posted).toHaveLength(1);
    for (const player of [a, b]) {
      const { items } = await player.api('notifications', { query: {} });
      expect(items.filter((item) => item.kind.startsWith('transfer'))).toHaveLength(1);
    }
  },

  'TX-05': async () => {
    const a = await world.player('ثامر', 3_675_000n);
    const b = await world.player('حصة');
    await setFee(world, { flatMinor: '250', bps: 0 });
    try {
      const sent = await world.transfer(a, b, 100_000n);
      expect(sent).toMatchObject({ feeMinor: '250', totalDebitMinor: '100250' });
      expect(await world.balance(a)).toBe(3_574_750n);
      expect(await world.balance(b)).toBe(100_000n);
      const fees = await world.db
        .selectFrom('ledger_postings as p')
        .innerJoin('ledger_accounts as l', 'l.id', 'p.account_id')
        .innerJoin('transfers as t', 't.transaction_id', 'p.transaction_id')
        .select('p.amount_minor')
        .where('t.id', '=', sent.id)
        .where('l.kind', '=', 'fees')
        .execute();
      expect(fees).toEqual([{ amount_minor: 250n }]);
      // المستلم لا يرى رسوم المرسل.
      expect((await b.api('transfer', { params: { id: sent.id } })).feeMinor).toBeNull();
    } finally {
      await setFee(world, { flatMinor: '0', bps: 0 });
    }
  },

  'TX-06': async () => {
    const a = await world.player('خالد', 100_000n);
    const b = await world.player('دانة');
    const quotes = [await world.quote(a, b, 80_000n), await world.quote(a, b, 80_000n)];
    const results = await Promise.allSettled(
      quotes.map((quote) =>
        a.api('confirmTransfer', { body: { quoteId: quote.id } }, { idempotencyKey: randomUUID() }),
      ),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((result) => result.status === 'rejected');
    expect(failed?.reason).toMatchObject({ code: 'INSUFFICIENT_FUNDS' });
    expect(await world.balance(a)).toBe(20_000n);
    expect(await world.balance(b)).toBe(80_000n);
    const rows = await world.db
      .selectFrom('transfers')
      .select(['status', 'transaction_id'])
      .where('sender_id', '=', a.characterId)
      .orderBy('status')
      .execute();
    expect(rows.map((row) => [row.status, row.transaction_id === null])).toEqual([
      ['posted', false],
      ['rejected', true],
    ]);
  },

  'TX-07': async () => {
    const a = await world.player('راكان', 100_000n);
    const [b, c] = [await world.player('زياد'), await world.player('سارة')];
    const idempotencyKey = randomUUID();
    const original = await world.quote(a, b, 10_000n);
    await a.api('confirmTransfer', { body: { quoteId: original.id } }, { idempotencyKey });
    for (const other of [await world.quote(a, b, 20_000n), await world.quote(a, c, 10_000n)]) {
      const refused = await rejection(
        a.api('confirmTransfer', { body: { quoteId: other.id } }, { idempotencyKey }),
      );
      expect(refused.code).toBe('IDEMPOTENCY_CONFLICT');
    }
    expect(await world.balance(a)).toBe(90_000n);
    expect(await world.balance(c)).toBe(0n);
  },

  'TX-08': async () => {
    const a = await world.player('شهد', 50_000n);
    const b = await world.player('صالح');
    const quote = await world.quote(a, b, 15_000n);
    const idempotencyKey = randomUUID();
    expect(await a.api('transferByKey', { params: { key: idempotencyKey } })).toEqual({
      state: 'unknown',
      transfer: null,
    });
    // اعتُمدت الحوالة وضاع ردها: العميل لا يملك إلا مرجع طلبه.
    await a.api('confirmTransfer', { body: { quoteId: quote.id } }, { idempotencyKey });
    const reopened = world.api(
      (
        await world.api()('login', {
          body: { username: a.username, password: 'nakhla-4-roof', device: DEVICE },
        })
      ).token,
    );
    const looked = await reopened('transferByKey', { params: { key: idempotencyKey } });
    expect(looked.state).toBe('posted');
    const resent = await reopened(
      'confirmTransfer',
      { body: { quoteId: quote.id } },
      { idempotencyKey },
    );
    expect(resent).toEqual(looked.transfer);
    expect(await world.balance(a)).toBe(35_000n);
  },

  'TX-09': async () => {
    const a = await world.player('ضاري', 100_000n);
    const b = await world.player('طلال');
    const quote = await world.quote(a, b, 10_000n);
    await setFee(world, { flatMinor: '300', bps: 0 });
    try {
      world.clock.advance({ minutes: 5 });
      const refused = await rejection(
        a.api('confirmTransfer', { body: { quoteId: quote.id } }, { idempotencyKey: randomUUID() }),
      );
      expect(refused.code).toBe('QUOTE_CHANGED');
      const fresh = refused.details['freshQuote'] as {
        id: string;
        feeMinor: string;
        totalDebitMinor: string;
      };
      expect(fresh).toMatchObject({ feeMinor: '300', totalDebitMinor: '10300' });
      expect(await world.balance(a)).toBe(100_000n);
      // الموافقة الجديدة طلب جديد بمفتاح جديد.
      await a.api(
        'confirmTransfer',
        { body: { quoteId: fresh.id } },
        { idempotencyKey: randomUUID() },
      );
      expect(await world.balance(a)).toBe(89_700n);
    } finally {
      await setFee(world, { flatMinor: '0', bps: 0 });
    }
  },

  'TX-10': async () => {
    expect(parseAmountInput('١٬٠٠٠٫٠٠')).toEqual({ ok: true, minor: 100_000n });
    expect(parseAmountInput('1,000.00')).toEqual({ ok: true, minor: 100_000n });
    for (const text of ['-1', '0', '1.001']) expect(parseAmountInput(text).ok).toBe(false);
    // والخادم يرفضها مستقلاً عن الواجهة.
    const a = await world.player('عبدالله', 100_000n);
    const b = await world.player('غادة');
    const { id: beneficiaryId } = await a.api('addBeneficiary', { body: { publicNo: b.publicNo } });
    for (const amountMinor of ['-100', '0', '1.5', '١٠٠', '1e3', '']) {
      const refused = await rejection(
        a.api('quoteTransfer', {
          body: { fromAccountId: a.accountId, beneficiaryId, amountMinor, currency: 'SAR' },
        }),
      );
      expect(refused.code, amountMinor).toBe('VALIDATION');
    }
  },

  'TX-11': async () => {
    const a = await world.player('فاطمة', 10_000n);
    const [b, outsider] = [await world.player('قاسم'), await world.player('كوثر', 5_000n)];
    const sent = await world.transfer(a, b, 4_000n);
    const { items } = await a.api('bankTransactions', { query: { kind: 'transfer_out' } });
    for (const attempt of [
      outsider.api('transfer', { params: { id: sent.id } }),
      outsider.api('bankTransaction', { params: { id: items[0]!.id } }),
    ]) {
      const refused = await rejection(attempt);
      expect(refused).toMatchObject({ code: 'NOT_FOUND', details: {} });
    }
    expect(
      (await outsider.api('bankTransactions', { query: { accountId: a.accountId } })).items,
    ).toEqual([]);

    // حساب من عالم العرض لا يُرى ولا يُستعمل من عالم اللعب، والعكس.
    const demo = await startDemo(world.deps, 'tx-11', DEVICE);
    const demoApi = world.api(demo.token);
    const [demoAccount] = (await demoApi('bankAccounts', {})).accounts;
    const demoFriend = (await demoApi('beneficiaries', {})).beneficiaries[0]!;
    expect(
      (
        await rejection(
          outsider.api('addBeneficiary', { body: { publicNo: demoFriend.player.publicNo } }),
        )
      ).code,
    ).toBe('NOT_FOUND');
    const mine = await outsider.api('addBeneficiary', { body: { publicNo: a.publicNo } });
    const crossing = await rejection(
      outsider.api('quoteTransfer', {
        body: {
          fromAccountId: demoAccount!.id,
          beneficiaryId: mine.id,
          amountMinor: '100',
          currency: 'SAR',
        },
      }),
    );
    expect(crossing.code).toBe('NOT_FOUND');
    expect((await rejection(demoApi('transfer', { params: { id: sent.id } }))).code).toBe(
      'NOT_FOUND',
    );
  },

  'PAY-01': async () => {
    const player = await world.player('سلطان');
    await signContract(player, 39_000n, '2026-07-10T18:00:00Z');
    world.clock.set('2026-07-11T18:00:00Z');
    await Promise.all([runDueJobs(world.deps, 'a', 500), runDueJobs(world.deps, 'b', 500)]);
    await runDueJobs(world.deps, 'a', 500);
    expect(await world.balance(player)).toBe(39_000n);
    const { payslips } = await player.api('payslips', {});
    expect(payslips.map(({ dueMinor, paidMinor }) => [dueMinor, paidMinor])).toEqual([
      ['39000', '39000'],
    ]);
  },

  'VIP-01': async () => {
    const player = await world.player('العنود');
    const once = () => ({ idempotencyKey: randomUUID() });
    await player.api('startFreelance', {});
    await player.api('startTrial', { body: { tier: 'diamond' } }, once());
    await player.api('autoCollect', { body: { on: true } });
    const start = world.clock.now().getTime();
    await world.db
      .updateTable('memberships')
      .set({ ends_at: new Date(start + 2 * 3_600_000) })
      .where('character_id', '=', player.characterId)
      .execute();
    world.clock.advance({ hours: 7 });
    await Promise.all([runDueJobs(world.deps, 'a', 500), runDueJobs(world.deps, 'b', 500)]);
    expect(await world.balance(player)).toBe(10_000n);
    const station = await player.api('freelance', {});
    expect(station).toMatchObject({ readyMinor: '20000', readyCycles: 4, full: true });
    // ساعة التوقف ما تتعوض: الجمع اليدوي يعطي الجاهز فقط، والإنتاج يرجع من لحظته.
    await player.api('collectFreelance', {}, once());
    expect(await world.balance(player)).toBe(30_000n);
    expect((await player.api('freelance', {})).readyMinor).toBe('0');
  },

  'TIME-01': async () => {
    const player = await world.player('مشاري');
    await signContract(player, 39_000n, '2026-07-20T18:00:00Z');
    await player.api('startFreelance', {});
    // اللاعب في لندن وجهازه مقدّم يومين: كل المواعيد من ساعة الخادم.
    await world.db
      .updateTable('characters')
      .set({ city_id: 'london' })
      .where('id', '=', player.characterId)
      .execute();
    world.clock.set('2026-07-20T18:30:00Z');
    const lying = { Date: new Date(Date.UTC(2026, 6, 22)).toUTCString(), 'X-Timezone': '+14:00' };
    const response = await world.fetch('/v1/freelance', {
      headers: { Authorization: `Bearer ${player.token}`, ...lying },
    });
    expect(((await response.json()) as { readyMinor: string }).readyMinor).toBe('0');
    const home = await player.api('home', {});
    expect(home.nextSalary?.at).toBe('2026-07-21T18:00:00.000Z');
    world.clock.set('2026-07-21T17:59:59Z');
    await runDueJobs(world.deps, 'a', 500);
    expect(await world.balance(player)).toBe(0n);
    world.clock.set('2026-07-21T18:00:00Z');
    await runDueJobs(world.deps, 'a', 500);
    expect(await world.balance(player)).toBe(39_000n);
  },
  'PAY-02': async () => {
    const { owner, workers, company } = await shortCompany(600_000n);
    const start = await Promise.all(workers.map((player) => world.balance(player)));
    world.clock.advance({ minutes: 11 });
    await Promise.all([work('w1'), work('w2')]);
    const got = async () =>
      Promise.all(
        workers.map(async (player, index) => (await world.balance(player)) - start[index]!),
      );
    expect(await got()).toEqual([300_000n, 300_000n]);
    let view = await owner.api('company', { params: { id: company.id } });
    expect(
      sum(view.claims.filter((claim) => claim.kind === 'wages').map((claim) => claim.leftMinor)),
    ).toBe(400_000n);
    expect(view.trouble).toMatchObject({ stage: 'grace' });
    const slip = (await workers[0]!.api('payslips', {})).payslips[0]!;
    expect(slip).toMatchObject({ dueMinor: '500000', paidMinor: '300000', status: 'partial' });
    // التوظيف والتوسع موقفين مع الذمم.
    expect(
      (
        await rejection(
          owner.api(
            'openBranch',
            {
              params: { id: company.id },
              body: { name: 'فرع ثاني', districtId: 'riyadh_olaya', setupMinor: setupOf('food') },
            },
            once(),
          ),
        )
      ).code,
    ).toBe('COMPANY_BLOCKED');

    world.clock.advance({ hours: 6, minutes: 1 });
    await Promise.all([work('w1'), work('w2')]);
    expect(await got()).toEqual([500_000n, 500_000n]);
    view = await owner.api('company', { params: { id: company.id } });
    const left = (kind: string) =>
      sum(view.claims.filter((claim) => claim.kind === kind).map((claim) => claim.leftMinor));
    expect([left('wages'), left('treasury'), left('fine')]).toEqual([0n, 400_000n, 20_000n]);

    const treasury = async () =>
      (
        await world.db
          .selectFrom('ledger_accounts')
          .select('balance_minor')
          .where('world_id', '=', owner.me.world.id)
          .where('kind', '=', 'treasury')
          .where('currency', '=', 'SAR')
          .executeTakeFirstOrThrow()
      ).balance_minor;
    const held = await treasury();
    await owner.api(
      'injectCapital',
      { params: { id: company.id }, body: { amountMinor: '1000000' } },
      once(),
    );
    const paid = await owner.api('payClaims', { params: { id: company.id } }, once());
    expect(paid.leftMinor).toBe('0');
    expect((await treasury()) - held).toBe(420_000n);
    expect(await got()).toEqual([500_000n, 500_000n]);
    view = await owner.api('company', { params: { id: company.id } });
    expect(view).toMatchObject({ trouble: null, claims: [] });
    await work();
    expect(await got()).toEqual([500_000n, 500_000n]);
  },

  'INV-01': async () => {
    const owner = await world.player('صاحب متجر', 50_000_000n);
    const { branch, company } = await shopWith(owner, 'watch', 1);
    const buyers = [
      await world.player('مشتري أ', 90_000_000n),
      await world.player('مشتري ب', 90_000_000n),
    ];
    const good = await buyers[0]!.api('marketGood', { params: { id: 'watch' } });
    const store = good.stores.find((item) => item.branchId === branch.id)!;
    expect(store.left).toBe(1);
    const cash = BigInt((await owner.api('company', { params: { id: company.id } })).cashMinor);
    const results = await Promise.allSettled(
      buyers.map((buyer) =>
        buyer.api(
          'buyGood',
          {
            body: {
              goodId: 'watch',
              quantity: 1,
              unitMinor: store.priceMinor,
              branchId: branch.id,
              delivery: false,
            },
          },
          once(),
        ),
      ),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((result) => result.status === 'rejected')!;
    expect((failed as PromiseRejectedResult).reason).toMatchObject({ code: 'SOLD_OUT' });
    const view = await owner.api('company', { params: { id: company.id } });
    expect(BigInt(view.cashMinor)).toBe(cash + BigInt(store.priceMinor));
    const row = await world.db
      .selectFrom('stock_items')
      .select('quantity')
      .where('branch_id', '=', branch.id)
      .where('good_id', '=', 'watch')
      .executeTakeFirst();
    expect(row?.quantity ?? 0).toBe(0);
  },

  'AUC-01': async () => {
    const seller = await world.player('صاحب المزاد', 900_000_000n);
    const [first, second] = [
      await world.player('مزايد أول', 900_000_000n),
      await world.player('مزايد ثاني', 900_000_000n),
    ];
    const { items } = await seller.api('properties', { query: { cityId: 'riyadh' } });
    const target = items.find((item) => item.type === 'apartment')!;
    await seller.api(
      'buyProperty',
      { params: { id: target.id }, body: { priceMinor: target.priceMinor! } },
      once(),
    );
    const lot = await seller.api(
      'createAuction',
      {
        body: {
          kind: 'property',
          assetId: target.id,
          startMinor: '10000000',
          reserveMinor: '10000000',
          hours: 2,
        },
      },
      once(),
    );
    // ممنوع بيعه خارج المزاد.
    expect(
      (
        await rejection(
          seller.api(
            'sellProperty',
            { params: { id: target.id }, body: { priceMinor: '100' } },
            once(),
          ),
        )
      ).code,
    ).toBe('ASSET_BUSY');
    expect(
      (
        await rejection(
          seller.api(
            'bid',
            { params: { id: lot.id }, body: { amountMinor: lot.nextMinor } },
            once(),
          ),
        )
      ).code,
    ).toBe('OWN_LISTING');
    await first.api('bid', { params: { id: lot.id }, body: { amountMinor: '10000000' } }, once());
    expect(await world.balance(first)).toBe(900_000_000n - 10_500_000n);
    expect(
      (
        await rejection(
          second.api('bid', { params: { id: lot.id }, body: { amountMinor: '10000001' } }, once()),
        )
      ).code,
    ).toBe('BID_TOO_LOW');
    await second.api('bid', { params: { id: lot.id }, body: { amountMinor: '12000000' } }, once());
    expect(await world.balance(first)).toBe(900_000_000n);

    const before = await world.balance(seller);
    world.clock.advance({ hours: 2, minutes: 1 });
    await Promise.all([work('w1'), work('w2')]);
    await work('w3');
    const closed = await second.api('auction', { params: { id: lot.id } });
    expect(closed).toMatchObject({ status: 'sold', topMinor: '12000000', leading: true });
    expect(await world.balance(seller)).toBe(before + 12_000_000n);
    expect(await world.balance(second)).toBe(900_000_000n - 12_600_000n);
    expect((await second.api('myProperties', {})).items.map((item) => item.id)).toEqual([
      target.id,
    ]);
    expect((await seller.api('myProperties', {})).items).toEqual([]);
    const holds = await world.db
      .selectFrom('ledger_holds')
      .select('id')
      .where('status', '=', 'active')
      .where('reason', '=', 'auction')
      .execute();
    expect(holds).toEqual([]);
  },

  'FLT-01': async () => {
    const player = await world.player('يوسف', 2_000_000n);
    const options = await player.api('travelOptions', { params: { id: 'jeddah' } });
    const [flight] = options.flights;
    const economy = flight!.cabins.find((cabin) => cabin.id === 'economy')!;
    const trip = await player.api(
      'bookTrip',
      {
        body: {
          kind: 'flight',
          key: flight!.key,
          cabin: 'economy',
          priceMinor: economy.priceMinor,
        },
      },
      once(),
    );
    const paid = 2_000_000n - BigInt(economy.priceMinor);
    expect(await world.balance(player)).toBe(paid);
    // التطبيق مقفل: ولا طلب من اللاعب إلى ما بعد وقت الوصول.
    world.clock.set(new Date(new Date(trip.arrivesAt).getTime() + 60_000).toISOString());
    await Promise.all([work('w1'), work('w2')]);
    const first = await player.api('home', {});
    const second = await player.api('home', {});
    expect([first.city.id, second.city.id, second.trip]).toEqual(['jeddah', 'jeddah', null]);
    expect(await world.balance(player)).toBe(paid);
    const { past, open } = await player.api('travel', {});
    expect([past.length, open.length, past[0]!.status]).toEqual([1, 0, 'arrived']);
  },

  'BANK-01': async () => {
    const saver = await world.player('ثنيان', 90_000_000n);
    const worldId = saver.me.world.id;
    const second = randomUUID();
    // بنك خاص ثاني جنب بنك المدى، بحساب دفتره ونفس أسعاره.
    await transact(world.deps, async (trx) => {
      await trx
        .insertInto('banks')
        .values({
          id: second,
          world_id: worldId,
          code: `p-${second}`,
          name_ar: 'بنك الواحة',
          kind: 'private',
          status: 'open',
          ledger_account_id: await openLedgerAccount(trx, world.deps, worldId, 'bank', 'SAR'),
          capital_minor: 0n,
          created_at: world.clock.now(),
        })
        .execute();
      await writeTerms(trx, world.deps, { id: second, world_id: worldId }, 1, {
        transferFlatMinor: 0n,
        transferBps: 0,
        cardFeeBps: 10_000,
        depositExtraBps: 0,
        loanMarginPpm: 300,
        by: null,
        from: new Date(0),
      });
    });
    const mada = (await saver.api('banks', {})).items.find((bank) => bank.name === 'بنك المدى')!;
    for (const [name, bankId, amountMinor] of [
      ['توفير', mada.id, '40000000'],
      ['مصاريف', mada.id, '30000000'],
      ['احتياط', second, '20000000'],
    ] as const) {
      const account = await saver.api(
        'openAccount',
        { body: { currency: 'SAR', name, bankId } },
        once(),
      );
      await saver.api(
        'moveMoney',
        { body: { fromAccountId: saver.accountId, toAccountId: account.id, amountMinor } },
        once(),
      );
    }
    await transact(world.deps, async (trx) => {
      const order = { action: 'liquidate', reason: 'اختبار القبول' } as const;
      await orderBank(trx, world.deps, worldId, mada.id, order);
      await orderBank(trx, world.deps, worldId, second, order);
    });
    await Promise.all([work('w1'), work('w2')]);
    world.clock.advance({ minutes: 1 });
    await Promise.all([work('w1'), work('w2')]);
    const { items } = await saver.api('depositClaims', {});
    expect(
      items
        .map((item) => [item.bank, item.insuredMinor, item.claimMinor, item.status])
        .toSorted((a, b) => (a[0]! < b[0]! ? -1 : 1)),
    ).toEqual([
      ['بنك المدى', '50000000', '20000000', 'paid'],
      ['بنك الواحة', '20000000', '0', 'paid'],
    ]);
    // إعادة العامل ما تصرف التغطية مرتين.
    expect(await world.balance(saver)).toBe(90_000_000n);
  },

  'EVT-01': async () => {
    await work();
    const players = [
      await world.player('الأول بالفعالية'),
      await world.player('الثاني بالفعالية'),
      await world.player('الثالث بالفعالية'),
    ];
    const before = await Promise.all(players.map((player) => world.balance(player)));
    const { upcoming } = await players[0]!.api('contests', {});
    const card = upcoming.find((item) => item.cycle === 'daily')!;
    const from = Math.max(world.clock.now().getTime(), new Date(card.registerAt).getTime());
    world.clock.set(new Date(from + 1_000).toISOString());
    for (const player of players) {
      await player.api('joinContest', { params: { id: card.id }, body: {} }, once());
    }
    const { seed } = await world.db
      .selectFrom('contests')
      .select('seed')
      .where('id', '=', card.id)
      .executeTakeFirstOrThrow();
    for (let round = 0; round < card.rounds; round += 1) {
      const opens =
        new Date(card.startsAt).getTime() +
        round * (card.answerSeconds + card.pauseSeconds) * 1_000;
      world.clock.set(new Date(opens + 4_000).toISOString());
      const deals = contestDeals(seed, round, {
        offers: card.offers,
        budgetMinor: BigInt(card.budgetMinor),
      }).sort((a, b) => Number(dealNet(b) - dealNet(a)));
      for (const [index, player] of players.entries()) {
        const body = { round, offerId: deals[index]!.id };
        await player.api('answerContest', { params: { id: card.id }, body }, once());
      }
    }
    world.clock.set(new Date(new Date(card.endsAt).getTime() + 5_000).toISOString());
    const paid = () =>
      world.db
        .selectFrom('contest_results')
        .select(['place', 'prize_minor', 'paid_minor'])
        .where('contest_id', '=', card.id)
        .orderBy('place')
        .execute();

    // ينقطع العامل بنص الدفعة: المعاملة تتراجع كاملة وما يبقى صرف ناقص.
    await transact(world.deps, (trx) => rankContests(trx, world.deps));
    await expect(
      transact(world.deps, async (trx) => {
        await payContests(trx, world.deps);
        throw new Error('انقطاع');
      }),
    ).rejects.toThrow('انقطاع');
    expect((await paid()).map((row) => row.paid_minor)).toEqual([0n, 0n, 0n]);

    // الاستئناف من ثلاثة عمّال مع بعض، ثم نشر الدفعة من جديد مرتين.
    await Promise.all(['w1', 'w2', 'w3'].map((name) => runDueJobs(world.deps, name, 2_000)));
    for (let again = 0; again < 2; again += 1) {
      await world.db
        .updateTable('contests')
        .set({ status: 'paying' })
        .where('id', '=', card.id)
        .execute();
      world.clock.advance({ minutes: 1 });
      await work();
    }
    const rows = await paid();
    const table = distributePrizes({
      poolMinor: BigInt(card.poolMinor),
      slots: card.slots,
      firstMinor: BigInt(card.firstMinor),
    });
    expect(rows.map((row) => row.paid_minor)).toEqual(table.slice(0, 3));
    const after = await Promise.all(players.map((player) => world.balance(player)));
    expect(after.map((balance, index) => balance - before[index]!)).toEqual(table.slice(0, 3));
    expect(rows.reduce((total, row) => total + row.paid_minor, 0n)).toBeLessThanOrEqual(
      BigInt(card.poolMinor),
    );
    // وقاعدة البيانات نفسها ترفض أي زيادة فوق حصة المركز أو سقف الفعالية.
    const raise = (values: { prize_minor?: bigint; paid_minor?: bigint }) =>
      world.db
        .updateTable('contest_results')
        .set(values)
        .where('contest_id', '=', card.id)
        .where('place', '=', 1)
        .execute();
    await expect(raise({ paid_minor: table[0]! + 1n })).rejects.toThrow();
    await expect(raise({ prize_minor: BigInt(card.poolMinor) })).rejects.toThrow();
  },
};

async function signContract(player: TestPlayer, dailyWageMinor: bigint, from: string) {
  world.clock.set(from);
  const now = world.clock.now();
  await world.db
    .insertInto('employment_contracts')
    .values({
      id: randomUUID(),
      world_id: player.me.world.id,
      character_id: player.characterId,
      employer_name: 'متجر الحي',
      job_title: 'بائع',
      daily_wage_minor: dailyWageMinor,
      currency: 'SAR',
      starts_at: now,
      paid_through: now,
      created_at: now,
    })
    .execute();
}

/** حالات أنظمتها في مراحل لاحقة. منطقها الحسابي الخالص مغطى في economy.qa.test.ts حيث أمكن. */
const LATER: Record<string, string> = {};

describe('qa/acceptance.json', () => {
  for (const testCase of acceptance.cases) {
    const title = `${testCase.id}: ${testCase.when} ← ${testCase.then}`;
    const run = DONE[testCase.id];
    if (run !== undefined) it(title, run);
    else it.todo(`${title} (${LATER[testCase.id] ?? 'بلا مرحلة!'})`);
  }

  it('كل حالة في الملف إما مختبرة أو مؤجلة لمرحلة مسماة', () => {
    const ids = acceptance.cases.map((testCase) => testCase.id).sort();
    expect([...Object.keys(DONE), ...Object.keys(LATER)].sort()).toEqual(ids);
  });
});
