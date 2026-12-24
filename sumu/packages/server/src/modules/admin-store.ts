import type { RouteOutput } from '@sumu/contracts';
import { sql } from 'kysely';
import type { Deps } from '../deps.ts';
import { type AdminActor, requirePermission } from './admin.ts';

type Count = bigint | number | null;

/** ملخص المتجر للإدارة: أعداد وإشعارات، بدون أسماء اللاعبين. */
export async function adminStore(
  deps: Deps,
  actor: AdminActor,
): Promise<RouteOutput<'adminStore'>> {
  requirePermission(actor, 'store.read');
  const now = deps.clock.now();
  const [{ rows }, events] = await Promise.all([
    sql<Record<string, Count>>`
      select
        (select count(*) from subscriptions where status = 'active') as active,
        (select count(*) from subscriptions where status = 'ended') as ended,
        (select count(*) from subscriptions where status = 'refunded') as "refundedSubscriptions",
        (select count(*) from subscriptions where status = 'active' and period_ends_at < ${now}) as late,
        (select sum(amount) from gem_entries where kind = 'earn') as earned,
        (select -sum(amount) from gem_entries where kind = 'spend') as spent,
        (select sum(amount) from gem_entries where kind = 'refund') as refunded,
        (select sum(balance) from gem_wallets) as held,
        (select count(*) from referrals where rewarded_at is null and closed_at is null) as open,
        (select count(*) from referrals where rewarded_at is not null) as rewarded
    `.execute(deps.db),
    deps.db
      .selectFrom('store_events')
      .selectAll()
      .orderBy('received_at', 'desc')
      .limit(50)
      .execute(),
  ]);
  const count = (name: string) => Number(rows[0]?.[name] ?? 0);
  return {
    subscriptions: {
      active: count('active'),
      ended: count('ended'),
      refunded: count('refundedSubscriptions'),
      late: count('late'),
    },
    gems: {
      earned: count('earned'),
      spent: count('spent'),
      refunded: count('refunded'),
      held: count('held'),
    },
    referrals: { open: count('open'), rewarded: count('rewarded') },
    events: events.map((row) => ({
      id: row.id,
      store: row.store,
      kind: row.kind,
      outcome: row.outcome,
      note: row.note,
      occurredAt: row.occurred_at.toISOString(),
      receivedAt: row.received_at.toISOString(),
    })),
  };
}
