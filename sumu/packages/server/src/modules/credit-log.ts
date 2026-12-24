/** كتابة أحداث السجل الائتماني. وحدة خفيفة تستعملها الرواتب والمخالفات والتمويل والأحكام. */
import type { CreditEventKind, CurrencyCode } from '@sumu/economy';
import type { Deps, Trx } from '../deps.ts';
import { newId } from '../util/ids.ts';
import type { PartyRef } from './party.ts';
import { setting } from './settings.ts';

/** يسجل حدثاً مرة واحدة لكل مصدر. النقاط من نسخة القواعد السارية وقته. */
export async function recordCredit(
  trx: Trx,
  deps: Deps,
  worldId: string,
  party: PartyRef,
  input: {
    readonly kind: CreditEventKind;
    readonly subject: string;
    readonly sourceKey: string;
    readonly source?: { readonly kind: string; readonly id: string };
    readonly amountMinor?: bigint;
    readonly currency?: CurrencyCode;
  },
): Promise<void> {
  const now = deps.clock.now();
  const { value: policy } = await setting(trx, 'credit.policy', now);
  await trx
    .insertInto('credit_events')
    .values({
      id: newId(deps),
      world_id: worldId,
      party_kind: party.kind,
      party_id: party.id,
      kind: input.kind,
      subject: input.subject,
      points: policy.points[input.kind],
      amount_minor: input.amountMinor ?? null,
      currency: input.currency ?? null,
      source_kind: input.source?.kind ?? null,
      source_id: input.source?.id ?? null,
      source_key: input.sourceKey,
      created_at: now,
    })
    .onConflict((oc) => oc.columns(['world_id', 'source_key']).doNothing())
    .execute();
}
