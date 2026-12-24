import { describe, expect, it } from 'vitest';
import { once, useBusiness } from '../testing/business.ts';
import { rejection, type TestPlayer, useWorld } from '../testing/index.ts';

const world = useWorld();
const { work, give, owned } = useBusiness(world);

describe('سوق المدينة (القسم 20)', () => {
  it('شراء بالبطاقة وبيع فوري، والسعر المتغير مرفوض', async () => {
    const player = await world.player('عبدالله', 5_000_000n);
    const market = await player.api('cityMarket', {});
    expect(market.goods.length).toBeGreaterThan(20);
    const good = market.goods.find((item) => item.id === 'perfume')!;
    const buy = (unitMinor: string) =>
      player.api(
        'buyGood',
        { body: { goodId: good.id, quantity: 2, unitMinor, branchId: null, delivery: false } },
        once(),
      );
    expect((await rejection(buy('100'))).code).toBe('PRICE_CHANGED');
    const bought = await buy(good.priceMinor);
    expect(bought.totalMinor).toBe((BigInt(good.priceMinor) * 2n).toString());
    const item = (await owned(player, 'perfume'))!;
    expect(item).toMatchObject({ quantity: 2, reserved: 0 });
    const before = await world.balance(player);
    const sold = await player.api(
      'sellBelonging',
      { params: { id: item.id }, body: { quantity: 1, unitMinor: item.resaleMinor } },
      once(),
    );
    expect(BigInt(sold.totalMinor)).toBeLessThan(BigInt(good.priceMinor));
    expect(await world.balance(player)).toBe(before + BigInt(sold.totalMinor));
  });

  it('توصيل برسوم معلنة يوصل في وقته', async () => {
    const player = await world.player('دلال', 5_000_000n);
    const good = await player.api('marketGood', { params: { id: 'coffee' } });
    const bought = await player.api(
      'buyGood',
      {
        body: {
          goodId: 'coffee',
          quantity: 1,
          unitMinor: good.priceMinor,
          branchId: null,
          delivery: true,
        },
      },
      once(),
    );
    expect(bought.delivery).toMatchObject({ status: 'transit', kind: 'delivery' });
    expect(await owned(player, 'coffee')).toBeUndefined();
    world.clock.advance({ minutes: good.deliveryMinutes + 1 });
    await work();
    expect(await owned(player, 'coffee')).toMatchObject({ quantity: 1 });
  });
});

describe('سوق اللاعبين', () => {
  it('عرض ومساومة: الحجز ينفك عند الرفض، والقبول ينقل الأصل والمال مرة واحدة', async () => {
    const seller = await world.player('بائع');
    const [buyer, rival] = [
      await world.player('مشترٍ', 1_000_000n),
      await world.player('منافس', 1_000_000n),
    ];
    await give(seller, 'phone', 3, 600_000n);
    const item = (await owned(seller, 'phone'))!;
    const listing = await seller.api(
      'createListing',
      {
        body: {
          kind: 'belonging',
          assetId: item.id,
          quantity: 2,
          unitMinor: '300000',
          negotiable: true,
          detail: 'نظيف',
        },
      },
      once(),
    );
    expect(await owned(seller, 'phone')).toMatchObject({ reserved: 2 });
    expect(
      (
        await rejection(
          seller.api(
            'buyListing',
            { params: { id: listing.id }, body: { quantity: 1, unitMinor: '300000' } },
            once(),
          ),
        )
      ).code,
    ).toBe('OWN_LISTING');
    const offer = await buyer.api(
      'makeOffer',
      { params: { id: listing.id }, body: { quantity: 1, unitMinor: '250000' } },
      once(),
    );
    const low = await rival.api(
      'makeOffer',
      { params: { id: listing.id }, body: { quantity: 1, unitMinor: '100000' } },
      once(),
    );
    expect(await world.balance(buyer)).toBe(750_000n);
    await seller.api('answerOffer', { params: { id: low.id }, body: { accept: false } }, once());
    expect(await world.balance(rival)).toBe(1_000_000n);
    const done = await seller.api(
      'answerOffer',
      { params: { id: offer.id }, body: { accept: true } },
      once(),
    );
    expect(done.status).toBe('accepted');
    expect(await world.balance(buyer)).toBe(750_000n);
    expect(await world.balance(seller)).toBe(245_000n);
    expect(await owned(buyer, 'phone')).toMatchObject({ quantity: 1 });
    expect(await owned(seller, 'phone')).toMatchObject({ quantity: 2, reserved: 1 });

    // عرض منتهي المدة ينفك حجزه لوحده.
    await rival.api(
      'makeOffer',
      { params: { id: listing.id }, body: { quantity: 1, unitMinor: '200000' } },
      once(),
    );
    expect(await world.balance(rival)).toBe(800_000n);
    world.clock.advance({ hours: 25 });
    await work();
    expect(await world.balance(rival)).toBe(1_000_000n);
    await seller.api('cancelListing', { params: { id: listing.id } });
    expect(await owned(seller, 'phone')).toMatchObject({ quantity: 2, reserved: 0 });
  });
});

