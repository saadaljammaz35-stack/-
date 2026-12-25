/** الأشياء اللي تصير لحالها بعد ما يطلع اللاعب: بيع وطلب ومزاد وإيجار وتأمين وسفر وتصفية. */
import { randomUUID } from 'node:crypto';
import { vehicleModel } from '@sumu/economy';
import { describe, expect, it } from 'vitest';
import { transact } from '../db/tx.ts';
import { once, useBusiness } from '../testing/business.ts';
import { type TestPlayer, useWorld } from '../testing/index.ts';
import { openWeekly } from './auctions.ts';
import { recordCredit } from './credit-log.ts';
import { runDueJobs } from './jobs.ts';
import { addStock } from './stock.ts';
import { makeVehicle } from './vehicles.ts';

const world = useWorld();
const { work, pass, found, open, order } = useBusiness(world);

const cashOf = async (owner: TestPlayer, id: string) =>
  BigInt((await owner.api('company', { params: { id } })).cashMinor);
const until = async (at: Date, step = 6) => {
  while (at.getTime() - world.clock.now().getTime() > 0) {
    const left = (at.getTime() - world.clock.now().getTime()) / 3_600_000;
    world.clock.advance({ hours: Math.min(step, left + 0.01) });
    await work();
  }
};

describe('الفروع لحالها (القسم 20)', () => {
  it('المصنع يبيع إنتاجه جملة لما يفعّله صاحبه، وكل دفعة لها قيد واحد', async () => {
    const owner = await world.player('صاحب مصنع', 400_000_000n);
    const company = await found(owner, 'industry', 100_000_000n, 'مصنع');
    const branch = await open(owner, company.id, 'industry', 'riyadh_sulay');
    await transact(world.deps, (trx) =>
      addStock(trx, world.deps, {
        worldId: owner.me.world.id,
        companyId: company.id,
        branchId: branch.id,
        goodId: 'chocolate',
        units: 50,
        costMinor: 50_000n,
        quality: 70,
      }),
    );
    const stock = async () =>
      (await owner.api('branch', { params: { id: branch.id } })).stock.find(
        (item) => item.goodId === 'chocolate',
      )?.quantity ?? 0;
    await pass(1);
    expect(await stock()).toBe(50);
    await owner.api('updateBranch', { params: { id: branch.id }, body: { autoWholesale: true } });
    const before = await cashOf(owner, company.id);
    world.clock.advance({ minutes: 15 });
    await Promise.all(['w1', 'w2'].map((name) => runDueJobs(world.deps, name, 500)));
    expect(await stock()).toBe(0);
    expect(await cashOf(owner, company.id)).toBeGreaterThan(before);
    expect(await autoSales(company.id)).toBe(1);
  });

  it('المدير يطلب البضاعة قبل ما تخلص، وبدون مدير ما ينطلب شي', async () => {
    const owner = await world.player('صاحب متجر', 200_000_000n);
    const company = await found(owner, 'trade', 80_000_000n, 'متجر');
    const branch = await open(owner, company.id, 'trade', 'riyadh_olaya');
    const { shipment, quote } = await order(owner, branch.id, 'headphones', 6);
    await pass(quote.minutes / 60 + 0.5);
    await owner.api('receiveShipment', { params: { id: shipment.id } }, once());
    await owner.api('updateBranch', { params: { id: branch.id }, body: { autoRestock: true } });
    // إعادة الطلب شغل المدير: بدونه تبقى مقفلة.
    let view = await owner.api('branch', { params: { id: branch.id } });
    expect([view.hasManager, view.autoRestock]).toEqual([false, false]);
    await pass(30, 1);
    const orders = async () =>
      (await owner.api('shipments', {})).items.filter((item) => item.kind === 'supply').length;
    expect(await orders()).toBe(1);
    await owner.api('updateBranch', {
      params: { id: branch.id },
      body: { hasManager: true, autoRestock: true },
    });
    view = await owner.api('branch', { params: { id: branch.id } });
    expect([view.hasManager, view.autoRestock]).toEqual([true, true]);
    await pass(24, 1);
    expect(await orders()).toBeGreaterThan(1);
  }, 60_000);

  it('الفندق ما يستقبل بدون مواد وينبه صاحبه، ومعها يبيع وتنقص', async () => {
    const owner = await world.player('صاحب فندق', 200_000_000n);
    const company = await found(owner, 'tourism', 80_000_000n, 'رحلات');
    const branch = await open(owner, company.id, 'tourism', 'riyadh_olaya');
    const read = () => owner.api('branch', { params: { id: branch.id } });
    const sold = async () =>
      Number(
        (
          await world.db
            .selectFrom('branch_sales')
            .select((eb) => eb.fn.sum<bigint>('units').as('units'))
            .where('branch_id', '=', branch.id)
            .executeTakeFirstOrThrow()
        ).units,
      );
    await pass(12, 1);
    const empty = await read();
    expect(empty.alert).toBe('المستودع فاضي، اطلب مواد');
    expect(await sold()).toBe(0);
    expect(empty.needs.length).toBeGreaterThan(0);
    await transact(world.deps, async (trx) => {
      for (const { goodId } of empty.needs) {
        await addStock(trx, world.deps, {
          worldId: owner.me.world.id,
          companyId: company.id,
          branchId: branch.id,
          goodId,
          units: 500,
          costMinor: 500_000n,
          quality: 70,
        });
      }
    });
    await pass(12, 1);
    const running = await read();
    expect(running.alert).toBeNull();
    expect(await sold()).toBeGreaterThan(0);
    expect(running.stock.some((item) => item.quantity < 500)).toBe(true);
  }, 60_000);

  it('شحنة دولية مؤمنة وصلت تالفة: التأمين يعوض التالف مرة وحدة', async () => {
    const owner = await world.player('مستورد مؤمن', 200_000_000n);
    const company = await found(owner, 'trade', 80_000_000n, 'استيراد');
    const branch = await open(owner, company.id, 'trade', 'riyadh_olaya');
    const { quotes } = await owner.api('supplyQuotes', {
      params: { id: branch.id },
      query: { goodId: 'phone', quantity: 40, insured: 'true' },
    });
    const abroad = quotes.find((item) => item.source === 'international')!;
    const shipment = await owner.api(
      'orderSupply',
      {
        params: { id: branch.id },
        body: {
          goodId: 'phone',
          quantity: 40,
          source: 'international',
          insured: true,
          totalMinor: abroad.totalMinor,
        },
      },
      once(),
    );
    await until(new Date(world.clock.now().getTime() + (abroad.minutes + 360) * 60_000), 2);
    await world.db
      .updateTable('shipments')
      .set({ damaged: 8 })
      .where('id', '=', shipment.id)
      .execute();
    await owner.api('receiveShipment', { params: { id: shipment.id } }, once());
    const paid = await world.db
      .selectFrom('ledger_transactions as t')
      .innerJoin('ledger_postings as e', 'e.transaction_id', 't.id')
      .innerJoin('companies as c', 'c.ledger_account_id', 'e.account_id')
      .select('e.amount_minor')
      .where('t.kind', '=', 'shipment_compensation')
      .where('c.id', '=', company.id)
      .execute();
    expect(paid.map((row) => row.amount_minor)).toEqual([(BigInt(abroad.goodsMinor) * 8n) / 40n]);
  }, 60_000);
});

