import { describe, expect, it } from 'vitest';
import { once, useBusiness } from '../testing/business.ts';
import { setFee } from '../testing/fixtures.ts';
import { setBalance } from '../testing/fund.ts';
import { rejection, type TestPlayer, useWorld } from '../testing/index.ts';
import { runDueJobs } from './jobs.ts';

const world = useWorld();
const { work, found, setCash } = useBusiness(world);

const mainAccount = async (player: TestPlayer) =>
  (await player.api('bankAccounts', {})).accounts.find((account) => account.primary)!;

async function savedBy(from: TestPlayer, to: TestPlayer) {
  return (await from.api('addBeneficiary', { body: { publicNo: to.publicNo } })).id;
}

const inHours = (hours: number) =>
  new Date(world.clock.now().getTime() + hours * 3_600_000).toISOString();

async function plan(
  from: TestPlayer,
  to: TestPlayer,
  input: {
    amountMinor: string;
    every: 'once' | 'daily' | 'weekly' | 'monthly';
    firstAt: string;
    times?: number;
  },
  options = once(),
) {
  const account = await mainAccount(from);
  return from.api(
    'scheduleTransfer',
    {
      body: {
        fromAccountId: account.id,
        beneficiaryId: await savedBy(from, to),
        amountMinor: input.amountMinor,
        currency: 'SAR',
        every: input.every,
        firstAt: input.firstAt,
        times: input.times ?? null,
        maxFeeMinor: '0',
      },
    },
    options,
  );
}

