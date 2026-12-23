import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { transact } from '../db/tx.ts';
import { once, setupOf, useBusiness } from '../testing/business.ts';
import { rejection, type TestPlayer, useWorld } from '../testing/index.ts';
import { addStock, costOf, lockStock, takeStock } from './stock.ts';

const world = useWorld();
const { work, pass, found, open, hire, order, shortCompany } = useBusiness(world);

const sum = (values: readonly (string | bigint)[]) =>
  values.reduce<bigint>((total, value) => total + BigInt(value), 0n);

describe('مثال القهوة في القسم 20', () => {
  it('100 وحدة × 20 مع شحن 300 ورسوم 100: التكلفة 24، وبيع 30 × 35 يربح 330 ويبقى مخزون 1,680', async () => {
    const owner = await world.player('سلمان', 10_000_000n);
    const { id: companyId } = await found(owner, 'food', 5_000_000n);
    const branch = await open(owner, companyId, 'food', 'riyadh_malaz');
    await transact(world.deps, async (trx) => {
      await addStock(trx, world.deps, {
        worldId: owner.me.world.id,
        companyId,
        branchId: branch.id,
        goodId: 'coffee',
        units: 100,
        costMinor: 240_000n,
        quality: 60,
      });
      const row = (await lockStock(trx, branch.id, 'coffee'))!;
      expect(costOf(row, 1)).toBe(2_400n);
      const cost = await takeStock(trx, world.deps, row, 30, 'free');
      expect(cost).toBe(72_000n);
      expect(30n * 3_500n - cost).toBe(33_000n);
      const left = (await lockStock(trx, branch.id, 'coffee'))!;
      expect([left.quantity, left.cost_minor]).toEqual([70, 168_000n]);
    });
  });
});

