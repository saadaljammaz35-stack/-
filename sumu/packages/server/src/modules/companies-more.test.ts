import { SHARE_LOT } from '@sumu/economy';
import { describe, expect, it } from 'vitest';
import { once, useBusiness } from '../testing/business.ts';
import { PASSWORD, rejection, useWorld } from '../testing/index.ts';

const world = useWorld();
const { pass, found, open, order, shopWith, setCash } = useBusiness(world);

const details = (owner: { api: Awaited<ReturnType<typeof world.player>>['api'] }, id: string) =>
  owner.api('company', { params: { id } });

describe('بيع حصص الشركات بين اللاعبين', () => {
  it('10% من شركة تنتقل بسعرها، والأسهم ما تزيد ولا تنقص، والبائع يبقى معه الباقي', async () => {
    const owner = await world.player('مشاري', 60_000_000n);
    const buyer = await world.player('تركي', 60_000_000n);
    const { id } = await found(owner, 'trade', 20_000_000n, 'حصص');
    const before = await details(owner, id);
    expect(before.lots.total).toBe(Number(1_000_000n / SHARE_LOT));
    expect(before.lots.free).toBe(before.lots.total);
    const quantity = before.lots.total / 10;
    const listing = await owner.api(
      'createListing',
      {
        body: {
          kind: 'shares',
          assetId: id,
          quantity,
          unitMinor: '2500',
          negotiable: true,
          detail: '',
        },
      },
      once(),
    );
    expect(listing.sharePpm).toBe(100_000);
    // المعروض محجوز: ما ينعرض مرتين.
    expect((await details(owner, id)).lots.free).toBe(before.lots.total - quantity);
    const again = await rejection(
      owner.api(
        'createListing',
        {
          body: {
            kind: 'shares',
            assetId: id,
            quantity: before.lots.total,
            unitMinor: '2500',
            negotiable: true,
            detail: '',
          },
        },
        once(),
      ),
    );
    expect(again.code).toBe('NO_STOCK');
    const cash = await world.balance(owner);
    const price = BigInt(quantity) * 2_500n;
    await buyer.api(
      'buyListing',
      { params: { id: listing.id }, body: { quantity, unitMinor: '2500' } },
      once(),
    );
    expect(await world.balance(buyer)).toBe(60_000_000n - price);
    expect(await world.balance(owner)).toBe(cash + price - (price * 2n) / 100n);
    const after = await details(owner, id);
    expect(after.sharePpm).toBe(900_000);
    expect((await details(buyer, id)).sharePpm).toBe(100_000);
    expect(after.holders.reduce((sum, holder) => sum + holder.sharePpm, 0)).toBe(1_000_000);
    // خزينة الشركة ما تأثرت ببيع بين الملاك.
    expect(after.cashMinor).toBe(before.cashMinor);
  });
});

