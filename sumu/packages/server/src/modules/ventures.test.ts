import { randomUUID } from 'node:crypto';
import {
  BUILD_STAGES,
  buildHours,
  BUILD_ANCHORS,
  CONSTRUCTION_POLICY,
  contractorOf,
  costMinor,
  DISTRICTS,
  stageDelay,
  vehicleModel,
} from '@sumu/economy';
import { describe, expect, it } from 'vitest';
import { transact } from '../db/tx.ts';
import { once, useBusiness } from '../testing/business.ts';
import { PASSWORD, rejection, type TestPlayer, useWorld } from '../testing/index.ts';
import { wealthOf } from './finance.ts';
import { makeVehicle } from './vehicles.ts';

const world = useWorld();
const { work, pass, found, setCash } = useBusiness(world);

const cashOf = async (companyId: string): Promise<bigint> => {
  const row = await world.db
    .selectFrom('companies as c')
    .innerJoin('ledger_accounts as l', 'l.id', 'c.ledger_account_id')
    .select('l.balance_minor')
    .where('c.id', '=', companyId)
    .executeTakeFirstOrThrow();
  return row.balance_minor;
};
const escrowOf = async (worldId: string, currency = 'SAR'): Promise<bigint> => {
  const row = await world.db
    .selectFrom('ledger_accounts')
    .select('balance_minor')
    .where('world_id', '=', worldId)
    .where('kind', '=', 'escrow')
    .where('currency', '=', currency as 'SAR')
    .executeTakeFirst();
  return row?.balance_minor ?? 0n;
};

let letters = 0;
/** رمز خط جديد لكل اختبار. */
const nextCode = () => {
  letters += 1;
  return `Q${String.fromCharCode(64 + letters)}`;
};

/** شركة نقل فيها خط طيران وطيارة إقليمية مستأجرة. */
async function airlineWith(name: string, cash = 600_000_000n) {
  const owner = await world.player(name, 800_000_000n);
  const company = await found(owner, 'transport', cash, 'نقل');
  const { founding } = await owner.api('airlines', {});
  const option = founding.companies.find((item) => item.id === company.id)!;
  const line = await owner.api(
    'foundAirline',
    {
      body: {
        companyId: company.id,
        name: `خط ${name} ${letters + 1}`,
        code: nextCode(),
        colour: '#0B7A5E',
        feeMinor: option.feeMinor,
      },
    },
    once(),
  );
  const model = line.desk!.models.find((item) => item.model === 'ufuq_70')!;
  const leased = await owner.api(
    'addPlane',
    {
      params: { airlineId: line.id },
      body: {
        model: model.model,
        layout: 'mixed',
        priceMinor: (BigInt(model.leaseMinor) + BigInt(model.depositMinor)).toString(),
      },
    },
    once(),
  );
  return { owner, company, line: leased, plane: leased.desk!.planes[0]!, model, option };
}

async function openTo(
  { owner, line, plane }: Awaited<ReturnType<typeof airlineWith>>,
  to = 'jeddah',
  percent = 100n,
) {
  const plan = await owner.api('previewRoute', {
    params: { airlineId: line.id },
    body: { planeId: plane.id, from: 'riyadh', to },
  });
  const at = (cabin: 'economy' | 'business' | 'first') =>
    ((BigInt(plan.referenceFares[cabin]) * percent) / 100n).toString();
  const opened = await owner.api(
    'openRoute',
    {
      params: { airlineId: line.id },
      body: {
        planeId: plane.id,
        from: 'riyadh',
        to,
        everyMinutes: 120,
        fares: { economy: at('economy'), business: at('business'), first: at('first') },
      },
    },
    once(),
  );
  return { plan, route: opened.desk!.routes.find((item) => item.planeId === plane.id)! };
}

async function ticket(player: TestPlayer, code: string, to = 'jeddah', index = 0) {
  const { flights } = await player.api('travelOptions', { params: { id: to } });
  const flight = flights.filter((item) => item.flightNo.startsWith(code))[index]!;
  const cabin = flight.cabins.find((item) => item.id === 'economy')!;
  return {
    flight,
    cabin,
    book: () =>
      player.api(
        'bookTrip',
        {
          body: {
            kind: 'flight',
            key: flight.key,
            cabin: 'economy',
            priceMinor: cabin.priceMinor,
          },
        },
        once(),
      ),
  };
}