describe('السلسلة الكاملة (قبول المرحلة الثالثة)', () => {
  it('عقار ← مقر ← شركة ← فرع ← توظيف لاعب ← طلب وشحن ← بيع ← راتب، وكل ريال له طرفين', async () => {
    const owner = await world.player('ماجد', 300_000_000n);
    const worker = await world.player('راكان');

    // مقر: استوديو يرفع دخل العمل الحر.
    const market = await owner.api('properties', { query: { cityId: 'riyadh' } });
    const studio = market.items.find((item) => item.type === 'studio')!;
    const before = await world.balance(owner);
    await owner.api(
      'buyProperty',
      { params: { id: studio.id }, body: { priceMinor: studio.priceMinor! } },
      once(),
    );
    expect(await world.balance(owner)).toBe(before - BigInt(studio.priceMinor!));
    const hq = await owner.api('setHeadquarters', {
      params: { id: studio.id },
      body: { on: true },
    });
    expect(hq.use).toBe('hq');
    expect(BigInt(hq.hq.dayAfterMinor)).toBeGreaterThan(0n);
    const freelance = await owner.api('startFreelance', {});
    expect(freelance.hqFactorPpm).toBe(hq.hqFactorPpm);
    expect(hq.hqFactorPpm).toBeGreaterThan(1_000_000);

    // محل يملكه اللاعب وتستأجره شركته بإيجار عادل.
    const shop = market.items.find((item) => item.type === 'shop')!;
    await owner.api(
      'buyProperty',
      { params: { id: shop.id }, body: { priceMinor: shop.priceMinor! } },
      once(),
    );
    const company = await found(owner, 'food', 20_000_000n, 'مقهى نجد');
    const premises = await owner.api('premises', { params: { id: company.id } });
    expect(premises.owned.map((item) => item.id)).toContain(shop.id);
    const outlook = await owner.api('branchForecast', {
      params: { id: company.id },
      query: { districtId: shop.districtId, propertyId: shop.id },
    });
    expect(BigInt(outlook.weakMinor)).toBeLessThan(BigInt(outlook.profitMinor));
    const opened = await open(owner, company.id, 'food', shop.districtId, shop.id);
    expect(opened).toMatchObject({ status: 'preparing', premises: { kind: 'leased' } });
    const { id: branchId } = opened;
    expect((await owner.api('branch', { params: { id: branchId } })).status).toBe('open');

    // البضاعة: الثمن محجوز، ولا تنباع قبل الاستلام، والمورد ياخذ حقه عند الفحص.
    const { quote, shipment } = await order(owner, branchId, 'coffee', 400);
    let view = await owner.api('company', { params: { id: company.id } });
    expect(view.heldMinor).toBe(quote.totalMinor);
    expect((await owner.api('branch', { params: { id: branchId } })).stock).toEqual([]);
    await pass(Math.ceil(quote.minutes / 15) / 4 + 0.25);
    const [arrived] = (await owner.api('shipments', {})).items;
    expect(arrived).toMatchObject({ id: shipment.id, status: 'arrived', canReceive: true });
    await owner.api('receiveShipment', { params: { id: shipment.id } }, once());
    expect(
      (await rejection(owner.api('receiveShipment', { params: { id: shipment.id } }, once()))).code,
    ).toBe('STAGE_PASSED');
    let branch = await owner.api('branch', { params: { id: branchId } });
    expect(branch.stock[0]).toMatchObject({ goodId: 'coffee', quantity: 400 - arrived!.damaged });
    view = await owner.api('company', { params: { id: company.id } });
    expect(view.heldMinor).toBe('0');

    // لاعب ثاني يتوظف عند اللاعب الأول.
    const contract = await hire(owner, worker, company.id, branchId, '60000');
    expect(contract).toMatchObject({ byPlayer: true, dailyWageMinor: '60000' });
    view = await owner.api('company', { params: { id: company.id } });
    expect(view.employees.map((item) => item.player.displayName)).toEqual(['راكان']);

    // يوم كامل من البيع إلى إقفال 21:00 مرتين.
    world.clock.set('2026-07-02T03:00:00Z');
    await work();
    await pass(15.5);
    branch = await owner.api('branch', { params: { id: branchId } });
    const coffee = branch.products.find((item) => item.productId === 'coffee')!;
    expect(coffee.soldToday).toBeGreaterThan(0);

    const rows = await world.db
      .selectFrom('ledger_postings as e')
      .innerJoin('ledger_transactions as t', 't.id', 'e.transaction_id')
      .innerJoin('ledger_accounts as a', 'a.id', 'e.account_id')
      .select(['t.kind', 't.id', 'a.kind as account', 'e.amount_minor'])
      .where('t.kind', 'in', ['store_sales', 'wages', 'salary', 'rent', 'overheads', 'supply'])
      .execute();
    const of = (kind: string, account: string) =>
      sum(
        rows
          .filter((row) => row.kind === kind && row.account === account)
          .map((row) => row.amount_minor),
      );
    // الراتب: خرج من الشركة ودخل للعامل بنفس المبلغ.
    expect(of('salary', 'customer')).toBeGreaterThan(0n);
    expect(of('salary', 'customer')).toBe(-of('salary', 'company'));
    // الإيجار: خرج من الشركة ودخل لمالك المحل.
    expect(of('rent', 'customer')).toBeGreaterThan(0n);
    expect(of('rent', 'customer')).toBe(-of('rent', 'company'));
    const salary = (await worker.api('bankTransactions', { query: { kind: 'salary' } })).items;
    expect(salary.length).toBeGreaterThan(0);
    expect(sum(salary.map((item) => item.amountMinor))).toBe(of('salary', 'customer'));
    const rents = (await owner.api('bankTransactions', { query: { kind: 'rent_income' } })).items;
    expect(sum(rents.map((item) => item.amountMinor))).toBe(of('rent', 'customer'));

    // قائمة الدخل من الدفاتر نفسها، والنقد يطابق كل ما دخل وطلع.
    view = await owner.api('company', { params: { id: company.id } });
    expect(BigInt(view.week.salesMinor)).toBeGreaterThan(0n);
    expect(BigInt(view.week.grossMinor)).toBe(
      BigInt(view.week.salesMinor) - BigInt(view.week.cogsMinor),
    );
    const cash = await world.db
      .selectFrom('ledger_postings as e')
      .innerJoin('companies as c', 'c.ledger_account_id', 'e.account_id')
      .select((eb) => eb.fn.sum<bigint>('e.amount_minor').as('total'))
      .where('c.id', '=', company.id)
      .executeTakeFirstOrThrow();
    expect(view.cashMinor).toBe(cash.total.toString());
    expect(view.claims).toEqual([]);
  }, 120_000);
});

