/** بيع الجملة للسوق: السعر ينزل كل ما أغرق اللاعبون المدينة بالسلعة نفسها في يوم واحد. */
import { goodOf, localMinor, wholesaleMinor } from '@sumu/economy';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { invariant } from '../errors.ts';
import { book, dayKey } from './books.ts';
import type { BranchRow, CompanyRow } from './companies.ts';
import { company as firm, type Settled, settle } from './party.ts';
import { type StockRow, takeStock } from './stock.ts';

/** ما يستوعبه السوق بالسعر الكامل من كل سلعة في اليوم: 150 ألف ريال. */
const ABSORB_RIYALS = 150_000;

/** سعر الجملة الآن: 95% من سعر المورد، وينزل إلى 60% عند ثلاثة أضعاف الاستيعاب. */
export async function wholesalePrice(
  db: DbOrTrx,
  worldId: string,
  cityId: string,
  goodId: string,
  now: Date,
): Promise<bigint> {
  const item = goodOf(goodId);
  invariant(item !== undefined, `unknown good ${goodId}`);
  const sold = await db
    .selectFrom('wholesale_days')
    .select('value_minor')
    .where('world_id', '=', worldId)
    .where('city_id', '=', cityId)
    .where('good_id', '=', goodId)
    .where('day_key', '=', dayKey(now))
    .executeTakeFirst();
  const absorb = localMinor(ABSORB_RIYALS, cityId);
  const flood = Math.min(3, Number(sold?.value_minor ?? 0n) / Number(absorb));
  const bps = BigInt(Math.round(9_500 - (3_500 * flood) / 3));
  const price = (wholesaleMinor(item, cityId, now) * bps) / 10_000n;
  return price > 0n ? price : 1n;
}

/** يبيع كمية من صف مخزون مقفل ويسجل الإيراد وتكلفته. */
export async function sellGoods(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  branch: Pick<BranchRow, 'id' | 'name' | 'city_id' | 'world_id'>,
  row: StockRow,
  units: number,
  key: string,
): Promise<{ moved: Settled; totalMinor: bigint }> {
  const now = deps.clock.now();
  const price = await wholesalePrice(trx, branch.world_id, branch.city_id, row.good_id, now);
  const totalMinor = price * BigInt(units);
  const cost = await takeStock(trx, deps, row, units);
  const moved = await settle(trx, deps, {
    worldId: branch.world_id,
    kind: 'wholesale',
    dedupeKey: `wholesale:${branch.id}:${row.good_id}:${key}`,
    currency: company.currency,
    from: { system: 'market' },
    to: firm(company.id),
    amountMinor: totalMinor,
    fromKind: 'inventory_sale',
    toKind: 'inventory_sale',
    subject: `${goodOf(row.good_id)?.name ?? row.good_id} × ${units.toLocaleString('en-US')}`,
  });
  await trx
    .insertInto('wholesale_days')
    .values({
      world_id: branch.world_id,
      city_id: branch.city_id,
      good_id: row.good_id,
      day_key: dayKey(now),
      value_minor: totalMinor,
    })
    .onConflict((oc) =>
      oc.columns(['world_id', 'city_id', 'good_id', 'day_key']).doUpdateSet((eb) => ({
        value_minor: eb('wholesale_days.value_minor', '+', totalMinor),
      })),
    )
    .execute();
  const unit = { worldId: branch.world_id, companyId: company.id, branchId: branch.id };
  await book(trx, unit, now, 'sales', totalMinor, units);
  await book(trx, unit, now, 'cogs', -cost);
  return { moved, totalMinor };
}