describe('شركات طيران اللاعبين (القسم 23)', () => {
  it('التأسيس من شركة نقل أو سياحة برسوم معلنة، والرمز ما يتكرر', async () => {
    const { owner, company, line, option, model } = await airlineWith('هيثم');
    expect(option.feeMinor).toBe('25000000');
    const deposit = BigInt(model.depositMinor) + BigInt(model.leaseMinor);
    // رخصة النقل نفسها 5,000 ريال من التأسيس.
    expect(await cashOf(company.id)).toBe(600_000_000n - 500_000n - 25_000_000n - deposit);
    const list = await owner.api('airlines', {});
    expect(list.mine).toContain(line.id);
    expect(list.founding.companies.map((item) => item.id)).not.toContain(company.id);
    // غير المدير يشوف الشبكة العامة فقط.
    const stranger = await world.player('زائر', 800_000_000n);
    expect((await stranger.api('airline', { params: { id: line.id } })).desk).toBeNull();
    const tries = [
      { sector: 'food', code: 'ZZ', expected: 'NOT_SUITABLE' },
      { sector: 'transport', code: line.code, expected: 'NAME_TAKEN' },
      { sector: 'transport', code: 'SM', expected: 'NAME_TAKEN' },
    ] as const;
    for (const { sector, code, expected } of tries) {
      const other = await found(stranger, sector, 100_000_000n, 'تجربة');
      const body = {
        companyId: other.id,
        name: `خط تجربة ${randomUUID().slice(0, 4)}`,
        code,
        colour: '#0B7A5E',
        feeMinor: '25000000',
      };
      expect((await rejection(stranger.api('foundAirline', { body }, once()))).code).toBe(expected);
    }
    // صلاحيات: غريب ما يحرك أسطول غيره.
    expect(
      (
        await rejection(
          stranger.api(
            'returnPlane',
            { params: { airlineId: line.id, planeId: line.desk!.planes[0]!.id } },
            once(),
          ),
        )
      ).code,
    ).toBe('NOT_FOUND');
  });

  it('المسار: مدى الطيارة وحدود السعر والدورة، وطيارة وحدة لمسار واحد', async () => {
    const base = await airlineWith('بندر');
    const { owner, line, plane } = base;
    const params = { airlineId: line.id };
    expect(
      (
        await rejection(
          owner.api('previewRoute', {
            params,
            body: { planeId: plane.id, from: 'riyadh', to: 'london' },
          }),
        )
      ).code,
    ).toBe('OUT_OF_RANGE');
    const { plan, route } = await openTo(base);
    expect(plan.everyMinutes).toBeGreaterThanOrEqual(plan.shortestMinutes);
    expect(route.status).toBe('active');
    expect(route.next.length).toBeGreaterThan(0);
    const body = {
      planeId: plane.id,
      from: 'riyadh',
      to: 'dammam',
      everyMinutes: 120,
      fares: plan.referenceFares,
    };
    expect((await rejection(owner.api('openRoute', { params, body }, once()))).code).toBe(
      'ASSET_BUSY',
    );
    const dear = {
      ...plan.referenceFares,
      economy: (BigInt(plan.maxFares.economy) + 1n).toString(),
    };
    const refused = await rejection(
      owner.api(
        'editRoute',
        { params: { ...params, routeId: route.id }, body: { fares: dear } },
        once(),
      ),
    );
    expect(refused.code).toBe('FARE_OUT_OF_RANGE');
    expect(refused.details).toMatchObject({ cabin: 'economy', highMinor: plan.maxFares.economy });
    // الطيارة ما ترجع ومسارها مفتوح.
    expect(
      (
        await rejection(
          owner.api('returnPlane', { params: { ...params, planeId: plane.id } }, once()),
        )
      ).code,
    ).toBe('ASSET_BUSY');
  });

  it('تذكرة لاعب بالضمان حتى الإقلاع، والإقلاع يتحاسب مرة وحدة مع عاملين', async () => {
    const base = await airlineWith('مازن');
    const { owner, company, line } = base;
    const { route } = await openTo(base);
    const player = await world.player('مسافر', 1_000_000n);
    const { flight, cabin, book } = await ticket(player, line.code);
    expect(flight.carrier).toBe(line.name);
    expect(cabin.priceMinor).toBe(route.fares.economy);
    const worldId = player.me.world.id;
    const escrow = await escrowOf(worldId);
    const cash = await cashOf(company.id);
    const trip = await book();
    expect(await escrowOf(worldId)).toBe(escrow + BigInt(cabin.priceMinor));
    expect(await cashOf(company.id)).toBe(cash);

    world.clock.set(new Date(new Date(trip.departsAt).getTime() + 11 * 60_000).toISOString());
    await Promise.all([work('w1'), work('w2')]);
    await work();
    expect(await escrowOf(worldId)).toBe(escrow);
    const [day] = await world.db
      .selectFrom('airline_days')
      .selectAll()
      .where('route_id', '=', route.id)
      .execute();
    expect(day).toMatchObject({ players: 1 });
    const due = day!.revenue_minor - day!.fuel_minor - day!.crew_minor - day!.airport_minor;
    // إيجار اليوم الثاني ما جاء موعده.
    expect(await cashOf(company.id)).toBe(cash + due);
    const seen = (await owner.api('airline', { params: { id: line.id } })).desk!.routes[0]!;
    expect(seen.today.flights).toBe(day!.flights);
    expect(seen.today.revenueMinor).toBe(day!.revenue_minor.toString());
    expect((await player.api('trip', { params: { id: trip.id } })).status).toBe('arrived');
  });

  it('إيقاف المسار يرجّع التذكرة كاملة ومعها الرحلة المتصلة بعدها، ومن أي عملة', async () => {
    const base = await airlineWith('طلال');
    const { owner, line } = base;
    const { route } = await openTo(base);
    const player = await world.player('راكب', 3_000_000n);
    const pounds = await player.api(
      'openAccount',
      { body: { currency: 'GBP', name: 'جنيه' } },
      once(),
    );
    const quote = await player.api('quoteFx', {
      body: { fromAccountId: player.accountId, toAccountId: pounds.id, amountMinor: '1000000' },
    });
    await player.api('confirmFx', { params: { id: quote.id } }, once());
    const worldId = player.me.world.id;
    const [escrow, escrowGbp] = [await escrowOf(worldId), await escrowOf(worldId, 'GBP')];
    const own = await world.balance(player);
    const first = await (await ticket(player, line.code)).book();
    // العودة بخط النظام.
    const { flights } = await player.api('travelOptions', { params: { id: 'riyadh' } });
    const home = flights.find((item) => !item.flightNo.startsWith(line.code))!;
    const second = await player.api(
      'bookTrip',
      {
        body: {
          kind: 'flight',
          key: home.key,
          cabin: 'economy',
          priceMinor: home.cabins.find((item) => item.id === 'economy')!.priceMinor,
        },
      },
      once(),
    );
    await owner.api(
      'editRoute',
      { params: { airlineId: line.id, routeId: route.id }, body: { status: 'paused' } },
      once(),
    );
    for (const id of [first.id, second.id]) {
      expect((await player.api('trip', { params: { id } })).status).toBe('cancelled');
    }
    expect(await world.balance(player)).toBe(own);
    expect(await escrowOf(worldId)).toBe(escrow);
    expect(await escrowOf(worldId, 'GBP')).toBe(escrowGbp);
    const { items } = await player.api('notifications', { query: {} });
    expect(items.filter((item) => item.kind === 'flight_cancelled')).toHaveLength(1);
    // رحلاته ما تنعرض وهو موقوف، وترجع بعد التشغيل.
    const shown = async () =>
      (await player.api('travelOptions', { params: { id: 'jeddah' } })).flights.some((item) =>
        item.flightNo.startsWith(line.code),
      );
    expect(await shown()).toBe(false);
    await owner.api(
      'editRoute',
      { params: { airlineId: line.id, routeId: route.id }, body: { status: 'active' } },
      once(),
    );
    expect(await shown()).toBe(true);
  });

  it('خزينة ما تغطي الرحلة: ما تقلع، والمسار يتوقف بسبب واضح، والراكب يرجع له كل شي', async () => {
    const base = await airlineWith('جاسر');
    const { owner, company, line } = base;
    // أرخص سعر مسموح: دخل السوق أقل من تكلفة الرحلة.
    const { route } = await openTo(base, 'jeddah', 40n);
    const player = await world.player('عالق', 1_000_000n);
    const before = await world.balance(player);
    const trip = await (await ticket(player, line.code)).book();
    await setCash(company.id, 0n);
    world.clock.set(new Date(new Date(trip.departsAt).getTime() + 11 * 60_000).toISOString());
    await work();
    expect(await world.balance(player)).toBe(before);
    expect((await player.api('home', {})).city.id).toBe('riyadh');
    const seen = (await owner.api('airline', { params: { id: line.id } })).desk!.routes.find(
      (item) => item.id === route.id,
    )!;
    expect(seen.status).toBe('paused');
    expect(seen.reason).toContain('الخزينة');
    expect(await cashOf(company.id)).toBe(0n);
    const { items } = await owner.api('notifications', { query: {} });
    expect(items.some((item) => item.kind === 'company_trouble')).toBe(true);
  });

  it('إيجار اليوم ينخصم مرة، والعجز يرجّع الطيارة من التأمين ويقفل المسار', async () => {
    const base = await airlineWith('عمار');
    const { owner, company, line, model } = base;
    const lease = BigInt(model.leaseMinor);
    const cash = await cashOf(company.id);
    // التأمين فلوس الشركة وترجع لها، فما ينقص من قيمتها.
    const { assets } = await owner.api('company', { params: { id: company.id } });
    expect(assets.vehiclesMinor).toBe(model.depositMinor);
    world.clock.advance({ hours: 24, minutes: 1 });
    await Promise.all([work('w1'), work('w2')]);
    expect(await cashOf(company.id)).toBe(cash - lease);
    await openTo(base, 'dammam', 200n);
    await setCash(company.id, lease - 1n);
    await world.db
      .updateTable('airline_planes')
      .set({ next_lease_at: world.clock.now() })
      .where('airline_id', '=', line.id)
      .execute();
    world.clock.advance({ minutes: 6 });
    await work();
    // التأمين يرجع ناقص إيجار اليوم اللي ما اندفع.
    expect(await cashOf(company.id)).toBe(lease - 1n + BigInt(model.depositMinor) - lease);
    const { desk } = await owner.api('airline', { params: { id: line.id } });
    expect(desk!.planes).toHaveLength(0);
    expect(desk!.routes).toHaveLength(0);
  });

  it('طيارة مملوكة تدخل الأسطول وتنقفل، وتتهالك مع التشغيل، وترجع للكراج', async () => {
    const base = await airlineWith('ياسر');
    const { owner, company, line } = base;
    const worldId = owner.me.world.id;
    const before = await owner.api('company', { params: { id: company.id } });
    const vehicleId = await transact(world.deps, (trx) =>
      makeVehicle(trx, world.deps, {
        worldId,
        model: vehicleModel('ufuq_70')!,
        owner: { kind: 'company', id: company.id },
        cityId: 'riyadh',
        priceMinor: 9_600_000_000n,
        colour: '#FFFFFF',
        via: 'bought',
      }),
    );
    const { desk } = await owner.api('airline', { params: { id: line.id } });
    expect(desk!.free.map((item) => item.vehicleId)).toEqual([vehicleId]);
    const owned = await owner.api('company', { params: { id: company.id } });
    const value = BigInt(owned.assets.vehiclesMinor) - BigInt(before.assets.vehiclesMinor);
    expect(value).toBeGreaterThan(8_000_000_000n);
    expect(BigInt(owned.equityMinor) - BigInt(before.equityMinor)).toBe(value);
    const params = { airlineId: line.id };
    const joined = await owner.api(
      'addPlane',
      { params, body: { vehicleId, layout: 'economy' } },
      once(),
    );
    const plane = joined.desk!.planes.find((item) => !item.leased)!;
    expect(
      (
        await rejection(
          owner.api(
            'sellVehicle',
            { params: { id: vehicleId }, body: { priceMinor: '1' } },
            once(),
          ),
        )
      ).code,
    ).toBe('ASSET_BUSY');
    await openTo({ ...base, plane });
    await pass(6, 0.5);
    const flown = (await owner.api('airline', { params: { id: line.id } })).desk!;
    const after = flown.planes.find((item) => item.id === plane.id)!;
    expect(after.conditionPpm).toBeLessThan(plane.conditionPpm);
    const service = BigInt(after.serviceMinor);
    if (service > 0n) {
      const cash = await cashOf(company.id);
      await owner.api(
        'servicePlane',
        { params: { ...params, planeId: plane.id }, body: { priceMinor: after.serviceMinor } },
        once(),
      );
      expect(await cashOf(company.id)).toBe(cash - service);
    }
    const routeId = flown.routes.find((item) => item.planeId === plane.id)!.id;
    await owner.api('closeRoute', { params: { ...params, routeId } }, once());
    const left = await owner.api(
      'returnPlane',
      { params: { ...params, planeId: plane.id } },
      once(),
    );
    expect(left.desk!.free.map((item) => item.vehicleId)).toEqual([vehicleId]);
  });

  it('إقفال الشركة يوقف الخط ويرجّع الركاب والتأمين قبل توزيع الباقي', async () => {
    const base = await airlineWith('نايف');
    const { owner, company, line, model } = base;
    await openTo(base);
    const player = await world.player('آخر راكب', 1_000_000n);
    const before = await world.balance(player);
    await (await ticket(player, line.code)).book();
    const cash = await cashOf(company.id);
    const own = await world.balance(owner);
    await owner.api('propose', { params: { id: company.id }, body: { kind: 'close' } }, once());
    await work();
    expect(await world.balance(player)).toBe(before);
    const row = await world.db
      .selectFrom('companies')
      .select('status')
      .where('id', '=', company.id)
      .executeTakeFirstOrThrow();
    expect(row.status).toBe('closed');
    expect(await world.balance(owner)).toBe(own + cash + BigInt(model.depositMinor));
    expect((await owner.api('airlines', {})).items.map((item) => item.id)).not.toContain(line.id);
  });
});

