/**
 * المهام المجدولة. كل حدث له مفتاح فريد من نوعه ومورده وفترته، فلا يتكرر تنفيذه مع عدة عمّال.
 *
 * العامل يأخذ المهمة بعقد إيجار مؤقت. إن توقف قبل إكمالها استعادها عامل آخر بعد انتهاء العقد.
 * أثر المهمة وإقفالها يُعتمدان في معاملة واحدة.
 */
import { sql } from 'kysely';
import { json, transact } from '../db/tx.ts';
import type { Deps, Trx } from '../deps.ts';
import { newId } from '../util/ids.ts';
import { flyAirlines, leaseRounds } from './airlines.ts';
import { closeAuctions, openWeeklies } from './auctions.ts';
import { bankRounds, bankWatch } from './banks.ts';
import { drawTournaments, finishMatches, kickoffMatches, openSeasons } from './club-matches.ts';
import { clubMarketRound, expireClubOffers } from './club-people.ts';
import { clubDays, expireSponsors } from './clubs.ts';
import { openPrepared, tickBranches } from './branches.ts';
import { closeCampaigns, payCreators } from './campaigns.ts';
import { closeProposals, expireDrafts } from './companies.ts';
import { companyDays, troubledCompanies } from './company-pay.ts';
import { constructionRounds } from './construction.ts';
import {
  announceContests,
  payContests,
  rankContests,
  remindContests,
  trimPractice,
} from './contests.ts';
import { courtRounds } from './courts.ts';
import { watchCredit } from './credit.ts';
import { saveIndexes, tickBatch } from './exchange.ts';
import { recordDay } from './economy-report.ts';
import { trimTrades, watchTrading } from './exchange-events.ts';
import { closeOffers } from './exchange-offers.ts';
import { autoCollectBatch, notifyFull } from './freelance.ts';
import { expireOffers } from './listings.ts';
import { expireWanted } from './wanted.ts';
import { snapshotLeaders, trimLeaders } from './leaders.ts';
import { payLiquidations } from './liquidation.ts';
import { collectLoans } from './loans.ts';
import { finishRuns } from './manufacturing.ts';
import { trimMedia } from './media.ts';
import { notifyEnded } from './membership.ts';
import { rewardReferrals } from './referrals.ts';
import { sandboxRounds } from './subscriptions.ts';
import { decideRequests } from './government.ts';
import { reconcile } from './monitoring.ts';
import { dailyNews } from './news.ts';
import { payrollBatch } from './payroll.ts';
import { propertyRounds, restockWorlds } from './property.ts';
import { autoSaveBatch, matureBatch } from './savings.ts';
import { runSchedules } from './schedules.ts';
import { sweepWorkFiles } from './work-requests.ts';
import { reportRounds } from './security.ts';
import { finishCourses } from './study.ts';
import { arriveShipments } from './supply.ts';
import { landTrips } from './travel.ts';
import { vehicleRounds } from './vehicles.ts';

const LEASE_MS = 60_000;

export interface JobInput {
  readonly kind: JobKind;
  readonly dedupeKey: string;
  readonly runAt: Date;
  readonly worldId?: string;
  readonly payload?: Record<string, unknown>;
}

type Handler = (
  trx: Trx,
  deps: Deps,
  job: { payload: Record<string, unknown>; runAt: Date; worldId: string | null },
) => Promise<void>;

/**
 * عمل يُنجز على دفعات صغيرة. إذا بقي شيء نطلب جولة لاحقة فوراً بمفتاح مشتق من هذه المهمة،
 * فتبقى الأقفال قصيرة ويتوزع الحمل على العمّال.
 */
function batches(kind: string, batch: (trx: Trx, deps: Deps) => Promise<boolean>): Handler {
  return async (trx, deps, { payload, runAt }) => {
    if (!(await batch(trx, deps))) return;
    const round = Number(payload['round'] ?? 0) + 1;
    await enqueue(trx, deps, {
      kind: kind as JobKind,
      dedupeKey: `${kind}:${runAt.toISOString()}:${round}`,
      runAt,
      payload: { round },
    });
  };
}

