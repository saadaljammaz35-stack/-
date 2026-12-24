/**
 * محفظة الجواهر (القسم 28). دفتر مستقل بلا عملة: كل حركة بسبب ما يتكرر، والرصيد ما ينزل تحت الصفر.
 * ما تدخل في الثروة ولا التأمين ولا تتحول لفلوس.
 */
import type { GemEntryDto } from '@sumu/contracts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError } from '../errors.ts';
import { newId } from '../util/ids.ts';
import type { PlayerActor } from './players.ts';

export async function gemBalance(db: DbOrTrx, characterId: string): Promise<number> {
  const row = await db
    .selectFrom('gem_wallets')
    .select('balance')
    .where('character_id', '=', characterId)
    .executeTakeFirst();
  return row?.balance ?? 0;
}

export async function moveGems(
  trx: Trx,
  deps: Deps,
  input: {
    readonly worldId: string;
    readonly characterId: string;
    readonly kind: 'earn' | 'spend' | 'refund';
    /** موجب دائماً، والنوع يحدد الاتجاه. */
    readonly amount: number;
    readonly title: string;
    readonly sourceKey: string;
  },
): Promise<{ balance: number; duplicate: boolean }> {
  const now = deps.clock.now();
  const { worldId, characterId } = input;
  await trx
    .insertInto('gem_wallets')
    .values({ character_id: characterId, world_id: worldId, updated_at: now })
    .onConflict((oc) => oc.column('character_id').doNothing())
    .execute();
  const { balance: before } = await trx
    .selectFrom('gem_wallets')
    .select('balance')
    .where('character_id', '=', characterId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  const seen = await trx
    .selectFrom('gem_entries')
    .select('id')
    .where('character_id', '=', characterId)
    .where('source_key', '=', input.sourceKey)
    .executeTakeFirst();
  if (seen !== undefined) return { balance: before, duplicate: true };
  const amount = input.kind === 'spend' ? -input.amount : input.amount;
  const balance = before + amount;
  if (balance < 0) throw new AppError('NOT_ENOUGH_GEMS', { have: before, need: input.amount });
  await trx
    .updateTable('gem_wallets')
    .set({ balance, updated_at: now })
    .where('character_id', '=', characterId)
    .execute();
  await trx
    .insertInto('gem_entries')
    .values({
      id: newId(deps),
      world_id: worldId,
      character_id: characterId,
      kind: input.kind,
      amount,
      balance_after: balance,
      title: input.title,
      source_key: input.sourceKey,
      created_at: now,
    })
    .execute();
  return { balance, duplicate: false };
}

/** السجل، الأحدث أولاً. المعرّفات متزايدة فالمؤشر آخر معرّف. */
export async function gems(
  deps: Deps,
  actor: PlayerActor,
  filter: { cursor?: string | undefined; limit: number },
): Promise<{ balance: number; items: GemEntryDto[]; nextCursor: string | null }> {
  if (filter.cursor !== undefined && !/^[0-9a-f-]{36}$/.test(filter.cursor)) {
    throw new AppError('VALIDATION', { field: 'cursor' });
  }
  let query = deps.db
    .selectFrom('gem_entries')
    .selectAll()
    .where('character_id', '=', actor.characterId);
  if (filter.cursor !== undefined) query = query.where('id', '<', filter.cursor);
  const [balance, rows] = await Promise.all([
    gemBalance(deps.db, actor.characterId),
    query
      .orderBy('id', 'desc')
      .limit(filter.limit + 1)
      .execute(),
  ]);
  const items = rows.slice(0, filter.limit).map((row) => ({
    id: row.id,
    kind: row.kind,
    amount: row.amount,
    balanceAfter: row.balance_after,
    title: row.title,
    createdAt: row.created_at.toISOString(),
  }));
  return {
    balance,
    items,
    nextCursor: rows.length > filter.limit ? (items.at(-1)?.id ?? null) : null,
  };
}