describe('التحويل المؤجل والدوري', () => {
  it('ما ينخصم شي قبل الموعد، ويتنفذ مرة وحدة حتى مع عاملين بنفس اللحظة', async () => {
    const a = await world.player('سلمان', 100_000n);
    const b = await world.player('فيصل', 0n);
    const options = once();
    const made = await plan(
      a,
      b,
      { amountMinor: '30000', every: 'once', firstAt: inHours(3) },
      options,
    );
    expect(made).toMatchObject({ status: 'active', timesLeft: 1, timesDone: 0, last: null });
    // نفس الطلب مرتين جدولة وحدة.
    const again = await plan(
      a,
      b,
      { amountMinor: '30000', every: 'once', firstAt: made.firstAt },
      options,
    );
    expect(again.id).toBe(made.id);
    await work();
    expect(await world.balance(a)).toBe(100_000n);

    world.clock.advance({ hours: 3, seconds: 5 });
    await Promise.all([runDueJobs(world.deps, 'w1', 500), runDueJobs(world.deps, 'w2', 500)]);
    await work();
    expect(await world.balance(a)).toBe(70_000n);
    expect(await world.balance(b)).toBe(30_000n);
    const [done] = (await a.api('transferSchedules', {})).schedules;
    expect(done).toMatchObject({ status: 'done', nextAt: null, timesDone: 1 });
    expect(done!.last).toMatchObject({ dueAt: made.firstAt, rejectionCode: null });
    const receipt = await b.api('transfer', { params: { id: done!.last!.transferId! } });
    expect(receipt).toMatchObject({ direction: 'received', amountMinor: '30000' });
  });

  it('الدوري يمشي على مواعيده، والإلغاء يوقف الجاي ويخلي اللي تنفذ', async () => {
    const a = await world.player('نواف', 100_000n);
    const b = await world.player('راكان', 0n);
    const made = await plan(a, b, { amountMinor: '10000', every: 'daily', firstAt: inHours(1) });
    world.clock.advance({ hours: 1, seconds: 5 });
    await work();
    world.clock.advance({ hours: 24 });
    await work();
    expect(await world.balance(b)).toBe(20_000n);
    const [running] = (await a.api('transferSchedules', {})).schedules;
    expect(running).toMatchObject({ status: 'active', timesDone: 2 });
    expect(new Date(running!.nextAt!).getTime() - new Date(made.firstAt).getTime()).toBe(
      2 * 86_400_000,
    );
    const cancelled = await a.api('cancelSchedule', { params: { id: made.id } });
    expect(cancelled).toMatchObject({ status: 'cancelled', nextAt: null, timesDone: 2 });
    world.clock.advance({ hours: 48 });
    await work();
    expect(await world.balance(b)).toBe(20_000n);
    expect((await rejection(a.api('cancelSchedule', { params: { id: made.id } }))).code).toBe(
      'STAGE_PASSED',
    );
    // غير صاحبها ما يدري عنها.
    expect((await rejection(b.api('cancelSchedule', { params: { id: made.id } }))).code).toBe(
      'NOT_FOUND',
    );
  });

  it('الرصيد ما كفى: ما ينخصم جزء، ويوصله تنبيه، وثلاث مرات ورا بعض توقفها', async () => {
    const a = await world.player('مازن', 5_000n);
    const b = await world.player('زياد', 0n);
    await plan(a, b, { amountMinor: '9000', every: 'daily', firstAt: inHours(1) });
    world.clock.advance({ hours: 1, seconds: 5 });
    await work();
    expect(await world.balance(a)).toBe(5_000n);
    const [first] = (await a.api('transferSchedules', {})).schedules;
    expect(first).toMatchObject({ status: 'active', timesDone: 0 });
    expect(first!.last).toMatchObject({ transferId: null, rejectionCode: 'INSUFFICIENT_FUNDS' });
    const inbox = await a.api('notifications', { query: {} });
    expect(inbox.items[0]).toMatchObject({ kind: 'schedule_missed', amountMinor: '9000' });
    world.clock.advance({ hours: 24 });
    await work();
    world.clock.advance({ hours: 24 });
    await work();
    const [last] = (await a.api('transferSchedules', {})).schedules;
    expect(last).toMatchObject({ status: 'stopped', nextAt: null });
    expect(await world.balance(b)).toBe(0n);
  });

  it('زادت الرسوم عن اللي وافق عليها: ما يتنفذ ويتوقف لين يوافق من جديد', async () => {
    const a = await world.player('بدر', 100_000n);
    const b = await world.player('هادي', 0n);
    await plan(a, b, { amountMinor: '10000', every: 'weekly', firstAt: inHours(2) });
    await setFee(world, { flatMinor: '100', bps: 0 });
    try {
      world.clock.advance({ hours: 2, seconds: 5 });
      await work();
      const [row] = (await a.api('transferSchedules', {})).schedules;
      expect(row).toMatchObject({ status: 'stopped' });
      expect(row!.last).toMatchObject({ rejectionCode: 'QUOTE_CHANGED' });
      expect(await world.balance(a)).toBe(100_000n);
    } finally {
      await setFee(world, { flatMinor: '0', bps: 0 });
    }
  });

  it('حذف المستفيد أو حظره يمنع الموعد بلا خصم', async () => {
    const a = await world.player('يزيد', 100_000n);
    const b = await world.player('حاتم', 0n);
    await plan(a, b, { amountMinor: '10000', every: 'once', firstAt: inHours(1) });
    await b.api('block', { body: { publicNo: a.publicNo } });
    world.clock.advance({ hours: 1, seconds: 5 });
    await work();
    const [row] = (await a.api('transferSchedules', {})).schedules;
    expect(row).toMatchObject({ status: 'done', timesDone: 0 });
    expect(row!.last).toMatchObject({ rejectionCode: 'RECIPIENT_UNAVAILABLE' });
    expect(await world.balance(a)).toBe(100_000n);
  });

  it('موعد بالماضي أو أبعد من سنة ما ينقبل', async () => {
    const a = await world.player('فارس', 100_000n);
    const b = await world.player('عادل', 0n);
    for (const firstAt of [inHours(-1), inHours(24 * 400)]) {
      const refused = await rejection(plan(a, b, { amountMinor: '100', every: 'once', firstAt }));
      expect(refused.code).toBe('VALIDATION');
    }
  });
});

