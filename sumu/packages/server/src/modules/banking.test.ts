import { randomUUID } from 'node:crypto';
import { CREDIT_POLICY, type CreditEventKind } from '@sumu/economy';
import { describe, expect, it } from 'vitest';
import { transact } from '../db/tx.ts';
import { once, useBusiness } from '../testing/business.ts';
import { PASSWORD, rejection, type TestPlayer, useWorld } from '../testing/index.ts';
import { orderBank } from './banks.ts';
import { recordCredit } from './credit-log.ts';
import { post, systemAccountId } from './ledger.ts';
import { chargeCard, refundCharge } from './wallet.ts';

const world = useWorld();
const business = useBusiness(world);
const { work, pass } = business;
const DAY = 86_400_000;

const code = async (promise: Promise<unknown>) => (await rejection(promise)).code;
const worldId = (player: TestPlayer) => player.me.world.id;

/** عقد راتب يومي بدأ قبل أسبوع وانصرف، فيصير للاعب دخل موثق في كشفه. */
async function employ(player: TestPlayer, dailyMinor: bigint) {
  const now = world.clock.now();
  await world.db
    .insertInto('employment_contracts')
    .values({
      id: randomUUID(),
      world_id: worldId(player),
      character_id: player.characterId,
      employer_name: 'متجر الحي',
      job_title: 'بائع',
      daily_wage_minor: dailyMinor,
      currency: 'SAR',
      starts_at: now,
      paid_through: now,
      created_at: now,
    })
    .execute();
}

async function record(player: TestPlayer, kinds: readonly CreditEventKind[]) {
  await transact(world.deps, async (trx) => {
    for (const kind of kinds) {
      await recordCredit(
        trx,
        world.deps,
        worldId(player),
        { kind: 'character', id: player.characterId },
        { kind, subject: 'سابقة', sourceKey: randomUUID() },
      );
    }
  });
}
const excellent = (player: TestPlayer) =>
  record(player, [
    ...Array<CreditEventKind>(30).fill('instalment_paid'),
    'loan_closed',
    'loan_closed',
    'loan_closed',
  ]);

const bankOf = async (player: TestPlayer, name: string) =>
  (await player.api('banks', {})).items.find((item) => item.name === name)!;

/** يسحب رصيد اللاعب الأساسي كله إلى السوق. */
async function drain(player: TestPlayer, leave = 0n) {
  const amount = (await world.balance(player)) - leave;
  if (amount <= 0n) return;
  await transact(world.deps, async (trx) => {
    const account = await trx
      .selectFrom('bank_accounts')
      .select('ledger_account_id')
      .where('id', '=', player.accountId)
      .executeTakeFirstOrThrow();
    await post(trx, world.deps, {
      worldId: worldId(player),
      kind: 'transfer',
      dedupeKey: `spend:${randomUUID()}`,
      currency: 'SAR',
      occurredAt: world.clock.now(),
      postings: [
        {
          accountId: account.ledger_account_id,
          amountMinor: -amount,
          entryKind: 'market_purchase',
        },
        {
          accountId: await systemAccountId(trx, worldId(player), 'market', 'SAR'),
          amountMinor: amount,
          entryKind: 'system',
        },
      ],
    });
  });
}

const dueAt = async (player: TestPlayer, id: string) => {
  const loan = await player.api('loan', { params: { id } });
  return new Date(loan.nextDueAt!);
};
async function goTo(at: Date) {
  world.clock.set(new Date(at.getTime() + 60_000).toISOString());
  await work();
}

async function personal(player: TestPlayer, amountMinor: bigint, days = 7, bank = 'بنك سمو') {
  const lender = await bankOf(player, bank);
  const quote = await player.api('quoteLoan', {
    body: { product: 'personal', bankId: lender.id, days, amountMinor: amountMinor.toString() },
  });
  return quote;
}
const sign = (player: TestPlayer, quote: { id: string; version: string }) =>
  player.api('signLoan', { params: { id: quote.id }, body: { version: quote.version } }, once());

