/**
 * الاختبارات الحدّية الإلزامية في القسم 35. الحالات اللي لها اختبار في ملف ثاني مكتوب مكانها في
 * docs/qa/BOUNDARIES.md، والباقي هنا. الاختبار الأخير يتأكد أن كل مكان مذكور هناك موجود فعلاً.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { once, useBusiness } from '../../packages/server/src/testing/business.ts';
import { PASSWORD, rejection, useWorld } from '@sumu/server/testing';
import { describe, expect, it } from 'vitest';

const world = useWorld();
const { work, pass, found, open, hire, order } = useBusiness(world);
const ROOT = join(import.meta.dirname, '../..');

describe('حدود القسم 35', () => {
  it('استعادتان من جهازين بنفس الرمز: وحدة تنجح، والثانية ما تغيّر كلمة المرور', async () => {
    const session = await world.api()('register', {
      body: {
        username: 'two_devices',
        password: PASSWORD,
        device: { name: 'الأول', platform: 'ios' },
      },
    });
    const recover = (name: string, newPassword: string) =>
      world.api()('recover', {
        body: {
          username: 'two_devices',
          recoveryCode: session.recoveryCode,
          newPassword,
          device: { name, platform: 'android' },
        },
      });
    const passwords = ['first-roof-77', 'second-roof-77'] as const;
    const results = await Promise.allSettled([
      recover('جهاز أ', passwords[0]),
      recover('جهاز ب', passwords[1]),
    ]);
    const won = results.findIndex(({ status }) => status === 'fulfilled');
    expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    const login = (password: string) =>
      world.api()('login', {
        body: { username: 'two_devices', password, device: { name: 'فحص', platform: 'web' } },
      });
    await login(passwords[won]!);
    expect((await rejection(login(passwords[1 - won]!))).code).toBe('BAD_CREDENTIALS');
    expect((await rejection(world.api(session.token)('me', {}))).code).toBe('UNAUTHENTICATED');
  });

  it('عقد بدأ قبل التاسعة بدقائق: أول راتب بجزء وقته، والثاني كامل، بلا زيادة ولا ضياع', async () => {
    world.clock.set('2026-07-10T06:00:00Z');
    await work();
    const [owner, worker] = [
      await world.player('صاحب محل', 60_000_000n),
      await world.player('جديد قبل التاسعة'),
    ];
    const company = await found(owner, 'food', 30_000_000n);
    const branch = await open(owner, company.id, 'food', 'riyadh_malaz');
    world.clock.set('2026-07-10T17:55:00Z');
    await work();
    const contract = await hire(owner, worker, company.id, branch.id, '144000');
    const minutes = (Date.parse('2026-07-10T18:00:00Z') - world.clock.now().getTime()) / 60_000;
    expect(minutes).toBeGreaterThan(4);
    expect(minutes).toBeLessThan(5);
    expect(contract.nextSalaryAt).toBe('2026-07-10T18:00:00.000Z');
    world.clock.set('2026-07-10T18:00:00Z');
    await Promise.all([work('w1'), work('w2')]);
    const first = await world.balance(worker);
    // 1,440 ريال في اليوم = ريال لكل دقيقة.
    expect(Number(first)).toBeCloseTo(minutes * 100, -1);
    world.clock.set('2026-07-11T18:00:00Z');
    await Promise.all([work('w1'), work('w2')]);
    const slips = (await worker.api('payslips', {})).payslips;
    expect(slips).toHaveLength(2);
    const due = slips.reduce((total, slip) => total + BigInt(slip.dueMinor), 0n);
    expect(await world.balance(worker)).toBe(due);
  });

  it('نجاح بلا وصول تنبيه: المستلم غير متصل، وإذا فتح لقى المبلغ وتنبيهاً واحداً', async () => {
    const [sender, receiver] = [
      await world.player('مرسل', 500_000n),
      await world.player('مستلم غايب'),
    ];
    const { lastSeq } = await receiver.api('home', {});
    const quote = await world.quote(sender, receiver, 100_000n);
    const key = once();
    const send = () => sender.api('confirmTransfer', { body: { quoteId: quote.id } }, key);
    const receipt = await send();
    // ضاع الرد والتنبيه: الإعادة ترجع الإيصال نفسه.
    expect((await send()).reference).toBe(receipt.reference);
    world.clock.advance({ hours: 30 });
    expect((await receiver.api('home', {})).account.ledgerMinor).toBe('100000');
    const inbox = (await receiver.api('notifications', { query: {} })).items;
    expect(inbox.filter(({ kind }) => kind === 'transfer_in')).toHaveLength(1);
    const missed = await receiver.api('events', { query: { after: lastSeq } });
    expect(missed.resync || missed.events.length > 0).toBe(true);
  });

  it('بيع المقر أثناء الغياب: اللي اكتمل قبله بأثره، والجارية تكمل بشروطها، وبعدها بدونه', async () => {
    const player = await world.player('باع مقره', 300_000_000n);
    const { items } = await player.api('properties', { query: { cityId: 'riyadh' } });
    const studio = items.find(({ type, priceMinor }) => type === 'studio' && priceMinor !== null)!;
    const params = { id: studio.id };
    await player.api('buyProperty', { params, body: { priceMinor: studio.priceMinor! } }, once());
    await player.api('setHeadquarters', { params, body: { on: true } });
    const started = await player.api('startFreelance', {});
    const [boosted, base] = [BigInt(started.cyclePayMinor), 5_000n];
    expect(boosted).toBeGreaterThan(base);
    world.clock.advance({ minutes: 90 });
    // المقر ما ينباع وهو شغّال: ينفك أول، والمحسوب قبل الفك بأثره.
    const { sellNowMinor } = await player.api('property', { params });
    const sell = () =>
      player.api('sellProperty', { params, body: { priceMinor: sellNowMinor } }, once());
    expect((await rejection(sell())).code).toBe('ASSET_BUSY');
    await player.api('setHeadquarters', { params, body: { on: false } });
    await sell();
    world.clock.advance({ minutes: 90 });
    await work();
    const view = await player.api('freelance', {});
    expect(view.hqFactorPpm).toBe(1_000_000);
    // الدورة الأولى قبل البيع والثانية كانت جارية وقته، والثالثة بدأت بعده.
    expect(view).toMatchObject({
      readyCycles: 3,
      readyMinor: (boosted * 2n + base).toString(),
    });
    await player.api('collectFreelance', {}, once());
    expect((await player.api('freelance', {})).readyMinor).toBe('0');
  });

  it('رد طلب بعد البيع: ما ينرد إلا الباقي، ومرة وحدة، والمباع حق مشتريه', async () => {
    const owner = await world.player('راد البضاعة', 80_000_000n);
    const company = await found(owner, 'trade', 40_000_000n, 'رد');
    const branch = await open(owner, company.id, 'trade', 'riyadh_malaz');
    const { shipment } = await order(owner, branch.id, 'shoes', 60);
    await pass(3, 0.25);
    const params = { id: shipment.id };
    await owner.api('receiveShipment', { params }, once());
    const buyer = await world.player('اشترى قبل الرد', 80_000_000n);
    const good = await buyer.api('marketGood', { params: { id: 'shoes' } });
    const store = good.stores.find(({ branchId }) => branchId === branch.id)!;
    const stockOf = async () =>
      (await owner.api('branch', { params: { id: branch.id } })).stock.find(
        ({ goodId }) => goodId === 'shoes',
      )?.quantity ?? 0;
    await buyer.api(
      'buyGood',
      {
        body: {
          goodId: 'shoes',
          quantity: 5,
          unitMinor: store.priceMinor,
          branchId: branch.id,
          delivery: false,
        },
      },
      once(),
    );
    await owner.api('updateBranch', { params: { id: branch.id }, body: { paused: true } });
    const left = await stockOf();
    expect(left).toBeLessThan(60);
    const refused = await rejection(
      owner.api('returnShipment', { params, body: { quantity: 60 } }, once()),
    );
    expect(refused.code).toBe('NO_STOCK');
    expect(await stockOf()).toBe(left);
    await owner.api('returnShipment', { params, body: { quantity: left } }, once());
    expect(await stockOf()).toBe(0);
    expect(
      (await rejection(owner.api('returnShipment', { params, body: { quantity: 1 } }, once())))
        .code,
    ).toBe('STAGE_PASSED');
  });
});

describe('docs/qa/BOUNDARIES.md', () => {
  it('كل حالة مذكورة لها اختبار موجود بنفس الاسم في الملف المذكور', () => {
    const rows = readFileSync(join(ROOT, 'docs/qa/BOUNDARIES.md'), 'utf8')
      .split('\n')
      .filter((line) => line.startsWith('| ') && line.includes('`'))
      .map((line) => line.split('|').map((cell) => cell.trim()));
    expect(rows).toHaveLength(22);
    for (const [, name, file, title] of rows) {
      const path = join(ROOT, file!.replaceAll('`', ''));
      expect(existsSync(path), `${name}: ${file}`).toBe(true);
      const text = readFileSync(path, 'utf8');
      expect(text.includes(title!), `${name}: ${title}`).toBe(true);
    }
  });
});
