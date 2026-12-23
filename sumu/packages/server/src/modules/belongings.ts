/** مقتنيات اللاعب: إضافة وسحب بتكلفتها، بنفس قواعد المخزون. */
import type { Selectable } from 'kysely';
import type { DB } from '../db/schema.ts';
import type { Deps, Trx } from '../deps.ts';
import { AppError } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { costOf } from './stock.ts';

export type BelongingRow = Selectable<DB['belongings']>;

export async function addBelongings(
  trx: Trx,
  deps: Deps,
  input: {
    readonly worldId: string;
    readonly characterId: string;
    readonly goodId: string;
    readonly units: number;
    readonly costMinor: bigint;
  },
): Promise<void> {
  const now = deps.clock.now();
  await trx
    .insertInto('belongings')
    .values({
      id: newId(deps),
      world_id: input.worldId,
      character_id: input.characterId,
      good_id: input.goodId,
      quantity: input.units,
      cost_minor: input.costMinor,
      updated_at: now,
    })
    .onConflict((oc) =>
      oc.columns(['character_id', 'good_id']).doUpdateSet((eb) => ({
        quantity: eb('belongings.quantity', '+', input.units),
        cost_minor: eb('belongings.cost_minor', '+', input.costMinor),
        updated_at: now,
      })),
    )
    .execute();
}

export async function takeBelongings(
  trx: Trx,
  deps: Deps,
  row: BelongingRow,
  units: number,
  from: 'free' | 'reserved' = 'free',
): Promise<bigint> {
  const usable = from === 'free' ? row.quantity - row.reserved : row.reserved;
  if (units <= 0 || units > usable) throw new AppError('NO_STOCK', { have: usable, need: units });
  const cost = costOf(row, units);
  await trx
    .updateTable('belongings')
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
