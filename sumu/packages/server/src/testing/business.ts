/** خطوات اقتصادية مشتركة بين الاختبارات، كلها عبر واجهة اللاعب نفسها. */
import { randomUUID } from 'node:crypto';
import { localMinor, SECTORS } from '@sumu/economy';
import { transact } from '../db/tx.ts';
import { addBelongings } from '../modules/belongings.ts';
import { runDueJobs } from '../modules/jobs.ts';
import { company as firm, settle } from '../modules/party.ts';
import { addStock } from '../modules/stock.ts';
import type { TestPlayer, TestWorld } from './index.ts';

export const once = () => ({ idempotencyKey: randomUUID() });

export const setupOf = (sector: string) =>
  localMinor(SECTORS[sector as keyof typeof SECTORS].equipment, 'riyadh').toString();

export function useBusiness(world: TestWorld) {
  const work = (worker = 'w1') => runDueJobs(world.deps, worker, 2_000);

  const business = {
    work,

    /** يمشي الساعة بخطوات ويشغّل الأعمال مثل الخادم. */
    async pass(hours: number, step = 0.25) {
      for (let left = hours; left > 0; left -= step) {
        world.clock.advance({ hours: Math.min(step, left) });
        await work();
      }
    },

    found: (owner: TestPlayer, sector: string, contributionMinor: bigint, name = 'شركة اختبار') =>
      owner.api(
        'foundCompany',
        {
          body: {
            name: `${name} ${randomUUID().slice(0, 4)}`,
            sector,
            form: 'sole',
            logo: 'store',
            colour: '#0B7A5E',
            bio: '',
            contributionMinor: contributionMinor.toString(),
            sharePpm: 1_000_000,
            partners: [],
          },
        },
        once(),
      ),

    /** يفتح فرعاً ويمشي الوقت إلى جاهزيته. */
    async open(
      owner: TestPlayer,
      companyId: string,
      sector: string,
      districtId: string,
      propertyId?: string,
    ) {
      const branch = await owner.api(
        'openBranch',
        {
          params: { id: companyId },
          body: { name: 'الفرع الأول', districtId, propertyId, setupMinor: setupOf(sector) },
        },
        once(),
      );
      await business.pass(0.25);
      return branch;
    },

    async hire(
      owner: TestPlayer,
      worker: TestPlayer,
      companyId: string,
      branchId: string,
      dailyWageMinor: string,
    ) {
      const job = await owner.api('postJob', {
        params: { id: companyId },
        body: { title: 'باريستا', branchId, dailyWageMinor, seats: 1, shift: [9, 18] },
      });
      const application = await worker.api('applyForJob', { body: { openingId: job.id } }, once());
      world.clock.advance({ seconds: 30 });
      const { answer } = await world.db
        .selectFrom('job_applications')
        .select('answer')
        .where('id', '=', application.id)
        .executeTakeFirstOrThrow();
      const offer = await worker.api('interview', {
        params: { id: application.id },
        body: { option: answer },
      });
      return worker.api(
        'acceptOffer',
        { params: { id: offer.id }, body: { leaveCurrent: false } },
        once(),
      );
    },

    async order(
      owner: TestPlayer,
      branchId: string,
      goodId: string,
      quantity: number,
      source: 'local' | 'international' = 'local',
    ) {
      const { quotes } = await owner.api('supplyQuotes', {
        params: { id: branchId },
        query: { goodId, quantity, insured: 'false' },
      });
      const quote = quotes.find((item) => item.source === source)!;
      const shipment = await owner.api(
        'orderSupply',
        {
          params: { id: branchId },
          body: { goodId, quantity, source, insured: false, totalMinor: quote.totalMinor },
        },
        once(),
      );
      return { quote, shipment };
    },

    /** يضبط نقد الشركة على مبلغ محدد بقيد متوازن مع السوق. */
    async setCash(companyId: string, targetMinor: bigint) {
      await transact(world.deps, async (trx) => {
        const row = await trx
          .selectFrom('ledger_accounts as l')
          .innerJoin('companies as c', 'c.ledger_account_id', 'l.id')
          .select(['l.balance_minor', 'c.world_id', 'c.currency'])
          .where('c.id', '=', companyId)
          .executeTakeFirstOrThrow();
        const gap = targetMinor - row.balance_minor;
        if (gap === 0n) return;
        const market = { system: 'market' as const };
        await settle(trx, world.deps, {
          worldId: row.world_id,
          kind: 'compensation',
          dedupeKey: `adjust:${randomUUID()}`,
          currency: row.currency,
          from: gap > 0n ? market : firm(companyId),
          to: gap > 0n ? firm(companyId) : market,
          amountMinor: gap > 0n ? gap : -gap,
          fromKind: 'operating_cost',
          toKind: 'company_capital',
          subject: 'ضبط اختبار',
        });
      });
    },

    give: (player: TestPlayer, goodId: string, units: number, costMinor: bigint) =>
      transact(world.deps, (trx) =>
        addBelongings(trx, world.deps, {
          worldId: player.me.world.id,
          characterId: player.characterId,
          goodId,
          units,
          costMinor,
        }),
      ),

    owned: async (player: TestPlayer, goodId: string) =>
      (await player.api('belongings', {})).items.find((item) => item.goodId === goodId),

    /** متجر للاعب مفتوح وفيه كمية محددة من سلعة. */
    async shopWith(owner: TestPlayer, goodId: string, units: number) {
      const company = await business.found(owner, 'trade', 20_000_000n, 'متجر');
      const branch = await business.open(owner, company.id, 'trade', 'riyadh_olaya');
      await transact(world.deps, (trx) =>
        addStock(trx, world.deps, {
          worldId: owner.me.world.id,
          companyId: company.id,
          branchId: branch.id,
          goodId,
          units,
          costMinor: BigInt(units) * 10_000n,
          quality: 70,
        }),
      );
      return { company, branch };
    },

    /** شركة بعاملين أجر كل واحد 5,000 يومياً، ونقدها مضبوط قبل 21:00 بعشر دقائق. */
    async shortCompany(cashMinor: bigint) {
      const owner = await world.player('صاحب شركة', 50_000_000n);
      const workers = [await world.player('عامل أول'), await world.player('عامل ثاني')];
      const day = new Date(world.clock.now().getTime() + 86_400_000);
      world.clock.set(`${day.toISOString().slice(0, 10)}T06:00:00Z`);
      await work();
      const company = await business.found(owner, 'food', 20_000_000n);
      const branch = await business.open(owner, company.id, 'food', 'riyadh_malaz');
      for (const player of workers) {
        await business.hire(owner, player, company.id, branch.id, '500000');
      }
      await owner.api('updateBranch', { params: { id: branch.id }, body: { staff: 0 } });
      // يوم كامل من التاسعة إلى التاسعة حتى يكون المستحق الأجر اليومي كاملاً.
      world.clock.set(`${world.clock.now().toISOString().slice(0, 10)}T18:00:05Z`);
      await work();
      world.clock.advance({ hours: 23, minutes: 50 });
      await work();
      await business.setCash(company.id, cashMinor);
      return { owner, workers, company, branch };
    },
  };
  return business;
}