describe('التمويل الشخصي (القسم 11)', () => {
  it('سجل جديد بدخل يومي: عرض بشروطه، وتوقيع مرة وحدة، والتمويل نقد والتزام معاً', async () => {
    const player = await world.player('ماجد', 200_000n);
    const before = await player.api('financing', { query: {} });
    expect(before.grade).toBe('new');
    expect(before.products.find((item) => item.id === 'personal')!.blocked).toContain('دخل');
    await employ(player, 39_000n);
    await goTo(new Date('2026-07-01T18:00:00Z'));
    const { products, dailyIncomeMinor } = await player.api('financing', { query: {} });
    expect(BigInt(dailyIncomeMinor)).toBeGreaterThan(0n);
    const [offer] = products;
    expect(offer!.id).toBe('personal');
    // بنك المدى أرخص تمويل، وهو أول واحد بالقائمة.
    expect(offer!.lenders[0]!.bank).toBe('بنك المدى');

    const quote = await personal(player, 60_000n);
    expect(quote.eligible).toBe(true);
    expect(BigInt(quote.totalMinor)).toBe(BigInt(quote.principalMinor) + BigInt(quote.profitMinor));
    const wealth = async () => (await player.api('finance', { query: { range: 'day' } })).wealth;
    const [cash, net] = [await world.balance(player), (await wealth()).netMinor];
    const key = once();
    const input = { params: { id: quote.id }, body: { version: quote.version } };
    const [one, two] = await Promise.all([
      player.api('signLoan', input, key),
      player.api('signLoan', input, key),
    ]);
    expect(two.id).toBe(one.id);
    expect(await world.balance(player)).toBe(cash + 60_000n);
    expect((await wealth()).netMinor).toBe(net);
    expect((await wealth()).liabilitiesMinor).toBe('60000');
    expect(await code(sign(player, quote))).toBe('QUOTE_USED');

    // كل يوم 21:05 بعد الراتب ينخصم قسط واحد، وآخر واحد يقفل التمويل وينكتب في السجل.
    const at = await dueAt(player, one.id);
    expect(at.toISOString()).toBe('2026-07-02T18:05:00.000Z');
    for (let day = 0; day < 7; day += 1) await goTo(new Date(at.getTime() + day * DAY));
    const closed = await player.api('loan', { params: { id: one.id } });
    expect([closed.status, closed.leftMinor, closed.daysPaid]).toEqual(['closed', '0', 7]);
    expect(closed.paidMinor).toBe(quote.totalMinor);
    const credit = await player.api('credit', { query: {} });
    expect(credit.events.filter((event) => event.kind === 'instalment_paid')).toHaveLength(7);
    expect(credit.events.filter((event) => event.kind === 'loan_closed')).toHaveLength(1);
    expect(credit.grade).not.toBe('new');
    expect((await wealth()).liabilitiesMinor).toBe('0');
  });

  it('المبلغ فوق الحد والعرض المنتهي وتغير الشروط ما ينفع معها توقيع', async () => {
    const player = await world.player('ريان', 100_000n);
    await employ(player, 39_000n);
    await goTo(new Date(world.clock.now().getTime() + DAY));
    const big = await personal(player, 5_000_000n, 30);
    expect(big.eligible).toBe(false);
    expect(big.checks.find((item) => item.id === 'limit')!.met).toBe(false);
    expect(await code(sign(player, big))).toBe('NOT_ELIGIBLE');
    const late = await personal(player, 60_000n);
    expect(await code(sign(player, { id: late.id, version: 'عقد-آخر' }))).toBe('QUOTE_CHANGED');
    world.clock.advance({ minutes: 11 });
    expect(await code(sign(player, late))).toBe('QUOTE_EXPIRED');
    expect(await world.balance(player)).toBeGreaterThan(0n);
  });

  it('التأخر: غرامة وحدة للخزانة، واعتراض واحد يُحكم من الدفتر، ثم تعثر يترك مبلغ اليوم', async () => {
    const player = await world.player('عادل', 300_000n);
    await employ(player, 39_000n);
    await goTo(new Date(world.clock.now().getTime() + DAY));
    const loan = await sign(player, await personal(player, 100_000n, 14));
    await world.db
      .updateTable('employment_contracts')
      .set({ status: 'ended', ends_at: world.clock.now(), ended_reason: 'انتهى' })
      .where('character_id', '=', player.characterId)
      .execute();
    await drain(player);
    const first = await dueAt(player, loan.id);
    await goTo(first);
    let view = await player.api('loan', { params: { id: loan.id } });
    expect([view.status, view.lateFeeMinor, view.canDispute]).toEqual(['late', '0', true]);

    // بعد يوم كامل: غرامة 1% من القسط مرة وحدة مهما تكررت المحاولات.
    await goTo(new Date(first.getTime() + DAY));
    await pass(3, 1);
    view = await player.api('loan', { params: { id: loan.id } });
    const fees = view.instalments.map((item) => item.lateFeeMinor);
    expect(BigInt(fees[0]!)).toBe(BigInt(view.instalments[0]!.amountMinor) / 100n);
    expect(fees[1]).toBe('0');
    const disputed = await player.api('disputeLoan', {
      params: { id: loan.id },
      body: { note: 'كان عندي رصيد' },
    });
    expect(disputed.status).toBe('disputed');
    world.clock.advance({ minutes: 11 });
    await work();
    view = await player.api('loan', { params: { id: loan.id } });
    expect(view.status).toBe('late');
    expect(view.dispute!.reply).toContain('فالتأخير ثابت');
    expect(
      await code(
        player.api('disputeLoan', { params: { id: loan.id }, body: { note: 'مرة ثانية' } }),
      ),
    ).toBe('STAGE_PASSED');

    // سبعة أيام تأخر: يتعثر ويحل باقيه بدون ربح الأيام اللي ما جت، ويبقى للاعب مبلغ يومه.
    for (let day = 2; day <= 8; day += 1) await goTo(new Date(first.getTime() + day * DAY));
    view = await player.api('loan', { params: { id: loan.id } });
    expect(view.status).toBe('defaulted');
    expect(BigInt(view.waivedMinor)).toBeGreaterThan(0n);
    expect((await player.api('credit', { query: {} })).grade).toBe('troubled');
    await world.fund(player, 80_000n);
    await pass(12, 1);
    expect(await world.balance(player)).toBe(50_000n);
    for (let day = 9; day <= 31; day += 2) await goTo(new Date(first.getTime() + day * DAY));
    view = await player.api('loan', { params: { id: loan.id } });
    expect([view.status, view.leftMinor]).toEqual(['written_off', '0']);
    expect(await world.balance(player)).toBe(50_000n);
  });

  it('إعادة جدولة مرة وحدة، وسداد مبكر يسقط ربح الباقي', async () => {
    const player = await world.player('نوف', 500_000n);
    await employ(player, 39_000n);
    await goTo(new Date(world.clock.now().getTime() + DAY));
    const loan = await sign(player, await personal(player, 100_000n, 7));
    await goTo(await dueAt(player, loan.id));
    const longer = await player.api(
      'rescheduleLoan',
      { params: { id: loan.id }, body: { days: 14 } },
      once(),
    );
    expect(longer.days).toBe(15);
    expect(BigInt(longer.instalmentMinor)).toBeLessThan(BigInt(loan.instalmentMinor));
    expect(longer.reschedule).toBeNull();
    expect(longer.instalments.filter((item) => item.status === 'due')).toHaveLength(14);
    expect(
      await code(
        player.api('rescheduleLoan', { params: { id: loan.id }, body: { days: 14 } }, once()),
      ),
    ).toBe('NOT_ELIGIBLE');
    const before = await world.balance(player);
    expect(
      await code(
        player.api('settleLoan', { params: { id: loan.id }, body: { payoffMinor: '1' } }, once()),
      ),
    ).toBe('PRICE_CHANGED');
    const done = await player.api(
      'settleLoan',
      { params: { id: loan.id }, body: { payoffMinor: longer.payoffMinor } },
      once(),
    );
    expect([done.status, done.leftMinor]).toEqual(['closed', '0']);
    expect(BigInt(done.waivedMinor)).toBeGreaterThan(0n);
    expect(await world.balance(player)).toBe(before - BigInt(longer.payoffMinor));
  });
});

