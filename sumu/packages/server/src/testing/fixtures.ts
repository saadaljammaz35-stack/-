import type { TransferFeePolicy } from '@sumu/economy';
import type { Kysely } from 'kysely';
import type { DB } from '../db/schema.ts';
import { json as jsonb } from '../db/tx.ts';
import type { TestWorld } from './index.ts';

/** يصدر إصداراً جديداً من رسوم التحويل يسري الآن. */
export async function setFee({ db, clock }: TestWorld, policy: TransferFeePolicy): Promise<void> {
  const { version } = await db
    .selectFrom('economy_settings')
    .select((eb) => eb.fn.max('version').as('version'))
    .where('key', '=', 'transfer.fee')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('economy_settings')
    .values({
      key: 'transfer.fee',
      version: version + 1,
      value: jsonb(policy),
      status: 'proposed',
      effective_from: clock.now(),
      reason: 'اختبار',
      created_at: clock.now(),
    })
    .execute();
}

export const json = {
  /** الجواب من القاعدة مباشرة، لأن الواجهة لا تكشفه. */
  async answerOf(db: Kysely<DB>, assignmentId: string): Promise<string> {
    const row = await db
      .selectFrom('task_assignments as a')
      .innerJoin('task_definitions as d', (join) =>
        join.onRef('d.id', '=', 'a.task_id').onRef('d.version', '=', 'a.task_version'),
      )
      .select(['a.scenario', 'd.payload'])
      .where('a.id', '=', assignmentId)
      .executeTakeFirstOrThrow();
    return row.payload.scenarios[row.scenario]!.answer;
  },
};