describe('المزاد العالمي (القسم 22)', () => {
  it('الجمعة: مركبة تنباع لأعلى مزايد وتدخل كراجه، والعقار اللي ما انطلب يرجع للسوق', async () => {
    const [bidder, rival] = [
      await world.player('مزايد', 9_000_000_000n),
      await world.player('منافس', 9_000_000_000n),
    ];
    const worldId = bidder.me.world.id;
    await transact(world.deps, (trx) => openWeekly(trx, world.deps, worldId));
    expect(await transact(world.deps, (trx) => openWeekly(trx, world.deps, worldId))).toBe(0);
    const lots = await world.db
      .selectFrom('auctions')
      .selectAll()
      .where('seller_kind', '=', 'system')
      .where('status', '=', 'open')
      .execute();
    const car = lots.find((lot) => lot.asset_kind === 'vehicle')!;
    const house = lots.find((lot) => lot.asset_kind === 'property')!;
    const bid = (player: TestPlayer, amountMinor: bigint) =>
      player.api(
        'bid',
        { params: { id: car.id }, body: { amountMinor: amountMinor.toString() } },
        once(),
      );
    await bid(rival, car.reserve_minor);
    const top = car.reserve_minor + car.increment_minor * 2n;
    await bid(bidder, top);
    expect(await world.balance(rival)).toBe(9_000_000_000n);
    world.clock.set(new Date(car.ends_at.getTime() + 60_000).toISOString());
    await Promise.all(['w1', 'w2', 'w3'].map((name) => runDueJobs(world.deps, name, 500)));
    await work();
    const garage = await bidder.api('garage', {});
    expect(garage.items.map((item) => item.model)).toEqual([car.good_id]);
    const fee = (top * BigInt(car.fee_bps)) / 10_000n;
    expect(await world.balance(bidder)).toBe(9_000_000_000n - top - fee);
    expect((await rival.api('garage', {})).items).toEqual([]);
    const back = await world.db
      .selectFrom('properties')
      .select(['owner_kind', 'locked_by'])
      .where('id', '=', house.asset_id)
      .executeTakeFirstOrThrow();
    expect(back.owner_kind).toBe('system');
    expect(back.locked_by).not.toBe(`auction:${house.id}`);
  });
});