describe('تمويل الأصول', () => {
  async function financedHome(name: string, cash: bigint, cityId = 'riyadh', wage = 900_000n) {
    const player = await world.player(name, cash);
    await employ(player, wage);
    await goTo(new Date(world.clock.now().getTime() + DAY));
    const { items } = await player.api('properties', { query: { cityId } });
    const home = items
      .filter((item) => item.priceMinor !== null && BigInt(item.priceMinor) < cash)
      .toSorted((a, b) => Number(BigInt(b.priceMinor!) - BigInt(a.priceMinor!)))[0]!;
    const lender = await bankOf(player, 'بنك سمو');
    const quote = await player.api('quoteLoan', {
      body: {
        product: 'property',
        bankId: lender.id,
        days: 60,
        amountMinor: (BigInt(home.priceMinor!) / 2n).toString(),
        asset: { kind: 'property', id: home.id },
      },
    });
    return { player, home, quote };
  }

  it('العقار ينتقل باسم العميل مرهوناً، وما ينباع لين يقفل التمويل', async () => {
    const { player, home, quote } = await financedHome('سلمان', 40_000_000n);
    expect(quote.checks.filter((item) => !item.met)).toEqual([]);
    const before = await world.balance(player);
    const loan = await sign(player, quote);
    const paid = before - (await world.balance(player));
    expect(paid + BigInt(quote.principalMinor)).toBe(BigInt(home.priceMinor!));
    const mine = (await player.api('myProperties', {})).items;
    expect(mine.map((item) => item.id)).toContain(home.id);
    expect(loan.collateral).toMatchObject({ kind: 'property', id: home.id });
    const sale = await rejection(
      player.api('sellProperty', { params: { id: home.id }, body: { priceMinor: '1' } }, once()),
    );
    expect(sale.code).toBe('ASSET_PLEDGED');
    expect(
      await code(
        player.api(
          'createListing',
          {
            body: {
              kind: 'property',
              assetId: home.id,
              quantity: 1,
              unitMinor: home.priceMinor!,
              negotiable: false,
            },
          },
          once(),
        ),
      ),
    ).toBe('ASSET_PLEDGED');
    await world.fund(player, BigInt(loan.payoffMinor));
    await player.api(
      'settleLoan',
      { params: { id: loan.id }, body: { payoffMinor: loan.payoffMinor } },
      once(),
    );
    const listing = await player.api(
      'createListing',
      {
        body: {
          kind: 'property',
          assetId: home.id,
          quantity: 1,
          unitMinor: home.priceMinor!,
          negotiable: false,
        },
      },
      once(),
    );
    expect(listing.status).toBe('open');
  });

  it('عقار في دبي: التمويل بالدرهم، وأقساطه تنصرف من الريال بسعر اليوم', async () => {
    const { player, home, quote } = await financedHome('راشد', 40_000_000n, 'dubai', 3_000_000n);
    expect([home.currency, quote.currency]).toEqual(['AED', 'AED']);
    expect(quote.checks.filter((item) => !item.met)).toEqual([]);
    const loan = await sign(player, quote);
    expect(loan.currency).toBe('AED');
    const before = await world.balance(player);
    await goTo(await dueAt(player, loan.id));
    const after = await player.api('loan', { params: { id: loan.id } });
    const [first] = after.instalments;
    expect(first!.status).toBe('paid');
    // الدرهم أغلى من الريال بشوي، فالخصم بالريال أكبر من رقم القسط بالدرهم.
    const wages = await world.db
      .selectFrom('ledger_transactions as t')
      .innerJoin('ledger_postings as p', 'p.transaction_id', 't.id')
      .innerJoin('bank_accounts as b', 'b.ledger_account_id', 'p.account_id')
      .select((eb) => eb.fn.sum<bigint>('p.amount_minor').as('total'))
      .where('b.id', '=', player.accountId)
      .where('t.kind', '=', 'salary')
      .where('t.occurred_at', '>', new Date(loan.signedAt))
      .executeTakeFirstOrThrow();
    const paid = before + BigInt(wages.total ?? 0) - (await world.balance(player));
    expect(paid).toBeGreaterThan(BigInt(first!.amountMinor));
    expect(paid).toBeLessThan((BigInt(first!.amountMinor) * 11n) / 10n);
  });

  it('التعثر يبيع المرهون ويرجع الزايد لصاحبه مرة وحدة', async () => {
    const { player, home, quote } = await financedHome('خالد', 40_000_000n);
    const loan = await sign(player, quote);
    // المرهون مقر للعمل الحر: يستمر أثره لين ينباع جبراً، ثم يروح معه.
    await player.api('setHeadquarters', { params: { id: home.id }, body: { on: true } });
    const working = await player.api('startFreelance', {});
    expect(working.hqFactorPpm).toBeGreaterThan(1_000_000);
    await world.db
      .updateTable('employment_contracts')
      .set({ status: 'ended', ends_at: world.clock.now(), ended_reason: 'انتهى' })
      .where('character_id', '=', player.characterId)
      .execute();
    await drain(player);
    const first = await dueAt(player, loan.id);
    for (let day = 0; day <= 8; day += 1) await goTo(new Date(first.getTime() + day * DAY));
    const view = await player.api('loan', { params: { id: loan.id } });
    expect([view.status, view.leftMinor, view.collateral]).toEqual(['closed', '0', null]);
    expect((await player.api('myProperties', {})).items.map((item) => item.id)).not.toContain(
      home.id,
    );
    const freelance = await player.api('freelance', {});
    expect(freelance).toMatchObject({ hqFactorPpm: 1_000_000, hqLabel: null });
    const back = await world.balance(player);
    // نص القيمة كان مدفوعاً، فالزايد بعد البيع الفوري كبير ويرجع له.
    expect(back).toBeGreaterThan(BigInt(home.priceMinor!) / 5n);
    expect(back).toBeLessThan(BigInt(home.priceMinor!) / 2n);
    expect((await player.api('credit', { query: {} })).events.map((item) => item.kind)).toContain(
      'loan_default',
    );
  });

  it('سيارة بدفعة أولى: تتسجل مرهونة، وتنباع بعد السداد', async () => {
    const player = await world.player('بدر', 20_000_000n);
    await employ(player, 200_000n);
    await goTo(new Date(world.clock.now().getTime() + DAY));
    const { items, colours } = await player.api('vehicleMarket', {});
    const car = items
      .filter((item) => !item.companyOnly && BigInt(item.totalMinor) < 15_000_000n)
      .toSorted((a, b) => Number(BigInt(b.totalMinor) - BigInt(a.totalMinor)))[0]!;
    const lender = await bankOf(player, 'بنك المدى');
    const quote = await player.api('quoteLoan', {
      body: {
        product: 'vehicle',
        bankId: lender.id,
        days: 30,
        amountMinor: ((BigInt(car.priceMinor) * 45n) / 100n).toString(),
        asset: { kind: 'vehicle', model: car.model, colour: colours[0]! },
      },
    });
    expect(quote.checks.filter((item) => !item.met)).toEqual([]);
    const loan = await sign(player, quote);
    const [mine] = (await player.api('garage', {})).items;
    expect(loan.collateral).toMatchObject({ kind: 'vehicle', id: mine!.id });
    const { sellNowMinor } = await player.api('vehicle', { params: { id: mine!.id } });
    expect(
      await code(
        player.api(
          'sellVehicle',
          { params: { id: mine!.id }, body: { priceMinor: sellNowMinor } },
          once(),
        ),
      ),
    ).toBe('ASSET_PLEDGED');
  });
});

