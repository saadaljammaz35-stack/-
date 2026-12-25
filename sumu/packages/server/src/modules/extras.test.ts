import { randomUUID } from 'node:crypto';
import { MAX_NOTES } from '@sumu/contracts';
import { describe, expect, it } from 'vitest';
import { transact } from '../db/tx.ts';
import { once, useBusiness } from '../testing/business.ts';
import { PASSWORD, rejection, type TestPlayer, useWorld } from '../testing/index.ts';
import { closeCompany } from './company-pay.ts';

const world = useWorld();
const { work, give, owned, shopWith, setCash } = useBusiness(world);

const held = async (player: TestPlayer) =>
  (await player.api('bankAccounts', {})).accounts.reduce(
    (sum, account) => sum + BigInt(account.heldMinor),
    0n,
  );

describe('ملاحظات الجوال (القسم 6)', () => {
  it('ملاحظة خاصة: تنكتب وتتثبت وتتعدل وتنحذف، وما يوصلها غير صاحبها', async () => {
    const [player, other] = [await world.player('كاتب'), await world.player('فضولي')];
    const key = once();
    const add = () =>
      player.api('addNote', { body: { body: 'مورد القهوة\nيرد بعد العصر\u202e' } }, key);
    const note = await add();
    expect(await add()).toEqual(note);
    expect(note.body).toBe('مورد القهوة\nيرد بعد العصر');
    world.clock.advance({ minutes: 1 });
    await player.api('addNote', { body: { body: 'ثاني' } }, once());
    const list = async () => (await player.api('notes', {})).items.map(({ body }) => body);
    expect(await list()).toEqual(['ثاني', note.body]);
    const params = { id: note.id };
    await player.api('editNote', { params, body: { pinned: true } });
    expect(await list()).toEqual([note.body, 'ثاني']);
    const edited = await player.api('editNote', { params, body: { body: 'رد عليّ' } });
    expect(edited).toMatchObject({ body: 'رد عليّ', pinned: true });

    expect((await other.api('notes', {})).items).toEqual([]);
    expect((await rejection(other.api('editNote', { params, body: { body: 'x' } }))).code).toBe(
      'NOT_FOUND',
    );
    expect((await rejection(other.api('deleteNote', { params }))).code).toBe('NOT_FOUND');
    await player.api('deleteNote', { params });
    expect(await list()).toEqual(['ثاني']);
    expect((await rejection(player.api('addNote', { body: { body: '  ' } }, once()))).code).toBe(
      'VALIDATION',
    );
  });

  it('الحد مئة ملاحظة، وحذف الحساب يمسحها', async () => {
    const player = await world.player('مكثر');
    await world.db
      .insertInto('notes')
      .values(
        Array.from({ length: MAX_NOTES }, () => ({
          id: randomUUID(),
          world_id: player.me.world.id,
          character_id: player.characterId,
          body: 'قديمة',
          created_at: world.clock.now(),
          updated_at: world.clock.now(),
        })),
      )
      .execute();
    expect((await rejection(player.api('addNote', { body: { body: 'زود' } }, once()))).code).toBe(
      'LIMIT_REACHED',
    );
    await player.api('deleteAccount', { body: { password: PASSWORD, confirm: 'احذف حسابي' } });
    const left = await world.db
      .selectFrom('notes')
      .select('id')
      .where('character_id', '=', player.characterId)
      .execute();
    expect(left).toEqual([]);
  });
});

describe('شكل الجوال (القسم 5)', () => {
  it('القفل والخلفية والويدجت تنحفظ، والرجوع للأصل يشتغل، والمكرر مرفوض', async () => {
    const player = await world.player('منسق');
    const { phone } = await player.api('home', {});
    expect(phone).toMatchObject({
      lockScreen: false,
      wallpaper: null,
      widgets: ['trip', 'contest', 'income'],
    });
    const set = (body: Parameters<typeof player.api<'updatePhone'>>[1]['body']) =>
      player.api('updatePhone', { body });
    await set({ lockScreen: true, wallpaper: 'dunes', widgets: ['news', 'income'] });
    expect((await player.api('home', {})).phone).toMatchObject({
      lockScreen: true,
      wallpaper: 'dunes',
      widgets: ['news', 'income'],
    });
    expect((await set({ widgets: [] })).widgets).toEqual([]);
    expect((await set({ widgets: null, wallpaper: null })).widgets).toEqual(phone.widgets);
    expect((await rejection(set({ widgets: ['news', 'news'] }))).code).toBe('VALIDATION');
  });
});