describe('قرارات الملاك', () => {
  it('زيادة رأس المال تنقل المبلغ للخزينة، وتعيين مدير، وإقفال يصفي للملاك', async () => {
    const owner = await world.player('بندر', 80_000_000n);
    const manager = await world.player('نايف');
    const { id } = await found(owner, 'trade', 10_000_000n, 'قرارات');
    const cash = BigInt((await details(owner, id)).cashMinor);
    const raised = await owner.api(
      'propose',
      { params: { id }, body: { kind: 'raise', amountMinor: '5000000' } },
      once(),
    );
    expect(raised.status).toBe('done');
    expect(BigInt((await details(owner, id)).cashMinor)).toBe(cash + 5_000_000n);

    const named = await owner.api(
      'propose',
      { params: { id }, body: { kind: 'ceo', publicNo: manager.publicNo } },
      once(),
    );
    expect(named.status).toBe('done');
    const seen = await details(manager, id);
    expect(seen.permissions).toContain('manage');
    expect(seen.sharePpm).toBe(0);
    // المدير ما يقفل الشركة ولا يبيعها.
    expect(
      (await rejection(manager.api('propose', { params: { id }, body: { kind: 'close' } }, once())))
        .code,
    ).toBe('FORBIDDEN');

    const wallet = await world.balance(owner);
    const left = BigInt((await details(owner, id)).cashMinor);
    const closed = await owner.api('propose', { params: { id }, body: { kind: 'close' } }, once());
    expect(closed.status).toBe('done');
    expect(await world.balance(owner)).toBe(wallet + left);
    const { companies } = await owner.api('companies', {});
    expect(companies.some((item) => item.id === id)).toBe(false);
  });

  it('استحواذ كامل ثم اندماج: النقد والفروع تنتقل مرة وحدة، والبائع أخذ ثمنه', async () => {
    const first = await world.player('الأول', 80_000_000n);
    const second = await world.player('الثاني', 80_000_000n);
    const big = await found(first, 'trade', 40_000_000n, 'الكبيرة');
    const small = await found(second, 'trade', 10_000_000n, 'الصغيرة');
    const branch = await open(second, small.id, 'trade', 'riyadh_malaz');
    const merge = () =>
      first.api(
        'propose',
        { params: { id: small.id }, body: { kind: 'merge', intoId: big.id } },
        once(),
      );
    expect((await rejection(merge())).code).toBe('NOT_FOUND');
    const { lots } = await details(second, small.id);
    const listing = await second.api(
      'createListing',
      {
        body: {
          kind: 'shares',
          assetId: small.id,
          quantity: lots.total,
          unitMinor: '1200',
          negotiable: false,
          detail: '',
        },
      },
      once(),
    );
    await first.api(
      'buyListing',
      {
        params: { id: listing.id },
        body: { quantity: lots.total, unitMinor: '1200', companyId: big.id },
      },
      once(),
    );
    const cashBefore =
      BigInt((await details(first, big.id)).cashMinor) +
      BigInt((await details(first, small.id)).cashMinor);
    // التابعة يسيطر عليها مالك الأم، وقيمتها محسوبة داخل الأم.
    const parent = await details(first, big.id);
    expect(BigInt(parent.assets.sharesMinor)).toBeGreaterThan(0n);
    expect(parent.holdings).toMatchObject([
      { company: { id: small.id }, sharePpm: 1_000_000, valueMinor: parent.assets.sharesMinor },
    ]);
    expect((await details(first, small.id)).holders[0]?.companyId).toBe(big.id);
    expect((await merge()).status).toBe('done');
    const merged = await details(first, big.id);
    const drift = cashBefore - BigInt(merged.cashMinor);
    expect(drift).toBeGreaterThanOrEqual(0n);
    expect(drift).toBeLessThan(5_000n);
    expect(merged.branches.some((item) => item.id === branch.id)).toBe(true);
    expect(merged.assets.sharesMinor).toBe('0');
    const { companies } = await second.api('companies', {});
    expect(companies.some((item) => item.id === small.id)).toBe(false);
  });

  it('التصويت: الساكت ما يوقف زيادة رأس المال، لكن الإقفال يحتاج أغلبية كل الحصص', async () => {
    const founder = await world.player('مؤسس', 40_000_000n);
    const partner = await world.player('شريك', 40_000_000n);
    const { id } = await founder.api(
      'foundCompany',
      {
        body: {
          name: 'تصويت الشركاء',
          sector: 'trade',
          form: 'llc',
          logo: 'store',
          colour: '#0B7A5E',
          bio: '',
          contributionMinor: '5000000',
          sharePpm: 500_000,
          partners: [
            { publicNo: partner.publicNo, sharePpm: 500_000, contributionMinor: '5000000' },
          ],
        },
      },
      once(),
    );
    await partner.api('answerInvite', { params: { id }, body: { accept: true } }, once());
    const propose = (body: { kind: 'raise'; amountMinor: string } | { kind: 'close' }) =>
      founder.api('propose', { params: { id }, body }, once());
    const latest = async () => (await details(founder, id)).proposals[0]!;

    // معارضة نصف الحصص تسقط القرار فوراً، والمحجوز يرجع.
    const wallet = await world.balance(founder);
    const refused = await propose({ kind: 'raise', amountMinor: '3000000' });
    expect([refused.status, refused.approvePpm]).toEqual(['open', 500_000]);
    await partner.api('vote', { params: { id: refused.id }, body: { approve: false } });
    expect((await latest()).status).toBe('rejected');
    expect(await world.balance(founder)).toBe(wallet);

    const closing = await propose({ kind: 'close' });
    expect(closing.status).toBe('open');
    await pass(25, 1);
    expect((await latest()).status).toBe('rejected');
    expect((await details(founder, id)).company.status).toBe('active');

    await propose({ kind: 'raise', amountMinor: '3000000' });
    await pass(25, 1);
    expect((await latest()).status).toBe('done');
    expect((await details(founder, id)).sharePpm).toBeGreaterThan(500_000);
    expect(await world.balance(founder)).toBe(wallet - 3_000_000n);
  });
});