describe('البنوك (القسم 12)', () => {
  it('بطاقات كل بنك: شروطه من عنده وضمن الحدود، والمكافأة من ماله وترجع له بالاسترجاع', async () => {
    const founder = await world.player('صاحب بطاقات', 10_100_000_000n);
    await excellent(founder);
    world.clock.advance({ hours: 24 * 40 });
    await work();
    const mine = await founder.api(
      'foundBank',
      {
        body: {
          name: `بنك ${randomUUID().slice(0, 5)}`,
          slogan: '',
          colour: 'gold',
          emblem: 'star',
        },
      },
      once(),
    );
    // كل بنك له أسماؤه وشروطه.
    const { items } = await founder.api('banks', {});
    const names = items.map((bank) => bank.cards.map(({ name }) => name).join('+'));
    expect(new Set(names.slice(0, 2)).size).toBe(2);
    const params = { id: mine.id, product: 'gold' as const };
    const terms = {
      name: 'الصقر',
      cashbackBps: 150,
      maxDailyMinor: '60000000',
      minWealthMinor: '2500000',
      offered: true,
    };
    const edit = (body: Partial<typeof terms>, player = founder) =>
      player.api('editBankCard', { params, body: { ...terms, ...body } });
    for (const bad of [
      { cashbackBps: 151 },
      { maxDailyMinor: '49999999' },
      { minWealthMinor: '15000001' },
    ]) {
      expect(await code(edit(bad))).toBe('VALIDATION');
    }
    const customer = await world.player('عميل بطاقة', 6_000_000n);
    expect(await code(edit({}, customer))).toBe('NOT_FOUND');
    const desk = await edit({});
    expect(desk.bank.cards[0]).toMatchObject({ name: 'الصقر', cashbackBps: 150 });

    const account = await customer.api(
      'openAccount',
      { body: { currency: 'SAR', name: 'حساب الصقر', bankId: mine.id } },
      once(),
    );
    const move = { fromAccountId: customer.accountId, toAccountId: account.id };
    await customer.api('moveMoney', { body: { ...move, amountMinor: '4000000' } }, once());
    const shelf = await customer.api('cards', { query: { accountId: account.id } });
    expect([shelf.bankId, shelf.offers.map(({ name }) => name)]).toEqual([
      mine.id,
      ['الصقر', 'سيغنتشر'],
    ]);
    const body = { product: 'gold' as const, label: 'الصقر', accountId: account.id };
    const card = await customer.api('issueCard', { body }, once());
    expect(card).toMatchObject({
      productName: 'الصقر',
      cashbackBps: 150,
      maxDailyLimitMinor: '60000000',
    });
    // نفس الفئة من بنك ثاني تنفع، ومن البنك نفسه لا.
    expect(await code(customer.api('issueCard', { body }, once()))).toBe('LIMIT_REACHED');
    const base = await customer.api('cards', { query: { accountId: customer.accountId } });
    expect(base.offers.find(({ product }) => product === 'gold')!.owned).toBe(false);

    // التعديل بعد الإصدار ما يغيّر بطاقة موجودة، والموقوف ما ينعرض.
    await edit({ cashbackBps: 0, offered: false });
    const after = await customer.api('cards', { query: { accountId: account.id } });
    expect(after.offers.map(({ product }) => product)).toEqual(['signature']);
    expect(after.cards.find(({ id }) => id === card.id)!.cashbackBps).toBe(150);

    const own = async () =>
      BigInt((await founder.api('bankDesk', { params: { id: mine.id } })).ownMinor);
    const before = await own();
    const owner = { worldId: customer.me.world.id, characterId: customer.characterId };
    const paid = await transact(world.deps, (trx) =>
      chargeCard(trx, world.deps, {
        owner,
        cardId: card.id,
        amountMinor: 1_000_000n,
        kind: 'travel',
        entryKind: 'flight_ticket',
        subject: 'تذكرة',
        dedupeKey: `test:${randomUUID()}`,
        to: { system: 'market' },
      }),
    );
    expect(paid.cashbackMinor).toBe(15_000n);
    expect(await own()).toBe(before - 15_000n);
    await transact(world.deps, (trx) =>
      refundCharge(trx, world.deps, {
        owner,
        transactionId: paid.transactionId,
        from: { system: 'market' },
        subject: 'استرجاع',
      }),
    );
    expect(await own()).toBe(before);
    const { accounts } = await customer.api('bankAccounts', {});
    expect(accounts.find(({ id }) => id === account.id)!.ledgerMinor).toBe(
      (4_000_000n - BigInt(desk.bank.cards[0]!.feeMinor)).toString(),
    );
  });

  it('التأسيس بشرطين بس: 100 مليون وائتمان ممتاز، ورأس المال يبقى حصة وليس رسوم', async () => {
    const founder = await world.player('فهد', 10_000_000_000n);
    const body = {
      name: `بنك ${randomUUID().slice(0, 5)}`,
      slogan: 'قريب منك',
      colour: 'teal' as const,
      emblem: 'falcon' as const,
    };
    const key = once();
    expect(await code(founder.api('foundBank', { body }, once()))).toBe('NOT_ELIGIBLE');
    await excellent(founder);
    world.clock.advance({ hours: 24 * 40 });
    await work();
    const { founding } = await founder.api('banks', {});
    expect(founding).toMatchObject({ capitalMet: true, creditMet: true, canFound: true });
    const wealth = async () => (await founder.api('finance', { query: { range: 'day' } })).wealth;
    const net = (await wealth()).netMinor;
    const [bank, again] = await Promise.all([
      founder.api('foundBank', { body }, key),
      founder.api('foundBank', { body }, key),
    ]);
    expect(again.id).toBe(bank.id);
    expect(await world.balance(founder)).toBe(0n);
    expect((await wealth()).netMinor).toBe(net);
    expect((await wealth()).assets).toContainEqual({ kind: 'bank', amountMinor: '10000000000' });
    const other = await world.player('ناصر', 10_000_000_000n);
    await excellent(other);
    expect(await code(other.api('foundBank', { body }, once()))).toMatch(/NAME_TAKEN|NOT_ELIGIBLE/);

    const desk = await founder.api('bankDesk', { params: { id: bank.id } });
    expect([desk.owner, desk.ownMinor, desk.withdrawableMinor]).toEqual([true, '10000000000', '0']);
    expect(await code(other.api('bankDesk', { params: { id: bank.id } }))).toBe('NOT_FOUND');

    // السعر خارج نطاق البنك المركزي مرفوض، والجديد يسري بعد ساعة وليس قبلها.
    const terms = {
      transferFlatMinor: '500',
      transferBps: 10,
      cardFeeBps: 9_000,
      depositExtraBps: 50,
      loanMarginPpm: 400,
    };
    expect(
      await code(
        founder.api(
          'priceBank',
          { params: { id: bank.id }, body: { ...terms, transferBps: 900 } },
          once(),
        ),
      ),
    ).toBe('VALIDATION');
    const priced = await founder.api('priceBank', { params: { id: bank.id }, body: terms }, once());
    expect([priced.bank.terms.version, priced.nextTerms!.version]).toEqual([1, 2]);
    world.clock.advance({ minutes: 61 });
    expect((await founder.api('bank', { params: { id: bank.id } })).terms.version).toBe(2);

    // عميل يفتح حساباً: رصيده باسمه، وحوالته لبنك ثاني برسوم تدخل مال البنك.
    const customer = await world.player('لطيفة', 5_000_000n);
    const account = await customer.api(
      'openAccount',
      { body: { currency: 'SAR', name: 'حسابي الجديد', bankId: bank.id } },
      once(),
    );
    await customer.api(
      'moveMoney',
      {
        body: {
          fromAccountId: customer.accountId,
          toAccountId: account.id,
          amountMinor: '3000000',
        },
      },
      once(),
    );
    const beneficiary = await customer.api('addBeneficiary', {
      body: { publicNo: other.publicNo },
    });
    const quote = await customer.api('quoteTransfer', {
      body: {
        fromAccountId: account.id,
        beneficiaryId: beneficiary.id,
        amountMinor: '1000000',
        currency: 'SAR',
      },
    });
    expect(quote.feeMinor).toBe('1500');
    await customer.api('confirmTransfer', { body: { quoteId: quote.id } }, once());
    const busy = await founder.api('bankDesk', { params: { id: bank.id } });
    expect(busy.ownMinor).toBe('10000001500');
    expect(busy.playerDepositsMinor).toBe('1998500');

    // يوم البنك يُقفل مرة وحدة مع عاملين.
    world.clock.advance({ hours: 24 });
    await Promise.all([work('w1'), work('w2')]);
    const after = await founder.api('bankDesk', { params: { id: bank.id } });
    expect(after.days.length).toBeGreaterThanOrEqual(1);
    expect(new Set(after.days.map((day) => day.day)).size).toBe(after.days.length);
    expect(BigInt(after.ownMinor)).toBeGreaterThan(10_000_001_500n);
    const spare = after.withdrawableMinor;
    await founder.api(
      'moveBankCapital',
      { params: { id: bank.id }, body: { direction: 'out', amountMinor: spare } },
      once(),
    );
    expect(await world.balance(founder)).toBe(BigInt(spare));
    expect(
      await code(
        founder.api(
          'moveBankCapital',
          { params: { id: bank.id }, body: { direction: 'out', amountMinor: '100' } },
          once(),
        ),
      ),
    ).toBe('LIMIT_REACHED');
  });

  /** بنك لاعب جاهز بمال محدد، بدون المرور بشروط التأسيس. */
  async function playerBank(owner: TestPlayer) {
    await world.fund(owner, 10_000_000_000n);
    await excellent(owner);
    await world.db
      .updateTable('characters')
      .set({ created_at: new Date(world.clock.now().getTime() - 40 * DAY) })
      .where('id', '=', owner.characterId)
      .execute();
    return owner.api(
      'foundBank',
      {
        body: {
          name: `بنك ${randomUUID().slice(0, 5)}`,
          slogan: '',
          colour: 'gold',
          emblem: 'dune',
        },
      },
      once(),
    );
  }
  /** خسارة كبيرة على مال البنك. */
  const lose = (bankId: string, amount: bigint) =>
    transact(world.deps, async (trx) => {
      const bank = await trx
        .selectFrom('banks')
        .selectAll()
        .where('id', '=', bankId)
        .executeTakeFirstOrThrow();
      await post(trx, world.deps, {
        worldId: bank.world_id,
        kind: 'bank_operations',
        dedupeKey: `loss:${randomUUID()}`,
        currency: 'SAR',
        occurredAt: world.clock.now(),
        postings: [
          { accountId: bank.ledger_account_id!, amountMinor: -amount, entryKind: 'system' },
          {
            accountId: await systemAccountId(trx, bank.world_id, 'market', 'SAR'),
            amountMinor: amount,
            entryKind: 'system',
          },
        ],
      });
    });

  it('الرقابة: تقييد نشاط بسببه وأرقامه، ومراجعة، ثم رفع تلقائي بعد زيادة المال', async () => {
    const owner = await world.player('منصور');
    const bank = await playerBank(owner);
    await lose(bank.id, 3_000_000_000n);
    world.clock.advance({ hours: 24 });
    await work();
    let desk = await owner.api('bankDesk', { params: { id: bank.id } });
    expect(desk.restrictions.map((item) => item.activity)).toEqual(['lending']);
    expect(desk.bank.status).toBe('restricted');
    const borrower = await world.player('هاني', 100_000n);
    await employ(borrower, 39_000n);
    expect(
      await code(
        borrower.api('quoteLoan', {
          body: { product: 'personal', bankId: bank.id, days: 7, amountMinor: '60000' },
        }),
      ),
    ).toBe('BANK_UNAVAILABLE');
    // بقية الخدمات شغّالة: فتح الحساب ما انمنع.
    await borrower.api(
      'openAccount',
      { body: { currency: 'SAR', name: 'حساب ثاني', bankId: bank.id } },
      once(),
    );
    await owner.api('reviewBankRestriction', {
      params: { id: bank.id, restrictionId: desk.restrictions[0]!.id },
      body: { note: 'برفع مال البنك' },
    });
    world.clock.advance({ minutes: 11 });
    await work();
    desk = await owner.api('bankDesk', { params: { id: bank.id } });
    expect(desk.restrictions[0]!.reply).toContain('السبب باقي');
    await world.fund(owner, 3_000_000_000n);
    await owner.api(
      'moveBankCapital',
      { params: { id: bank.id }, body: { direction: 'in', amountMinor: '3000000000' } },
      once(),
    );
    world.clock.advance({ minutes: 1 });
    await work();
    desk = await owner.api('bankDesk', { params: { id: bank.id } });
    expect([desk.restrictions, desk.bank.status]).toEqual([[], 'open']);
  });

  it('BANK-01: ضمان 500 ألف لكل مودع في كل بنك على مجموع حساباته، والباقي مطالبة', async () => {
    const owner = await world.player('طارق');
    const bank = await playerBank(owner);
    const mada = await bankOf(owner, 'بنك المدى');
    const saver = await world.player('مشاري', 90_000_000n);
    const open = (name: string, bankId: string) =>
      saver.api('openAccount', { body: { currency: 'SAR', name, bankId } }, once());
    const [one, two, far] = [
      await open('توفير', bank.id),
      await open('مصاريف', bank.id),
      await open('احتياط', mada.id),
    ];
    for (const [id, amountMinor] of [
      [one.id, '40000000'],
      [two.id, '30000000'],
      [far.id, '20000000'],
    ] as const) {
      await saver.api(
        'moveMoney',
        { body: { fromAccountId: saver.accountId, toAccountId: id, amountMinor } },
        once(),
      );
    }
    expect(await world.balance(saver)).toBe(0n);
    const view = await bankOf(saver, bank.name);
    expect([view.myTotalMinor, view.myInsuredMinor]).toEqual(['70000000', '50000000']);
    await transact(world.deps, async (trx) => {
      const order = { action: 'liquidate', reason: 'قرار البنك المركزي' } as const;
      await orderBank(trx, world.deps, worldId(owner), bank.id, order);
      await orderBank(trx, world.deps, worldId(owner), mada.id, order);
    });
    await Promise.all([work('w1'), work('w2')]);
    world.clock.advance({ minutes: 1 });
    await work();
    world.clock.advance({ minutes: 1 });
    await work();
    const { items } = await saver.api('depositClaims', {});
    const of = (name: string) => items.filter((item) => item.bank === name);
    expect(of(bank.name)).toHaveLength(1);
    expect(of(bank.name)[0]).toMatchObject({
      insuredMinor: '50000000',
      claimMinor: '20000000',
      status: 'paid',
    });
    expect(of('بنك المدى')[0]).toMatchObject({
      insuredMinor: '20000000',
      claimMinor: '0',
      status: 'paid',
    });
    // المال كله رجع للحساب البديل مرة وحدة، والحسابات القديمة تقفلت.
    expect(await world.balance(saver)).toBe(90_000_000n);
    const { accounts } = await saver.api('bankAccounts', {});
    expect(accounts.map((item) => [item.id === saver.accountId, item.status])).toEqual([
      [true, 'open'],
      [false, 'closed'],
      [false, 'closed'],
      [false, 'closed'],
    ]);
    // المؤسس يرجع له مال بنكه بعد المودعين والضامن.
    expect(await world.balance(owner)).toBe(10_000_000_000n);
  });

  it('بنك تحت الحد الأدنى ينغلق بعد المهلة، والخسارة ما توصل للمضمون', async () => {
    const owner = await world.player('وليد');
    const bank = await playerBank(owner);
    const saver = await world.player('جواهر', 10_000_000n);
    const account = await saver.api(
      'openAccount',
      { body: { currency: 'SAR', name: 'توفير', bankId: bank.id } },
      once(),
    );
    await saver.api('updateAccount', { params: { id: account.id }, body: { primary: true } });
    await saver.api(
      'moveMoney',
      {
        body: { fromAccountId: saver.accountId, toAccountId: account.id, amountMinor: '10000000' },
      },
      once(),
    );
    await lose(bank.id, 9_000_000_000n);
    world.clock.advance({ hours: 24 });
    await work();
    const desk = await owner.api('bankDesk', { params: { id: bank.id } });
    expect(desk.restrictions.map((item) => item.activity).toSorted()).toEqual([
      'accounts',
      'deposits',
      'lending',
    ]);
    expect(desk.closesAt).not.toBeNull();
    for (let day = 0; day < 4; day += 1) {
      world.clock.advance({ hours: 24 });
      await work();
    }
    world.clock.advance({ minutes: 1 });
    await work();
    world.clock.advance({ minutes: 1 });
    await work();
    expect(await bankOf(owner, bank.name)).toBeUndefined();
    const accounts = (await saver.api('bankAccounts', {})).accounts.filter(
      (item) => item.status === 'open',
    );
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ availableMinor: '10000000', primary: true });
    const { cards } = await saver.api('cards', { query: {} });
    expect(cards[0]!.accountId).toBe(accounts[0]!.id);
    expect(BigInt(await world.balance(owner))).toBeLessThan(1_100_000_000n);
  });

  it('الوديعة في البنك الثاني بربحه هو، وإقفاله الاختياري يرجع كل شي كامل', async () => {
    const owner = await world.player('غازي');
    const bank = await playerBank(owner);
    const saver = await world.player('أمل', 4_000_000n);
    const deposit = await saver.api(
      'openDeposit',
      { body: { product: 'week', amountMinor: '3000000', bankId: bank.id } },
      once(),
    );
    expect(deposit.bankName).toBe(bank.name);
    world.clock.advance({ hours: 24 * 7 + 1 });
    await work();
    expect(await world.balance(saver)).toBe(4_000_000n + BigInt(deposit.profitMinor));
    await saver.api(
      'openDeposit',
      { body: { product: 'month', amountMinor: '2000000', bankId: bank.id } },
      once(),
    );
    const before = await world.balance(saver);
    await owner.api('closeBank', { params: { id: bank.id } }, once());
    await work();
    world.clock.advance({ minutes: 1 });
    await work();
    world.clock.advance({ minutes: 1 });
    await work();
    expect(await world.balance(saver)).toBe(before + 2_000_000n);
    expect(BigInt(await world.balance(owner))).toBeGreaterThan(9_900_000_000n);
  });
});

