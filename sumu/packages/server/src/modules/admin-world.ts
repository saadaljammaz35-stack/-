/** قرارات الجهات العامة من لوحة الإدارة: البنك المركزي وهيئة السوق. كل قرار بسبب مسجل باسم المشرف. */
import type { AdminBankDto, AdminExchangeDto, RouteParsed } from '@sumu/contracts';
import { PLAY_WORLD } from '../db/reference-data.ts';
import { lockFor } from '../db/lock.ts';
import { transact } from '../db/tx.ts';
import type { Deps } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { type AdminActor, audit } from './admin.ts';
import { bankFunds } from './bank-funds.ts';
import { orderBank } from './banks.ts';
import { addNews, currencyOf, priceOf } from './exchange.ts';

const playWorld = async (deps: Deps): Promise<string> =>
  (
    await deps.db
      .selectFrom('worlds')
      .select('id')
      .where('code', '=', PLAY_WORLD)
      .executeTakeFirstOrThrow()
  ).id;

export async function adminBanks(deps: Deps): Promise<AdminBankDto[]> {
  const worldId = await playWorld(deps);
  const now = deps.clock.now();
  const [banks, restrictions] = await Promise.all([
    deps.db
      .selectFrom('banks')
      .leftJoin('characters', 'characters.id', 'banks.owner_id')
      .selectAll('banks')
      .select(['characters.display_name', 'characters.public_no'])
      .where('banks.world_id', '=', worldId)
      .orderBy('banks.created_at')
      .limit(200)
      .execute(),
    deps.db
      .selectFrom('bank_restrictions')
      .selectAll()
      .where('world_id', '=', worldId)
      .where('lifted_at', 'is', null)
      .orderBy('created_at')
      .execute(),
  ]);
  const items: AdminBankDto[] = [];
  for (const bank of banks) {
    const funds = await bankFunds(deps.db, bank, now);
    items.push({
      id: bank.id,
      name: bank.name_ar,
      kind: bank.kind,
      status: bank.status,
      founder:
        bank.public_no === null
          ? null
          : { name: bank.display_name ?? '', publicNo: bank.public_no },
      ownMinor: funds.ownMinor.toString(),
      capitalMinor: bank.capital_minor.toString(),
      depositsMinor: funds.depositsMinor.toString(),
      accounts: funds.accounts,
      lentMinor: funds.lentMinor.toString(),
      badMinor: funds.badMinor.toString(),
      lendingLimitMinor: funds.limitMinor.toString(),
      restrictions: restrictions
        .filter((row) => row.bank_id === bank.id)
        .map((row) => ({
          activity: row.activity,
          reason: row.reason,
          byRule: row.by_rule,
          since: row.created_at.toISOString(),
          reviewing: row.review_due !== null,
        })),
      openedAt: bank.created_at.toISOString(),
    });
  }
  return items;
}

export async function adminOrderBank(
  deps: Deps,
  actor: AdminActor,
  id: string,
  order: RouteParsed<'adminOrderBank'>['body'],
): Promise<void> {
  const worldId = await playWorld(deps);
  await transact(deps, async (trx) => {
    await orderBank(trx, deps, worldId, id, order);
    const bank = await trx
      .selectFrom('banks')
      .select('name_ar')
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    await audit(trx, deps, {
      adminId: actor.adminId,
      action: `bank.${order.action}`,
      target: bank.name_ar,
      reason: order.reason,
      details: order.action === 'liquidate' ? {} : { activity: order.activity },
    });
  });
}

/* ---------- هيئة السوق ---------- */

