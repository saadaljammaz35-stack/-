import { randomUUID } from 'node:crypto';
import { convertMinor, roadFate, SUPPORT } from '@sumu/economy';
import { describe, expect, it } from 'vitest';
import { once, useBusiness } from '../testing/business.ts';
import { rejection, type TestPlayer, useWorld } from '../testing/index.ts';
import { transact } from '../db/tx.ts';
import { addFine } from './government.ts';
import { transferVehicle, lockVehicle } from './vehicles.ts';

const world = useWorld();
const { work, pass } = useBusiness(world);

const minutes = async (count: number) => {
  world.clock.advance({ minutes: count });
  await work();
};
const ownerOf = (player: TestPlayer) => ({
  worldId: player.me.world.id,
  characterId: player.characterId,
});
const place = async (player: TestPlayer) => (await player.api('home', {})).city.id;

async function passport(player: TestPlayer) {
  await player.api('requestService', { body: { service: 'passport', submit: true } }, once());
  await minutes(4);
}

async function economyTo(player: TestPlayer, to: string, index = 0) {
  const options = await player.api('travelOptions', { params: { id: to } });
  const flight = options.flights[index]!;
  const cabin = flight.cabins.find((item) => item.id === 'economy')!;
  return {
    flight,
    cabin,
    body: {
      kind: 'flight' as const,
      key: flight.key,
      cabin: 'economy' as const,
      priceMinor: cabin.priceMinor,
    },
  };
}

describe('الصرف بين حساباتي (القسمان 10 و31)', () => {
  it('السعر المعروض هو المنفذ، والعرض ينفع مرة وحدة وتنتهي مدته', async () => {
    const player = await world.player('سارة', 1_000_000n);
    const pounds = await player.api(
      'openAccount',
      { body: { currency: 'GBP', name: 'جنيه' } },
      once(),
    );
    const quote = await player.api('quoteFx', {
      body: { fromAccountId: player.accountId, toAccountId: pounds.id, amountMinor: '500000' },
    });
    expect(BigInt(quote.to.amountMinor)).toBe(
      convertMinor(500_000n, 'SAR', 'GBP', world.clock.now(), quote.spreadBps),
    );
    const before = await world.balance(player);
    const key = once();
    const done = await player.api('confirmFx', { params: { id: quote.id } }, key);
    expect(done.balanceMinor).toBe(quote.to.amountMinor);
    expect(await world.balance(player)).toBe(before - 500_000n);
    // إعادة نفس الطلب ترجع نفس النتيجة بدون خصم ثاني.
    expect(await player.api('confirmFx', { params: { id: quote.id } }, key)).toEqual(done);
    expect(
      (await rejection(player.api('confirmFx', { params: { id: quote.id } }, once()))).code,
    ).toBe('QUOTE_USED');
    expect(await world.balance(player)).toBe(before - 500_000n);

    const late = await player.api('quoteFx', {
      body: { fromAccountId: pounds.id, toAccountId: player.accountId, amountMinor: '1000' },
    });
    world.clock.advance({ minutes: 2 });
    expect(
      (await rejection(player.api('confirmFx', { params: { id: late.id } }, once()))).code,
    ).toBe('QUOTE_EXPIRED');

    // الثروة تحسب الجنيه بصرف اليوم، فالصرف ما يغيرها إلا بهامشه.
    const { wealth } = await player.api('finance', { query: { range: 'day' } });
    expect(BigInt(wealth.cashMinor)).toBeGreaterThan(990_000n);
    expect(BigInt(wealth.cashMinor)).toBeLessThanOrEqual(1_000_000n);
  });

  it('ما يصرف من حساب غيره، ولا بين حسابين بنفس العملة', async () => {
    const [one, two] = [await world.player('هند', 50_000n), await world.player('لمى', 50_000n)];
    expect(
      (
        await rejection(
          one.api('quoteFx', {
            body: {
              fromAccountId: two.accountId,
              toAccountId: one.accountId,
              amountMinor: '100',
            },
          }),
        )
      ).code,
    ).toBe('NOT_FOUND');
  });
});