const HANDLERS = {
  'payroll.run': batches('payroll.run', payrollBatch),
  'freelance.auto': batches('freelance.auto', autoCollectBatch),
  'freelance.full': batches('freelance.full', notifyFull),
  'study.finish': batches('study.finish', (trx, deps) => finishCourses(trx, deps)),
  'savings.auto': batches('savings.auto', autoSaveBatch),
  'transfers.scheduled': batches('transfers.scheduled', runSchedules),
  'deposits.mature': batches('deposits.mature', matureBatch),
  'memberships.ended': async (trx, deps) => notifyEnded(trx, deps),
  'memberships.sandbox': batches('memberships.sandbox', sandboxRounds),
  'referrals.reward': batches('referrals.reward', rewardReferrals),
  'business.open': batches('business.open', openPrepared),
  'business.tick': batches('business.tick', tickBranches),
  'business.day': batches('business.day', companyDays),
  'business.claims': batches('business.claims', troubledCompanies),
  'companies.drafts': batches('companies.drafts', expireDrafts),
  'work.answers': batches('work.answers', sweepWorkFiles),
  'companies.proposals': batches('companies.proposals', closeProposals),
  'shipments.arrive': batches('shipments.arrive', arriveShipments),
  'production.finish': batches('production.finish', finishRuns),
  'property.rounds': batches('property.rounds', propertyRounds),
  'property.restock': async (trx, deps) => restockWorlds(trx, deps),
  'market.expire': batches('market.expire', expireOffers),
  'market.wanted': batches('market.wanted', expireWanted),
  'auctions.close': batches('auctions.close', closeAuctions),
  'auctions.weekly': async (trx, deps) => openWeeklies(trx, deps),
  'trips.land': batches('trips.land', landTrips),
  'government.decide': batches('government.decide', decideRequests),
  'vehicles.rounds': batches('vehicles.rounds', vehicleRounds),
  'loans.collect': batches('loans.collect', collectLoans),
  'credit.watch': batches('credit.watch', watchCredit),
  'banks.day': batches('banks.day', bankRounds),
  'banks.watch': batches('banks.watch', bankWatch),
  'banks.payouts': batches('banks.payouts', payLiquidations),
  'airlines.fly': batches('airlines.fly', flyAirlines),
  'airlines.lease': batches('airlines.lease', leaseRounds),
  'construction.rounds': batches('construction.rounds', constructionRounds),
  'courts.rounds': batches('courts.rounds', courtRounds),
  'reports.rounds': batches('reports.rounds', reportRounds),
  'contests.announce': async (trx, deps) => announceContests(trx, deps),
  'contests.remind': batches('contests.remind', remindContests),
  'contests.rank': batches('contests.rank', rankContests),
  'contests.pay': batches('contests.pay', payContests),
  'leaders.snapshot': async (trx, deps) => snapshotLeaders(trx, deps),
  'news.daily': async (trx, deps) => dailyNews(trx, deps),
  'clubs.day': batches('clubs.day', clubDays),
  'clubs.market': async (trx, deps) => clubMarketRound(trx, deps),
  'clubs.offers': batches('clubs.offers', expireClubOffers),
  'clubs.sponsors': batches('clubs.sponsors', expireSponsors),
  'clubs.season': async (trx, deps) => openSeasons(trx, deps),
  'clubs.draw': batches('clubs.draw', drawTournaments),
  'clubs.kickoff': batches('clubs.kickoff', kickoffMatches),
  'clubs.finish': batches('clubs.finish', finishMatches),
  'social.campaigns': batches('social.campaigns', closeCampaigns),
  'social.creators': async (trx, deps) => payCreators(trx, deps),
  'exchange.tick': batches('exchange.tick', tickBatch),
  'exchange.offers': batches('exchange.offers', closeOffers),
  'exchange.index': async (trx, deps) => saveIndexes(trx, deps),
  'exchange.watch': async (trx, deps) => watchTrading(trx, deps),
  'economy.day': batches('economy.day', recordDay),
  'ledger.reconcile': async (trx, deps) => {
    await reconcile(trx, deps);
  },
  'demo.purge': async (trx, deps) => {
    const now = deps.clock.now();
    const expired = await trx
      .selectFrom('worlds')
      .select('id')
      .where('kind', '=', 'demo')
      .where('expires_at', '<=', now)
      .limit(50)
      .execute();
    for (const { id } of expired) await sql`select purge_demo_world(${id}, ${now})`.execute(trx);
  },
  housekeeping: async (trx, deps) => {
    const ago = (days: number) => new Date(deps.clock.now().getTime() - days * 86_400_000);
    await trx.deleteFrom('rate_limits').where('window_start', '<', ago(1)).execute();
    await trx.deleteFrom('player_events').where('created_at', '<', ago(14)).execute();
    await trx.deleteFrom('idempotency_keys').where('created_at', '<', ago(90)).execute();
    await trx
      .deleteFrom('sessions')
      .where((eb) => eb.or([eb('expires_at', '<', ago(30)), eb('revoked_at', '<', ago(30))]))
      .execute();
    await trx
      .deleteFrom('transfer_quotes')
      .where('status', '=', 'open')
      .where('expires_at', '<', ago(7))
      .where(({ not, exists, selectFrom }) =>
        not(
          exists(
            selectFrom('transfers')
              .select('transfers.id')
              .whereRef('transfers.quote_id', '=', 'transfer_quotes.id'),
          ),
        ),
      )
      .execute();
    await trimTrades(trx, ago(8));
    await trimPractice(trx, ago(7));
    await trimLeaders(trx, ago(7));
    await trimMedia(trx, ago(1));
    await trx.deleteFrom('fx_quotes').where('created_at', '<', ago(7)).execute();
    await trx.deleteFrom('loan_quotes').where('created_at', '<', ago(7)).execute();
    await trx
      .deleteFrom('jobs')
      .where('status', '=', 'done')
      .where('finished_at', '<', ago(14))
      .execute();
    await trx
      .deleteFrom('reconciliation_runs')
      .where('checked_at', '<', ago(30))
      .where('drifted', '=', 0)
      .where('unbalanced', '=', 0)
      .execute();
  },
} satisfies Record<string, Handler>;

