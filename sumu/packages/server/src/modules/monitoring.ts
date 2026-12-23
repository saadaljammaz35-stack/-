import type { AdminOverviewDto, LedgerCheckDto } from '@sumu/contracts';
import { json } from '../db/tx.ts';
import type { DbOrTrx, Deps } from '../deps.ts';
import { newId } from '../util/ids.ts';

/** العرض النقدي لعالم اللعب. عوالم العرض تُستبعد حتى لا تلوّث المؤشر. */
async function moneySupply(db: DbOrTrx): Promise<LedgerCheckDto['moneySupply']> {
  const rows = await db
    .selectFrom('money_supply')
    .selectAll()
    .where('world_kind', '=', 'play')
    .orderBy('currency')
    .execute();
  return rows.map((row) => ({
    currency: row.currency,
    issuedMinor: row.issued_minor.toString(),
    playersMinor: row.players_minor.toString(),
    systemMinor: row.system_minor.toString(),
    imbalanceMinor: row.imbalance_minor.toString(),
  }));
}

async function count(
  db: DbOrTrx,
  table: 'ledger_accounts' | 'ledger_transactions',
): Promise<number> {
  const { n } = await db
    .selectFrom(table)
    .select((eb) => eb.fn.countAll<bigint>().as('n'))
    .executeTakeFirstOrThrow();
  return Number(n);
}

/** يطابق كل رصيد مخزن مع قيوده وكل معاملة مع نفسها، ويحفظ النتيجة. لا يصلح شيئاً من تلقاء نفسه. */
export async function reconcile(db: DbOrTrx, deps: Deps): Promise<LedgerCheckDto> {
  const checkedAt = deps.clock.now();
  const drift = await db.selectFrom('ledger_drift').selectAll().limit(200).execute();
  const unbalanced = await db.selectFrom('ledger_unbalanced').selectAll().limit(200).execute();
  const result: LedgerCheckDto = {
    checkedAt: checkedAt.toISOString(),
    accounts: await count(db, 'ledger_accounts'),
    transactions: await count(db, 'ledger_transactions'),
    drifted: drift.map((row) => ({
      accountId: row.account_id,
      kind: row.kind,
      storedMinor: row.stored_minor.toString(),
      computedMinor: row.computed_minor.toString(),
    })),
    unbalanced: unbalanced.map((row) => ({
      transactionId: row.transaction_id,
      reference: row.reference,
      currency: row.currency,
      sumMinor: row.sum_minor.toString(),
    })),
    moneySupply: await moneySupply(db),
  };
  await db
    .insertInto('reconciliation_runs')
    .values({
      id: newId(deps),
      checked_at: checkedAt,
      accounts: result.accounts,
      drifted: result.drifted.length,
      unbalanced: result.unbalanced.length,
      details: json({ drifted: result.drifted, unbalanced: result.unbalanced }),
    })
    .execute();
  if (result.drifted.length > 0 || result.unbalanced.length > 0) {
    deps.log.error('ledger.mismatch', {
      drifted: result.drifted.length,
      unbalanced: result.unbalanced.length,
    });
  }
  return result;
}

export async function overview(deps: Deps): Promise<AdminOverviewDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const dayAgo = new Date(now.getTime() - 86_400_000);
  const started = performance.now();
  await db.selectFrom('currencies').select('code').limit(1).execute();
  const latencyMs = Math.round((performance.now() - started) * 10) / 10;

  const players = await db
    .selectFrom('characters as c')
    .innerJoin('worlds as w', 'w.id', 'c.world_id')
    .select((eb) => [
      eb.fn.countAll<bigint>().as('total'),
      eb.fn.countAll<bigint>().filterWhere('c.created_at', '>=', dayAgo).as('last24h'),
    ])
    .where('w.kind', '=', 'play')
    .where('c.status', '=', 'active')
    .executeTakeFirstOrThrow();
  const sessions = await db
    .selectFrom('sessions')
    .select((eb) => eb.fn.countAll<bigint>().as('n'))
    .where('revoked_at', 'is', null)
    .where('expires_at', '>', now)
    .where('last_seen_at', '>=', dayAgo)
    .executeTakeFirstOrThrow();
  const transfers = await db
    .selectFrom('transfers as t')
    .innerJoin('worlds as w', 'w.id', 't.world_id')
    .select((eb) => [
      eb.fn.countAll<bigint>().filterWhere('t.status', '=', 'posted').as('posted'),
      eb.fn.countAll<bigint>().filterWhere('t.status', '=', 'rejected').as('rejected'),
      eb.fn
        .coalesce(
          eb.fn.sum<string | bigint>('t.amount_minor').filterWhere('t.status', '=', 'posted'),
          eb.val(0n),
        )
        .as('volume'),
    ])
    .where('w.kind', '=', 'play')
    .where('t.created_at', '>=', dayAgo)
    .executeTakeFirstOrThrow();
  const jobs = await db
    .selectFrom('jobs')
    .select((eb) => [
      eb.fn.countAll<bigint>().filterWhere('status', '=', 'queued').as('queued'),
      eb.fn.countAll<bigint>().filterWhere('status', '=', 'running').as('running'),
      eb.fn.countAll<bigint>().filterWhere('status', '=', 'dead').as('dead'),
      eb.fn
        .min('run_at')
        .filterWhere((e) => e.and([e('status', '=', 'queued'), e('run_at', '<=', now)]))
        .as('oldest'),
    ])
    .executeTakeFirstOrThrow();
  const worker = await db
    .selectFrom('worker_heartbeats')
    .select((eb) => eb.fn.max('seen_at').as('seen'))
    .executeTakeFirst();
  const holds = await db
    .selectFrom('ledger_holds')
    .select((eb) => [
      eb.fn.countAll<bigint>().as('active'),
      eb.fn.countAll<bigint>().filterWhere('expires_at', '<', now).as('stale'),
    ])
    .where('status', '=', 'active')
    .executeTakeFirstOrThrow();
  const demo = await db
    .selectFrom('worlds')
    .select((eb) => eb.fn.countAll<bigint>().as('n'))
    .where('kind', '=', 'demo')
    .executeTakeFirstOrThrow();
  const last = await db
    .selectFrom('reconciliation_runs')
    .selectAll()
    .orderBy('checked_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  const oldest = jobs.oldest as Date | null;
  const seen = (worker?.seen ?? null) as Date | null;

  return {
    serverTime: now.toISOString(),
    database: { ok: true, latencyMs },
    players: {
      total: Number(players.total),
      last24h: Number(players.last24h),
      activeSessions: Number(sessions.n),
    },
    transfers24h: {
      posted: Number(transfers.posted),
      rejected: Number(transfers.rejected),
      volumeMinor: BigInt(transfers.volume).toString(),
    },
    jobs: {
      queued: Number(jobs.queued),
      running: Number(jobs.running),
      dead: Number(jobs.dead),
      oldestDueSeconds:
        oldest === null ? null : Math.max(0, Math.round((now.getTime() - oldest.getTime()) / 1000)),
      workerSeenAt: seen?.toISOString() ?? null,
    },
    holds: { active: Number(holds.active), stale: Number(holds.stale) },
    demoWorlds: Number(demo.n),
    moneySupply: await moneySupply(db),
    lastReconciliation: last
      ? {
          at: last.checked_at.toISOString(),
          accounts: last.accounts,
          drifted: last.drifted,
          unbalanced: last.unbalanced,
        }
      : null,
  };
}
