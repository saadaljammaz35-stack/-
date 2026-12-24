import { randomUUID } from 'node:crypto';
import { transact } from '../db/tx.ts';
import type { Deps } from '../deps.ts';
import { invariant } from '../errors.ts';
import { emit } from '../modules/events.ts';
import { post, systemAccountId } from '../modules/ledger.ts';

/** رصيد افتتاحي لسيناريو اختبار، بقيد متوازن من حساب الإصدار. ما له مسار في الواجهة. */
export async function fundForTest(
  deps: Deps,
  characterId: string,
  amountMinor: bigint,
): Promise<void> {
  invariant(deps.config.env === 'test', 'test funding outside a test run');
  await transact(deps, async (trx) => {
    const account = await trx
      .selectFrom('bank_accounts')
      .select(['ledger_account_id', 'world_id'])
      .where('character_id', '=', characterId)
      .where('is_primary', '=', true)
      .executeTakeFirstOrThrow();
    await post(trx, deps, {
      worldId: account.world_id,
      kind: 'opening',
      dedupeKey: `test:${randomUUID()}`,
      currency: 'SAR',
      occurredAt: deps.clock.now(),
      postings: [
        {
          accountId: await systemAccountId(trx, account.world_id, 'issuance', 'SAR'),
          amountMinor: -amountMinor,
          entryKind: 'system',
        },
        { accountId: account.ledger_account_id, amountMinor, entryKind: 'opening' },
      ],
    });
    await emit(trx, deps, account.world_id, [{ characterId, types: ['balance'] }]);
  });
}

/** يضبط رصيد اللاعب الأساسي على مبلغ محدد بقيد متوازن مع السوق، كأنه صرف أو كسب. */
export async function setBalance(
  deps: Deps,
  characterId: string,
  targetMinor: bigint,
): Promise<void> {
  invariant(deps.config.env === 'test', 'test funding outside a test run');
  await transact(deps, async (trx) => {
    const account = await trx
      .selectFrom('bank_accounts as b')
      .innerJoin('ledger_accounts as l', 'l.id', 'b.ledger_account_id')
      .select(['l.id', 'l.world_id', 'l.balance_minor'])
      .where('b.character_id', '=', characterId)
      .where('b.is_primary', '=', true)
      .executeTakeFirstOrThrow();
    const gap = targetMinor - account.balance_minor;
    if (gap === 0n) return;
    await post(trx, deps, {
      worldId: account.world_id,
      kind: 'test_spend',
      dedupeKey: `test:${randomUUID()}`,
      currency: 'SAR',
      occurredAt: deps.clock.now(),
      postings: [
        {
          accountId: account.id,
          amountMinor: gap,
          entryKind: gap > 0n ? 'opening' : 'market_purchase',
        },
        {
          accountId: await systemAccountId(trx, account.world_id, 'market', 'SAR'),
          amountMinor: -gap,
          entryKind: 'system',
        },
      ],
    });
    await emit(trx, deps, account.world_id, [{ characterId, types: ['balance'] }]);
  });
}