describe('بضاعة الفروع', () => {
  it('شحنة على بضاعة موجودة تجمع الكمية والتكلفة، وجودتها متوسط موزون', async () => {
    const owner = await world.player('مخزن', 80_000_000n);
    const { branch } = await shopWith(owner, 'shoes', 100);
    const stockNow = async () =>
      (await owner.api('branch', { params: { id: branch.id } })).stock.find(
        (item) => item.goodId === 'shoes',
      )!;
    // نوقف البيع عشان ما يتغير المخزون بين القرايتين.
    await owner.api('updateBranch', { params: { id: branch.id }, body: { paused: true } });
    const before = await stockNow();
    const { shipment } = await order(owner, branch.id, 'shoes', 300);
    await pass(3);
    const parcel = (await owner.api('branch', { params: { id: branch.id } })).shipments.find(
      ({ id }) => id === shipment.id,
    )!;
    await owner.api('receiveShipment', { params: { id: shipment.id } }, once());
    const after = await stockNow();
    const units = parcel.quantity - parcel.damaged;
    expect(after.quantity).toBe(before.quantity + units);
    expect(after.quality).toBe(
      Math.round(
        (before.quality * before.quantity + parcel.quality * units) / (before.quantity + units),
      ),
    );
    expect(BigInt(after.valueMinor)).toBeGreaterThan(BigInt(before.valueMinor));
  });

  it('شركة تشتري بضاعة شركة ثانية وتوصل فرعها شحنة واحدة بنفس الرقم عند الطرفين', async () => {
    const seller = await world.player('مورد', 80_000_000n);
    const buyer = await world.player('تاجر', 80_000_000n);
    const from = await shopWith(seller, 'headphones', 200);
    const to = await shopWith(buyer, 'shoes', 1);
    const row = (await seller.api('branch', { params: { id: from.branch.id } })).stock.find(
      (item) => item.goodId === 'headphones',
    )!;
    const listing = await seller.api(
      'createListing',
      {
        body: {
          kind: 'stock',
          assetId: row.id,
          quantity: 50,
          unitMinor: '15000',
          negotiable: false,
          detail: '',
          companyId: from.company.id,
        },
      },
      once(),
    );
    await buyer.api(
      'buyListing',
      {
        params: { id: listing.id },
        body: {
          quantity: 50,
          unitMinor: '15000',
          companyId: to.company.id,
          branchId: to.branch.id,
        },
      },
      once(),
    );
    const mine = (await buyer.api('shipments', {})).items.find((item) => item.kind === 'trade')!;
    const theirs = (await seller.api('shipments', {})).items.find((item) => item.kind === 'trade')!;
    expect([theirs.reference, theirs.canReceive]).toEqual([mine.reference, false]);
    expect(mine).toMatchObject({ goodId: 'headphones', quantity: 50, status: 'transit' });
    // الفرع الموقوف يستلم وما يبيع، فالكمية تنقاس بدقة.
    await buyer.api('updateBranch', { params: { id: to.branch.id }, body: { paused: true } });
    await pass(6, 0.5);
    const arrived = (await buyer.api('shipments', {})).items.find(({ id }) => id === mine.id)!;
    expect(arrived.status).toBe('received');
    const stock = (await buyer.api('branch', { params: { id: to.branch.id } })).stock;
    expect(stock.find((item) => item.goodId === 'headphones')?.quantity).toBe(50);
  });

  it('طلب دولي بجماركه، وإرجاع جزء، ونقل بين فرعين، وكل كمية لها أثر واحد', async () => {
    const owner = await world.player('مستورد', 200_000_000n);
    const company = await found(owner, 'trade', 80_000_000n, 'استيراد');
    const one = await open(owner, company.id, 'trade', 'riyadh_olaya');
    const two = await open(owner, company.id, 'trade', 'riyadh_malaz');
    const { quotes } = await owner.api('supplyQuotes', {
      params: { id: one.id },
      query: { goodId: 'phone', quantity: 40, insured: 'true' },
    });
    const abroad = quotes.find((item) => item.source === 'international')!;
    const local = quotes.find((item) => item.source === 'local')!;
    expect(BigInt(abroad.dutiesMinor)).toBeGreaterThan(0n);
    expect(abroad.minutes).toBeGreaterThan(local.minutes);
    expect(BigInt(abroad.insuranceMinor)).toBeGreaterThan(0n);

    const { shipment } = await order(owner, one.id, 'phone', 40, 'international');
    await pass(abroad.minutes / 60 + 6, 1);
    const landed = (await owner.api('shipments', {})).items.find(({ id }) => id === shipment.id)!;
    expect(landed.status).toBe('arrived');
    await owner.api('receiveShipment', { params: { id: shipment.id } }, once());
    // استلام ثانٍ لنفس الشحنة مرفوض.
    const twice = await rejection(
      owner.api('receiveShipment', { params: { id: shipment.id } }, once()),
    );
    expect(twice.status).toBeGreaterThanOrEqual(400);
    await owner.api('updateBranch', { params: { id: one.id }, body: { paused: true } });
    const held = (await owner.api('branch', { params: { id: one.id } })).stock.find(
      (item) => item.goodId === 'phone',
    )!;
    const arrived = held.quantity;
    expect(arrived).toBe(40 - landed.damaged);

    await owner.api(
      'moveStock',
      {
        params: { id: one.id },
        body: { toBranchId: two.id, goodId: 'phone', quantity: 10 },
      },
      once(),
    );
    const moving = (await owner.api('shipments', {})).items.find(
      (item) => item.kind === 'transfer',
    )!;
    expect(moving.quantity).toBe(10);
    await owner.api('updateBranch', { params: { id: two.id }, body: { paused: true } });
    // النقل بين فروعك يدخل المخزون بوصوله، ما يحتاج فحص.
    await pass(4, 0.5);
    const stockOf = async (id: string) =>
      (await owner.api('branch', { params: { id } })).stock.find((item) => item.goodId === 'phone')
        ?.quantity ?? 0;
    expect((await stockOf(one.id)) + (await stockOf(two.id))).toBe(arrived);
  });

  it('إرجاع شحنة محلية قبل وقتها يرجع ثمنها للخزينة', async () => {
    const owner = await world.player('مرجع', 80_000_000n);
    const company = await found(owner, 'trade', 40_000_000n, 'مرتجع');
    const branch = await open(owner, company.id, 'trade', 'riyadh_malaz');
    const { shipment } = await order(owner, branch.id, 'shoes', 60);
    await pass(3, 0.25);
    await owner.api('receiveShipment', { params: { id: shipment.id } }, once());
    await owner.api('updateBranch', { params: { id: branch.id }, body: { paused: true } });
    const view = (await owner.api('shipments', {})).items.find(({ id }) => id === shipment.id)!;
    expect(view.canReturn).toBe(true);
    const cash = BigInt((await details(owner, company.id)).cashMinor);
    await owner.api(
      'returnShipment',
      { params: { id: shipment.id }, body: { quantity: 20 } },
      once(),
    );
    expect(BigInt((await details(owner, company.id)).cashMinor)).toBeGreaterThan(cash);
    const left = (await owner.api('branch', { params: { id: branch.id } })).stock.find(
      (item) => item.goodId === 'shoes',
    )!;
    expect(left.quantity).toBeLessThanOrEqual(40);
  });
});