export async function adminExchange(deps: Deps): Promise<AdminExchangeDto> {
  const worldId = await playWorld(deps);
  const [stocks, orders, flags] = await Promise.all([
    deps.db
      .selectFrom('stocks')
      .selectAll()
      .where('world_id', '=', worldId)
      .where('status', '<>', 'cancelled')
      .orderBy('exchange_id')
      .orderBy('name')
      .limit(500)
      .execute(),
    deps.db
      .selectFrom('stock_orders')
      .select('stock_id')
      .select((eb) => eb.fn.countAll<bigint>().as('count'))
      .where('world_id', '=', worldId)
      .where('status', '=', 'open')
      .where('source', '=', 'player')
      .groupBy('stock_id')
      .execute(),
    deps.db
      .selectFrom('stock_flags as f')
      .innerJoin('stocks as s', 's.id', 'f.stock_id')
      .selectAll('f')
      .select(['s.code', 's.name', 's.exchange_id'])
      .where('f.world_id', '=', worldId)
      .orderBy('f.status', 'desc')
      .orderBy('f.created_at', 'desc')
      .limit(100)
      .execute(),
  ]);
  return {
    stocks: stocks.map((stock) => ({
      id: stock.id,
      code: stock.code,
      name: stock.name,
      exchange: stock.exchange_id,
      currency: currencyOf(stock),
      status: stock.status,
      playerOwned: stock.company_id !== null,
      lastMinor: priceOf(stock).toString(),
      changeBps: Number(
        ((priceOf(stock) - stock.prev_close_minor) * 10_000n) / stock.prev_close_minor,
      ),
      playerVolume: stock.volume.toString(),
      systemVolume: stock.system_volume.toString(),
      openOrders: Number(orders.find((row) => row.stock_id === stock.id)?.count ?? 0),
      haltReason: stock.halt_reason,
      tickedAt: stock.ticked_at.toISOString(),
    })),
    flags: flags.map((flag) => ({
      id: flag.id,
      code: flag.code,
      name: flag.name,
      currency: currencyOf(flag),
      kind: flag.kind,
      parties: flag.parties.map((party) => party.name),
      shares: flag.shares.toString(),
      valueMinor: flag.value_minor.toString(),
      trades: flag.trades,
      status: flag.status,
      note: flag.note,
      createdAt: flag.created_at.toISOString(),
    })),
  };
}

/** إيقاف التداول قرار معلن بسببه. الأوامر المفتوحة تبقى مكانها وتقدر تنلغي. */
export async function adminOrderStock(
  deps: Deps,
  actor: AdminActor,
  id: string,
  order: RouteParsed<'adminOrderStock'>['body'],
): Promise<void> {
  const worldId = await playWorld(deps);
  await transact(deps, async (trx) => {
    await lockFor(trx, 'stock', id);
    const stock = found(
      await trx
        .selectFrom('stocks')
        .selectAll()
        .where('id', '=', id)
        .where('world_id', '=', worldId)
        .executeTakeFirst(),
    );
    const halting = order.action === 'halt';
    if (stock.status !== (halting ? 'listed' : 'halted')) throw new AppError('STAGE_PASSED');
    await trx
      .updateTable('stocks')
      .set({
        status: halting ? 'halted' : 'listed',
        halt_reason: halting ? order.reason : null,
        updated_at: deps.clock.now(),
      })
      .where('id', '=', id)
      .execute();
    await addNews(
      trx,
      deps,
      stock,
      'halt',
      halting ? `وقف تداول ${stock.name}` : `رجع تداول ${stock.name}`,
      order.reason,
    );
    await audit(trx, deps, {
      adminId: actor.adminId,
      action: `stock.${order.action}`,
      target: `${stock.code} ${stock.name}`,
      reason: order.reason,
      details: {},
    });
  });
}

export async function adminCloseStockFlag(
  deps: Deps,
  actor: AdminActor,
  id: string,
  input: RouteParsed<'adminCloseStockFlag'>['body'],
): Promise<void> {
  const worldId = await playWorld(deps);
  await transact(deps, async (trx) => {
    const flag = found(
      await trx
        .selectFrom('stock_flags')
        .innerJoin('stocks', 'stocks.id', 'stock_flags.stock_id')
        .select(['stock_flags.id', 'stock_flags.status', 'stock_flags.kind', 'stocks.code'])
        .where('stock_flags.id', '=', id)
        .where('stock_flags.world_id', '=', worldId)
        .forUpdate('stock_flags')
        .executeTakeFirst(),
    );
    if (flag.status !== 'open') throw new AppError('STAGE_PASSED');
    await trx
      .updateTable('stock_flags')
      .set({ status: input.outcome, note: input.note, closed_at: deps.clock.now() })
      .where('id', '=', id)
      .execute();
    await audit(trx, deps, {
      adminId: actor.adminId,
      action: `stock_flag.${input.outcome}`,
      target: `${flag.code} ${flag.kind}`,
      reason: input.note,
      details: {},
    });
  });
}