describe('إيجار الشركة (القسم 19)', () => {
  it('عقد الشركة يتجدد بنفس شروطه لما تخلص مدته، وإيجاره مستمر', async () => {
    const landlord = await world.player('مالك المحل', 900_000_000n);
    const tenant = await world.player('مستأجر', 200_000_000n);
    const { items } = await landlord.api('properties', { query: { cityId: 'riyadh' } });
    const shop = items.find((item) => item.type === 'shop' && item.priceMinor !== null)!;
    await landlord.api(
      'buyProperty',
      { params: { id: shop.id }, body: { priceMinor: shop.priceMinor! } },
      once(),
    );
    const company = await found(tenant, 'trade', 80_000_000n, 'مستأجرة');
    const now = world.clock.now();
    const leaseId = randomUUID();
    await world.db
      .updateTable('properties')
      .set({ use: 'lease', rent_ask_minor: 100_000n })
      .where('id', '=', shop.id)
      .execute();
    await world.db
      .insertInto('leases')
      .values({
        id: leaseId,
        world_id: tenant.me.world.id,
        property_id: shop.id,
        landlord_kind: 'character',
        landlord_id: landlord.characterId,
        tenant_kind: 'company',
        tenant_id: company.id,
        tenant_name: 'مستأجرة',
        rent_minor: 100_000n,
        currency: 'SAR',
        starts_at: now,
        ends_at: new Date(now.getTime() + 3_600_000),
        paid_through: now,
        created_at: now,
      })
      .execute();
    await pass(2, 1);
    const lease = await world.db
      .selectFrom('leases')
      .selectAll()
      .where('id', '=', leaseId)
      .executeTakeFirstOrThrow();
    expect(lease.status).toBe('active');
    expect(lease.ends_at.getTime()).toBeGreaterThan(world.clock.now().getTime() + 86_400_000);
  });
});

describe('الطيارة الخاصة (القسم 15)', () => {
  it('تسافر بطيارتك: تدفع تشغيلها بس، وتوصل معك', async () => {
    const pilot = await world.player('صاحب طيارة', 900_000_000n);
    const id = await transact(world.deps, (trx) =>
      makeVehicle(trx, world.deps, {
        worldId: pilot.me.world.id,
        model: vehicleModel('nasr_light')!,
        colour: '#FFFFFF',
        cityId: 'riyadh',
        owner: { kind: 'character', id: pilot.characterId },
        priceMinor: 0n,
        via: 'bought',
      }),
    );
    const { jets } = await pilot.api('travelOptions', { params: { id: 'jeddah' } });
    const [own, hired] = [
      jets.find((item) => item.vehicleId === id)!,
      jets.find((item) => item.vehicleId === null)!,
    ];
    expect(BigInt(own.priceMinor)).toBeLessThan(BigInt(hired.priceMinor));
    const before = await world.balance(pilot);
    const trip = await pilot.api(
      'bookTrip',
      { body: { kind: 'jet', to: 'jeddah', vehicleId: id, priceMinor: own.priceMinor } },
      once(),
    );
    expect(await world.balance(pilot)).toBe(before - BigInt(own.priceMinor));
    await until(new Date(new Date(trip.arrivesAt).getTime() + 60_000), 0.5);
    const jet = await pilot.api('vehicle', { params: { id } });
    expect([jet.use, jet.city.id]).toEqual(['idle', 'jeddah']);
    expect(jet.mileageKm).toBeGreaterThan(0);
  });
});