describe('بيع فرع كامل', () => {
  it('ينتقل بمخزونه لشركة من نفس النشاط، والمال بين الشركتين', async () => {
    const seller = await world.player('بائع الفرع', 80_000_000n);
    const buyer = await world.player('مشتري الفرع', 80_000_000n);
    const from = await shopWith(seller, 'watch', 5);
    const into = await found(buyer, 'trade', 40_000_000n, 'توسع');
    const other = await found(buyer, 'food', 20_000_000n, 'نشاط ثاني');
    const listing = await seller.api(
      'createListing',
      {
        body: {
          kind: 'branch',
          assetId: from.branch.id,
          quantity: 1,
          unitMinor: '6000000',
          negotiable: true,
          detail: '',
          companyId: from.company.id,
        },
      },
      once(),
    );
    const wrong = await rejection(
      buyer.api(
        'buyListing',
        {
          params: { id: listing.id },
          body: { quantity: 1, unitMinor: '6000000', companyId: other.id },
        },
        once(),
      ),
    );
    expect(wrong.code).toBe('NOT_SUITABLE');
    const [sellerCash, buyerCash] = [
      BigInt((await details(seller, from.company.id)).cashMinor),
      BigInt((await details(buyer, into.id)).cashMinor),
    ];
    await buyer.api(
      'buyListing',
      {
        params: { id: listing.id },
        body: { quantity: 1, unitMinor: '6000000', companyId: into.id },
      },
      once(),
    );
    expect(BigInt((await details(buyer, into.id)).cashMinor)).toBe(buyerCash - 6_000_000n);
    // الفرق مصروف التشغيل المستحق على البائع إلى لحظة البيع.
    const gap =
      sellerCash + 5_880_000n - BigInt((await details(seller, from.company.id)).cashMinor);
    expect(gap).toBeGreaterThanOrEqual(0n);
    expect(gap).toBeLessThan(5_000n);
    const moved = await buyer.api('branch', { params: { id: from.branch.id } });
    expect(moved.company.id).toBe(into.id);
    expect(moved.stock.find((item) => item.goodId === 'watch')?.quantity).toBe(5);
    expect((await details(seller, from.company.id)).branches).toHaveLength(0);
  });
});

