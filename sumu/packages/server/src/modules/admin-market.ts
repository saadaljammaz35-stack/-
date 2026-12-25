import type { RouteOutput } from '@sumu/contracts';
import { cityCurrency, GOODS, shopPriceMinor, wholesaleMinor } from '@sumu/economy';
import { sql } from 'kysely';
import type { Deps } from '../deps.ts';
import { found } from '../errors.ts';
import { type AdminActor, requirePermission } from './admin.ts';
import { dayKey } from './books.ts';
import { changeBps } from './companies.ts';
import { playWorld } from './play-world.ts';

type Tally = Record<string, bigint | number | null> & { good_id: string };

/** السلع والمخزون والبيع في مدينة (القسم 34)، مجمّعة بدون أسماء لاعبين ولا شركات. */
export async function adminMarket(
  deps: Deps,
  actor: AdminActor,
  cityId: string,
): Promise<RouteOutput<'adminMarket'>> {
  requirePermission(actor, 'market.read');
  const now = deps.clock.now();
  const worldId = await playWorld(deps);
  const cities = await deps.db
    .selectFrom('cities')
    .select(['id', 'name_ar'])
    .orderBy('sort')
    .execute();
  found(cities.find(({ id }) => id === cityId));
  const table = async (query: ReturnType<typeof sql<Tally>>) =>
    new Map((await query.execute(deps.db)).rows.map((row) => [row.good_id, row]));
  const [stock, sales, transit, listed, wanted] = await Promise.all([
    table(sql<Tally>`
      select s.good_id, sum(s.quantity) as units,
             count(distinct s.branch_id) filter (where s.quantity > 0) as sellers
      from stock_items s join branches b on b.id = s.branch_id
      where s.world_id = ${worldId} and b.city_id = ${cityId} and b.status <> 'closed'
      group by s.good_id`),
    table(sql<Tally>`
      select x.product_id as good_id, sum(x.units) as units, sum(x.revenue_minor) as revenue,
             sum(x.missed) as missed
      from branch_sales x join branches b on b.id = x.branch_id
      where x.world_id = ${worldId} and b.city_id = ${cityId} and x.day_key = ${dayKey(now)}
      group by x.product_id`),
    table(sql<Tally>`
      select h.good_id, sum(h.quantity) as units
      from shipments h join branches b on b.id = h.buyer_branch
      where h.world_id = ${worldId} and b.city_id = ${cityId} and h.status = 'transit'
      group by h.good_id`),
    table(sql<Tally>`
      select good_id, count(*) as units from listings
      where world_id = ${worldId} and city_id = ${cityId} and status = 'open' and good_id is not null
      group by good_id`),
    table(sql<Tally>`
      select good_id, count(*) as units from buy_requests
      where world_id = ${worldId} and city_id = ${cityId} and status = 'open'
      group by good_id`),
  ]);
  const count = (from: Map<string, Tally>, id: string, name = 'units') =>
    Number(from.get(id)?.[name] ?? 0);
  return {
    cities: cities.map(({ id, name_ar: name }) => ({ id, name })),
    cityId,
    currency: cityCurrency(cityId),
    goods: GOODS.map((item) => ({
      id: item.id,
      name: item.name,
      category: item.category,
      priceMinor: shopPriceMinor(item, cityId, now).toString(),
      wholesaleMinor: wholesaleMinor(item, cityId, now).toString(),
      changeBps: changeBps(item.id, cityId, now),
      sellers: count(stock, item.id, 'sellers'),
      stockUnits: count(stock, item.id),
      transitUnits: count(transit, item.id),
      soldUnits: count(sales, item.id),
      soldMinor: String(sales.get(item.id)?.['revenue'] ?? 0),
      missedUnits: count(sales, item.id, 'missed'),
      listings: count(listed, item.id),
      wanted: count(wanted, item.id),
    })),
  };
}
