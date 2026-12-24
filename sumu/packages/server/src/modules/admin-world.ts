/** قرارات الجهات العامة من لوحة الإدارة: البنك المركزي. كل قرار بسبب مسجل باسم المشرف. */
import type { AdminBankDto, RouteParsed } from '@sumu/contracts';
import { PLAY_WORLD } from '../db/reference-data.ts';
import { transact } from '../db/tx.ts';
import type { Deps } from '../deps.ts';
import { type AdminActor, audit } from './admin.ts';
import { bankFunds } from './bank-funds.ts';
import { orderBank } from './banks.ts';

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