describe('السفر (القسم 23)', () => {
  it('FLT-01: رحلة مؤكدة والتطبيق مقفل: خصم واحد ووصول واحد وموقع صحيح', async () => {
    const player = await world.player('فيصل', 5_000_000n);
    await passport(player);
    const before = await world.balance(player);
    const { body, cabin } = await economyTo(player, 'dubai');
    const key = once();
    const [trip, again] = await Promise.all([
      player.api('bookTrip', { body }, key),
      player.api('bookTrip', { body }, key),
    ]);
    expect(again.id).toBe(trip.id);
    expect(await world.balance(player)).toBe(before - BigInt(cabin.priceMinor));
    expect(await place(player)).toBe('riyadh');

    // بالجو: الموقع ما تغيّر، والحضور ممنوع، والخدمات الرقمية شغّالة.
    world.clock.set(new Date(new Date(trip.departsAt).getTime() + 60_000).toISOString());
    expect(await place(player)).toBe('riyadh');
    const perk = (await player.api('perks', {})).items[0]!;
    const refused = await rejection(
      player.api('buyPerk', { body: { perk: perk.id, priceMinor: perk.priceMinor } }, once()),
    );
    expect(refused.code).toBe('IN_FLIGHT');
    expect((await player.api('home', {})).trip?.id).toBe(trip.id);

    // التطبيق مقفل إلى ما بعد الوصول، وعاملان يشتغلان مع فتح التطبيق مرتين.
    world.clock.set(new Date(new Date(trip.arrivesAt).getTime() + 1_000).toISOString());
    await Promise.all([work('w1'), work('w2'), player.api('home', {}), player.api('travel', {})]);
    expect(await place(player)).toBe('dubai');
    const { items } = await player.api('notifications', { query: {} });
    expect(items.filter((item) => item.kind === 'flight_landed')).toHaveLength(1);
    expect(await world.balance(player)).toBe(before - BigInt(cabin.priceMinor));
    expect((await player.api('trip', { params: { id: trip.id } })).status).toBe('arrived');
    // السوق والمركبات صارت لدبي.
    expect((await player.api('vehicleMarket', {})).city.id).toBe('dubai');
  });

  it('بدون جواز ما فيه رحلة دولية، وبدون تأشيرة ما فيه لندن، وما ينخصم شي', async () => {
    const player = await world.player('نواف', 5_000_000n);
    const dubai = await economyTo(player, 'dubai');
    const before = await world.balance(player);
    const refused = await rejection(player.api('bookTrip', { body: dubai.body }, once()));
    expect(refused.code).toBe('NOT_ELIGIBLE');
    await passport(player);
    const london = await economyTo(player, 'london');
    expect((await rejection(player.api('bookTrip', { body: london.body }, once()))).code).toBe(
      'NOT_ELIGIBLE',
    );
    expect(await world.balance(player)).toBe(before - 30_000n);
  });

  it('تأشيرة تنتهي قبل الوصول ما تنفع حتى لو سارية وقت الحجز', async () => {
    const player = await world.player('ريان', 20_000_000n);
    await passport(player);
    await player.api('requestService', { body: { service: 'visa_gb', submit: true } }, once());
    await minutes(6);
    const visa = (await player.api('government', {})).documents.find((row) => row.kind === 'visa')!;
    // آخر دقائق التأشيرة: الإقلاع قبل نهايتها والوصول بعدها.
    const options = await player.api('travelOptions', { params: { id: 'london' } });
    expect(options.requirements.every((item) => item.met)).toBe(true);
    await world.deps.db
      .updateTable('official_documents')
      .set({ expires_at: new Date(world.clock.now().getTime() + 25 * 60_000) })
      .where('id', '=', visa.id)
      .execute();
    const flight = options.flights[0]!;
    const economy = flight.cabins.find((item) => item.id === 'economy')!;
    const refused = await rejection(
      player.api(
        'bookTrip',
        {
          body: {
            kind: 'flight',
            key: flight.key,
            cabin: 'economy',
            priceMinor: economy.priceMinor,
          },
        },
        once(),
      ),
    );
    expect(refused.code).toBe('NOT_ELIGIBLE');
    // الطيارة الخاصة توصل قبل نهاية التأشيرة.
    const jet = options.jets.at(-1)!;
    const trip = await player.api(
      'bookTrip',
      { body: { kind: 'jet', to: 'london', vehicleId: null, priceMinor: jet.priceMinor } },
      once(),
    );
    expect(new Date(trip.arrivesAt).getTime() - new Date(trip.departsAt).getTime()).toBe(180_000);
  });

  it('الإلغاء يرجع حسب السياسة مرة وحدة، ورحلة ملغية ما توصل', async () => {
    const player = await world.player('عبدالله', 3_000_000n);
    const before = await world.balance(player);
    const { body, cabin } = await economyTo(player, 'jeddah', 5);
    const trip = await player.api('bookTrip', { body }, once());
    const key = once();
    const cancelled = await player.api('cancelTrip', { params: { id: trip.id } }, key);
    expect(cancelled.status).toBe('cancelled');
    const price = BigInt(cabin.priceMinor);
    const refund = BigInt(cancelled.refundMinor);
    expect([(price * 9n) / 10n, (price * 7n) / 10n]).toContain(refund);
    expect(await world.balance(player)).toBe(before - price + refund);
    await player.api('cancelTrip', { params: { id: trip.id } }, key);
    expect(
      (await rejection(player.api('cancelTrip', { params: { id: trip.id } }, once()))).code,
    ).toBe('STAGE_PASSED');
    expect(await world.balance(player)).toBe(before - price + refund);
    await pass(2);
    expect(await place(player)).toBe('riyadh');
  });

  it('ذهاب وعودة: الثانية من وجهة الأولى، والثالثة مرفوضة، وإلغاء الأولى يلغيهم', async () => {
    const player = await world.player('تركي', 3_000_000n);
    const there = await economyTo(player, 'jeddah');
    const first = await player.api('bookTrip', { body: there.body }, once());
    const back = await economyTo(player, 'riyadh');
    expect(new Date(back.flight.departsAt).getTime()).toBeGreaterThan(
      new Date(first.arrivesAt).getTime(),
    );
    const second = await player.api('bookTrip', { body: back.body }, once());
    expect([second.from.id, second.to.id]).toEqual(['jeddah', 'riyadh']);
    const third = await economyTo(player, 'dammam');
    expect((await rejection(player.api('bookTrip', { body: third.body }, once()))).code).toBe(
      'TRIP_OPEN',
    );
    await player.api('cancelTrip', { params: { id: first.id } }, once());
    expect((await player.api('trip', { params: { id: second.id } })).status).toBe('cancelled');
  });

  it('آخر مقعد لمسافر واحد', async () => {
    const players = await Promise.all(
      ['خالد', 'سعد', 'فهد'].map((name) => world.player(name, 9_000_000n)),
    );
    const options = await players[0]!.api('travelOptions', { params: { id: 'jeddah' } });
    // رحلة باقي فيها أقل مقاعد درجة أولى، نحجز كلها إلا واحد من القاعدة.
    const flight = options.flights.find((item) =>
      item.cabins.some((cabin) => cabin.id === 'first' && cabin.left > 0),
    )!;
    const first = flight.cabins.find((item) => item.id === 'first')!;
    const body = {
      kind: 'flight' as const,
      key: flight.key,
      cabin: 'first' as const,
      priceMinor: first.priceMinor,
    };
    if (first.left > 1) {
      const opener = await world.player('ناصر', 9_000_000n);
      await opener.api('bookTrip', { body }, once());
      await world.deps.db
        .updateTable('flights')
        .set({ sold: JSON.stringify({ first: first.left - 1 }) })
        .where('departs_at', '=', new Date(flight.departsAt))
        .where('to_city', '=', 'jeddah')
        .execute();
    }
    const results = await Promise.allSettled(
      players.map((player) => player.api('bookTrip', { body }, once())),
    );
    expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
  });

  it('السائق يحتاج رخصة، والسيارة توصل معه وممشاها يزيد', async () => {
    const player = await world.player('ماجد', 30_000_000n);
    const market = await player.api('vehicleMarket', {});
    const offer = market.items.find((item) => item.model === 'sidra')!;
    const car = await player.api(
      'buyVehicle',
      { body: { model: 'sidra', colour: market.colours[0]!, totalMinor: offer.totalMinor } },
      once(),
    );
    const drive = async () => {
      const options = await player.api('travelOptions', { params: { id: 'dammam' } });
      const road = options.ground.find((item) => item.vehicleId === car.id)!;
      return player.api(
        'bookTrip',
        {
          body: {
            kind: 'ground',
            mode: 'car',
            to: 'dammam',
            vehicleId: car.id,
            priceMinor: road.priceMinor,
          },
        },
        once(),
      );
    };
    expect((await rejection(drive())).code).toBe('NOT_ELIGIBLE');
    await player.api('requestService', { body: { service: 'driving', submit: true } }, once());
    await minutes(5);
    const trip = await drive();
    expect((await player.api('vehicle', { params: { id: car.id } })).use).toBe('trip');
    expect(
      (
        await rejection(
          player.api('sellVehicle', { params: { id: car.id }, body: { priceMinor: '1' } }, once()),
        )
      ).code,
    ).toBe('ASSET_BUSY');
    await minutes(40);
    const arrived = await player.api('vehicle', { params: { id: car.id } });
    expect([arrived.use, arrived.city.id, arrived.mileageKm]).toEqual(['idle', 'dammam', 400]);
    expect(arrived.conditionPpm!).toBeLessThan(1_000_000);
    // المخالفة والحادث من سجل الرحلة نفسها.
    const fate = roadFate(trip.id);
    const { fines } = await player.api('government', {});
    expect(fines).toHaveLength(fate.fine === null ? 0 : 1);
    expect(arrived.history.some((item) => item.kind === 'accident')).toBe(fate.accidentPpm > 0);
  });
});