describe('طلب الدفع', () => {
  const request = (
    owner: TestPlayer,
    body: Partial<{ amountMinor: string; maxUses: number; hours: number; companyId: string }> = {},
  ) =>
    owner.api(
      'createPaymentRequest',
      {
        body: {
          amountMinor: '25000',
          currency: 'SAR',
          note: 'نصيبك من العشاء',
          maxUses: 1,
          hours: 24,
          ...body,
        },
      },
      once(),
    );

  async function payRequest(payer: TestPlayer, code: string) {
    const account = await mainAccount(payer);
    const quote = await payer.api('quotePaymentRequest', {
      params: { code },
      body: { fromAccountId: account.id },
    });
    return payer.api('confirmTransfer', { body: { quoteId: quote.id } }, once());
  }

  it('فتحه والعرض ما يخصمون شي، والتأكيد يدفعه مرة وحدة ويقفله', async () => {
    const owner = await world.player('ماجد', 0n);
    const payer = await world.player('وليد', 100_000n);
    const late = await world.player('سامر', 100_000n);
    const made = await request(owner);
    expect(made).toMatchObject({ status: 'open', uses: 0, mine: true });
    const opened = await payer.api('paymentRequest', { params: { code: made.code } });
    expect(opened).toMatchObject({ mine: false, paidByMe: false, note: 'نصيبك من العشاء' });
    expect(await world.balance(payer)).toBe(100_000n);
    const receipt = await payRequest(payer, made.code);
    expect(receipt).toMatchObject({ status: 'posted', amountMinor: '25000' });
    expect(await world.balance(owner)).toBe(25_000n);
    expect(await payer.api('paymentRequest', { params: { code: made.code } })).toMatchObject({
      status: 'paid',
      uses: 1,
      paidByMe: true,
    });
    expect((await rejection(payRequest(late, made.code))).code).toBe('REQUEST_CLOSED');
    expect((await rejection(payRequest(payer, made.code))).code).toBe('PAID_BEFORE');
    expect((await rejection(payRequest(owner, made.code))).code).toBe('SAME_ACCOUNT');
  });

  it('طلب لأكثر من شخص: كل واحد مرة، وآخر مكان ما ياخذه اثنين بنفس اللحظة', async () => {
    const owner = await world.player('طلال', 0n);
    const payers = await Promise.all(
      ['أ', 'ب', 'ج'].map((letter) => world.player(`دافع ${letter}`, 50_000n)),
    );
    const { code } = await request(owner, { maxUses: 2 });
    await payRequest(payers[0]!, code);
    // عرضان جاهزان للمكان الأخير، والتأكيدان سوا.
    const quotes = await Promise.all(
      payers.slice(1).map(async (payer) => ({
        payer,
        quote: await payer.api('quotePaymentRequest', {
          params: { code },
          body: { fromAccountId: (await mainAccount(payer)).id },
        }),
      })),
    );
    const results = await Promise.allSettled(
      quotes.map(({ payer, quote }) =>
        payer.api('confirmTransfer', { body: { quoteId: quote.id } }, once()),
      ),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await world.balance(owner)).toBe(50_000n);
    expect(await owner.api('paymentRequest', { params: { code } })).toMatchObject({
      status: 'paid',
      uses: 2,
    });
  });

  it('المنتهي والملغي ما ينفعون حتى لو العرض جاهز من قبل', async () => {
    const owner = await world.player('سعود', 0n);
    const payer = await world.player('ثامر', 100_000n);
    const cancelled = await request(owner);
    const quote = await payer.api('quotePaymentRequest', {
      params: { code: cancelled.code },
      body: { fromAccountId: (await mainAccount(payer)).id },
    });
    expect(
      (await rejection(payer.api('cancelPaymentRequest', { params: { code: cancelled.code } })))
        .code,
    ).toBe('NOT_FOUND');
    await owner.api('cancelPaymentRequest', { params: { code: cancelled.code } });
    expect(
      (await rejection(payer.api('confirmTransfer', { body: { quoteId: quote.id } }, once()))).code,
    ).toBe('REQUEST_CLOSED');
    const expiring = await request(owner, { hours: 1 });
    world.clock.advance({ hours: 1, seconds: 1 });
    expect(await payer.api('paymentRequest', { params: { code: expiring.code } })).toMatchObject({
      status: 'expired',
    });
    expect((await rejection(payRequest(payer, expiring.code))).code).toBe('REQUEST_CLOSED');
    expect(await world.balance(payer)).toBe(100_000n);
  });
});

