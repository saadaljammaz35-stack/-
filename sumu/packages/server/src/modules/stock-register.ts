/**
 * سجل ملاك السهم. شركات السوق الأصلية لها جدول مراكز، وشركة اللاعبين المدرجة سجلها هو سجل حصصها نفسه،
 * فلا توجد حصة بنسختين. المجموع يساوي الأسهم المصدرة بقيد في القاعدة، والمحجوز ما يزيد عن المملوك.
 */
import { type Selectable, sql } from 'kysely';
import type { HolderKind, PartyKind } from '../db/economy-tables.ts';
import type { DB } from '../db/schema.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { invariant } from '../errors.ts';

export type StockRow = Selectable<DB['stocks']>;
export interface Holder {
  readonly kind: HolderKind;
  readonly id: string;
}
export const SYSTEM_HOLDER: Holder = {
  kind: 'system',
  id: '00000000-0000-0000-0000-000000000000',
};

export interface Held {
  readonly shares: bigint;
  readonly reserved: bigint;
  readonly cost_minor: bigint;
}

type Registered = Pick<StockRow, 'id' | 'company_id' | 'world_id'>;
const registerOf = (stock: Registered) =>
  stock.company_id === null
    ? { table: sql.table('stock_positions'), key: sql.ref('stock_id'), id: stock.id }
    : { table: sql.table('company_shares'), key: sql.ref('company_id'), id: stock.company_id };

export async function heldBy(
  db: DbOrTrx,
  stock: Registered,
  holder: Holder,
  lock = false,
): Promise<Held> {
  const { table, key, id } = registerOf(stock);
  const { rows } = await sql<Held>`
    select shares, reserved, cost_minor from ${table}
     where ${key} = ${id} and holder_kind = ${holder.kind} and holder_id = ${holder.id}
     ${lock ? sql`for update` : sql``}`.execute(db);
  return rows[0] ?? { shares: 0n, reserved: 0n, cost_minor: 0n };
}

/** كل الملاك عدا مستثمري النظام. */
export async function realHolders(
  db: DbOrTrx,
  stock: Registered,
): Promise<{ kind: PartyKind; id: string; shares: bigint }[]> {
  const { table, key, id } = registerOf(stock);
  const { rows } = await sql<{ kind: PartyKind; id: string; shares: bigint }>`
    select holder_kind as kind, holder_id as id, shares from ${table}
     where ${key} = ${id} and holder_kind <> 'system'
     order by shares desc, holder_id`.execute(db);
  return rows;
}

/** حجز أسهم لأمر بيع، أو فكها بكمية سالبة. */
export async function reserveShares(
  trx: Trx,
  stock: Registered,
  holder: Holder,
  change: bigint,
): Promise<void> {
  if (change === 0n) return;
  const { table, key, id } = registerOf(stock);
  const { numAffectedRows } = await sql`
    update ${table} set reserved = reserved + ${change}
     where ${key} = ${id} and holder_kind = ${holder.kind} and holder_id = ${holder.id}`.execute(
    trx,
  );
  invariant(numAffectedRows === 1n, 'no holding to reserve');
}

/** يخصم أسهماً محجوزة من مالكها ويعيد نصيبها من تكلفته. */
export async function takeShares(
  trx: Trx,
  deps: Deps,
  stock: Registered,
  holder: Holder,
  shares: bigint,
): Promise<bigint> {
  const held = await heldBy(trx, stock, holder, true);
  invariant(held.reserved >= shares && held.shares >= shares, 'shares are not reserved');
  const { table, key, id } = registerOf(stock);
  if (held.shares === shares) {
    await sql`delete from ${table}
      where ${key} = ${id} and holder_kind = ${holder.kind} and holder_id = ${holder.id}`.execute(
      trx,
    );
    return held.cost_minor;
  }
  const cost = (held.cost_minor * shares) / held.shares;
  await sql`update ${table}
      set shares = shares - ${shares}, reserved = reserved - ${shares},
          cost_minor = cost_minor - ${cost}, updated_at = ${deps.clock.now()}
    where ${key} = ${id} and holder_kind = ${holder.kind} and holder_id = ${holder.id}`.execute(
    trx,
  );
  return cost;
}

export async function giveShares(
  trx: Trx,
  deps: Deps,
  stock: Registered,
  holder: Holder,
  shares: bigint,
  costMinor: bigint,
): Promise<void> {
  const { table, key, id } = registerOf(stock);
  await sql`
    insert into ${table} as held
      (world_id, ${key}, holder_kind, holder_id, shares, reserved, cost_minor, updated_at)
    values (${stock.world_id}, ${id}, ${holder.kind}, ${holder.id}, ${shares}, 0, ${costMinor}, ${deps.clock.now()})
    on conflict (${key}, holder_kind, holder_id) do update
      set shares = held.shares + excluded.shares,
          cost_minor = held.cost_minor + excluded.cost_minor,
          updated_at = excluded.updated_at`.execute(trx);
}

export async function addResult(
  trx: Trx,
  deps: Deps,
  stock: Registered,
  holder: { kind: PartyKind; id: string },
  change: { realised?: bigint; dividends?: bigint; fees?: bigint },
): Promise<void> {
  const { realised = 0n, dividends = 0n, fees = 0n } = change;
  if (realised === 0n && dividends === 0n && fees === 0n) return;
  await trx
    .insertInto('stock_results')
    .values({
      world_id: stock.world_id,
      stock_id: stock.id,
      holder_kind: holder.kind,
      holder_id: holder.id,
      realised_minor: realised,
      dividends_minor: dividends,
      fees_minor: fees,
      updated_at: deps.clock.now(),
    })
    .onConflict((oc) =>
      oc.columns(['stock_id', 'holder_kind', 'holder_id']).doUpdateSet((eb) => ({
        realised_minor: eb('stock_results.realised_minor', '+', realised),
        dividends_minor: eb('stock_results.dividends_minor', '+', dividends),
        fees_minor: eb('stock_results.fees_minor', '+', fees),
        updated_at: deps.clock.now(),
      })),
    )
    .execute();
}