export type JobKind = keyof typeof HANDLERS;

export async function enqueue(db: Trx | Deps['db'], deps: Deps, input: JobInput): Promise<boolean> {
  const inserted = await db
    .insertInto('jobs')
    .values({
      id: newId(deps),
      kind: input.kind,
      dedupe_key: input.dedupeKey,
      world_id: input.worldId ?? null,
      payload: json(input.payload ?? {}),
      run_at: input.runAt,
      created_at: deps.clock.now(),
    })
    .onConflict((oc) => oc.column('dedupe_key').doNothing())
    .returning('id')
    .executeTakeFirst();
  return inserted !== undefined;
}

export const RECURRING: readonly { kind: JobKind; everyMinutes: number }[] = [
  { kind: 'payroll.run', everyMinutes: 1 },
  { kind: 'study.finish', everyMinutes: 1 },
  { kind: 'freelance.auto', everyMinutes: 15 },
  { kind: 'freelance.full', everyMinutes: 5 },
  { kind: 'savings.auto', everyMinutes: 5 },
  { kind: 'transfers.scheduled', everyMinutes: 1 },
  { kind: 'deposits.mature', everyMinutes: 5 },
  { kind: 'memberships.sandbox', everyMinutes: 1 },
  { kind: 'memberships.ended', everyMinutes: 5 },
  { kind: 'referrals.reward', everyMinutes: 5 },
  { kind: 'business.open', everyMinutes: 1 },
  { kind: 'business.tick', everyMinutes: 15 },
  { kind: 'business.day', everyMinutes: 1 },
  { kind: 'business.claims', everyMinutes: 5 },
  { kind: 'companies.drafts', everyMinutes: 5 },
  { kind: 'work.answers', everyMinutes: 5 },
  { kind: 'companies.proposals', everyMinutes: 1 },
  { kind: 'shipments.arrive', everyMinutes: 1 },
  { kind: 'production.finish', everyMinutes: 1 },
  { kind: 'property.rounds', everyMinutes: 5 },
  { kind: 'property.restock', everyMinutes: 60 },
  { kind: 'market.expire', everyMinutes: 1 },
  { kind: 'market.wanted', everyMinutes: 1 },
  { kind: 'auctions.close', everyMinutes: 1 },
  { kind: 'auctions.weekly', everyMinutes: 60 },
  { kind: 'trips.land', everyMinutes: 1 },
  { kind: 'government.decide', everyMinutes: 1 },
  { kind: 'vehicles.rounds', everyMinutes: 1 },
  { kind: 'loans.collect', everyMinutes: 1 },
  { kind: 'credit.watch', everyMinutes: 1 },
  { kind: 'banks.day', everyMinutes: 15 },
  { kind: 'banks.watch', everyMinutes: 1 },
  { kind: 'banks.payouts', everyMinutes: 1 },
  { kind: 'airlines.fly', everyMinutes: 5 },
  { kind: 'airlines.lease', everyMinutes: 5 },
  { kind: 'construction.rounds', everyMinutes: 1 },
  { kind: 'courts.rounds', everyMinutes: 1 },
  { kind: 'reports.rounds', everyMinutes: 1 },
  { kind: 'contests.announce', everyMinutes: 1 },
  { kind: 'contests.remind', everyMinutes: 1 },
  { kind: 'contests.rank', everyMinutes: 1 },
  { kind: 'contests.pay', everyMinutes: 1 },
  { kind: 'leaders.snapshot', everyMinutes: 5 },
  { kind: 'news.daily', everyMinutes: 15 },
  { kind: 'clubs.day', everyMinutes: 1 },
  { kind: 'clubs.market', everyMinutes: 60 },
  { kind: 'clubs.offers', everyMinutes: 5 },
  { kind: 'clubs.sponsors', everyMinutes: 5 },
  { kind: 'clubs.season', everyMinutes: 15 },
  { kind: 'clubs.draw', everyMinutes: 1 },
  { kind: 'clubs.kickoff', everyMinutes: 1 },
  { kind: 'clubs.finish', everyMinutes: 1 },
  { kind: 'social.campaigns', everyMinutes: 1 },
  { kind: 'social.creators', everyMinutes: 1 },
  { kind: 'exchange.tick', everyMinutes: 1 },
  { kind: 'exchange.offers', everyMinutes: 1 },
  { kind: 'exchange.index', everyMinutes: 5 },
  { kind: 'exchange.watch', everyMinutes: 15 },
  { kind: 'ledger.reconcile', everyMinutes: 15 },
  { kind: 'economy.day', everyMinutes: 60 },
  { kind: 'demo.purge', everyMinutes: 30 },
  { kind: 'housekeeping', everyMinutes: 360 },
];

