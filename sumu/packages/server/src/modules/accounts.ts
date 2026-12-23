/** حسابات اللاعب (القسم 10): فتح وتسمية وتعيين أساسي وإغلاق ونقل بين حساباته. */
import type { BankAccountDto } from '@sumu/contracts';
import type { CurrencyCode } from '@sumu/economy';
import { SUMU_BANK } from '../db/reference-data.ts';
import { lockFor } from '../db/lock.ts';
import { transact } from '../db/tx.ts';
import type { Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId, randomDigits } from '../util/ids.ts';
import { listAccounts } from './bank.ts';
import { emit } from './events.ts';
import { once } from './idempotency.ts';
import { openLedgerAccount, post } from './ledger.ts';
import type { PlayerActor } from './players.ts';
import type { Owner } from './wallet.ts';

const MAX_CURRENT = 6;

/** ينشئ حساباً بنكياً فارغاً ومعه حسابه الدفتري. */
export async function createBankAccount(
  trx: Trx,
  deps: Deps,
  owner: Owner,
  input: { bankId: string; currency: CurrencyCode; name: string; type: 'current' | 'savings' },
): Promise<{ id: string; ledgerId: string }> {
  const ledgerId = await openLedgerAccount(trx, deps, owner.worldId, 'customer', input.currency);
  const id = newId(deps);
  await trx
    .insertInto('bank_accounts')
    .values({
      id,
      world_id: owner.worldId,
      bank_id: input.bankId,
      character_id: owner.characterId,
      ledger_account_id: ledgerId,
      account_no: `SU01${randomDigits(deps.random, 12)}`,
      name: input.name,
      type: input.type,
      opened_at: deps.clock.now(),
    })
    .execute();
  return { id, ledgerId };
}

export async function sumuBankId(trx: Trx, worldId: string): Promise<string> {
  const bank = await trx
    .selectFrom('banks')
    .select('id')
    .where('world_id', '=', worldId)
    .where('code', '=', SUMU_BANK)
    .executeTakeFirstOrThrow();
  return bank.id;
}

async function accountById(deps: Deps, actor: PlayerActor, id: string): Promise<BankAccountDto> {
  return found((await listAccounts(deps.db, actor.characterId)).find((item) => item.id === id));
}

export async function openAccount(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: { currency: CurrencyCode; name: string; bankId?: string | undefined },
): Promise<BankAccountDto> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'accounts.open',
      key,
      request: input,
    },
    async (trx) => {
      await lockFor(trx, 'accounts', actor.characterId);
      const open = (await listAccounts(trx, actor.characterId)).filter(
        (item) => item.type === 'current' && item.status !== 'closed',
      );
      if (open.length >= MAX_CURRENT) throw new AppError('LIMIT_REACHED', { max: MAX_CURRENT });
      const bankId = input.bankId ?? (await sumuBankId(trx, actor.worldId));
      const bank = found(
        await trx
          .selectFrom('banks')
          .select('id')
          .where('id', '=', bankId)
          .where('world_id', '=', actor.worldId)
          .executeTakeFirst(),
      );
      const account = await createBankAccount(trx, deps, actor, {
        bankId: bank.id,
        currency: input.currency,
        name: input.name,
        type: 'current',
      });
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['balance'] },
      ]);
      return { id: account.id };
    },
  );
  return accountById(deps, actor, id);
}

/** يقفل حساب اللاعب ويعيده مع رصيده. */
async function lockAccount(trx: Trx, actor: PlayerActor, id: string) {
  return found(
    await trx
      .selectFrom('bank_accounts as a')
      .innerJoin('ledger_accounts as l', 'l.id', 'a.ledger_account_id')
      .select([
        'a.id',
        'a.type',
        'a.status',
        'a.is_primary',
        'l.id as ledger_id',
        'l.currency',
        'l.balance_minor',
        'l.held_minor',
      ])
      .where('a.id', '=', id)
      .where('a.character_id', '=', actor.characterId)
      .where('a.status', '=', 'open')
      .forUpdate()
      .executeTakeFirst(),
  );
}