describe('المركبات (القسم 23)', () => {
  it('إصلاح وتأمين وتأجير وشحن بسجل كامل، والدخل اليومي ما يتكرر', async () => {
    const player = await world.player('بدر', 60_000_000n);
    const market = await player.api('vehicleMarket', {});
    const offer = market.items.find((item) => item.model === 'naqel')!;
    const truck = await player.api(
      'buyVehicle',
      { body: { model: 'naqel', colour: market.colours[1]!, totalMinor: offer.totalMinor } },
      once(),
    );
    const id = truck.id;
    const insured = await player.api(
      'insureVehicle',
      { params: { id }, body: { priceMinor: truck.premiumMinor } },
      once(),
    );
    expect(insured.insuredUntil).not.toBeNull();
    await player.api('rentVehicle', { params: { id }, body: { on: true } });
    const before = await world.balance(player);
    world.clock.advance({ hours: 25 });
    await Promise.all([work('w1'), work('w2')]);
    const income = (await world.balance(player)) - before;
    expect(income).toBeGreaterThan(0n);
    expect(income).toBeLessThan(BigInt(truck.rentMinor));
    const worn = await player.api('vehicle', { params: { id } });
    expect(worn.conditionPpm).toBeLessThan(1_000_000);
    expect(
      (
        await rejection(
          player.api(
            'moveVehicle',
            { params: { id }, body: { to: 'jeddah', priceMinor: '1' } },
            once(),
          ),
        )
      ).code,
    ).toBe('ASSET_BUSY');
    const free = await player.api('rentVehicle', { params: { id }, body: { on: false } });
    const move = free.moves.find((item) => item.city.id === 'jeddah')!;
    await player.api(
      'moveVehicle',
      { params: { id }, body: { to: 'jeddah', priceMinor: move.priceMinor } },
      once(),
    );
    await minutes(move.minutes + 1);
    const there = await player.api('vehicle', { params: { id } });
    expect([there.use, there.city.id]).toEqual(['idle', 'jeddah']);
    const repaired = await player.api(
      'repairVehicle',
      { params: { id }, body: { priceMinor: there.repairMinor } },
      once(),
    );
    expect(repaired.conditionPpm).toBe(1_000_000);
    expect(repaired.history.map((item) => item.kind)).toEqual([
      'repaired',
      'delivered',
      'rented',
      'insured',
      'bought',
      'made',
    ]);
  });

  it('البيع بين لاعبين ينقل الملكية وسجلها، والمخالفة تبقى على اللي ارتكبها', async () => {
    const [seller, buyer] = [
      await world.player('عادل', 40_000_000n),
      await world.player('مشعل', 40_000_000n),
    ];
    const market = await seller.api('vehicleMarket', {});
    const offer = market.items.find((item) => item.model === 'tuwaiq')!;
    const car = await seller.api(
      'buyVehicle',
      { body: { model: 'tuwaiq', colour: market.colours[0]!, totalMinor: offer.totalMinor } },
      once(),
    );
    await transact(world.deps, (trx) =>
      addFine(trx, world.deps, ownerOf(seller), {
        kind: 'speed',
        subject: 'سرعة 150',
        amountMinor: 30_000n,
        sourceKey: `test:${car.id}`,
        evidence: { cameraChecked: true, speed: 150, limit: 120 },
      }),
    );
    const listing = await seller.api(
      'createListing',
      {
        body: {
          kind: 'vehicle',
          assetId: car.id,
          quantity: 1,
          unitMinor: '15000000',
          negotiable: false,
        },
      },
      once(),
    );
    // قبل الفحص ما يشوف النسبة، وبعده يشوفها ويدفع مرة وحدة.
    expect((await buyer.api('vehicle', { params: { id: car.id } })).conditionPpm).toBeNull();
    const cash = await world.balance(buyer);
    const seen = await buyer.api('inspectVehicle', { params: { id: car.id } }, once());
    expect(seen.conditionPpm).toBe(1_000_000);
    await buyer.api('inspectVehicle', { params: { id: car.id } }, once());
    expect(await world.balance(buyer)).toBe(cash - 25_000n);
    await buyer.api(
      'buyListing',
      { params: { id: listing.id }, body: { quantity: 1, unitMinor: '15000000' } },
      once(),
    );
    const owned = await buyer.api('vehicle', { params: { id: car.id } });
    expect([owned.mine, owned.vin, owned.plate]).toEqual([true, car.vin, car.plate]);
    expect(owned.history.map((item) => item.kind)).toEqual(['sold', 'inspected', 'bought', 'made']);
    expect((await seller.api('government', {})).fines).toHaveLength(1);
    expect((await buyer.api('government', {})).fines).toHaveLength(0);
  });

  it('سباق على آخر قطعة نادرة: واحد يأخذها', async () => {
    const players = await Promise.all(
      ['علي', 'حسن', 'عمر', 'زيد'].map((name) => world.player(name, 900_000_000n)),
    );
    const market = await players[0]!.api('vehicleMarket', {});
    const rare = market.items
      .filter((item) => item.left !== null && item.left > 0 && !item.companyOnly)
      .toSorted((a, b) => Number(BigInt(a.totalMinor) - BigInt(b.totalMinor)))[0]!;
    const results = await Promise.allSettled(
      [...players, ...players].map((player) =>
        player.api(
          'buyVehicle',
          { body: { model: rare.model, colour: market.colours[0]!, totalMinor: rare.totalMinor } },
          once(),
        ),
      ),
    );
    const won = results.filter((item) => item.status === 'fulfilled').length;
    expect(won).toBe(Math.min(rare.left!, 8));
    const after = await players[0]!.api('vehicleMarket', {});
    expect(after.items.find((item) => item.model === rare.model)?.left).toBe(rare.left! - won);
  });

  it('نقل ملكية للنظام يفكها من صاحبها', async () => {
    const player = await world.player('وليد', 20_000_000n);
    const market = await player.api('vehicleMarket', {});
    const offer = market.items.find((item) => item.model === 'nasma')!;
    const car = await player.api(
      'buyVehicle',
      { body: { model: 'nasma', colour: market.colours[0]!, totalMinor: offer.totalMinor } },
      once(),
    );
    await transact(world.deps, async (trx) =>
      transferVehicle(trx, world.deps, await lockVehicle(trx, car.id), null, 0n),
    );
    expect((await player.api('garage', {})).items).toHaveLength(0);
  });
});