/** آخر فترة جدولها هذا العامل من كل عمل، عشان ما يعيد نفس الإدراج كل كم ثانية. */
const scheduled = new WeakMap<Deps['db'], Map<JobKind, number>>();

/** يضمن وجود مهمة الفترة الحالية لكل عمل دوري. تكرار النداء من عدة عمّال لا يكرر المهمة. */
async function scheduleRecurring(deps: Deps): Promise<void> {
  const now = deps.clock.now();
  const known = scheduled.get(deps.db) ?? new Map<JobKind, number>();
  scheduled.set(deps.db, known);
  const due = RECURRING.map(({ kind, everyMinutes }) => {
    const span = everyMinutes * 60_000;
    return { kind, slot: Math.floor(now.getTime() / span) * span };
  }).filter(({ kind, slot }) => known.get(kind) !== slot);
  if (due.length === 0) return;
  await deps.db
    .insertInto('jobs')
    .values(
      due.map(({ kind, slot }) => ({
        id: newId(deps),
        kind,
        dedupe_key: `${kind}:${new Date(slot).toISOString()}`,
        world_id: null,
        payload: json({}),
        run_at: new Date(slot),
        created_at: now,
      })),
    )
    .onConflict((oc) => oc.column('dedupe_key').doNothing())
    .execute();
  for (const { kind, slot } of due) known.set(kind, slot);
}