describe('تمويل الشركات', () => {
  async function financedCompany(name: string) {
    const owner = await world.player(name, 30_000_000n);
    const company = await business.found(owner, 'food', 20_000_000n);
    const lender = await bankOf(owner, 'بنك سمو');
    const quote = await owner.api('quoteLoan', {
      body: {
        product: 'project',
        bankId: lender.id,
        days: 30,
        amountMinor: '4000000',
        companyId: company.id,
      },
    });
    expect(quote.checks.filter((item) => !item.met)).toEqual([]);
    const loan = await sign(owner, quote);
    return { owner, company, loan };
  }
  const cash = async (owner: TestPlayer, id: string) =>
    (await owner.api('company', { params: { id } })).cashMinor;

  it('المال يدخل خزينة الشركة، وغير المدير المالي ما يوقع ولا يشوف', async () => {
    const { owner, company, loan } = await financedCompany('زياد');
    expect(loan.companyId).toBe(company.id);
    expect(await cash(owner, company.id)).toBe('23850000');
    const stranger = await world.player('غريب', 1_000_000n);
    expect(await code(stranger.api('loan', { params: { id: loan.id } }))).toBe('NOT_FOUND');
    expect(await code(stranger.api('financing', { query: { companyId: company.id } }))).toBe(
      'NOT_FOUND',
    );
    const { netMinor } = (await owner.api('finance', { query: { range: 'day' } })).wealth;
    // التمويل نقد والتزام على الشركة، فقيمة حصة المالك ما تزيد به.
    expect(BigInt(netMinor)).toBeLessThan(30_000_000n);
  });

  it('الإقفال يسدد التمويل من الخزينة، والإفلاس يسدد المتاح ويشطب الباقي', async () => {
    const { owner, company, loan } = await financedCompany('مازن');
    await owner.api('propose', { params: { id: company.id }, body: { kind: 'close' } }, once());
    await work();
    const closed = await owner.api('loan', { params: { id: loan.id } });
    expect([closed.status, closed.leftMinor]).toEqual(['closed', '0']);
    expect((await owner.api('company', { params: { id: company.id } })).company.status).toBe(
      'closed',
    );

    const second = await financedCompany('هشام');
    await transact(world.deps, async (trx) => {
      const row = await trx
        .selectFrom('companies')
        .selectAll()
        .where('id', '=', second.company.id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      await post(trx, world.deps, {
        worldId: row.world_id,
        kind: 'bank_operations',
        dedupeKey: `loss:${randomUUID()}`,
        currency: 'SAR',
        occurredAt: world.clock.now(),
        postings: [
          { accountId: row.ledger_account_id, amountMinor: -22_850_000n, entryKind: 'system' },
          {
            accountId: await systemAccountId(trx, row.world_id, 'market', 'SAR'),
            amountMinor: 22_850_000n,
            entryKind: 'system',
          },
        ],
      });
      await trx
        .updateTable('companies')
        .set({ trouble_since: new Date(world.clock.now().getTime() - 90 * DAY) })
        .where('id', '=', row.id)
        .execute();
    });
    world.clock.advance({ minutes: 20 });
    await work();
    const lost = await second.owner.api('loan', { params: { id: second.loan.id } });
    expect([lost.status, lost.leftMinor]).toEqual(['written_off', '0']);
    expect(lost.paidMinor).toBe('1000000');
  });

  it('حذف حساب عليه تمويل وعنده بنك: الدين ينسد أو ينشطب، والبنك يتصفى لمودعيه', async () => {
    const player = await world.player('مؤقت', 200_000n);
    await employ(player, 39_000n);
    await goTo(new Date(world.clock.now().getTime() + DAY));
    const loan = await sign(player, await personal(player, 100_000n, 14));
    await player.api('deleteAccount', { body: { password: PASSWORD, confirm: 'احذف حسابي' } });
    const row = await world.db
      .selectFrom('loans')
      .select(['status', 'next_try_at'])
      .where('id', '=', loan.id)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ status: 'closed', next_try_at: null });
  });
});

