/**
 * مخزون الفرع بمتوسط التكلفة الموزون (القسم 20).
 *
 * كل إضافة وسحب يقفل صف السلعة أول، فآخر حبة تروح لمشترٍ واحد ولا ينزل المخزون تحت الصفر.
 * تكلفة السحب تُحسب من الإجمالي، وآخر وحدة تاخذ الباقي كله، فلا تضيع هللة.
 */
import type { Selectable } from 'kysely';
import type { DB } from '../db/schema.ts';
import type { Deps, Trx } from '../deps.ts';
import { AppError } from '../errors.ts';
import { newId } from '../util/ids.ts';

export type StockRow = Selectable<DB['stock_items']>;

export const costOf = (row: Pick<StockRow, 'quantity' | 'cost_minor'>, units: number): bigint =>
  row.quantity === 0
    ? 0n
    : units >= row.quantity
      ? row.cost_minor
      : (row.cost_minor * BigInt(units) + BigInt(row.quantity) / 2n) / BigInt(row.quantity);

export const unitCost = (row: Pick<StockRow, 'quantity' | 'cost_minor'>): bigint => costOf(row, 1);
export const freeUnits = (row: Pick<StockRow, 'quantity' | 'reserved'>): number =>
  row.quantity - row.reserved;

export function lockStock(
  trx: Trx,
  branchId: string,
  goodId: string,
): Promise<StockRow | undefined> {
  return trx
    .selectFrom('stock_items')
    .selectAll()
    .where('branch_id', '=', branchId)
    .where('good_id', '=', goodId)
    .forUpdate()
    .executeTakeFirst();
}

export async function addStock(
  trx: Trx,
  deps: Deps,
  input: {
    readonly worldId: string;
    readonly companyId: string;
    readonly branchId: string;
    readonly goodId: string;
    readonly units: number;
    readonly costMinor: bigint;
    readonly quality: number;
  },
): Promise<void> {
  if (input.units <= 0) return;
  const now = deps.clock.now();
  await trx
    .insertInto('stock_items')
    .values({
      id: newId(deps),
      world_id: input.worldId,
      company_id: input.companyId,
      branch_id: input.branchId,
      good_id: input.goodId,
      quantity: input.units,
      cost_minor: input.costMinor,
      quality: input.quality,
      updated_at: now,
    })
    .onConflict((oc) =>
      oc.columns(['branch_id', 'good_id']).doUpdateSet((eb) => ({
        quantity: eb('stock_items.quantity', '+', input.units),
        cost_minor: eb('stock_items.cost_minor', '+', input.costMinor),
        // جودة الخليط متوسط موزون بالكمية.
        quality: eb.fn<number>('round', [
          eb(
            eb(
              eb(eb.ref('stock_items.quality'), '*', eb.ref('stock_items.quantity')),
              '+',
              input.quality * input.units,
            ),
            '/',
            eb(eb.cast<number>('stock_items.quantity', 'numeric'), '+', input.units),
          ),
        ]),
        updated_at: now,
      })),
    )
    .execute();
}

/** يسحب من الحر، أو من المحجوز لعرض سابق. يعيد تكلفة المسحوب. */
export async function takeStock(
  trx: Trx,
  deps: Deps,
  row: StockRow,
  units: number,
  from: 'free' | 'reserved' = 'free',
): Promise<bigint> {
  const usable = from === 'free' ? freeUnits(row) : row.reserved;
  if (units <= 0 || units > usable) {
    throw new AppError('NO_STOCK', { have: usable, need: units });
  }
  const cost = costOf(row, units);
  await trx
    .updateTable('stock_items')
    .set({
      quantity: row.quantity - units,
      reserved: from === 'free' ? row.reserved : row.reserved - units,
      cost_minor: row.cost_minor - cost,
      updated_at: deps.clock.now(),
    })
    .where('id', '=', row.id)
    .execute();
  return cost;
}