describe('الخدمات الحكومية (القسم 24)', () => {
  it('مسودة ثم تقديم ثم قرار بسبب، والرفض يرجع الرسوم والاعتراض مرة وحدة', async () => {
    const player = await world.player('منال', 1_000_000n);
    const draft = await player.api(
      'requestService',
      { body: { service: 'passport', submit: false } },
      once(),
    );
    expect(draft.status).toBe('draft');
    const cash = await world.balance(player);
    const sent = await player.api('submitRequest', { params: { id: draft.id } }, once());
    expect(sent.status).toBe('review');
    expect(await world.balance(player)).toBe(cash - 30_000n);
    // مخالفة جديدة أثناء المراجعة تغيّر القرار.
    await transact(world.deps, (trx) =>
      addFine(trx, world.deps, ownerOf(player), {
        kind: 'speed',
        subject: 'سرعة 140',
        amountMinor: 30_000n,
        sourceKey: `gov:${player.characterId}`,
        evidence: { cameraChecked: false },
      }),
    );
    await minutes(4);
    const after = await player.api('government', {});
    const refused = after.requests.find((row) => row.id === draft.id)!;
    expect([refused.status, refused.canAppeal]).toEqual(['rejected', true]);
    expect(refused.reason).toContain('مخالفات');
    expect(await world.balance(player)).toBe(cash);

    // الاعتراض على المخالفة يُحكم من سجل الكاميرا.
    await player.api('disputeFine', {
      params: { id: after.fines[0]!.id },
      body: { note: 'ما كنت مسرع' },
    });
    await minutes(6);
    const cleared = await player.api('government', {});
    expect(cleared.fines[0]!.status).toBe('cancelled');
    await player.api('appealRequest', { params: { id: draft.id }, body: { note: 'انلغت' } });
    await minutes(4);
    const done = await player.api('government', {});
    expect(done.requests.find((row) => row.id === draft.id)!.status).toBe('accepted');
    expect(done.documents.map((row) => [row.kind, row.valid])).toEqual([['passport', true]]);
    expect(
      (
        await rejection(
          player.api('appealRequest', { params: { id: draft.id }, body: { note: 'مرة ثانية' } }),
        )
      ).code,
    ).toBe('STAGE_PASSED');
  });

  it('التجديد يمدد من نهاية الوثيقة الحالية، وما تصير وثيقتان ساريتان', async () => {
    const player = await world.player('عبير', 1_000_000n);
    await passport(player);
    const [first] = (await player.api('government', {})).documents;
    await passport(player);
    const { documents } = await player.api('government', {});
    expect(documents).toHaveLength(1);
    expect(new Date(documents[0]!.expiresAt).getTime()).toBe(
      new Date(first!.expiresAt).getTime() + 180 * 86_400_000,
    );
  });

  it('الدعم للمستحق فقط، والنقل بين حساباته ما يصنع فقر', async () => {
    const poor = await world.player('جابر');
    await poor.api('requestService', { body: { service: 'support', submit: true } }, once());
    await minutes(6);
    expect(await world.balance(poor)).toBe(SUPPORT.amountMinor);
    // مرة كل أسبوع.
    expect(
      (
        await rejection(
          poor.api('requestService', { body: { service: 'support', submit: true } }, once()),
        )
      ).code,
    ).toBe('NOT_ELIGIBLE');

    const rich = await world.player('سلطان', 5_000_000n);
    const pounds = await rich.api(
      'openAccount',
      { body: { currency: 'GBP', name: 'مخفي' } },
      once(),
    );
    const quote = await rich.api('quoteFx', {
      body: { fromAccountId: rich.accountId, toAccountId: pounds.id, amountMinor: '5000000' },
    });
    await rich.api('confirmFx', { params: { id: quote.id } }, once());
    expect(await world.balance(rich)).toBe(0n);
    const refused = await rejection(
      rich.api('requestService', { body: { service: 'support', submit: true } }, once()),
    );
    expect(refused.code).toBe('NOT_ELIGIBLE');
  });

  it('سداد المخالفة مرة وحدة', async () => {
    const player = await world.player('نايف', 100_000n);
    await transact(world.deps, (trx) =>
      addFine(trx, world.deps, ownerOf(player), {
        kind: 'speed',
        subject: 'سرعة 160',
        amountMinor: 60_000n,
        sourceKey: `pay:${player.characterId}`,
        evidence: { cameraChecked: true, speed: 160, limit: 120 },
      }),
    );
    const [fine] = (await player.api('government', {})).fines;
    const results = await Promise.allSettled([
      player.api('payFine', { params: { id: fine!.id } }, once()),
      player.api('payFine', { params: { id: fine!.id } }, once()),
    ]);
    expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(await world.balance(player)).toBe(40_000n);
  });
});

describe('خدمات المدينة', () => {
  it('الراحة ترفع إنتاجية الدوام إلى حد أعلى، والتجديد يمدد', async () => {
    const player = await world.player('أمل', 5_000_000n);
    const list = await player.api('perks', {});
    const checkup = list.items.find((item) => item.kind === 'health')!;
    const buy = () =>
      player.api(
        'buyPerk',
        { body: { perk: checkup.id, priceMinor: checkup.priceMinor } },
        { idempotencyKey: randomUUID() },
      );
    await buy();
    const one = await player.api('perks', {});
    expect(one.comfortPpm).toBe(checkup.comfortPpm);
    await buy();
    const two = await player.api('perks', {});
    expect(two.comfortPpm).toBe(checkup.comfortPpm);
    const until = (data: typeof one) =>
      new Date(data.items.find((item) => item.id === checkup.id)!.activeUntil!).getTime();
    expect(until(two) - until(one)).toBe(checkup.hours * 3_600_000);
  });
});