/** يحجز أقدم مهمة حان وقتها بجملة واحدة، فما ياخذها عاملين. */
async function claim(deps: Deps, workerId: string) {
  const now = deps.clock.now();
  const job = await deps.db
    .updateTable('jobs')
    .set((eb) => ({
      status: 'running',
      attempts: eb('attempts', '+', 1),
      locked_by: workerId,
      locked_until: new Date(now.getTime() + LEASE_MS),
      started_at: now,
    }))
    .where('id', '=', (inner) =>
      inner
        .selectFrom('jobs')
        .select('id')
        .where((eb) =>
          eb.or([
            eb.and([eb('status', '=', 'queued'), eb('run_at', '<=', now)]),
            eb.and([eb('status', '=', 'running'), eb('locked_until', '<', now)]),
          ]),
        )
        .orderBy('run_at')
        .limit(1)
        .forUpdate()
        .skipLocked(),
    )
    .returning(['id', 'kind', 'payload', 'run_at', 'world_id', 'attempts', 'max_attempts'])
    .executeTakeFirst();
  return job ?? null;
}

/** ينفّذ ما حان وقته حتى الفراغ أو بلوغ الحد. يعيد عدد المهام التي عالجها هذا العامل. */
export async function runDueJobs(deps: Deps, workerId: string, max = 250): Promise<number> {
  await deps.db
    .insertInto('worker_heartbeats')
    .values({ worker_id: workerId, seen_at: deps.clock.now() })
    .onConflict((oc) => oc.column('worker_id').doUpdateSet({ seen_at: deps.clock.now() }))
    .execute();
  await scheduleRecurring(deps);
  let processed = 0;
  while (processed < max) {
    const job = await claim(deps, workerId);
    if (job === null) break;
    processed += 1;
    const handler = HANDLERS[job.kind as JobKind] as Handler | undefined;
    try {
      if (handler === undefined) throw new Error(`unknown job kind ${job.kind}`);
      await transact(deps, async (trx) => {
        // إن سُحب العقد لعامل آخر أثناء التنفيذ فلا نعتمد شيئاً.
        const owned = await trx
          .selectFrom('jobs')
          .select('id')
          .where('id', '=', job.id)
          .where('status', '=', 'running')
          .where('locked_by', '=', workerId)
          .where('attempts', '=', job.attempts)
          .forUpdate()
          .executeTakeFirst();
        if (owned === undefined) return;
        await handler(trx, deps, {
          payload: job.payload,
          runAt: job.run_at,
          worldId: job.world_id,
        });
        await trx
          .updateTable('jobs')
          .set({
            status: 'done',
            locked_by: null,
            locked_until: null,
            last_error: null,
            finished_at: deps.clock.now(),
          })
          .where('id', '=', job.id)
          .execute();
      });
    } catch (error) {
      const dead = job.attempts >= job.max_attempts;
      const message = error instanceof Error ? error.message.slice(0, 500) : 'unknown error';
      deps.log.error('job.failed', { kind: job.kind, attempts: job.attempts, dead, message });
      await deps.db
        .updateTable('jobs')
        .set({
          status: dead ? 'dead' : 'queued',
          run_at: new Date(
            deps.clock.now().getTime() + Math.min(3_600_000, 2 ** job.attempts * 5_000),
          ),
          locked_by: null,
          locked_until: null,
          last_error: message,
          finished_at: dead ? deps.clock.now() : null,
        })
        .where('id', '=', job.id)
        .where('locked_by', '=', workerId)
        .execute();
    }
  }
  return processed;
}