/** أرض سكنية للاعب في الرياض بمساحة محددة. */
const HOMES = DISTRICTS.filter((item) => item.cityId === 'riyadh' && item.industrial !== true).map(
  (item) => item.id,
);
async function landFor(player: TestPlayer, area: number) {
  const row = await world.db
    .selectFrom('properties')
    .select('id')
    .where('world_id', '=', player.me.world.id)
    .where('type', '=', 'land')
    .where('owner_kind', '=', 'system')
    // المعروض في مزاد مقفول على سوقه.
    .where('locked_by', 'is', null)
    .where('city_id', '=', 'riyadh')
    .where('district_id', 'in', HOMES)
    .limit(1)
    .executeTakeFirstOrThrow();
  await world.db.updateTable('properties').set({ area }).where('id', '=', row.id).execute();
  const { priceMinor } = await player.api('property', { params: { id: row.id } });
  await player.api(
    'buyProperty',
    { params: { id: row.id }, body: { priceMinor: priceMinor! } },
    once(),
  );
  return row.id;
}

/** من التصريح إلى عقد جاهز للتوقيع. */
async function contractFor(player: TestPlayer, landId: string, kind: 'shop' | 'villa' = 'shop') {
  const options = await player.api('buildOptions', { params: { id: landId } });
  const option = options.items.find((item) => item.kind === kind)!;
  let project = await player.api(
    'startProject',
    { params: { id: landId }, body: { kind, permitMinor: option.permitMinor } },
    once(),
  );
  const params = { id: project.id };
  world.clock.advance({ minutes: option.permitMinutes + 1 });
  await work();
  project = await player.api('project', { params });
  expect(project.status).toBe('plan');
  const plan = project.plans.find((item) => item.id === 'standard')!;
  project = await player.api(
    'chooseBuildPlan',
    { params, body: { plan: 'standard', feeMinor: plan.feeMinor } },
    once(),
  );
  return { option, plan, project, params };
}