export async function updateAccount(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  input: { name?: string | undefined; primary?: true | undefined },
): Promise<BankAccountDto> {
  await transact(deps, async (trx) => {
    await lockFor(trx, 'accounts', actor.characterId);
    const account = await lockAccount(trx, actor, id);
    if (input.name !== undefined) {
      await trx
        .updateTable('bank_accounts')
        .set({ name: input.name })
        .where('id', '=', id)
        .execute();
    }
    if (input.primary === true && !account.is_primary) {
      // الراتب والتحويلات الواردة بالريال، فالأساسي حساب جارٍ بالريال.
      if (account.currency !== 'SAR' || account.type !== 'current') {
        throw new AppError('CURRENCY_MISMATCH');
      }
      await trx
        .updateTable('bank_accounts')
        .set({ is_primary: false })
        .where('character_id', '=', actor.characterId)
        .where('is_primary', '=', true)
        .execute();
      await trx
        .updateTable('bank_accounts')
        .set({ is_primary: true })
        .where('id', '=', id)
        .execute();
    }
    await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['balance'] }]);
  });
  return accountById(deps, actor, id);
}

export async function closeAccount(deps: Deps, actor: PlayerActor, id: string): Promise<void> {
  await transact(deps, async (trx) => {
    await lockFor(trx, 'accounts', actor.characterId);
    const account = await lockAccount(trx, actor, id);
    if (account.is_primary) throw new AppError('ACCOUNT_IN_USE', { reason: 'primary' });
    if (account.balance_minor !== 0n || account.held_minor !== 0n) {
      throw new AppError('ACCOUNT_IN_USE', { reason: 'balance' });
    }
    const goal = await trx
      .selectFrom('savings_goals')
      .select('id')
      .where('bank_account_id', '=', id)
      .where('status', '=', 'active')
      .executeTakeFirst();
    if (goal !== undefined) throw new AppError('ACCOUNT_IN_USE', { reason: 'goal' });
    const now = deps.clock.now();
    const primary = await trx
      .selectFrom('bank_accounts')
      .select('id')
      .where('character_id', '=', actor.characterId)
      .where('is_primary', '=', true)
      .executeTakeFirstOrThrow();
    // البطاقات المرتبطة تنتقل للحساب الأساسي بدل ما تتعطل.
    await trx
      .updateTable('cards')
      .set({ bank_account_id: primary.id, updated_at: now })
      .where('bank_account_id', '=', id)
      .where('status', '<>', 'cancelled')
      .execute();
    await trx
      .updateTable('bank_accounts')
      .set({ status: 'closed', closed_at: now })
      .where('id', '=', id)
      .execute();
    await emit(trx, deps, actor.worldId, [
      { characterId: actor.characterId, types: ['balance', 'cards'] },
    ]);
  });
}

export async function moveMoney(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: { fromAccountId: string; toAccountId: string; amountMinor: string },
): Promise<void> {
  if (input.fromAccountId === input.toAccountId) throw new AppError('SAME_ACCOUNT');
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'accounts.move',
      key,
      request: input,
    },
    async (trx) => {
      const rows = await trx
        .selectFrom('bank_accounts as a')
        .innerJoin('ledger_accounts as l', 'l.id', 'a.ledger_account_id')
        .select(['a.id', 'a.type', 'a.name', 'l.id as ledger_id', 'l.currency'])
        .where('a.character_id', '=', actor.characterId)
        .where('a.status', '=', 'open')
        .where('a.id', 'in', [input.fromAccountId, input.toAccountId])
        .execute();
      const from = found(rows.find((row) => row.id === input.fromAccountId));
      const to = found(rows.find((row) => row.id === input.toAccountId));
      if (from.currency !== to.currency) throw new AppError('CURRENCY_MISMATCH');
      if (from.type !== 'current' || to.type !== 'current') throw new AppError('NOT_FOUND');
      const amount = BigInt(input.amountMinor);
      await post(trx, deps, {
        worldId: actor.worldId,
        kind: 'own_transfer',
        dedupeKey: `own:${actor.characterId}:${key}`,
        currency: from.currency,
        occurredAt: deps.clock.now(),
        postings: [
          {
            accountId: from.ledger_id,
            amountMinor: -amount,
            entryKind: 'own_transfer',
            subject: to.name,
          },
          {
            accountId: to.ledger_id,
            amountMinor: amount,
            entryKind: 'own_transfer',
            subject: from.name,
          },
        ],
      });
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['balance'] },
      ]);
      return {};
    },
  );
}
