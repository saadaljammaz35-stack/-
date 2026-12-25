/**
 * مؤشرات الاقتصاد (القسم 35): مصادر العملة ومصارفها والعرض النقدي، يوم بيوم من الدفتر نفسه.
 * اللي ينتقل بين اللاعبين وشركاتهم وأنديتهم صافيه صفر، فما ينحسب خلق أموال.
 */
import type { RouteOutput } from '@sumu/contracts';
import { CONTEST_PRIZES, type CurrencyCode, civilDateKey, instantOf, RIYADH } from '@sumu/economy';
import { sql } from 'kysely';
import type { Deps, Trx } from '../deps.ts';
import { type AdminActor, requirePermission } from './admin.ts';
import { playWorld } from './play-world.ts';

const DAY = 86_400_000;
/** أيام الدورة الوحدة، عشان ينحسب متوسط الجوائز لليوم. */
const CYCLE_DAYS = { daily: 1, weekly: 7, monthly: 365 / 12, yearly: 365 } as const;

const startOf = (key: string): Date => {
  const [year = 0, month = 1, day = 1] = key.split('-').map(Number);
  return instantOf({ year, month, day, hour: 0, minute: 0, second: 0 }, RIYADH);
};

/** يسجل يوم واحد منتهي ما انسجل، ويرجع true لو باقي غيره. */
export async function recordDay(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const worldId = await playWorld({ ...deps, db: trx });
  const last = await trx
    .selectFrom('economy_days')
    .select((eb) => eb.fn.max('day_key').as('key'))
    .where('world_id', '=', worldId)
    .executeTakeFirst();
  let from: Date;
  if (last?.key) from = new Date(startOf(last.key).getTime() + DAY);
  else {
    const first = await trx
      .selectFrom('ledger_transactions')
      .select((eb) => eb.fn.min('posted_at').as('at'))
      .where('world_id', '=', worldId)
      .executeTakeFirst();
    if (!first?.at) return false;
    from = startOf(civilDateKey(first.at, RIYADH));
  }
  const to = new Date(from.getTime() + DAY);
  if (to > now) return false;
  const key = civilDateKey(from, RIYADH);

  await sql`
    insert into economy_days (world_id, day_key, active_players, recorded_at)
    select ${worldId}, ${key}, count(distinct c.id)::int, ${now}
      from sessions s join characters c on c.user_id = s.user_id
     where c.world_id = ${worldId} and s.last_seen_at >= ${from} and s.created_at < ${to}
  `.execute(trx);
  await sql`
    insert into economy_flows (world_id, day_key, currency, kind, entries, net_minor)
    select ${worldId}, ${key}, p.currency, t.kind, count(*)::int, sum(p.amount_minor)
      from ledger_transactions t
      join ledger_postings p on p.transaction_id = t.id
      join ledger_accounts a on a.id = p.account_id and a.kind in ('customer', 'company', 'club')
     where t.world_id = ${worldId} and t.posted_at >= ${from} and t.posted_at < ${to}
     group by p.currency, t.kind
  `.execute(trx);
  // رصيد نهاية اليوم = الرصيد الحالي ناقص كل اللي تحرك بعد نهايته.
  await sql`
    insert into economy_supply (world_id, day_key, currency, minor)
    select ${worldId}, ${key}, a.currency, sum(a.balance_minor) - coalesce(max(later.minor), 0)
      from ledger_accounts a
      left join (
        select p.currency, sum(p.amount_minor) as minor
          from ledger_transactions t
          join ledger_postings p on p.transaction_id = t.id
          join ledger_accounts l on l.id = p.account_id and l.kind in ('customer', 'company', 'club')
         where t.world_id = ${worldId} and t.posted_at >= ${to}
         group by p.currency
      ) later on later.currency = a.currency
     where a.world_id = ${worldId} and a.kind in ('customer', 'company', 'club')
     group by a.currency
  `.execute(trx);
  return to.getTime() + DAY <= now.getTime();
}

export async function economyReport(
  deps: Deps,
  actor: AdminActor,
  { days, currency }: { readonly days: number; readonly currency: CurrencyCode },
): Promise<RouteOutput<'adminEconomy'>> {
  requirePermission(actor, 'ledger.read');
  const { db } = deps;
  const worldId = await playWorld(deps);
  const rows = await db
    .selectFrom('economy_days as d')
    .leftJoin('economy_supply as s', (join) =>
      join
        .onRef('s.world_id', '=', 'd.world_id')
        .onRef('s.day_key', '=', 'd.day_key')
        .on('s.currency', '=', currency),
    )
    .select(['d.day_key', 'd.active_players', 's.minor'])
    .where('d.world_id', '=', worldId)
    .orderBy('d.day_key', 'desc')
    .limit(days)
    .execute();
  const first = rows.at(-1)?.day_key;
  const flows =
    first === undefined
      ? []
      : await db
          .selectFrom('economy_flows')
          .select((eb) => [
            'kind',
            eb.fn.sum<bigint>('entries').as('entries'),
            eb.fn.sum<string>('net_minor').as('net'),
          ])
          .where('world_id', '=', worldId)
          .where('currency', '=', currency)
          .where('day_key', '>=', first)
          .groupBy('kind')
          .execute();
  const prizes = Object.entries(CYCLE_DAYS).reduce(
    (sum, [cycle, length]) =>
      sum + Number(CONTEST_PRIZES[cycle as keyof typeof CYCLE_DAYS].poolMinor) / length,
    0,
  );
  return {
    currency,
    days: rows.toReversed().map((row) => ({
      day: row.day_key,
      supplyMinor: (row.minor ?? 0n).toString(),
      activePlayers: row.active_players,
    })),
    flows: flows
      .map(({ kind, entries, net }) => ({ kind, entries: Number(entries), netMinor: String(net) }))
      .sort((a, b) => Number(BigInt(b.netMinor) - BigInt(a.netMinor))),
    prizesPerDayMinor: String(Math.round(prizes)),
  };
}
