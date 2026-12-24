/**
 * المدير المالي (القسم 11). كل رقم يُقرأ من قيود الدفتر نفسها، فلا يوجد مجموع محفوظ منفصل.
 * التدفق النقدي غير الربح وغير الثروة: النقل بين حساباتك والوديعة لا تدخل ولا مصروف.
 */
import type { CategoryDto, EntryKind, FinanceSummaryDto } from '@sumu/contracts';
import { civilAt, instantOf, RIYADH, toRiyals } from '@sumu/economy';
import { sql } from 'kysely';
import type { DbOrTrx, Deps } from '../deps.ts';
import { AppError } from '../errors.ts';
import type { PlayerActor } from './players.ts';
import type { Owner } from './wallet.ts';

/** null = حركة داخلية بين أموال اللاعب نفسه. */
export const CATEGORY_OF: Readonly<Record<EntryKind, CategoryDto | null>> = {
  opening: null,
  own_transfer: null,
  savings_in: null,
  savings_out: null,
  deposit_open: null,
  deposit_principal: null,
  currency_out: null,
  currency_in: null,

  salary: 'work',
  work_bonus: 'work',
  end_of_service: 'work',
  task_reward: 'work',
  freelance_income: 'work',
  freelance_upgrade: 'work',

  company_capital: 'business',
  company_payout: 'business',
  dividend: 'business',
  inventory_order: 'business',
  inventory_sale: 'business',
  shipping: 'business',
  store_sales: 'business',
  wages: 'business',
  operating_cost: 'business',

  rent_income: 'property',
  rent_paid: 'property',
  property_purchase: 'property',
  property_sale: 'property',
  maintenance: 'property',
  construction: 'property',

  market_purchase: 'market',
  market_sale: 'market',
  auction_purchase: 'market',
  auction_sale: 'market',
  auction_fee: 'market',
  vehicle_purchase: 'travel',
  vehicle_sale: 'travel',
  vehicle_income: 'travel',
  vehicle_cost: 'travel',
  city_service: 'market',

  course_fee: 'study',

  transfer_fee: 'finance',
  card_fee: 'finance',
  cashback: 'finance',
  deposit_profit: 'finance',
  loan_in: 'finance',
  loan_payment: 'finance',
  late_fee: 'finance',
  loan_out: 'finance',
  loan_return: 'finance',
  insurance_payout: 'finance',
  stock_buy: 'finance',
  stock_sell: 'finance',
  bank_fee: 'finance',

  government_fee: 'government',
  fine: 'government',
  support_payment: 'government',

  flight_ticket: 'travel',
  flight_sales: 'travel',

  prize: 'community',
  club_expense: 'community',
  club_income: 'community',
  referral_reward: 'community',
  ad_income: 'community',

  transfer_in: 'transfers',
  transfer_out: 'transfers',

  reversal: 'other',
  compensation: 'other',
  refund: 'other',
  settlement_in: 'other',
  settlement_out: 'other',
};

export interface Wealth {
  readonly cashMinor: bigint;
  readonly savingsMinor: bigint;
  readonly depositsMinor: bigint;
  readonly assets: readonly { kind: string; amountMinor: bigint }[];
  readonly liabilitiesMinor: bigint;
  readonly netMinor: bigint;
}

/** مصدر أصول إضافي تسجله وحدة لاحقة: العقار، الحصص، الأسهم، المركبات. */
export type WealthSource = (
  db: DbOrTrx,
  owner: Owner,
  now: Date,
) => Promise<{ kind: string; assetsMinor: bigint; liabilitiesMinor?: bigint }>;

const SOURCES: WealthSource[] = [];
export const registerWealthSource = (source: WealthSource): void => {
  SOURCES.push(source);
};

