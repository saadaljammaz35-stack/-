/** قائمة دخل الشركة: إضافة لكل بند ويوم ووحدة، وتجميعها للعرض. */
import type { PnlDto } from '@sumu/contracts';
import { civilDateKey, dayIndex, dayOfIndex, RIYADH } from '@sumu/economy';
import type { BookLine } from '../db/economy-tables.ts';
import type { DbOrTrx, Trx } from '../deps.ts';

export interface Unit {
  readonly worldId: string;
  readonly companyId: string;
  /** null = مصاريف الإدارة العامة. */
  readonly branchId: string | null;
}

export const dayKey = (at: Date): string => civilDateKey(at, RIYADH);
/** مفاتيح آخر `count` يوم من الأقدم للأحدث. */
export const recentDays = (now: Date, count: number): string[] =>
  Array.from({ length: count }, (_, index) =>
    dayKey(new Date(dayOfIndex(dayIndex(now) - (count - 1 - index)).getTime() + 3_600_000)),
  );

/** يسجل بنداً. الإيراد موجب والمصروف سالب، فالصافي مجموع البنود. */
export async function book(
  trx: Trx,
  unit: Unit,
  at: Date,
  line: BookLine,
  amountMinor: bigint,
  units = 0,
): Promise<void> {
  if (amountMinor === 0n && units === 0) return;
  await trx
    .insertInto('company_books')
    .values({
      world_id: unit.worldId,
      company_id: unit.companyId,
      unit_id: unit.branchId ?? unit.companyId,
      day_key: dayKey(at),
      line,
      amount_minor: amountMinor,
      units: BigInt(units),
    })
    .onConflict((oc) =>
      oc.columns(['company_id', 'day_key', 'unit_id', 'line']).doUpdateSet((eb) => ({
        amount_minor: eb('company_books.amount_minor', '+', amountMinor),
        units: eb('company_books.units', '+', BigInt(units)),
      })),
    )
    .execute();
}

export interface BookRow {
  readonly unit_id: string;
  readonly day_key: string;
  readonly line: BookLine;
  readonly amount_minor: bigint;
  readonly units: bigint;
}

export const booksOf = (
  db: DbOrTrx,
  companyId: string,
  days: readonly string[],
): Promise<BookRow[]> =>
  db
    .selectFrom('company_books')
    .select(['unit_id', 'day_key', 'line', 'amount_minor', 'units'])
    .where('company_id', '=', companyId)
    .where('day_key', 'in', days)
    .execute();

export interface Pnl {
  readonly sales: bigint;
  readonly cogs: bigint;
  readonly wages: bigint;
  readonly rent: bigint;
  readonly utilities: bigint;
  readonly other: bigint;
  readonly net: bigint;
  readonly units: bigint;
}

export function pnl(rows: readonly BookRow[]): Pnl {
  const of = (line: BookLine) =>
    rows.reduce((sum, row) => (row.line === line ? sum + row.amount_minor : sum), 0n);
  const [sales, cogs, wages, rent, utilities] = [
    of('sales'),
    of('cogs'),
    of('wages'),
    of('rent'),
    of('utilities'),
  ];
  const net = rows.reduce((sum, row) => sum + row.amount_minor, 0n);
  return {
    sales,
    cogs,
    wages,
    rent,
    utilities,
    other: net - sales - cogs - wages - rent - utilities,
    net,
    units: rows.reduce((sum, row) => (row.line === 'sales' ? sum + row.units : sum), 0n),
  };
}

/** البنود تُعرض كمصاريف موجبة، والصافي بإشارته. */
export const pnlDto = (value: Pnl): PnlDto => ({
  salesMinor: value.sales.toString(),
  cogsMinor: (-value.cogs).toString(),
  grossMinor: (value.sales + value.cogs).toString(),
  wagesMinor: (-value.wages).toString(),
  rentMinor: (-value.rent).toString(),
  utilitiesMinor: (-value.utilities).toString(),
  otherMinor: (-value.other).toString(),
  netMinor: value.net.toString(),
  units: Number(value.units),
});