describe('الوصفات والتراخيص', () => {
  it('التطوير يقلل الهدر، والمرخص له يستعمله ويدفع إتاوة من إنتاجه', async () => {
    const maker = await world.player('مخترع', 400_000_000n);
    const user = await world.player('مصنع ثاني', 400_000_000n);
    const lab = await found(maker, 'industry', 150_000_000n, 'مصنع التطوير');
    await open(maker, lab.id, 'industry', 'riyadh_sulay');
    const plant = await found(user, 'industry', 150_000_000n, 'مصنع المرخص');
    const line = await open(user, plant.id, 'industry', 'riyadh_sulay');
    const [first] = (await details(maker, lab.id)).research;
    expect(first).toBeDefined();
    await maker.api(
      'research',
      {
        params: { id: lab.id },
        body: { recipe: first!.recipe, priceMinor: first!.priceMinor! },
      },
      once(),
    );
    const better = (await details(maker, lab.id)).research.find(
      ({ recipe }) => recipe === first!.recipe,
    )!;
    expect(better.level).toBe(first!.level + 1);
    expect(better.wastePct).toBeLessThan(first!.wastePct);

    const { publicNo } = (await details(user, plant.id)).company;
    const offer = await maker.api('offerLicence', {
      params: { id: lab.id },
      body: { companyNo: publicNo, recipe: first!.recipe, royaltyBps: 1_000 },
    });
    await user.api('answerLicence', { params: { id: offer.id }, body: { accept: true } });
    const recipe = (await user.api('branch', { params: { id: line.id } })).recipes.find(
      (item) => item.id === first!.recipe,
    )!;
    expect(recipe.licenceId).toBe(offer.id);
    expect(recipe.wastePct).toBe(better.wastePct);
    for (const input of recipe.inputs) {
      const { shipment } = await order(user, line.id, input.goodId, Math.ceil(input.need * 2));
      await pass(3, 0.5);
      const parcel = (await user.api('shipments', {})).items.find(({ id }) => id === shipment.id)!;
      if (parcel.canReceive) {
        await user.api('receiveShipment', { params: { id: shipment.id } }, once());
      }
    }
    const before = BigInt((await details(maker, lab.id)).cashMinor);
    await user.api(
      'startRun',
      { params: { id: line.id }, body: { recipe: first!.recipe, batches: 1 } },
      once(),
    );
    await pass(recipe.minutes / 60 + 0.5, 0.5);
    const paid = (await details(maker, lab.id)).licences[0]!;
    expect(BigInt(paid.paidMinor)).toBeGreaterThan(0n);
    // الإتاوة وصلت خزينة صاحب الوصفة، ومعها مصاريف يومه المعتادة.
    expect(BigInt((await details(maker, lab.id)).cashMinor)).not.toBe(before);
    await maker.api('answerLicence', { params: { id: offer.id }, body: { accept: false } });
    expect((await details(user, plant.id)).licences).toHaveLength(0);
    // بلا رخصة ترجع الوصفة لمستواه هو.
    const own = (await user.api('branch', { params: { id: line.id } })).recipes.find(
      (item) => item.id === first!.recipe,
    )!;
    expect([own.licenceId, own.wastePct]).toEqual([null, first!.wastePct]);
  });
});

describe('حذف حساب صاحب شركة', () => {
  it('ينباع اللي يملكه وتنتهي منشآته بلا قيد معلق', async () => {
    const owner = await world.player('مودع', 80_000_000n);
    const shop = await shopWith(owner, 'perfume', 10);
    await setCash(shop.company.id, 9_000_000n);
    await owner.api('deleteAccount', { body: { password: PASSWORD, confirm: 'احذف حسابي' } });
    const row = await world.db
      .selectFrom('companies')
      .select('status')
      .where('id', '=', shop.company.id)
      .executeTakeFirstOrThrow();
    expect(row.status).toBe('closed');
  });
});