/** صافي الثروة بالريال وبصرف اليوم: نقد ومدخرات وودائع وأصول مقيمة ناقص الالتزامات. */
export async function wealthOf(db: DbOrTrx, owner: Owner, now: Date): Promise<Wealth> {
  const [balances, deposits, extra] = await Promise.all([
    db
      .selectFrom('bank_accounts as a')
      .innerJoin('ledger_accounts as l', 'l.id', 'a.ledger_account_id')
      .select(['a.type', 'l.currency'])
      .select((eb) => eb.fn.sum<bigint>('l.balance_minor').as('total'))
      .where('a.character_id', '=', owner.characterId)
      .groupBy(['a.type', 'l.currency'])
      .execute(),
    db
      .selectFrom('term_deposits')
      .select((eb) => eb.fn.sum<bigint | null>('principal_minor').as('total'))
      .where('character_id', '=', owner.characterId)
      .where('status', '=', 'active')
      .executeTakeFirstOrThrow(),
    Promise.all(SOURCES.map((source) => source(db, owner, now))),
  ]);
  const total = (type: 'current' | 'savings') =>
    balances
      .filter((row) => row.type === type)
      .reduce((sum, row) => sum + toRiyals(BigInt(row.total), row.currency, now), 0n);
  const cashMinor = total('current');
  const savingsMinor = total('savings');
  const depositsMinor = BigInt(deposits.total ?? 0n);
  const assets = extra
    .filter((item) => item.assetsMinor > 0n)
    .map((item) => ({ kind: item.kind, amountMinor: item.assetsMinor }));
  const liabilitiesMinor = extra.reduce((sum, item) => sum + (item.liabilitiesMinor ?? 0n), 0n);
  return {
    cashMinor,
    savingsMinor,
    depositsMinor,
    assets,
    liabilitiesMinor,
    netMinor:
      cashMinor +
      savingsMinor +
      depositsMinor +
      assets.reduce((sum, item) => sum + item.amountMinor, 0n) -
      liabilitiesMinor,
  };
}

const DAY = 86_400_000;

interface Window {
  readonly from: Date;
  readonly to: Date;
  /** بدايات الأعمدة. */
  readonly buckets: readonly { startsAt: Date; label: string }[];
}

const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

/** بداية يوم مدني بالرياض، بعد إزاحة أيام. */
function dayStart(at: Date, shift = 0): Date {
  const civil = civilAt(at, RIYADH);
  const moved = new Date(Date.UTC(civil.year, civil.month - 1, civil.day + shift));
  return instantOf(
    {
      year: moved.getUTCFullYear(),
      month: moved.getUTCMonth() + 1,
      day: moved.getUTCDate(),
      hour: 0,
      minute: 0,
      second: 0,
    },
    RIYADH,
  );
}

function windowFor(
  now: Date,
  range: 'day' | 'week' | 'month' | 'custom',
  from?: Date,
  to?: Date,
): Window {
  if (range === 'day') {
    const start = dayStart(now);
    return {
      from: start,
      to: new Date(start.getTime() + DAY),
      buckets: Array.from({ length: 8 }, (_, index) => ({
        startsAt: new Date(start.getTime() + index * 3 * 3_600_000),
        label: String(index * 3),
      })),
    };
  }
  const days = range === 'week' ? 7 : range === 'month' ? 30 : 0;
  const start = days > 0 ? dayStart(now, 1 - days) : dayStart(from ?? now);
  const end = days > 0 ? dayStart(now, 1) : dayStart(to ?? now, 1);
  const count = Math.round((end.getTime() - start.getTime()) / DAY);
  if (count < 1 || count > 366) throw new AppError('VALIDATION', { field: 'to' });
  const step = count <= 7 ? 1 : count <= 31 ? 3 : Math.ceil(count / 12);
  const buckets = [];
  for (let day = 0; day < count; day += step) {
    const at = dayStart(start, day);
    const civil = civilAt(at, RIYADH);
    buckets.push({
      startsAt: at,
      label:
        count <= 7
          ? (WEEKDAYS[new Date(Date.UTC(civil.year, civil.month - 1, civil.day)).getUTCDay()] ?? '')
          : `${civil.day}/${civil.month}`,
    });
  }
  return { from: start, to: end, buckets };
}

interface Flow {
  readonly kind: EntryKind;
  readonly bucket: number;
  readonly inMinor: bigint;
  readonly outMinor: bigint;
  readonly count: number;
}

async function flows(
  db: DbOrTrx,
  characterId: string,
  from: Date,
  to: Date,
  starts: readonly Date[],
): Promise<Flow[]> {
  const bucket = sql<number>`width_bucket(t.occurred_at, array[${sql.join(
    starts.map((at) => sql`${at}::timestamptz`),
  )}])`;
  const rows = await db
    .selectFrom('ledger_postings as p')
    .innerJoin('ledger_transactions as t', 't.id', 'p.transaction_id')
    .innerJoin('bank_accounts as a', 'a.ledger_account_id', 'p.account_id')
    .select(['p.entry_kind', 'p.currency', bucket.as('bucket')])
    .select((eb) => [
      eb.fn
        .coalesce(
          eb.fn.sum<bigint>('p.amount_minor').filterWhere('p.amount_minor', '>', 0n),
          sql<bigint>`0`,
        )
        .as('incoming'),
      eb.fn
        .coalesce(
          eb.fn.sum<bigint>('p.amount_minor').filterWhere('p.amount_minor', '<', 0n),
          sql<bigint>`0`,
        )
        .as('outgoing'),
      eb.fn.countAll<bigint>().as('count'),
    ])
    .where('a.character_id', '=', characterId)
    .where('t.occurred_at', '>=', from)
    .where('t.occurred_at', '<', to)
    .groupBy(['p.entry_kind', 'p.currency', 'bucket'])
    .execute();
  // العملات الأجنبية تُجمع بالريال بصرف بداية فترتها، فالأرقام السابقة ما تتغير مع سعر اليوم.
  return rows
    .map((row) => {
      const index = Number(row.bucket) - 1;
      const at = starts[index] ?? from;
      return {
        kind: row.entry_kind as EntryKind,
        bucket: index,
        inMinor: toRiyals(BigInt(row.incoming), row.currency, at),
        outMinor: toRiyals(-BigInt(row.outgoing), row.currency, at),
        count: Number(row.count),
      };
    })
    .filter((row) => CATEGORY_OF[row.kind] !== null);
}