describe('إقفال شركة عندها مركبات (القسم 16)', () => {
  it('تنباع مركباتها ويوصل ثمنها للمالك', async () => {
    const owner = await world.player('ناقل', 200_000_000n);
    const company = await found(owner, 'transport', 80_000_000n, 'نقليات');
    const id = await transact(world.deps, (trx) =>
      makeVehicle(trx, world.deps, {
        worldId: owner.me.world.id,
        model: vehicleModel('naqel')!,
        colour: '#FFFFFF',
        cityId: 'riyadh',
        owner: { kind: 'company', id: company.id },
        priceMinor: 0n,
        via: 'bought',
      }),
    );
    const before = await world.balance(owner);
    const left = await cashOf(owner, company.id);
    await owner.api('propose', { params: { id: company.id }, body: { kind: 'close' } }, once());
    const sale = await world.db
      .selectFrom('ledger_postings as e')
      .innerJoin('ledger_transactions as t', 't.id', 'e.transaction_id')
      .select('e.amount_minor')
      .where('t.dedupe_key', '=', `vehicle-end:${id}:${company.id}`)
      .where('e.amount_minor', '>', 0n)
      .executeTakeFirstOrThrow();
    expect(sale.amount_minor).toBeGreaterThan(0n);
    expect(await world.balance(owner)).toBe(before + left + sale.amount_minor);
    const row = await world.db
      .selectFrom('vehicles')
      .select('owner_kind')
      .where('id', '=', id)
      .executeTakeFirst();
    expect(row?.owner_kind).not.toBe('company');
  });
});

describe('فروع البنك (القسم 12)', () => {
  it('فرع جديد بسعره من مال البنك مرة وحدة، ومدير يشغّله بدون ما يلمس ماله', async () => {
    const founder = await world.player('مؤسس بنك', 90_000_000_000n);
    await transact(world.deps, async (trx) => {
      for (const kind of [...Array(30).fill('instalment_paid'), ...Array(3).fill('loan_closed')]) {
        await recordCredit(
          trx,
          world.deps,
          founder.me.world.id,
          { kind: 'character', id: founder.characterId },
          { kind, subject: 'سابقة', sourceKey: randomUUID() },
        );
      }
    });
    world.clock.advance({ hours: 24 * 40 });
    await work();
    const bank = await founder.api(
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
    const params = { id: bank.id };
    const desk = await founder.api('bankDesk', { params });
    const [offer] = desk.branchOffers;
    const body = { city: offer!.city, priceMinor: offer!.priceMinor };
    // رأس المال كله محجوز نظاماً: الفرع يحتاج مال فوق الحد.
    await founder.api(
      'moveBankCapital',
      { params, body: { direction: 'in', amountMinor: '20000000000' } },
      once(),
    );
    const rich = await founder.api('bankDesk', { params });
    const key = once();
    const [after] = await Promise.all([
      founder.api('openBankBranch', { params, body }, key),
      founder.api('openBankBranch', { params, body }, key),
    ]);
    expect(after.branches.map((item) => item.city)).toContain(offer!.city);
    expect(after.branches).toHaveLength(desk.branches.length + 1);
    expect(BigInt(after.ownMinor)).toBe(BigInt(rich.ownMinor) - BigInt(offer!.priceMinor));
    await expect(founder.api('openBankBranch', { params, body }, once())).rejects.toMatchObject({
      code: 'LIMIT_REACHED',
    });

    // المدير يشوف البنك ويشغله، وما يحرك ماله ولا يعين غيره. وبعد إعفائه ما يشوفه.
    const manager = await world.player('مدير البنك');
    const seen = () => manager.api('bankDesk', { params });
    await expect(seen()).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const { publicNo } = manager;
    await founder.api('addBankManager', { params, body: { publicNo } });
    expect((await seen()).owner).toBe(false);
    await expect(
      manager.api(
        'moveBankCapital',
        { params, body: { direction: 'out', amountMinor: '100' } },
        once(),
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      manager.api('addBankManager', { params, body: { publicNo: founder.publicNo } }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await founder.api('removeBankManager', { params, body: { publicNo } });
    await expect(seen()).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

/** قيود البيع التلقائي على خزينة الشركة. */
const autoSales = async (companyId: string) => {
  const { count } = await world.db
    .selectFrom('ledger_transactions as t')
    .innerJoin('ledger_postings as e', 'e.transaction_id', 't.id')
    .innerJoin('companies as c', 'c.ledger_account_id', 'e.account_id')
    .select((eb) => eb.fn.countAll<bigint>().as('count'))
    .where('c.id', '=', companyId)
    .where('t.dedupe_key', 'like', '%auto:%')
    .executeTakeFirstOrThrow();
  return Number(count);
};