describe('الدفع لشركة ومن خزينتها', () => {
  async function firm(name: string, cash = 5_000_000n) {
    const owner = await world.player(name, 40_000_000n);
    const { id } = await found(owner, 'trade', 10_000_000n, 'خزينة');
    await setCash(id, cash);
    return { owner, id };
  }
  const cashOf = async (owner: TestPlayer, id: string) =>
    BigInt((await owner.api('company', { params: { id } })).cashMinor);

  it('لاعب يدفع طلب شركة: عرض ثم تأكيد بنفس المجموع، والسجل يبين من دفع', async () => {
    const { owner, id } = await firm('خالد التاجر');
    const customer = await world.player('عميل', 200_000n);
    const { code } = await owner.api(
      'createPaymentRequest',
      {
        body: {
          companyId: id,
          amountMinor: '80000',
          currency: 'SAR',
          note: 'توريد دفعة',
          maxUses: 5,
          hours: 48,
        },
      },
      once(),
    );
    const from = { kind: 'me' as const, accountId: (await mainAccount(customer)).id };
    const to = { kind: 'request' as const, code };
    const before = await cashOf(owner, id);
    const preview = await customer.api('previewPay', { body: { from, to } });
    expect(preview).toMatchObject({
      totalMinor: '80000',
      note: 'توريد دفعة',
      balanceAfterMinor: '120000',
      mandateLeftMinor: null,
    });
    expect(await world.balance(customer)).toBe(200_000n);
    // مجموع غير اللي انعرض ما يمشي.
    expect(
      (await rejection(customer.api('pay', { body: { from, to, totalMinor: '70000' } }, once())))
        .code,
    ).toBe('QUOTE_CHANGED');
    const options = once();
    const body = { from, to, totalMinor: preview.totalMinor };
    const paid = await customer.api('pay', { body }, options);
    // انقطع الرد وأعاد نفس الطلب: نفس المرجع وخصم واحد.
    expect((await customer.api('pay', { body }, options)).reference).toBe(paid.reference);
    expect(await world.balance(customer)).toBe(120_000n);
    expect(await cashOf(owner, id)).toBe(before + 80_000n);
    expect((await rejection(customer.api('previewPay', { body: { from, to } }))).code).toBe(
      'PAID_BEFORE',
    );
    const { items } = await owner.api('companyPayments', { params: { id }, query: {} });
    expect(items[0]).toMatchObject({
      direction: 'in',
      other: { kind: 'player', name: 'عميل' },
      by: 'عميل',
      amountMinor: '80000',
      note: 'توريد دفعة',
    });
    expect(
      (await owner.api('notifications', { query: {} })).items.some(
        (x) => x.kind === 'company_paid',
      ),
    ).toBe(true);
    // اللي ما له صلة بالشركة ما يشوف سجلها.
    expect(
      (await rejection(customer.api('companyPayments', { params: { id }, query: {} }))).code,
    ).toBe('NOT_FOUND');
  });

  it('المسؤول له تفويض يومي منفصل عن حسابه، والمالك يعدله', async () => {
    const { owner, id } = await firm('مالك المفوض', 60_000_000n);
    const accountant = await world.player('محاسب', 0n);
    const supplier = await world.player('مورد', 0n);
    await owner.api('setRole', {
      params: { id },
      body: { publicNo: accountant.publicNo, role: 'accountant' },
    });
    const from = { kind: 'company' as const, id };
    const to = (amountMinor: string) => ({
      kind: 'player' as const,
      publicNo: supplier.publicNo,
      amountMinor,
      note: null,
    });
    const send = (who: TestPlayer, amountMinor: string) =>
      who.api('pay', { body: { from, to: to(amountMinor), totalMinor: amountMinor } }, once());

    // رصيد المحاسب صفر وما يفرق: الدفع من الخزينة بتفويضه (100 ألف ريال افتراضي).
    await send(accountant, '6000000');
    expect(await world.balance(supplier)).toBe(6_000_000n);
    expect(await accountant.api('previewPay', { body: { from, to: to('100') } })).toMatchObject({
      mandateLeftMinor: '4000000',
    });
    expect((await rejection(send(accountant, '4000001'))).code).toBe('MANDATE_LIMIT');
    // هو ما يقدر يرفع حده بنفسه.
    const raise = (who: TestPlayer) =>
      who.api('setMandate', {
        params: { id },
        body: { publicNo: accountant.publicNo, dailyLimitMinor: '20000000' },
      });
    expect((await rejection(raise(accountant))).code).toBe('FORBIDDEN');
    expect((await raise(owner)).dailyLimitMinor).toBe('20000000');
    await send(accountant, '4000001');
    const { roles } = await owner.api('company', { params: { id } });
    expect(roles).toMatchObject([{ role: 'accountant', mandateMinor: '20000000' }]);
    const { items } = await owner.api('companyPayments', { params: { id }, query: {} });
    expect(items.map((item) => item.by)).toEqual(['محاسب', 'محاسب']);
    // حوالاته الشخصية ما تأثرت بالمفوض.
    await setBalance(world.deps, accountant.characterId, 50_000n);
    await world.transfer(accountant, supplier, 50_000n);
    expect(await world.balance(accountant)).toBe(0n);
  });

  it('الخزينة ما تحوّل للمالك ولا لمسؤوليها، ولا فوق الباقي بعد الالتزامات', async () => {
    const { owner, id } = await firm('مالك متحايل', 1_000_000n);
    const manager = await world.player('مدير تنفيذي', 0n);
    const stranger = await world.player('غريب', 0n);
    await owner.api('setRole', {
      params: { id },
      body: { publicNo: manager.publicNo, role: 'ceo' },
    });
    const attemptPay = (who: TestPlayer, publicNo: string, amountMinor = '1000') =>
      rejection(
        who.api('previewPay', {
          body: {
            from: { kind: 'company', id },
            to: { kind: 'player', publicNo, amountMinor, note: null },
          },
        }),
      );
    expect((await attemptPay(manager, owner.publicNo)).code).toBe('RELATED_PAYEE');
    expect((await attemptPay(owner, owner.publicNo)).code).toBe('RELATED_PAYEE');
    expect((await attemptPay(owner, manager.publicNo)).code).toBe('RELATED_PAYEE');
    expect((await attemptPay(owner, stranger.publicNo, '1000001')).code).toBe('INSUFFICIENT_FUNDS');
    // من غير صلاحية: الشركة كأنها ما هي موجودة.
    expect((await attemptPay(stranger, owner.publicNo)).code).toBe('NOT_FOUND');
  });

  it('شركة تحوّل لشركة ثانية، والعملية تظهر في سجل الثنتين', async () => {
    const a = await firm('شركة أولى', 3_000_000n);
    const b = await firm('شركة ثانية', 1_000_000n);
    const body = {
      from: { kind: 'company' as const, id: a.id },
      to: { kind: 'company' as const, id: b.id, amountMinor: '500000', note: 'فاتورة' },
    };
    const { totalMinor } = await a.owner.api('previewPay', { body });
    await a.owner.api('pay', { body: { ...body, totalMinor } }, once());
    expect(await cashOf(a.owner, a.id)).toBe(2_500_000n);
    expect(await cashOf(b.owner, b.id)).toBe(1_500_000n);
    const [out] = (await a.owner.api('companyPayments', { params: { id: a.id }, query: {} })).items;
    const [into] = (await b.owner.api('companyPayments', { params: { id: b.id }, query: {} }))
      .items;
    expect(out).toMatchObject({ direction: 'out', note: 'فاتورة' });
    expect(into).toMatchObject({ direction: 'in', reference: out!.reference });
  });
});