const sumOf = (rows: readonly Flow[], side: 'inMinor' | 'outMinor') =>
  rows.reduce((sum, row) => sum + row[side], 0n);

function byCategory(rows: readonly Flow[], side: 'inMinor' | 'outMinor') {
  const totals = new Map<CategoryDto, { amount: bigint; count: number }>();
  for (const row of rows) {
    const category = CATEGORY_OF[row.kind];
    if (category === null || row[side] === 0n) continue;
    const current = totals.get(category) ?? { amount: 0n, count: 0 };
    totals.set(category, {
      amount: current.amount + row[side],
      count: current.count + row.count,
    });
  }
  return [...totals]
    .sort(([, a], [, b]) => (a.amount < b.amount ? 1 : -1))
    .map(([category, { amount, count }]) => ({
      category,
      amountMinor: amount.toString(),
      count,
    }));
}

export async function financeSummary(
  deps: Deps,
  actor: PlayerActor,
  input: {
    range: 'day' | 'week' | 'month' | 'custom';
    from?: string | undefined;
    to?: string | undefined;
  },
): Promise<FinanceSummaryDto> {
  const now = deps.clock.now();
  const window = windowFor(
    now,
    input.range,
    input.from === undefined ? undefined : new Date(input.from),
    input.to === undefined ? undefined : new Date(input.to),
  );
  const length = window.to.getTime() - window.from.getTime();
  const before = new Date(window.from.getTime() - length);
  const [rows, earlier, first, wealth] = await Promise.all([
    flows(
      deps.db,
      actor.characterId,
      window.from,
      window.to,
      window.buckets.map((bucket) => bucket.startsAt),
    ),
    flows(deps.db, actor.characterId, before, window.from, [before]),
    deps.db
      .selectFrom('characters')
      .select('created_at')
      .where('id', '=', actor.characterId)
      .executeTakeFirstOrThrow(),
    wealthOf(deps.db, actor, now),
  ]);
  const inMinor = sumOf(rows, 'inMinor');
  const outMinor = sumOf(rows, 'outMinor');
  // المقارنة تحتاج فترة سابقة كان اللاعب موجوداً فيها، وإلا نقول إن بياناتها غير موجودة.
  const comparable = first.created_at < window.from && earlier.length > 0;
  return {
    currency: 'SAR',
    from: window.from.toISOString(),
    to: window.to.toISOString(),
    inMinor: inMinor.toString(),
    outMinor: outMinor.toString(),
    netMinor: (inMinor - outMinor).toString(),
    count: rows.reduce((sum, row) => sum + row.count, 0),
    previous: comparable
      ? {
          inMinor: sumOf(earlier, 'inMinor').toString(),
          outMinor: sumOf(earlier, 'outMinor').toString(),
          netMinor: (sumOf(earlier, 'inMinor') - sumOf(earlier, 'outMinor')).toString(),
        }
      : null,
    buckets: window.buckets.map((bucket, index) => {
      const own = rows.filter((row) => row.bucket === index);
      return {
        startsAt: bucket.startsAt.toISOString(),
        label: bucket.label,
        inMinor: sumOf(own, 'inMinor').toString(),
        outMinor: sumOf(own, 'outMinor').toString(),
      };
    }),
    income: byCategory(rows, 'inMinor'),
    spending: byCategory(rows, 'outMinor'),
    wealth: {
      at: now.toISOString(),
      cashMinor: wealth.cashMinor.toString(),
      savingsMinor: wealth.savingsMinor.toString(),
      depositsMinor: wealth.depositsMinor.toString(),
      assets: wealth.assets.map((item) => ({
        kind: item.kind,
        amountMinor: item.amountMinor.toString(),
      })),
      liabilitiesMinor: wealth.liabilitiesMinor.toString(),
      netMinor: wealth.netMinor.toString(),
    },
  };
}
