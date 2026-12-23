import { sql } from 'kysely';
import type { PlayerEventType } from '../db/schema.ts';
import { json } from '../db/tx.ts';
import type { Deps, Trx } from '../deps.ts';
import { newId } from '../util/ids.ts';
import type { CurrencyCode } from '@sumu/economy';
import type { NotificationDto } from '@sumu/contracts';

/** قناة التنبيه بين الخادم ومضيف الاتصال الفوري. تصل بعد الاعتماد فقط. */
export const PLAYER_CHANNEL = 'sumu_player';

export interface EventBatch {
  readonly characterId: string;
  readonly types: readonly PlayerEventType[];
}

/**
 * يسجّل أحداث المزامنة لكل لاعب بأرقام متتابعة داخل المعاملة نفسها.
 * الشخصيات تُقفل بترتيب ثابت، وبعد قفل حسابات الدفتر دائماً.
 */
export async function emit(
  trx: Trx,
  deps: Deps,
  worldId: string,
  batches: readonly EventBatch[],
): Promise<void> {
  const now = deps.clock.now();
  for (const { characterId, types } of [...batches].sort((a, b) =>
    a.characterId.localeCompare(b.characterId),
  )) {
    const { event_seq: last } = await trx
      .updateTable('characters')
      .set((eb) => ({ event_seq: eb('event_seq', '+', BigInt(types.length)) }))
      .where('world_id', '=', worldId)
      .where('id', '=', characterId)
      .returning('event_seq')
      .executeTakeFirstOrThrow();
    await trx
      .insertInto('player_events')
      .values(
        types.map((type, index) => ({
          world_id: worldId,
          character_id: characterId,
          seq: last - BigInt(types.length - 1 - index),
          type,
          created_at: now,
        })),
      )
      .execute();
    await sql`select pg_notify(${PLAYER_CHANNEL}, ${`${characterId}:${last}`})`.execute(trx);
  }
}

export interface NotifyInput {
  readonly worldId: string;
  readonly characterId: string;
  readonly eventKey: string;
  readonly kind: NotificationDto['kind'];
  readonly subject?: string | null;
  readonly amountMinor?: bigint;
  readonly currency?: CurrencyCode;
  readonly link?: NotificationDto['link'];
}

/** تنبيه واحد لكل حدث مهما أُعيد. غيابه لا يلغي الاستحقاق. */
export async function notify(trx: Trx, deps: Deps, input: NotifyInput): Promise<void> {
  await trx
    .insertInto('notifications')
    .values({
      id: newId(deps),
      world_id: input.worldId,
      character_id: input.characterId,
      event_key: input.eventKey,
      kind: input.kind,
      subject: input.subject ?? null,
      amount_minor: input.amountMinor ?? null,
      currency: input.currency ?? null,
      link: input.link ? json(input.link) : null,
      created_at: deps.clock.now(),
    })
    .onConflict((oc) => oc.columns(['character_id', 'event_key']).doNothing())
    .execute();
}