describe('العقار (القسم 22)', () => {
  it('عقار واحد لمشترٍ واحد، والتأجير والصيانة والتطوير والبيع بأرقام معلنة', async () => {
    const [a, b] = [
      await world.player('مشتري عقار', 900_000_000n),
      await world.player('منافسه', 900_000_000n),
    ];
    const { items } = await a.api('properties', { query: { cityId: 'riyadh' } });
    const target = items
      .filter((item) => item.type === 'studio')
      .sort((x, y) => Number(BigInt(x.valueMinor) - BigInt(y.valueMinor)))[0]!;
    const buy = (player: TestPlayer) =>
      player.api(
        'buyProperty',
        { params: { id: target.id }, body: { priceMinor: target.priceMinor! } },
        once(),
      );
    const results = await Promise.allSettled([buy(a), buy(b)]);
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    const [owner, other] = results[0]!.status === 'fulfilled' ? [a, b] : [b, a];
    expect(await world.balance(other)).toBe(900_000_000n);
    expect(
      (
        await rejection(
          other.api(
            'sellProperty',
            { params: { id: target.id }, body: { priceMinor: '100' } },
            once(),
          ),
        )
      ).status,
    ).toBeGreaterThanOrEqual(403);

    // ما فيه إيجار والعقار فاضي.
    let mine = await owner.api('property', { params: { id: target.id } });
    const base = await world.balance(owner);
    world.clock.advance({ hours: 30 });
    await work();
    expect(await world.balance(owner)).toBeLessThanOrEqual(base);

    mine = await owner.api('rentProperty', {
      params: { id: target.id },
      body: { rentMinor: mine.fairRentMinor },
    });
    expect(mine.rent?.tenant).toBeNull();
    world.clock.advance({ hours: 48 });
    await work();
    mine = await owner.api('property', { params: { id: target.id } });
    expect(mine.rent?.tenant).toEqual(expect.any(String));
    expect(mine.use).toBe('lease');
    const rented = await world.balance(owner);
    world.clock.advance({ hours: 24 });
    await work();
    expect(await world.balance(owner)).toBeGreaterThan(rented);
    const history = (await owner.api('bankTransactions', { query: { kind: 'rent_income' } })).items;
    expect(history.length).toBeGreaterThan(0);
    // ساكن فيه مستأجر: ما يصير مقر.
    expect(
      (
        await rejection(
          owner.api('setHeadquarters', { params: { id: target.id }, body: { on: true } }),
        )
      ).code,
    ).toBe('ASSET_BUSY');
  });

  it('التطوير ياخذ وقته ويرفع القيمة، والبيع الفوري ينقل المال مرة واحدة', async () => {
    const owner = await world.player('مطوّر', 900_000_000n);
    const { items } = await owner.api('properties', { query: { cityId: 'riyadh' } });
    const target = items.find((item) => item.type === 'shop')!;
    let view = await owner.api(
      'buyProperty',
      { params: { id: target.id }, body: { priceMinor: target.priceMinor! } },
      once(),
    );
    const { development } = view;
    const value = BigInt(view.valueMinor);
    const plan = view.develop!;
    view = await owner.api(
      'developProperty',
      { params: { id: target.id }, body: { priceMinor: plan.priceMinor } },
      once(),
    );
    expect(view.developsUntil).not.toBeNull();
    expect(
      (
        await rejection(
          owner.api(
            'sellProperty',
            { params: { id: target.id }, body: { priceMinor: view.sellNowMinor } },
            once(),
          ),
        )
      ).code,
    ).toBe('ASSET_BUSY');
    world.clock.advance({ hours: plan.hours + 1 });
    await work();
    view = await owner.api('property', { params: { id: target.id } });
    expect(view.development).toBe(development + 1);
    expect(BigInt(view.valueMinor)).toBeGreaterThan(value);
    const before = await world.balance(owner);
    const key = once();
    const sell = () =>
      owner.api(
        'sellProperty',
        { params: { id: target.id }, body: { priceMinor: view.sellNowMinor } },
        key,
      );
    await Promise.all([sell(), sell()]);
    expect(await world.balance(owner)).toBe(before + BigInt(view.sellNowMinor));
    expect((await owner.api('myProperties', {})).items).toEqual([]);
  });
});

describe('المزادات (القسم 22)', () => {
  it('ما وصل السعر الأدنى: الأصل يرجع لصاحبه والمبلغ للمزايد', async () => {
    const seller = await world.player('بائع ساعة');
    const bidder = await world.player('مزايد', 50_000_000n);
    await give(seller, 'watch', 1, 5_000_000n);
    const item = (await owned(seller, 'watch'))!;
    const lot = await seller.api(
      'createAuction',
      {
        body: {
          kind: 'belonging',
          assetId: item.id,
          startMinor: '1000000',
          reserveMinor: '9000000',
          hours: 1,
        },
      },
      once(),
    );
    const placed = await bidder.api(
      'bid',
      { params: { id: lot.id }, body: { amountMinor: '1000000' } },
      once(),
    );
    expect(placed.reserveMet).toBe(false);
    world.clock.advance({ hours: 1, minutes: 1 });
    await work();
    expect((await seller.api('auction', { params: { id: lot.id } })).status).toBe('unsold');
    expect(await world.balance(bidder)).toBe(50_000_000n);
    expect(await owned(seller, 'watch')).toMatchObject({ quantity: 1, reserved: 0 });
  });
});