describe('رواتب شركات اللاعبين (القسم 15)', () => {
  it('استمرار التعثر يوصل إفلاساً يصفي الأصول، والعمال ياخذون حقهم كامل مرة وحدة', async () => {
    const { owner, workers, company } = await shortCompany(0n);
    const start = await Promise.all(workers.map((player) => world.balance(player)));
    world.clock.advance({ minutes: 11 });
    await work();
    for (let day = 0; day < 13; day += 1) {
      world.clock.advance({ hours: 24 });
      await work();
    }
    const [status] = await world.db
      .selectFrom('companies')
      .select('status')
      .where('id', '=', company.id)
      .execute();
    expect(status!.status).toBe('bankrupt');
    const slips = (await workers[0]!.api('payslips', {})).payslips;
    const due = sum(slips.map((slip) => slip.dueMinor));
    const got = (await world.balance(workers[0]!)) - start[0]!;
    // كل المستحق وصل، ومعه مكافأة نهاية الخدمة إن وجدت.
    expect(got).toBeGreaterThanOrEqual(due);
    const open = await world.db
      .selectFrom('company_claims')
      .select('id')
      .where('company_id', '=', company.id)
      .where('status', '=', 'open')
      .execute();
    expect(open).toEqual([]);
    const listed = async () => (await owner.api('companies', {})).companies;
    expect(await listed()).toMatchObject([{ status: 'bankrupt', alert: expect.any(String) }]);
    world.clock.advance({ hours: 24 * 8 });
    expect(await listed()).toEqual([]);
    const contracts = await world.db
      .selectFrom('employment_contracts')
      .select('status')
      .where('company_id', '=', company.id)
      .execute();
    expect(contracts.every((row) => row.status === 'ended')).toBe(true);
  }, 120_000);
});

describe('الشراكة والملاك (القسم 19)', () => {
  const partnership = (founder: TestPlayer, partner: TestPlayer) =>
    founder.api(
      'foundCompany',
      {
        body: {
          name: `شراكة ${randomUUID().slice(0, 4)}`,
          sector: 'trade',
          form: 'llc',
          logo: 'store',
          colour: '#0B7A5E',
          bio: '',
          contributionMinor: '6000000',
          sharePpm: 600_000,
          partners: [
            { publicNo: partner.publicNo, sharePpm: 400_000, contributionMinor: '4000000' },
          ],
        },
      },
      once(),
    );

  it('ما تتفعل إلا بتوقيع الكل وإيداعهم، والأرباح بالحصص، وزيادة رأس المال تغير الملكية', async () => {
    const founder = await world.player('تركي', 20_000_000n);
    const partner = await world.player('لمى', 20_000_000n);
    const draft = await partnership(founder, partner);
    expect(draft.status).toBe('draft');
    expect(await world.balance(founder)).toBe(14_000_000n);
    const { invites } = await partner.api('companies', {});
    expect(invites[0]).toMatchObject({ sharePpm: 400_000, contributionMinor: '4000000' });
    const signed = await partner.api(
      'answerInvite',
      { params: { id: draft.id }, body: { accept: true } },
      once(),
    );
    expect(signed.status).toBe('active');
    expect(await world.balance(partner)).toBe(16_000_000n);
    const view = await founder.api('company', { params: { id: draft.id } });
    expect(view.holders.map((holder) => holder.sharePpm)).toEqual([600_000, 400_000]);

    const dividend = await founder.api(
      'propose',
      { params: { id: draft.id }, body: { kind: 'dividend', amountMinor: '1000001' } },
      once(),
    );
    // 60% أغلبية، فالقرار ينفذ بصوته.
    expect(dividend.status).toBe('done');
    expect(await world.balance(founder)).toBe(14_000_000n + 600_001n);
    expect(await world.balance(partner)).toBe(16_000_000n + 400_000n);
    expect(
      (
        await rejection(
          founder.api(
            'propose',
            { params: { id: draft.id }, body: { kind: 'dividend', amountMinor: '999999999' } },
            once(),
          ),
        )
      ).code,
    ).toBe('INSUFFICIENT_FUNDS');
  });

  it('اعتذار الشريك يلغي المسودة ويرجع المحجوز، والحصص لازم مجموعها 100%', async () => {
    const founder = await world.player('مشعل', 20_000_000n);
    const partner = await world.player('جود', 20_000_000n);
    const draft = await partnership(founder, partner);
    await partner.api(
      'answerInvite',
      { params: { id: draft.id }, body: { accept: false } },
      once(),
    );
    expect(await world.balance(founder)).toBe(20_000_000n);
    expect((await founder.api('companies', {})).companies).toEqual([]);
    const bad = await rejection(
      founder.api(
        'foundCompany',
        {
          body: {
            name: 'ناقصة الحصص',
            sector: 'trade',
            form: 'llc',
            logo: 'store',
            colour: '#0B7A5E',
            bio: '',
            contributionMinor: '6000000',
            sharePpm: 500_000,
            partners: [
              { publicNo: partner.publicNo, sharePpm: 400_000, contributionMinor: '4000000' },
            ],
          },
        },
        once(),
      ),
    );
    expect(bad.code).toBe('SHARES_MISMATCH');
  });

  it('المفوض يشوف وينفذ حسب دوره فقط', async () => {
    const owner = await world.player('وليد', 30_000_000n);
    const accountant = await world.player('سارة');
    const stranger = await world.player('غريب');
    const company = await found(owner, 'food', 10_000_000n);
    await owner.api('setRole', {
      params: { id: company.id },
      body: { publicNo: accountant.publicNo, role: 'accountant' },
    });
    const view = await accountant.api('company', { params: { id: company.id } });
    expect(view.permissions).not.toContain('people');
    expect(
      (
        await rejection(
          accountant.api(
            'openBranch',
            {
              params: { id: company.id },
              body: { name: 'فرع', districtId: 'riyadh_malaz', setupMinor: setupOf('food') },
            },
            once(),
          ),
        )
      ).code,
    ).toBe('FORBIDDEN');
    expect(
      (await rejection(stranger.api('company', { params: { id: company.id } }))).status,
    ).toBeGreaterThanOrEqual(403);
  });
});