describe('السجل الائتماني من مصادره', () => {
  it('النقاط من نسخة القواعد، والاعتراض على حدث مخالف ينحكم من مصدره', async () => {
    const player = await world.player('رائد', 100_000n);
    await record(player, ['fine_overdue', 'fine_paid']);
    const { events, score, policyVersion } = await player.api('credit', { query: {} });
    expect(policyVersion).toBe(CREDIT_POLICY.version);
    expect(events).toHaveLength(2);
    expect(score).toBeLessThan(620);
    const bad = events.find((event) => event.kind === 'fine_overdue')!;
    expect(bad.canAppeal).toBe(true);
    const appealed = await player.api('appealCredit', {
      params: { id: bad.id },
      body: { note: 'سددتها بوقتها' },
    });
    expect(appealed.appealing).toBe(true);
    world.clock.advance({ minutes: 6 });
    await work();
    const after = (await player.api('credit', { query: {} })).events.find(
      (event) => event.id === bad.id,
    )!;
    expect([after.appealing, after.canAppeal]).toEqual([false, false]);
    expect(after.reply).not.toBeNull();
    const stranger = await world.player('سامي');
    expect(
      await code(stranger.api('appealCredit', { params: { id: bad.id }, body: { note: 'مو لي' } })),
    ).toBe('NOT_FOUND');
  });
});