describe('طلب شراء بين اللاعبين (القسم 20)', () => {
  const ask = (
    buyer: TestPlayer,
    body: { quantity: number; unitMinor: string; goodId?: string; days?: number; note?: string },
  ) => buyer.api('addWanted', { body: { goodId: 'phone', days: 2, note: '', ...body } }, once());

  it('الثمن محجوز، والبيع على دفعات ينقل المال والبضاعة مرة وحدة، والباقي يرجع بالإلغاء', async () => {
    const [buyer, seller] = [
      await world.player('طالب', 1_000_000n),
      await world.player('عنده بضاعة'),
    ];
    await give(seller, 'phone', 3, 600_000n);
    expect((await rejection(ask(buyer, { quantity: 9, unitMinor: '200000' }))).code).toBe(
      'INSUFFICIENT_FUNDS',
    );
    expect(
      (await rejection(ask(buyer, { quantity: 1, unitMinor: '100', note: 'كلمني 0501234567' })))
        .code,
    ).toBe('CONTENT_PRIVATE');
    // مادة خام ما يشتريها لاعب لنفسه.
    expect(
      (await rejection(ask(buyer, { quantity: 1, unitMinor: '100', goodId: 'cement' }))).code,
    ).toBe('NOT_SUITABLE');
    const wanted = await ask(buyer, { quantity: 4, unitMinor: '200000', note: 'أبيها جديدة' });
    expect(wanted).toMatchObject({ left: 4, status: 'open', mine: true, buyerKind: 'character' });
    expect(await held(buyer)).toBe(800_000n);
    expect(await world.balance(buyer)).toBe(200_000n);

    const seen = (await seller.api('wantedList', { query: {} })).items;
    expect(seen.map(({ id }) => id)).toContain(wanted.id);
    const params = { id: wanted.id };
    const { sources, feeBps } = await seller.api('wanted', { params });
    expect(sources).toMatchObject([{ kind: 'belonging', free: 3, companyId: null }]);
    const fill = (quantity: number, key = once()) =>
      seller.api(
        'fillWanted',
        {
          params,
          body: { kind: 'belonging', assetId: sources[0]!.assetId, quantity, unitMinor: '200000' },
        },
        key,
      );
    expect((await rejection(fill(4))).code).toBe('NO_STOCK');
    const key = once();
    const [one, two] = await Promise.all([fill(1, key), fill(1, key)]);
    expect(one.receivedMinor).toBe(two.receivedMinor);
    const net = 200_000n - (200_000n * BigInt(feeBps)) / 10_000n;
    expect(one).toMatchObject({ receivedMinor: net.toString(), item: { left: 3 } });
    expect(await world.balance(seller)).toBe(net);
    expect(await held(buyer)).toBe(600_000n);
    expect(await owned(buyer, 'phone')).toMatchObject({ quantity: 1 });

    // بايعان على آخر وحدات: ما ينباع أكثر من المطلوب ولا من الموجود.
    const race = await Promise.allSettled([fill(2), fill(2)]);
    expect(race.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(await owned(seller, 'phone')).toBeUndefined();
    expect(await held(buyer)).toBe(200_000n);

    expect((await rejection(seller.api('cancelWanted', { params }))).code).toBe('NOT_FOUND');
    await buyer.api('cancelWanted', { params });
    expect(await held(buyer)).toBe(0n);
    expect(await world.balance(buyer)).toBe(400_000n);
    expect((await rejection(buyer.api('cancelWanted', { params }))).code).toBe('STAGE_PASSED');
    const notices = (await buyer.api('notifications', { query: {} })).items;
    expect(notices.filter(({ kind }) => kind === 'wanted_filled')).toHaveLength(2);
  });

  it('ما تبيع لنفسك، والمنتهي يرجع ثمنه وينبهك، والمكتمل ينقفل', async () => {
    const [buyer, seller] = [
      await world.player('طالب ثاني', 1_000_000n),
      await world.player('بايع ثاني'),
    ];
    await give(buyer, 'phone', 1, 200_000n);
    await give(seller, 'phone', 1, 200_000n);
    const sell = async (who: TestPlayer, id: string) =>
      who.api(
        'fillWanted',
        {
          params: { id },
          body: {
            kind: 'belonging',
            assetId: (await owned(who, 'phone'))!.id,
            quantity: 1,
            unitMinor: '150000',
          },
        },
        once(),
      );
    const first = await ask(buyer, { quantity: 1, unitMinor: '150000' });
    expect((await rejection(sell(buyer, first.id))).code).toBe('OWN_LISTING');
    expect((await sell(seller, first.id)).item).toMatchObject({ status: 'filled', left: 0 });
    expect(await held(buyer)).toBe(0n);

    await give(seller, 'phone', 1, 200_000n);
    world.clock.advance({ minutes: 1 });
    const second = await ask(buyer, { quantity: 1, unitMinor: '150000', days: 1 });
    world.clock.advance({ hours: 25 });
    expect((await rejection(sell(seller, second.id))).code).toBe('SOLD_OUT');
    await work();
    expect(await held(buyer)).toBe(0n);
    const { mine } = await buyer.api('wantedList', { query: {} });
    expect(mine.map(({ status }) => status)).toEqual(['expired', 'filled']);
    const kinds = (await buyer.api('notifications', { query: {} })).items.map(({ kind }) => kind);
    expect(kinds).toContain('wanted_ended');
  });

  it('شركة تشتري لفرعها من مخزون شركة ثانية: تنشحن للفرع، وإقفالها يفك المحجوز', async () => {
    const [buyer, seller] = [
      await world.player('شركة تشتري', 60_000_000n),
      await world.player('شركة تبيع', 60_000_000n),
    ];
    const mine = await shopWith(buyer, 'dates', 1);
    const theirs = await shopWith(seller, 'coffee', 50);
    await setCash(mine.company.id, 1_000_000n);
    const body = { goodId: 'coffee', quantity: 30, unitMinor: '2000', days: 3, note: '' };
    expect(
      (
        await rejection(
          buyer.api('addWanted', { body: { ...body, companyId: mine.company.id } }, once()),
        )
      ).code,
    ).toBe('VALIDATION');
    const wanted = await buyer.api(
      'addWanted',
      { body: { ...body, companyId: mine.company.id, branchId: mine.branch.id } },
      once(),
    );
    const params = { id: wanted.id };
    const { sources } = await seller.api('wanted', { params });
    expect(sources).toMatchObject([{ kind: 'stock', companyId: theirs.company.id }]);
    const filled = await seller.api(
      'fillWanted',
      {
        params,
        body: {
          kind: 'stock',
          assetId: sources[0]!.assetId,
          companyId: theirs.company.id,
          quantity: 20,
          unitMinor: '2000',
        },
      },
      once(),
    );
    expect(filled.item).toMatchObject({ left: 10, buyerKind: 'company' });
    const units = async () =>
      (
        await world.db
          .selectFrom('stock_items')
          .select('quantity')
          .where('branch_id', '=', mine.branch.id)
          .where('good_id', '=', 'coffee')
          .executeTakeFirst()
      )?.quantity ?? 0;
    expect(await units()).toBe(0);
    world.clock.advance({ minutes: 31 });
    await work();
    expect(await units()).toBeGreaterThan(0);

    const hold = async () =>
      (
        await world.db
          .selectFrom('ledger_holds as h')
          .innerJoin('companies as c', 'c.ledger_account_id', 'h.account_id')
          .select('h.amount_minor')
          .where('c.id', '=', mine.company.id)
          .where('h.status', '=', 'active')
          .where('h.reason', '=', 'wanted')
          .execute()
      ).length;
    expect(await hold()).toBe(1);
    await transact(world.deps, async (trx) => {
      const row = await trx
        .selectFrom('companies')
        .selectAll()
        .where('id', '=', mine.company.id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      await closeCompany(trx, world.deps, row);
    });
    expect(await hold()).toBe(0);
  });

  it('حذف الحساب يلغي طلباته ويفك حجوزاتها', async () => {
    const buyer = await world.player('راحل', 500_000n);
    await ask(buyer, { quantity: 1, unitMinor: '100000' });
    await buyer.api('deleteAccount', { body: { password: PASSWORD, confirm: 'احذف حسابي' } });
    const left = await world.db
      .selectFrom('buy_requests')
      .select('status')
      .where('buyer_id', '=', buyer.characterId)
      .execute();
    expect(left).toEqual([{ status: 'cancelled' }]);
  });
});

describe('مؤشرات العقار (القسم 24)', () => {
  it('المؤشر نفسه في السوق، والصفقات من البيع الفعلي في الحي بمتوسط سعرها', async () => {
    const buyer = await world.player('مشتري عقار', 900_000_000n);
    const query = { cityId: 'jeddah' };
    const market = await buyer.api('properties', { query });
    const before = await buyer.api('propertyMarket', { query });
    expect(before.indexBps).toBe(market.indexBps);
    expect(before.history).toHaveLength(30);
    expect(before.history.at(-1)).toBe(market.indexBps);
    expect(before.deals).toBe(0);
    expect(before.districts.every(({ averageMinor }) => averageMinor === null)).toBe(true);
    // عقارين من نفس الحي.
    const place = before.districts.find(
      ({ id }) => market.items.filter((item) => item.districtId === id).length >= 2,
    )!;
    const two = market.items.filter(({ districtId }) => districtId === place.id).slice(0, 2);
    for (const item of two) {
      await buyer.api(
        'buyProperty',
        { params: { id: item.id }, body: { priceMinor: item.priceMinor! } },
        once(),
      );
    }
    const after = await buyer.api('propertyMarket', { query });
    const paid = two.reduce((sum, item) => sum + BigInt(item.priceMinor!), 0n);
    expect(after.deals).toBe(2);
    expect(after.districts.find(({ id }) => id === place.id)).toMatchObject({
      deals: 2,
      averageMinor: ((paid + 1n) / 2n).toString(),
    });
    // خارج النافذة تطلع من الحساب، والمدينة الغلط مرفوضة.
    world.clock.advance({ hours: 24 * 31 });
    expect((await buyer.api('propertyMarket', { query })).deals).toBe(0);
    expect((await rejection(buyer.api('propertyMarket', { query: { cityId: 'mars' } }))).code).toBe(
      'NOT_FOUND',
    );
  });
});