describe('مشاريع البناء (القسم 22)', () => {
  it('من الأرض للتسليم: تصريح ومخطط وعروض وعقد ومراحل موثقة، والأرض تصير المبنى', async () => {
    const player = await world.player('سلمان', 900_000_000n);
    const landId = await landFor(player, 400);
    const { option, project, params } = await contractFor(player, landId);
    expect(option.hours).toBe(buildHours('shop', CONSTRUCTION_POLICY, BUILD_ANCHORS));
    expect(project.offers).toHaveLength(3);
    // الأرض مقفلة عن البيع والعرض من لحظة التصريح.
    const locked = await rejection(
      player.api('sellProperty', { params: { id: landId }, body: { priceMinor: '1' } }, once()),
    );
    expect(locked.code).toBe('ASSET_BUSY');

    const offer = project.offers.at(-1)!;
    const choose = (supply: 'local' | 'import') =>
      player.api(
        'chooseContractor',
        { params, body: { contractorId: offer.contractorId, supply } },
        once(),
      );
    const first = await choose('import');
    const second = await choose('local');
    expect(second.contract!.version).toBe(first.contract!.version + 1);
    // توقيع نسخة قديمة مرفوض: كل تغيير يحتاج موافقة جديدة.
    expect(
      (
        await rejection(
          player.api(
            'signBuild',
            { params, body: { version: first.contract!.version, autoPay: true } },
            once(),
          ),
        )
      ).code,
    ).toBe('CONTRACT_CHANGED');
    const before = await world.balance(player);
    await player.api(
      'signBuild',
      { params, body: { version: second.contract!.version, autoPay: true } },
      once(),
    );
    await pass(offer.hours * 2.2, 0.5);
    const done = await player.api('project', { params });
    expect(done.status).toBe('done');
    expect(done.stages.map((stage) => stage.status)).toEqual(BUILD_STAGES.map(() => 'paid'));
    expect(done.stages.every((stage) => stage.report !== null)).toBe(true);
    expect(before - (await world.balance(player))).toBe(BigInt(second.contract!.priceMinor));
    const property = await player.api('property', { params: { id: landId } });
    expect(property).toMatchObject({ type: 'shop', area: done.result!.area, development: 1 });
    // التسليم بموعد المراحل نفسه ولو تأخرت الجولة.
    const last = await world.db
      .selectFrom('construction_stages')
      .select(['ends_at', 'paid_at'])
      .where('project_id', '=', project.id)
      .where('stage', '=', 4)
      .executeTakeFirstOrThrow();
    expect(last.paid_at).toEqual(last.ends_at);
    const { items } = await player.api('notifications', { query: {} });
    expect(items.filter((item) => item.kind === 'construction_done')).toHaveLength(1);
    // المبنى جاهز للاستعمال: ينعرض للإيجار.
    await player.api(
      'rentProperty',
      { params: { id: landId }, body: { rentMinor: property.fairRentMinor } },
      once(),
    );
  });

  it('رصيد ما يكفي: المشروع ينتظر الدفعة ويكمل بعدها، والدفعة ما تتكرر', async () => {
    const player = await world.player('ثامر', 900_000_000n);
    const landId = await landFor(player, 380);
    const { project, params } = await contractFor(player, landId);
    const offer = project.offers[1]!;
    const ready = await player.api(
      'chooseContractor',
      { params, body: { contractorId: offer.contractorId, supply: 'local' } },
      once(),
    );
    await player.api(
      'signBuild',
      { params, body: { version: ready.contract!.version, autoPay: false } },
      once(),
    );
    await pass(offer.hours, 0.5);
    const waiting = await player.api('project', { params });
    expect(waiting.status).toBe('payment');
    expect(waiting.stage).toBe(0);
    const stage = waiting.stages[0]!;
    const due = (BigInt(stage.amountMinor) - BigInt(stage.deductionMinor)).toString();
    const key = once();
    const before = await world.balance(player);
    const body = { stage: 0, amountMinor: due };
    await Promise.all([
      player.api('payBuildStage', { params, body }, key),
      player.api('payBuildStage', { params, body }, key),
    ]);
    expect(before - (await world.balance(player))).toBe(BigInt(due));
    const going = await player.api('project', { params });
    expect(going).toMatchObject({ status: 'building', stage: 1 });
    expect((await rejection(player.api('payBuildStage', { params, body }, once()))).code).toBe(
      'STAGE_PASSED',
    );
    // المدفوع يظهر من ضمن الثروة ما دام المشروع قائم.
    const { wealth } = await player.api('finance', { query: { range: 'day' } });
    expect(BigInt(wealth.netMinor)).toBeGreaterThan(await world.balance(player));
    await player.api('setBuildAutoPay', { params, body: { autoPay: true } }, once());
    await pass(offer.hours * 2, 0.5);
    expect((await player.api('project', { params })).status).toBe('done');
  });

  it('الاعتراض: تأخير المقاول ينخصم، وتأخير الشحنة المستوردة على المالك، وكل جواب مسبب', async () => {
    const player = await world.player('وليد', 2_000_000_000n);
    const seen = { accepted: 0, refused: 0 };
    for (let round = 0; round < 12 && (seen.accepted === 0 || seen.refused === 0); round += 1) {
      const landId = await landFor(player, 400);
      const { project, params } = await contractFor(player, landId);
      const offer = project.offers[0]!;
      // المشروع اللي مواده تتأخر معروف من بذرته، فنختار اللي يغطي الحالتين بسرعة.
      const supply = seen.refused === 0 ? 'import' : 'local';
      const delays = BUILD_STAGES.map((_, stage) =>
        stageDelay({
          seed: project.id,
          stage,
          minutes: 60,
          contractor: contractorOf(offer.contractorId)!,
          supply,
        }),
      );
      const target = delays.findIndex((delay) =>
        seen.refused === 0 ? delay?.fault === 'owner' : delay?.fault === 'contractor',
      );
      const ready = await player.api(
        'chooseContractor',
        { params, body: { contractorId: offer.contractorId, supply } },
        once(),
      );
      if (target < 0) {
        await player.api('cancelProject', { params, query: { amountMinor: '0' } }, once());
        continue;
      }
      await player.api(
        'signBuild',
        { params, body: { version: ready.contract!.version, autoPay: true } },
        once(),
      );
      await pass(offer.hours * 2.5, 0.5);
      const row = await world.db
        .selectFrom('construction_stages')
        .selectAll()
        .where('project_id', '=', project.id)
        .where('stage', '=', target)
        .executeTakeFirstOrThrow();
      expect(row.delay_reason).not.toBeNull();
      expect(row.ends_at!.getTime() - row.planned_at!.getTime()).toBe(row.delay_minutes * 60_000);
      // بعد التسليم ما فيه اعتراض: نرجّع المشروع لمرحلة شغالة ونعترض على دفعة مدفوعة.
      const state = await player.api('project', { params });
      expect(state.status).toBe('done');
      expect(
        (
          await rejection(
            player.api(
              'objectDelay',
              { params, body: { stage: target, note: 'التأخير ما هو علي' } },
              once(),
            ),
          )
        ).code,
      ).toBe('STAGE_PASSED');
      await world.db
        .updateTable('construction_projects')
        .set({ status: 'payment' })
        .where('id', '=', project.id)
        .execute();
      const before = await world.balance(player);
      const answered = await player.api(
        'objectDelay',
        { params, body: { stage: target, note: 'التأخير ما هو علي' } },
        once(),
      );
      const { delay, deductionMinor } = answered.stages[target]!;
      expect(delay!.answer!.text.length).toBeGreaterThan(20);
      expect(delay!.canObject).toBe(false);
      expect((await world.balance(player)) - before).toBe(BigInt(deductionMinor));
      if (delay!.answer!.accepted) {
        expect(BigInt(deductionMinor)).toBeGreaterThan(0n);
        seen.accepted += 1;
      } else {
        expect(deductionMinor).toBe('0');
        seen.refused += 1;
      }
      await world.db
        .updateTable('construction_projects')
        .set({ status: 'done' })
        .where('id', '=', project.id)
        .execute();
    }
    expect(seen.accepted).toBeGreaterThan(0);
    expect(seen.refused).toBeGreaterThan(0);
  });

  it('مقاول تأخر وما اعترض المالك وقتها: المحكمة ترجع حقه بعد التسليم مرة وحدة', async () => {
    const player = await world.player('ثامر', 900_000_000n);
    const { project, params } = await contractFor(player, await landFor(player, 400));
    const offer = project.offers[0]!;
    const ready = await player.api(
      'chooseContractor',
      { params, body: { contractorId: offer.contractorId, supply: 'local' } },
      once(),
    );
    await player.api(
      'signBuild',
      { params, body: { version: ready.contract!.version, autoPay: true } },
      once(),
    );
    await pass(offer.hours * 2.5, 0.5);
    expect((await player.api('project', { params })).status).toBe('done');
    // نثبت تأخير على المقاول في أول مرحلة ونمسح أي تأخير غيره، عشان الحكم يكون معروف.
    await world.db
      .updateTable('construction_stages')
      .set({ delay_fault: null, delay_reason: null, delay_minutes: 0 })
      .where('project_id', '=', project.id)
      .execute();
    await world.db
      .updateTable('construction_stages')
      .set({ delay_fault: 'contractor', delay_reason: 'عمال ناقصين', delay_minutes: 240 })
      .where('project_id', '=', project.id)
      .where('stage', '=', 1)
      .execute();
    const file = () =>
      player.api(
        'fileCase',
        {
          body: {
            claim: 'building_delay',
            subjectId: project.id,
            statement: 'المقاول تأخر علي وأبي حقي',
          },
        },
        once(),
      );
    const opened = await file();
    const before = await world.balance(player);
    let view = opened;
    for (let step = 0; step < 4 && view.verdicts.length === 0; step += 1) {
      world.clock.set(new Date(new Date(view.nextAt!).getTime() + 1_000).toISOString());
      await Promise.all(['w1', 'w2'].map((name) => work(name)));
      view = await player.api('courtCase', { params: { id: opened.id } });
    }
    // الحكم الكامل على المقاول يتنفذ مع صدوره.
    expect([view.status, view.paidMinor]).toEqual(['closed', view.awardMinor]);
    const award = BigInt(view.awardMinor!);
    expect(award).toBeGreaterThan(0n);
    expect(await world.balance(player)).toBe(before + award);
    // نفس التأخير ما ينرفع مرة ثانية.
    expect((await rejection(file())).code).toBe('NOT_FOUND');
  });

  it('الإنهاء بعد التوقيع يدفع المنجز وتعويض معلن، والأرض تنفك', async () => {
    const player = await world.player('مشعل', 900_000_000n);
    const landId = await landFor(player, 500);
    const { project, params } = await contractFor(player, landId, 'villa');
    const offer = project.offers[2]!;
    const ready = await player.api(
      'chooseContractor',
      { params, body: { contractorId: offer.contractorId, supply: 'local' } },
      once(),
    );
    await player.api(
      'signBuild',
      { params, body: { version: ready.contract!.version, autoPay: true } },
      once(),
    );
    world.clock.advance({ minutes: 40 });
    const { cancelMinor } = await player.api('project', { params });
    expect(BigInt(cancelMinor!)).toBeGreaterThan(0n);
    expect(BigInt(cancelMinor!)).toBeLessThan(BigInt(ready.contract!.priceMinor) / 4n);
    const before = await world.balance(player);
    const ended = await player.api(
      'cancelProject',
      { params, query: { amountMinor: cancelMinor! } },
      once(),
    );
    expect(ended.status).toBe('cancelled');
    expect(before - (await world.balance(player))).toBe(BigInt(cancelMinor!));
    const land = await player.api('property', { params: { id: landId } });
    expect(land).toMatchObject({ type: 'land', use: 'idle' });
  });

  it('شركة تبني على أرضها بصلاحية المال، وإقفالها أو حذف الحساب يوقف المشروع', async () => {
    const owner = await world.player('فواز', 2_000_000_000n);
    const company = await found(owner, 'real_estate', 900_000_000n, 'تطوير');
    const landId = await landFor(owner, 420);
    await world.db
      .updateTable('properties')
      .set({ owner_kind: 'company', owner_id: company.id })
      .where('id', '=', landId)
      .execute();
    const stranger = await world.player('غريب', 1_000n);
    expect((await rejection(stranger.api('buildOptions', { params: { id: landId } }))).code).toBe(
      'NOT_FOUND',
    );
    const { params } = await contractFor(owner, landId);
    expect((await rejection(stranger.api('project', { params }))).code).toBe('NOT_FOUND');
    expect((await owner.api('projects', {})).items[0]).toMatchObject({ companyId: company.id });
    await owner.api('propose', { params: { id: company.id }, body: { kind: 'close' } }, once());
    await work();
    expect((await owner.api('project', { params }).catch(() => null))?.status ?? 'cancelled').toBe(
      'cancelled',
    );

    const leaver = await world.player('راحل', 900_000_000n);
    const own = await landFor(leaver, 400);
    const started = await contractFor(leaver, own);
    await leaver.api(
      'deleteAccount',
      { body: { password: PASSWORD, confirm: 'احذف حسابي' } },
      once(),
    );
    const row = await world.db
      .selectFrom('construction_projects as p')
      .innerJoin('properties as l', 'l.id', 'p.property_id')
      .select(['p.status', 'l.owner_kind', 'l.locked_by'])
      .where('p.id', '=', started.project.id)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ status: 'cancelled', owner_kind: 'system', locked_by: null });
  });
});

describe('الأرقام المشتركة', () => {
  it('رسوم الرخصة بعملة الشركة من صرف اليوم، والثروة تقرأ بلا خطأ', async () => {
    expect(costMinor(25_000_000n, 'SAR', 'SAR', world.clock.now())).toBe(25_000_000n);
    const player = await world.player('عادي', 10_000n);
    const wealth = await wealthOf(
      world.db,
      { worldId: player.me.world.id, characterId: player.characterId },
      world.clock.now(),
    );
    expect(wealth.netMinor).toBe(10_000n);
  });
});