describe('المصنع والتشغيل', () => {
  it('وصفة تستهلك موادها وتطلع إنتاجاً بهدر محسوب، وتنباع جملة', async () => {
    const owner = await world.player('بندر', 400_000_000n);
    const company = await found(owner, 'industry', 100_000_000n, 'مصنع الشمال');
    const branch = await open(owner, company.id, 'industry', 'riyadh_sulay');
    const { shipment, quote } = await order(owner, branch.id, 'cocoa', 60);
    await pass(Math.ceil(quote.minutes / 15) / 4 + 0.25);
    await owner.api('receiveShipment', { params: { id: shipment.id } }, once());
    const run = await owner.api(
      'startRun',
      { params: { id: branch.id }, body: { recipe: 'chocolate', batches: 4 } },
      once(),
    );
    expect(run).toMatchObject({ status: 'running', recipe: 'chocolate' });
    let view = await owner.api('branch', { params: { id: branch.id } });
    const cocoa = view.stock.find((item) => item.goodId === 'cocoa')!;
    expect(cocoa.quantity).toBeLessThanOrEqual(40);
    await pass(9);
    view = await owner.api('branch', { params: { id: branch.id } });
    const made = view.stock.find((item) => item.goodId === 'chocolate')!;
    expect(made.quantity).toBeGreaterThan(130);
    expect(made.quantity).toBeLessThanOrEqual(160);
    const cash = BigInt((await owner.api('company', { params: { id: company.id } })).cashMinor);
    const sold = await owner.api(
      'sellWholesale',
      {
        params: { id: branch.id },
        body: { goodId: 'chocolate', quantity: 10, unitMinor: made.wholesaleMinor },
      },
      once(),
    );
    expect(BigInt(sold.totalMinor)).toBeGreaterThan(0n);
    expect(BigInt(sold.balanceMinor)).toBe(cash + BigInt(sold.totalMinor));
  }, 60_000);

  it('توسعة وتعديل فريق وإيقاف وإقفال، والسعر الشاذ مرفوض', async () => {
    const owner = await world.player('ثامر', 100_000_000n);
    const company = await found(owner, 'food', 30_000_000n);
    const { id } = await open(owner, company.id, 'food', 'riyadh_malaz');
    let view = await owner.api('branch', { params: { id } });
    expect(view.upgrade).not.toBeNull();
    expect(
      (
        await rejection(
          owner.api('upgradeBranch', { params: { id }, body: { priceMinor: '5' } }, once()),
        )
      ).code,
    ).toBe('PRICE_CHANGED');
    view = await owner.api(
      'upgradeBranch',
      { params: { id }, body: { priceMinor: view.upgrade!.priceMinor } },
      once(),
    );
    expect(view.level).toBe(2);
    const coffee = view.products.find((item) => item.productId === 'coffee')!;
    expect(
      (
        await rejection(
          owner.api('setProduct', {
            params: { id },
            body: {
              productId: 'coffee',
              priceMinor: (BigInt(coffee.referenceMinor) * 6n).toString(),
              active: true,
            },
          }),
        )
      ).code,
    ).toBe('VALIDATION');
    view = await owner.api('updateBranch', {
      params: { id },
      body: { staff: 4, hasManager: true, autoRestock: true, hours: [6, 22] },
    });
    expect(view).toMatchObject({ staff: 4, hasManager: true, autoRestock: true, hours: [6, 22] });
    view = await owner.api('updateBranch', { params: { id }, body: { paused: true } });
    expect(view.status).toBe('paused');
    const cash = BigInt((await owner.api('company', { params: { id: company.id } })).cashMinor);
    const closed = await owner.api('closeBranch', { params: { id } }, once());
    expect(BigInt(closed.balanceMinor)).toBeGreaterThan(cash);
    expect((await owner.api('company', { params: { id: company.id } })).branches).toEqual([]);
  }, 60_000);
});
