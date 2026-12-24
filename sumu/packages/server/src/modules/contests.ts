/**
 * فعالية التاسعة (القسمان 25 و26): جولات على ساعة الخادم بنفس العروض لكل اللاعبين، ونتيجة تُحسب من
 * القرارات المسجلة وحدها، وجوائز محجوزة من صندوقها وتوصل حضر اللاعب أو غاب.
 *
 * النتيجة تنكتب مرة وحدة، والصرف بعدها على دفعات: لكل فائز قيد واحد بمفتاحه، فإعادة النشر أو
 * انقطاع العامل ما يصرف مرتين.
 */
import type {
  AdminAppealDto,
  AdminContestDto,
  ContestCardDto,
  ContestPageDto,
  ContestResultDto,
  ContestRoundDto,
  DealDto,
  RoundReviewDto,
} from '@sumu/contracts';
import {
  bestDeal,
  CONTEST_CYCLES,
  CONTEST_NAMES,
  CONTEST_RULES,
  type ContestCycle,
  contestDeals,
  contestEndsAt,
  contestRoundAt,
  contestRoundTimes,
  type ContestAnswer,
  type Deal,
  DEAL_EXAMPLE,
  dealLoss,
  dealNet,
  distributePrizes,
  nextContestAt,
} from '@sumu/economy';
import { sql } from 'kysely';
import type { StoredPlan } from '../db/arena-tables.ts';
import { attempt, lockFor } from '../db/lock.ts';
import { json, transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { toHex } from '../util/crypto.ts';
import { newId } from '../util/ids.ts';
import { type AdminActor, audit } from './admin.ts';
import { closesAt, type ContestRow, entryOf } from './contest-next.ts';
import { emit, notify } from './events.ts';
import { addFine } from './government.ts';
import { once } from './idempotency.ts';
import { openLedgerAccount, post, systemAccountId } from './ledger.ts';
import { headline } from './news.ts';
import { playWorld } from './play-world.ts';
import {
  cardColumns,
  cardsById,
  characterByPublicNo,
  playerCard,
  type PlayerActor,
} from './players.ts';
import { setting } from './settings.ts';
import { pay, receive, wallet } from './wallet.ts';

const PAGE = 50;
const PAY_BATCH = 100;
/** بعد آخر جولة ننتظر لحظات، فيدخل كل جواب انقبل قبل الإقفال. */
const SETTLE_MS = 2_000;

/* ---------- المواعيد والعروض ---------- */

const dealsOf = (row: Pick<ContestRow, 'seed' | 'plan'>, round: number): Deal[] =>
  contestDeals(row.seed, round, {
    offers: row.plan.offers,
    budgetMinor: BigInt(row.plan.budgetMinor),
  });

function statusOf(row: ContestRow, now: Date): ContestCardDto['status'] {
  if (row.status !== 'open') return row.status;
  if (now < row.opens_at) return 'soon';
  if (now < row.starts_at) return 'open';
  if (now < row.ends_at) return 'live';
  return row.cycle === 'practice' ? 'final' : 'counting';
}

const dealDto = (deal: Deal): DealDto => ({
  id: deal.id,
  goodId: deal.goodId,
  name: deal.name,
  units: deal.units,
  buyMinor: deal.buyMinor.toString(),
  shipMinor: deal.shipMinor.toString(),
  saleMinor: deal.saleMinor.toString(),
  spoilBps: deal.spoilBps,
});

const reviewDto = (
  round: number,
  deals: readonly Deal[],
  mine: ContestAnswer | undefined,
): RoundReviewDto => ({
  round,
  deals: deals.map((deal) => ({
    ...dealDto(deal),
    lossMinor: dealLoss(deal).toString(),
    netMinor: dealNet(deal).toString(),
  })),
  bestId: bestDeal(deals).id,
  mineId: mine?.offerId ?? null,
  tookMs: mine?.tookMs ?? null,
});

/* ---------- القراءة ---------- */

async function contestFor(db: DbOrTrx, actor: PlayerActor, id: string): Promise<ContestRow> {
  const row = await db
    .selectFrom('contests')
    .selectAll()
    .where('world_id', '=', actor.worldId)
    .where('id', '=', id)
    .where((eb) => eb.or([eb('owner_id', 'is', null), eb('owner_id', '=', actor.characterId)]))
    .executeTakeFirst();
  return found(row);
}

async function cardsFor(
  db: DbOrTrx,
  actor: PlayerActor,
  rows: readonly ContestRow[],
  now: Date,
): Promise<ContestCardDto[]> {
  if (rows.length === 0) return [];
  const mine = await db
    .selectFrom('contest_entries as e')
    .leftJoin('contest_results as r', (join) =>
      join
        .onRef('r.contest_id', '=', 'e.contest_id')
        .onRef('r.character_id', '=', 'e.character_id'),
    )
    .select([
      'e.contest_id',
      'e.registered_at',
      'e.excluded',
      'r.place',
      'r.net_minor',
      'r.right_answers',
      'r.prize_minor',
      'r.paid_minor',
    ])
    .where('e.character_id', '=', actor.characterId)
    .where(
      'e.contest_id',
      'in',
      rows.map(({ id }) => id),
    )
    .execute();
  return rows.map((row) => {
    const entry = mine.find((item) => item.contest_id === row.id);
    return {
      id: row.id,
      cycle: row.cycle,
      name: row.name,
      status: statusOf(row, now),
      registerAt: row.opens_at.toISOString(),
      startsAt: row.starts_at.toISOString(),
      closesAt: closesAt(row).toISOString(),
      endsAt: row.ends_at.toISOString(),
      rounds: row.plan.rounds,
      offers: row.plan.offers,
      answerSeconds: row.plan.answerSeconds,
      pauseSeconds: row.plan.pauseSeconds,
      budgetMinor: row.plan.budgetMinor,
      poolMinor: row.pool_minor.toString(),
      firstMinor: row.first_minor.toString(),
      slots: row.slots,
      currency: 'SAR',
      entries: row.entries,
      mine:
        entry === undefined
          ? null
          : {
              registeredAt: entry.registered_at.toISOString(),
              place: entry.place,
              netMinor: entry.net_minor?.toString() ?? null,
              right: entry.right_answers,
              prizeMinor: (entry.prize_minor ?? 0n).toString(),
              paid: (entry.prize_minor ?? 0n) > 0n && entry.paid_minor === entry.prize_minor,
              excluded: entry.excluded,
            },
    };
  });
}

const official = (actor: PlayerActor, db: DbOrTrx) =>
  db.selectFrom('worlds').select('kind').where('id', '=', actor.worldId).executeTakeFirstOrThrow();

export async function contests(deps: Deps, actor: PlayerActor) {
  const { db } = deps;
  const now = deps.clock.now();
  const base = db.selectFrom('contests').selectAll().where('world_id', '=', actor.worldId);
  const [world, active, done, practice, record] = await Promise.all([
    official(actor, db),
    base
      .where('cycle', '<>', 'practice')
      .where('status', 'in', ['open', 'paying'])
      .orderBy('starts_at')
      .execute(),
    base
      .where('cycle', '<>', 'practice')
      .where('status', 'in', ['final', 'cancelled'])
      .orderBy('starts_at', 'desc')
      .limit(12)
      .execute(),
    base
      .where('owner_id', '=', actor.characterId)
      .orderBy('created_at', 'desc')
      .limit(1)
      .executeTakeFirst(),
    db
      .selectFrom('contest_results')
      .select((eb) => [
        eb.fn.countAll<bigint>().as('joined'),
        eb.fn.min('place').as('best'),
        eb.fn.countAll<bigint>().filterWhere('place', '<=', 10).as('top_ten'),
        eb.fn.countAll<bigint>().filterWhere('prize_minor', '>', 0n).as('wins'),
        eb.fn.sum<bigint | null>('paid_minor').as('paid'),
      ])
      .where('character_id', '=', actor.characterId)
      .executeTakeFirstOrThrow(),
  ]);
  const cards = await cardsFor(
    db,
    actor,
    [...active, ...done, ...(practice === undefined ? [] : [practice])],
    now,
  );
  const of = (rows: readonly ContestRow[]) =>
    rows.flatMap((row) => cards.filter((card) => card.id === row.id));
  return {
    serverTime: now.toISOString(),
    official: world.kind === 'play',
    upcoming: of(active),
    recent: of(done),
    practice: practice === undefined ? null : (of([practice])[0] ?? null),
    record: {
      joined: Number(record.joined),
      best: record.best,
      topTen: Number(record.top_ten),
      wins: Number(record.wins),
      prizesMinor: (record.paid ?? 0n).toString(),
    },
  };
}

async function answersOf(
  db: DbOrTrx,
  contestId: string,
  characterId: string,
): Promise<ContestAnswer[]> {
  const rows = await db
    .selectFrom('contest_answers')
    .select(['round', 'offer_id', 'took_ms'])
    .where('contest_id', '=', contestId)
    .where('character_id', '=', characterId)
    .orderBy('round')
    .execute();
  return rows.map((row) => ({ round: row.round, offerId: row.offer_id, tookMs: row.took_ms }));
}

async function resultRows(
  db: DbOrTrx,
  actor: PlayerActor,
  contestId: string,
  after: number,
  limit: number,
): Promise<ContestResultDto[]> {
  const rows = await db
    .selectFrom('contest_results as r')
    .innerJoin('characters as c', 'c.id', 'r.character_id')
    .innerJoin('cities', 'cities.id', 'c.city_id')
    .select([
      ...cardColumns,
      'r.place',
      'r.net_minor',
      'r.right_answers',
      'r.took_ms',
      'r.prize_minor',
    ])
    .where('r.contest_id', '=', contestId)
    .where('r.place', '>', after)
    .orderBy('r.place')
    .limit(limit)
    .execute();
  return rows.map((row) => ({
    place: row.place ?? 0,
    player: playerCard(row),
    netMinor: row.net_minor.toString(),
    right: row.right_answers,
    tookMs: Number(row.took_ms),
    prizeMinor: row.prize_minor.toString(),
    me: row.id === actor.characterId,
  }));
}

/** جدول الجوائز: العشرة الأوائل كل مركز بسطر، والباقي مجموعات. */
function prizeTable(row: ContestRow): ContestPageDto['prizes'] {
  if (row.slots === 0) return [];
  const prizes = prizesOf(row);
  const edges = [10, 25, 50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000];
  const table: ContestPageDto['prizes'] = [];
  let from = 1;
  while (from <= row.slots) {
    const to =
      from < 10 ? from : Math.min(row.slots, edges.find((edge) => edge >= from) ?? row.slots);
    table.push({
      from,
      to,
      topMinor: (prizes[from - 1] ?? 0n).toString(),
      bottomMinor: (prizes[to - 1] ?? 0n).toString(),
    });
    from = to + 1;
  }
  return table;
}

function prizesOf(row: Pick<ContestRow, 'slots' | 'pool_minor' | 'first_minor'>): bigint[] {
  if (row.slots === 0) return [];
  const prizes = distributePrizes({
    poolMinor: row.pool_minor,
    slots: row.slots,
    firstMinor: row.first_minor,
  });
  // تحقق قبل أي نشر: العدد والترتيب والمجموع.
  invariant(prizes.length === row.slots, 'prize table has the wrong number of places');
  invariant(
    prizes.reduce((sum, prize) => sum + prize, 0n) === row.pool_minor,
    'prize table does not add up to the pool',
  );
  invariant(
    prizes.every((prize, index) => index === 0 || prize <= (prizes[index - 1] ?? 0n)),
    'prize table is out of order',
  );
  return prizes;
}

export async function contest(deps: Deps, actor: PlayerActor, id: string): Promise<ContestPageDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const row = await contestFor(db, actor, id);
  const [[card], top, fund, appeal, corrections] = await Promise.all([
    cardsFor(db, actor, [row], now),
    row.ranked_at === null ? [] : resultRows(db, actor, id, 0, 10),
    row.cycle === 'practice'
      ? undefined
      : db
          .selectFrom('contest_funds as f')
          .innerJoin('ledger_accounts as l', 'l.id', 'f.ledger_account_id')
          .select('l.balance_minor')
          .where('f.world_id', '=', row.world_id)
          .where('f.cycle', '=', row.cycle)
          .executeTakeFirst(),
    db
      .selectFrom('contest_appeals')
      .select(['status', 'decision'])
      .where('contest_id', '=', id)
      .where('character_id', '=', actor.characterId)
      .executeTakeFirst(),
    db
      .selectFrom('contest_corrections')
      .selectAll()
      .where('contest_id', '=', id)
      .where('character_id', '=', actor.characterId)
      .orderBy('revision')
      .execute(),
  ]);
  const until =
    row.ranked_at === null
      ? null
      : new Date(row.ranked_at.getTime() + row.plan.appealHours * 3_600_000);
  const mine = found(card);
  const { fund: balance } = { fund: fund?.balance_minor ?? 0n };
  return {
    ...mine,
    rules: [...CONTEST_RULES],
    prizes: prizeTable(row),
    reservedMinor: (balance < row.pool_minor ? balance : row.pool_minor).toString(),
    reservedFrom: 'ميزانية جوائز النظام، محجوزة من وقت الإعلان',
    leftover: 'جوائز المراكز الفاضية تبقى في صندوق الفعالية للمرات الجاية',
    example: reviewDto(0, DEAL_EXAMPLE, undefined),
    top,
    appeal: {
      until: until?.toISOString() ?? null,
      open: until !== null && now < until && mine.mine !== null && appeal === undefined,
      status: appeal?.status ?? null,
      decision: appeal?.decision ?? null,
    },
    corrections: corrections.map((item) => ({
      at: item.created_at.toISOString(),
      reason: item.reason,
      fromPlace: item.from_place,
      toPlace: item.to_place,
      deltaMinor: item.delta_minor.toString(),
    })),
  };
}

export async function contestResults(deps: Deps, actor: PlayerActor, id: string, after: number) {
  const row = await contestFor(deps.db, actor, id);
  if (row.ranked_at === null) return { items: [], nextAfter: null, total: 0 };
  const [items, total] = await Promise.all([
    resultRows(deps.db, actor, id, after, PAGE),
    deps.db
      .selectFrom('contest_results')
      .select((eb) => eb.fn.count<bigint>('place').as('count'))
      .where('contest_id', '=', id)
      .executeTakeFirstOrThrow(),
  ]);
  return {
    items,
    nextAfter: items.length === PAGE ? (items.at(-1)?.place ?? null) : null,
    total: Number(total.count),
  };
}

/* ---------- اللعب ---------- */

export async function joinContest(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
): Promise<ContestCardDto> {
  return once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'contest.join',
      key,
      request: { id },
    },
    async (trx) => {
      const now = deps.clock.now();
      const row = found(
        await trx
          .selectFrom('contests')
          .selectAll()
          .where('world_id', '=', actor.worldId)
          .where('id', '=', id)
          .where('cycle', '<>', 'practice')
          .forUpdate()
          .executeTakeFirst(),
      );
      if (row.status !== 'open' || now < row.opens_at || now >= closesAt(row)) {
        throw new AppError('REGISTRATION_CLOSED');
      }
      const added = await trx
        .insertInto('contest_entries')
        .values({
          contest_id: id,
          character_id: actor.characterId,
          world_id: actor.worldId,
          registered_at: now,
        })
        .onConflict((oc) => oc.columns(['contest_id', 'character_id']).doNothing())
        .returning('contest_id')
        .executeTakeFirst();
      if (added !== undefined) {
        await trx
          .updateTable('contests')
          .set((eb) => ({ entries: eb('entries', '+', 1) }))
          .where('id', '=', id)
          .execute();
        row.entries += 1;
        await emit(trx, deps, actor.worldId, [
          { characterId: actor.characterId, types: ['contest'] },
        ]);
      }
      return found((await cardsFor(trx, actor, [row], now))[0]);
    },
  );
}

/** تدريب لصاحبه وحده يبدأ بعد لحظات. واحد شغّال في كل مرة. */
export async function startPractice(
  deps: Deps,
  actor: PlayerActor,
  key: string,
): Promise<ContestCardDto> {
  return once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'contest.practice',
      key,
      request: {},
    },
    async (trx) => {
      const now = deps.clock.now();
      await lockFor(trx, 'practice', actor.characterId);
      const running = await trx
        .selectFrom('contests')
        .selectAll()
        .where('owner_id', '=', actor.characterId)
        .where('ends_at', '>', now)
        .executeTakeFirst();
      if (running !== undefined) return found((await cardsFor(trx, actor, [running], now))[0]);
      const { value: policy } = await setting(trx, 'contest.policy', now);
      const startsAt = new Date(now.getTime() + 5_000);
      const row = await trx
        .insertInto('contests')
        .values({
          id: newId(deps),
          world_id: actor.worldId,
          cycle: 'practice',
          owner_id: actor.characterId,
          name: 'تدريب على صفقة الليلة',
          seed: toHex(deps.random.bytes(16)),
          plan: json({
            ...policy.practice,
            fastestSeconds: policy.fastestSeconds,
            lateRounds: 1,
            appealHours: 0,
          } satisfies StoredPlan),
          opens_at: now,
          starts_at: startsAt,
          ends_at: contestEndsAt(startsAt, policy.practice),
          status: 'open',
          entries: 1,
          created_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      await trx
        .insertInto('contest_entries')
        .values({
          contest_id: row.id,
          character_id: actor.characterId,
          world_id: actor.worldId,
          registered_at: now,
        })
        .execute();
      return found((await cardsFor(trx, actor, [row], now))[0]);
    },
  );
}

/** الجولات اللي تقفلت: شرحها وصافي اللاعب منها. */
function closedRounds(row: ContestRow, answers: readonly ContestAnswer[], now: Date) {
  const reviews: RoundReviewDto[] = [];
  let totalMinor = 0n;
  let right = 0;
  for (let round = 0; round < row.plan.rounds; round += 1) {
    if (contestRoundTimes(row.starts_at, row.plan, round).closesAt > now) break;
    const deals = dealsOf(row, round);
    const mine = answers.find((answer) => answer.round === round);
    const picked = deals.find(({ id }) => id === mine?.offerId);
    if (picked !== undefined) {
      totalMinor += dealNet(picked);
      if (picked === bestDeal(deals)) right += 1;
    }
    reviews.push(reviewDto(round, deals, mine));
  }
  return { reviews, totalMinor, right };
}

export async function contestRound(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<ContestRoundDto> {
  const now = deps.clock.now();
  const row = await contestFor(deps.db, actor, id);
  const [entry, answers] = await Promise.all([
    entryOf(deps.db, id, actor.characterId),
    answersOf(deps.db, id, actor.characterId),
  ]);
  if (entry === undefined) throw new AppError('NOT_REGISTERED');
  const { reviews, totalMinor, right } = closedRounds(row, answers, now);
  const { rounds } = row.plan;
  const base = {
    serverTime: now.toISOString(),
    rounds,
    deals: [],
    answer: null,
    last: reviews.at(-1) ?? null,
    totalMinor: totalMinor.toString(),
    right,
  };
  const over = {
    ...base,
    phase: 'over' as const,
    round: rounds,
    opensAt: null,
    closesAt: null,
    nextAt: null,
  };
  if (row.status === 'cancelled') return over;
  if (now < row.starts_at) {
    const first = contestRoundTimes(row.starts_at, row.plan, 0);
    return {
      ...base,
      phase: 'waiting',
      round: 0,
      opensAt: first.opensAt.toISOString(),
      closesAt: first.closesAt.toISOString(),
      nextAt: first.opensAt.toISOString(),
    };
  }
  const round = contestRoundAt(row.starts_at, row.plan, now);
  if (round === null || now >= row.ends_at) return over;
  const { opensAt, closesAt: closing } = contestRoundTimes(row.starts_at, row.plan, round);
  const next =
    round + 1 < rounds ? contestRoundTimes(row.starts_at, row.plan, round + 1).opensAt : null;
  const running = now < closing;
  return {
    ...base,
    phase: running ? 'deal' : 'pause',
    round,
    opensAt: opensAt.toISOString(),
    closesAt: closing.toISOString(),
    nextAt: next?.toISOString() ?? null,
    deals: running ? dealsOf(row, round).map(dealDto) : [],
    answer: answers.find((answer) => answer.round === round)?.offerId ?? null,
  };
}

export async function answerContest(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { round: number; offerId: string },
): Promise<void> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'contest.answer',
      key,
      request: { id, ...input },
    },
    async (trx) => {
      const now = deps.clock.now();
      // قفل مشارك: عدّ النتائج ينتظر كل جواب انقبل قبل الإقفال.
      const row = found(
        await trx
          .selectFrom('contests')
          .selectAll()
          .where('world_id', '=', actor.worldId)
          .where('id', '=', id)
          .where((eb) =>
            eb.or([eb('owner_id', 'is', null), eb('owner_id', '=', actor.characterId)]),
          )
          .forShare()
          .executeTakeFirst(),
      );
      const entry = await entryOf(trx, id, actor.characterId);
      if (entry === undefined || entry.excluded !== null) throw new AppError('NOT_REGISTERED');
      const { opensAt, closesAt: closing } = contestRoundTimes(
        row.starts_at,
        row.plan,
        input.round,
      );
      if (
        row.status !== 'open' ||
        input.round >= row.plan.rounds ||
        now < opensAt ||
        now >= closing
      ) {
        throw new AppError('ROUND_CLOSED');
      }
      if (!dealsOf(row, input.round).some((deal) => deal.id === input.offerId)) {
        throw new AppError('VALIDATION', { fields: ['body.offerId'] });
      }
      const saved = await trx
        .insertInto('contest_answers')
        .values({
          contest_id: id,
          character_id: actor.characterId,
          world_id: actor.worldId,
          round: input.round,
          offer_id: input.offerId,
          took_ms: now.getTime() - opensAt.getTime(),
          answered_at: now,
        })
        .onConflict((oc) => oc.columns(['contest_id', 'character_id', 'round']).doNothing())
        .returning('round')
        .executeTakeFirst();
      if (saved === undefined) throw new AppError('ANSWERED');
      return { ok: true };
    },
  );
}

export async function contestReview(deps: Deps, actor: PlayerActor, id: string) {
  const now = deps.clock.now();
  const row = await contestFor(deps.db, actor, id);
  if ((await entryOf(deps.db, id, actor.characterId)) === undefined) {
    throw new AppError('NOT_REGISTERED');
  }
  const answers = await answersOf(deps.db, id, actor.characterId);
  return { rounds: closedRounds(row, answers, now).reviews };
}

export async function appealContest(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  note: string,
): Promise<void> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'contest.appeal',
      key,
      request: { id, note },
    },
    async (trx) => {
      const now = deps.clock.now();
      const row = await contestFor(trx, actor, id);
      if ((await entryOf(trx, id, actor.characterId)) === undefined) {
        throw new AppError('NOT_REGISTERED');
      }
      const until = row.ranked_at?.getTime() ?? 0;
      if (now.getTime() >= until + row.plan.appealHours * 3_600_000) {
        throw new AppError('STAGE_PASSED');
      }
      const added = await trx
        .insertInto('contest_appeals')
        .values({
          id: newId(deps),
          world_id: actor.worldId,
          contest_id: id,
          character_id: actor.characterId,
          note,
          created_at: now,
        })
        .onConflict((oc) => oc.columns(['contest_id', 'character_id']).doNothing())
        .returning('id')
        .executeTakeFirst();
      if (added === undefined) throw new AppError('CASE_EXISTS');
      return { ok: true };
    },
  );
}

/* ---------- الجدولة والصندوق ---------- */

async function fundOf(
  trx: Trx,
  deps: Deps,
  worldId: string,
  cycle: ContestCycle,
): Promise<{ id: string; balance: bigint }> {
  await lockFor(trx, 'contest-fund', `${worldId}:${cycle}`);
  const existing = await trx
    .selectFrom('contest_funds as f')
    .innerJoin('ledger_accounts as l', 'l.id', 'f.ledger_account_id')
    .select(['l.id', 'l.balance_minor'])
    .where('f.world_id', '=', worldId)
    .where('f.cycle', '=', cycle)
    .executeTakeFirst();
  if (existing !== undefined) return { id: existing.id, balance: existing.balance_minor };
  const id = await openLedgerAccount(trx, deps, worldId, 'fund', 'SAR');
  await trx
    .insertInto('contest_funds')
    .values({ world_id: worldId, cycle, ledger_account_id: id })
    .execute();
  return { id, balance: 0n };
}

/** يكمّل صندوق الدورة لين يغطي كل فعالية معلنة. الباقي من مراكز فاضية ينحسب من ضمنه. */
async function reserve(trx: Trx, deps: Deps, worldId: string, cycle: ContestCycle, key: string) {
  const fund = await fundOf(trx, deps, worldId, cycle);
  const { rows } = await sql<{ due: bigint }>`
    select coalesce(sum(c.pool_minor - coalesce(p.paid, 0)), 0)::bigint as due
      from contests c
      left join lateral (select sum(r.paid_minor) as paid from contest_results r where r.contest_id = c.id) p on true
     where c.world_id = ${worldId} and c.cycle = ${cycle} and c.status in ('open', 'paying')`.execute(
    trx,
  );
  const missing = (rows[0]?.due ?? 0n) - fund.balance;
  if (missing <= 0n) return;
  await post(trx, deps, {
    worldId,
    kind: 'contest_reserve',
    dedupeKey: `contest-reserve:${key}`,
    currency: 'SAR',
    occurredAt: deps.clock.now(),
    postings: [
      {
        accountId: await systemAccountId(trx, worldId, 'prizes', 'SAR'),
        amountMinor: -missing,
        entryKind: 'system',
      },
      {
        accountId: fund.id,
        amountMinor: missing,
        entryKind: 'system',
        subject: CONTEST_NAMES[cycle],
      },
    ],
  });
}

/** كل دورة لها فعالية قادمة معلنة بخطتها وجوائزها المحجوزة. */
export async function announceContests(trx: Trx, deps: Deps): Promise<void> {
  const now = deps.clock.now();
  const [worlds, policy, prizes] = await Promise.all([
    trx.selectFrom('worlds').select('id').where('kind', '=', 'play').execute(),
    setting(trx, 'contest.policy', now),
    setting(trx, 'contest.prizes', now),
  ]);
  for (const { id: worldId } of worlds) {
    const planned = await trx
      .selectFrom('contests')
      .select('cycle')
      .where('world_id', '=', worldId)
      .where('cycle', '<>', 'practice')
      .where('starts_at', '>', now)
      .execute();
    for (const cycle of CONTEST_CYCLES) {
      if (planned.some((row) => row.cycle === cycle)) continue;
      const plan = policy.value.plans[cycle];
      const prize = prizes.value[cycle];
      const startsAt = nextContestAt(plan, now);
      const row = await trx
        .insertInto('contests')
        .values({
          id: newId(deps),
          world_id: worldId,
          cycle,
          name: CONTEST_NAMES[cycle],
          seed: toHex(deps.random.bytes(24)),
          plan: json({
            rounds: plan.rounds,
            offers: plan.offers,
            answerSeconds: plan.answerSeconds,
            pauseSeconds: plan.pauseSeconds,
            budgetMinor: plan.budgetMinor,
            fastestSeconds: policy.value.fastestSeconds,
            lateRounds: policy.value.lateRounds,
            appealHours: policy.value.appealHours,
          } satisfies StoredPlan),
          pool_minor: BigInt(prize.poolMinor),
          slots: prize.slots,
          first_minor: BigInt(prize.firstMinor),
          opens_at: new Date(startsAt.getTime() - plan.registerHours * 3_600_000),
          starts_at: startsAt,
          ends_at: contestEndsAt(startsAt, plan),
          status: 'open',
          created_at: now,
        })
        .onConflict((oc) => oc.doNothing())
        .returningAll()
        .executeTakeFirst();
      if (row === undefined) continue;
      prizesOf(row);
      await reserve(trx, deps, worldId, cycle, row.id);
    }
  }
}

/** تذكير المسجلين قبل البداية بشوي. */
export async function remindContests(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const { value: policy } = await setting(trx, 'contest.policy', now);
  const rows = await trx
    .selectFrom('contest_entries as e')
    .innerJoin('contests as c', 'c.id', 'e.contest_id')
    .select(['e.contest_id', 'e.character_id', 'e.world_id', 'c.name', 'c.starts_at'])
    .where('c.cycle', '<>', 'practice')
    .where('c.status', '=', 'open')
    .where('c.starts_at', '>', now)
    .where('c.starts_at', '<=', new Date(now.getTime() + policy.remindMinutes * 60_000))
    .where('e.reminded', '=', false)
    .limit(200)
    .forUpdate('e')
    .skipLocked()
    .execute();
  for (const row of rows) {
    await trx
      .updateTable('contest_entries')
      .set({ reminded: true })
      .where('contest_id', '=', row.contest_id)
      .where('character_id', '=', row.character_id)
      .execute();
    // اللي سجّل قبل البداية بدقيقة شايف العداد قدامه.
    await notify(trx, deps, {
      worldId: row.world_id,
      characterId: row.character_id,
      eventKey: `contest-soon:${row.contest_id}`,
      kind: 'contest_soon',
      subject: row.name,
      link: { type: 'module', id: 'contests', ref: row.contest_id },
    });
    await emit(trx, deps, row.world_id, [
      { characterId: row.character_id, types: ['notification'] },
    ]);
  }
  return rows.length === 200;
}

/* ---------- النتيجة ---------- */

/** جزء الاستعلام المشترك: يحسب من الأجوبة المسجلة ويعطي كل مشارك مركزه وجائزته. */
function ranking(row: ContestRow) {
  const { plan } = row;
  const deals = Array.from({ length: plan.rounds }, (_, round) => {
    const offers = dealsOf(row, round);
    const best = bestDeal(offers);
    return offers.map((deal) => ({
      round,
      offer: deal.id,
      net: dealNet(deal).toString(),
      best: deal === best,
    }));
  }).flat();
  const prizes = prizesOf(row).map(String);
  return sql`
    deals as (
      select * from jsonb_to_recordset(cast(${JSON.stringify(deals)} as jsonb))
        as d(round int, offer text, net bigint, best boolean)
    ), prizes as (
      select ord::int as place, amount::bigint as amount
        from jsonb_array_elements_text(cast(${JSON.stringify(prizes)} as jsonb)) with ordinality as p(amount, ord)
    ), scores as (
      select e.character_id, e.registered_at,
             (e.excluded is null and c.status = 'active' and not c.unranked and count(a.round) > 0) as eligible,
             coalesce(sum(d.net), 0)::bigint as net,
             (coalesce(sum(greatest(a.took_ms, ${plan.fastestSeconds * 1_000}::int)), 0)
               + (${plan.rounds}::int - count(a.round)) * ${plan.answerSeconds * 1_000}::int)::bigint as took,
             (count(*) filter (where d.best))::int as right_answers
        from contest_entries e
        join characters c on c.id = e.character_id
        left join contest_answers a on a.contest_id = e.contest_id and a.character_id = e.character_id
        left join deals d on d.round = a.round and d.offer = a.offer_id
       where e.contest_id = ${row.id}
       group by e.character_id, e.registered_at, e.excluded, c.status, c.unranked
    ), placed as (
      select s.*, case when eligible then (row_number() over (
               partition by eligible order by net desc, took, registered_at, character_id))::int end as place
        from scores s
    ), ranked as (
      select placed.*, coalesce(prizes.amount, 0) as prize from placed left join prizes on prizes.place = placed.place
    )`;
}

/** يحسب نتيجة فعالية انتهت، مرة وحدة. */
export async function rankContests(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const row = await trx
    .selectFrom('contests')
    .selectAll()
    .where('cycle', '<>', 'practice')
    .where('status', '=', 'open')
    .where('ends_at', '<=', new Date(now.getTime() - SETTLE_MS))
    .orderBy('ends_at')
    .limit(1)
    .forUpdate()
    .skipLocked()
    .executeTakeFirst();
  if (row === undefined) return false;
  await sql`
    with ${ranking(row)}
    insert into contest_results
      (contest_id, character_id, world_id, place, net_minor, took_ms, right_answers, prize_minor, revision)
    select ${row.id}, character_id, ${row.world_id}, place, net, took, right_answers, prize, 1 from ranked`.execute(
    trx,
  );
  await trx
    .updateTable('contests')
    .set({ status: 'paying', revision: 1, ranked_at: now })
    .where('id', '=', row.id)
    .execute();
  return true;
}

/** يصرف جوائز نتيجة معلنة. كل فائز بقيد واحد مفتاحه الفعالية واللاعب ونسخة النتيجة. */
/** خبر النتائج بأسماء الثلاثة الأوائل. */
async function tellResults(
  trx: Trx,
  deps: Deps,
  contest: { readonly id: string; readonly world_id: string; readonly name: string },
): Promise<void> {
  const top = await trx
    .selectFrom('contest_results as r')
    .innerJoin('characters as p', 'p.id', 'r.character_id')
    .select(['r.place', 'p.display_name'])
    .where('r.contest_id', '=', contest.id)
    .where('r.place', '<=', 3)
    .where('r.prize_minor', '>', 0n)
    .orderBy('r.place')
    .execute();
  const [first, ...rest] = top;
  if (first === undefined) return;
  await headline(trx, deps, {
    worldId: contest.world_id,
    topic: 'event',
    title: `${first.display_name} الأول في ${contest.name}`,
    body:
      rest.length === 0
        ? 'النتائج والجوائز معلنة في صفحة الفعالية.'
        : `بعده ${rest.map((row) => row.display_name).join(' ثم ')}. النتائج كاملة في صفحة الفعالية.`,
    link: { type: 'module', id: 'contests', ref: contest.id },
    sourceKey: `contest:${contest.id}`,
  });
}

export async function payContests(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const rows = await trx
    .selectFrom('contest_results as r')
    .innerJoin('contests as c', 'c.id', 'r.contest_id')
    .innerJoin('characters as p', 'p.id', 'r.character_id')
    .select([
      'r.contest_id',
      'r.character_id',
      'r.world_id',
      'r.place',
      'r.prize_minor',
      'r.paid_minor',
      'r.revision',
      'c.cycle',
      'c.name',
      'p.status as person',
    ])
    .where('c.status', '=', 'paying')
    .whereRef('r.paid_minor', '<', 'r.prize_minor')
    .where('r.paid_at', 'is', null)
    .orderBy('r.contest_id')
    .orderBy('r.place')
    .limit(PAY_BATCH)
    .forUpdate('r')
    .skipLocked()
    .execute();
  for (const row of rows) {
    const done = await attempt(
      trx,
      async () => {
        // أقفل حسابه بين النتيجة والصرف: جائزته تبقى في الصندوق.
        if (row.person !== 'active') return 0n;
        const cycle = row.cycle as ContestCycle;
        const amountMinor = row.prize_minor - row.paid_minor;
        const fund = await trx
          .selectFrom('contest_funds')
          .select('ledger_account_id')
          .where('world_id', '=', row.world_id)
          .where('cycle', '=', cycle)
          .executeTakeFirstOrThrow();
        const owner = { worldId: row.world_id, characterId: row.character_id };
        const subject = `${row.name}، المركز ${row.place ?? ''}`;
        const paid = await receive(trx, deps, {
          owner,
          amountMinor,
          currency: 'SAR',
          kind: 'contest_prize',
          entryKind: 'prize',
          subject,
          dedupeKey: `contest-prize:${row.contest_id}:${row.character_id}:${row.revision}`,
          from: { ledgerId: fund.ledger_account_id, entryKind: 'system' },
        });
        await notify(trx, deps, {
          ...owner,
          eventKey: `contest-prize:${row.contest_id}:${row.revision}`,
          kind: 'prize',
          subject,
          amountMinor: paid.ownMinor,
          currency: paid.currency,
          link: { type: 'module', id: 'contests', ref: row.contest_id },
        });
        await emit(trx, deps, row.world_id, [
          { characterId: row.character_id, types: ['balance', 'contest', 'notification'] },
        ]);
        return amountMinor;
      },
      (error) => {
        // حساب واحد تعطل ما يوقف جوائز الباقين. يبقى مستحقاً وينعاد مع الجولة الجاية.
        deps.log.error('contest.prize_failed', {
          contestId: row.contest_id,
          message: error instanceof Error ? error.message : 'unknown',
        });
      },
    );
    if (done === undefined) continue;
    await trx
      .updateTable('contest_results')
      .set((eb) => ({ paid_minor: eb('paid_minor', '+', done), paid_at: now }))
      .where('contest_id', '=', row.contest_id)
      .where('character_id', '=', row.character_id)
      .execute();
  }
  const { rows: final } = await sql<{ id: string; world_id: string; name: string }>`
    update contests c set status = 'final', closed_at = coalesce(closed_at, ${now})
     where c.status = 'paying' and not exists (
       select 1 from contest_results r
        where r.contest_id = c.id and r.paid_minor < r.prize_minor and r.paid_at is null)
     returning c.id, c.world_id, c.name`.execute(trx);
  for (const contest of final) await tellResults(trx, deps, contest);
  return rows.length === PAY_BATCH;
}

/* ---------- الإدارة ---------- */

export async function adminContests(deps: Deps) {
  const { db } = deps;
  const now = deps.clock.now();
  const worldId = await playWorld(deps);
  const [rows, funds, appeals, valuations, run] = await Promise.all([
    db
      .selectFrom('contests as c')
      .selectAll('c')
      .select((eb) => [
        eb
          .selectFrom('contest_results as r')
          .select((e) => e.fn.sum<bigint | null>('r.paid_minor').as('paid'))
          .whereRef('r.contest_id', '=', 'c.id')
          .as('paid'),
        eb
          .selectFrom('contest_results as r')
          .select((e) => e.fn.countAll<bigint>().as('due'))
          .whereRef('r.contest_id', '=', 'c.id')
          .whereRef('r.paid_minor', '<', 'r.prize_minor')
          .where('r.paid_at', 'is', null)
          .as('due'),
      ])
      .where('c.world_id', '=', worldId)
      .where('c.cycle', '<>', 'practice')
      .orderBy('c.starts_at', 'desc')
      .limit(40)
      .execute(),
    db
      .selectFrom('contest_funds as f')
      .innerJoin('ledger_accounts as l', 'l.id', 'f.ledger_account_id')
      .select(['f.cycle', 'l.balance_minor'])
      .where('f.world_id', '=', worldId)
      .execute(),
    db
      .selectFrom('contest_appeals as a')
      .innerJoin('contests as c', 'c.id', 'a.contest_id')
      .innerJoin('characters as p', 'p.id', 'a.character_id')
      .leftJoin('contest_results as r', (join) =>
        join
          .onRef('r.contest_id', '=', 'a.contest_id')
          .onRef('r.character_id', '=', 'a.character_id'),
      )
      .select([
        'a.id',
        'a.contest_id',
        'a.note',
        'a.status',
        'a.created_at',
        'c.name',
        'c.starts_at',
        'p.public_no',
        'p.display_name',
        'r.place',
        'r.net_minor',
        'r.prize_minor',
      ])
      .where('a.world_id', '=', worldId)
      .where('a.status', '=', 'open')
      .orderBy('a.created_at')
      .limit(100)
      .execute(),
    db
      .selectFrom('leader_appeals as a')
      .innerJoin('characters as p', 'p.id', 'a.character_id')
      .select([
        'a.id',
        'a.category',
        'a.note',
        'a.facts',
        'a.status',
        'a.created_at',
        'p.public_no',
        'p.display_name',
      ])
      .where('a.world_id', '=', worldId)
      .where('a.status', '=', 'open')
      .orderBy('a.created_at')
      .limit(100)
      .execute(),
    db
      .selectFrom('leader_runs')
      .selectAll()
      .where('world_id', '=', worldId)
      .orderBy('at', 'desc')
      .limit(1)
      .executeTakeFirst(),
  ]);
  const person = (row: { public_no: string; display_name: string }) => ({
    publicNo: row.public_no,
    displayName: row.display_name,
  });
  return {
    items: rows.map((row): AdminContestDto => ({
      id: row.id,
      cycle: row.cycle,
      name: row.name,
      status: statusOf(row, now),
      startsAt: row.starts_at.toISOString(),
      endsAt: row.ends_at.toISOString(),
      entries: row.entries,
      poolMinor: row.pool_minor.toString(),
      paidMinor: (row.paid ?? 0n).toString(),
      duePrizes: Number(row.due ?? 0n),
      revision: row.revision,
    })),
    funds: funds.map((row) => ({ cycle: row.cycle, balanceMinor: row.balance_minor.toString() })),
    appeals: [
      ...appeals.map((row): AdminAppealDto => ({
        id: row.id,
        kind: 'contest',
        subject: row.name,
        contestId: row.contest_id,
        player: person(row),
        note: row.note,
        facts: [
          { label: 'بداية الفعالية', value: row.starts_at.toISOString() },
          { label: 'المركز', value: row.place?.toString() ?? 'بدون مركز' },
          { label: 'الصافي بالهللة', value: (row.net_minor ?? 0n).toString() },
          { label: 'الجائزة بالهللة', value: (row.prize_minor ?? 0n).toString() },
        ],
        status: row.status,
        createdAt: row.created_at.toISOString(),
      })),
      ...valuations.map((row): AdminAppealDto => ({
        id: row.id,
        kind: 'valuation',
        subject: `تقييم ${row.category}`,
        contestId: null,
        player: person(row),
        note: row.note,
        facts: Object.entries(row.facts).map(([label, value]) => ({ label, value })),
        status: row.status,
        createdAt: row.created_at.toISOString(),
      })),
    ],
    lastRun:
      run === undefined
        ? null
        : { at: run.at.toISOString(), players: run.players, tookMs: run.took_ms },
  };
}

export async function cancelContest(
  deps: Deps,
  admin: AdminActor,
  id: string,
  reason: string,
): Promise<void> {
  await transact(deps, async (trx) => {
    const now = deps.clock.now();
    const row = found(
      await trx
        .selectFrom('contests')
        .selectAll()
        .where('id', '=', id)
        .where('cycle', '<>', 'practice')
        .forUpdate()
        .executeTakeFirst(),
    );
    if (row.status !== 'open' || now >= row.starts_at) throw new AppError('STAGE_PASSED');
    await trx
      .updateTable('contests')
      .set({ status: 'cancelled', closed_at: now })
      .where('id', '=', id)
      .execute();
    const entries = await trx
      .selectFrom('contest_entries')
      .select('character_id')
      .where('contest_id', '=', id)
      .execute();
    for (const { character_id: characterId } of entries) {
      await notify(trx, deps, {
        worldId: row.world_id,
        characterId,
        eventKey: `contest-cancelled:${id}`,
        kind: 'system',
        subject: `ألغينا ${row.name}. ${reason}`,
        link: { type: 'module', id: 'contests', ref: id },
      });
    }
    await emit(
      trx,
      deps,
      row.world_id,
      entries.map(({ character_id: characterId }) => ({
        characterId,
        types: ['contest', 'notification'],
      })),
    );
    await audit(trx, deps, {
      adminId: admin.adminId,
      action: 'contest.cancel',
      target: `${row.name} ${row.starts_at.toISOString()}`,
      reason,
      details: { id },
    });
  });
}

/**
 * تصحيح بعد اعتراض: يستبعد أو يرجّع مشاركاً ويعيد الترتيب من نفس الأجوبة. كل تغيير يتوثق بفرقه،
 * واللي نزل مركزه بدون ذنب ما يرجع منه شي، والمستبعد ترجع جائزته وباقيها مخالفة عليه.
 */
export async function correctContest(
  deps: Deps,
  admin: AdminActor,
  id: string,
  input: { publicNo: string; action: 'exclude' | 'restore'; reason: string },
): Promise<number> {
  return transact(deps, async (trx) => {
    const now = deps.clock.now();
    const row = found(
      await trx
        .selectFrom('contests')
        .selectAll()
        .where('id', '=', id)
        .where('cycle', '<>', 'practice')
        .forUpdate()
        .executeTakeFirst(),
    );
    if (row.status !== 'paying' && row.status !== 'final') throw new AppError('STAGE_PASSED');
    const player = found(await characterByPublicNo(trx, row.world_id, input.publicNo));
    const entry = found(await entryOf(trx, id, player.id));
    if ((entry.excluded !== null) === (input.action === 'exclude')) {
      throw new AppError('STAGE_PASSED');
    }
    await trx
      .updateTable('contest_entries')
      .set({ excluded: input.action === 'exclude' ? input.reason : null })
      .where('contest_id', '=', id)
      .where('character_id', '=', player.id)
      .execute();
    const revision = row.revision + 1;
    const { rows: changed } = await sql<{ character_id: string }>`
      with ${ranking(row)}, changed as (
        select r.character_id, r.place, r.prize, o.place as old_place, o.prize_minor as old_prize, o.paid_minor as paid
          from ranked r join contest_results o on o.contest_id = ${id} and o.character_id = r.character_id
         where r.place is distinct from o.place or r.prize <> o.prize_minor
      ), logged as (
        insert into contest_corrections
          (contest_id, character_id, revision, world_id, from_place, to_place, delta_minor, reason, admin_id, created_at)
        select ${id}, character_id, ${revision}, ${row.world_id}, old_place, place, prize - old_prize,
               ${input.reason}, ${admin.adminId}, ${now}
          from changed
      )
      update contest_results o
         set place = c.place, prize_minor = c.prize, revision = ${revision},
             paid_at = case when c.prize > c.paid then null else o.paid_at end
        from changed c
       where o.contest_id = ${id} and o.character_id = c.character_id
      returning o.character_id`.execute(trx);
    if (input.action === 'exclude') await recover(trx, deps, row, player.id, revision);
    await trx
      .updateTable('contests')
      .set({ status: 'paying', revision })
      .where('id', '=', id)
      .execute();
    // المستحق الجديد مغطى من الصندوق، وما لم يُسترد بعد تكمله ميزانية الجوائز بقيد مستقل.
    await reserveCorrection(trx, deps, row, revision);
    await emit(
      trx,
      deps,
      row.world_id,
      changed.map((item) => ({ characterId: item.character_id, types: ['contest'] })),
    );
    await audit(trx, deps, {
      adminId: admin.adminId,
      action: `contest.${input.action}`,
      target: `${row.name} ${row.starts_at.toISOString()}، ${player.display_name}`,
      reason: input.reason,
      details: { id, revision, changed: changed.length },
    });
    return changed.length;
  });
}

async function recover(
  trx: Trx,
  deps: Deps,
  row: ContestRow,
  characterId: string,
  revision: number,
): Promise<void> {
  const { paid_minor: paid } = await trx
    .selectFrom('contest_results')
    .select('paid_minor')
    .where('contest_id', '=', row.id)
    .where('character_id', '=', characterId)
    .executeTakeFirstOrThrow();
  if (paid === 0n) return;
  const owner = { worldId: row.world_id, characterId };
  const own = await wallet(trx, owner, { currency: 'SAR' }).catch(() => null);
  const taken = own === null ? 0n : own.availableMinor < paid ? own.availableMinor : paid;
  const subject = `استرجاع جائزة ${row.name}`;
  if (own !== null && taken > 0n) {
    const fund = await fundOf(trx, deps, row.world_id, row.cycle as ContestCycle);
    await pay(trx, deps, {
      owner,
      accountId: own.id,
      amountMinor: taken,
      kind: 'contest_recovery',
      entryKind: 'prize',
      subject,
      dedupeKey: `contest-recovery:${row.id}:${characterId}:${revision}`,
      to: { ledgerId: fund.id, entryKind: 'system' },
    });
  }
  await trx
    .updateTable('contest_results')
    .set((eb) => ({ paid_minor: eb('paid_minor', '-', paid) }))
    .where('contest_id', '=', row.id)
    .where('character_id', '=', characterId)
    .execute();
  await trx
    .updateTable('contest_corrections')
    .set({ recovered_minor: taken })
    .where('contest_id', '=', row.id)
    .where('character_id', '=', characterId)
    .where('revision', '=', revision)
    .execute();
  if (taken < paid) {
    await addFine(trx, deps, owner, {
      kind: 'prize_recovery',
      subject: `باقي ${subject}`,
      amountMinor: paid - taken,
      sourceKey: `contest-recovery:${row.id}:${characterId}:${revision}`,
    });
  }
}

/** بعد التصحيح: الصندوق يكفي المستحق المتبقي لهذي الفعالية وباقي المعلنة من نفس الدورة. */
async function reserveCorrection(
  trx: Trx,
  deps: Deps,
  row: ContestRow,
  revision: number,
): Promise<void> {
  const fund = await fundOf(trx, deps, row.world_id, row.cycle as ContestCycle);
  const { rows } = await sql<{ due: bigint }>`
    select (
      (select coalesce(sum(greatest(r.prize_minor - r.paid_minor, 0)), 0)
         from contest_results r join contests c on c.id = r.contest_id
        where c.world_id = ${row.world_id} and c.cycle = ${row.cycle} and c.status = 'paying' and r.paid_at is null)
      + (select coalesce(sum(pool_minor), 0) from contests
          where world_id = ${row.world_id} and cycle = ${row.cycle} and status = 'open')
    )::bigint as due`.execute(trx);
  const missing = (rows[0]?.due ?? 0n) - fund.balance;
  if (missing <= 0n) return;
  await post(trx, deps, {
    worldId: row.world_id,
    kind: 'contest_reserve',
    dedupeKey: `contest-correction:${row.id}:${revision}`,
    currency: 'SAR',
    occurredAt: deps.clock.now(),
    metadata: { contestId: row.id, revision, correction: true },
    postings: [
      {
        accountId: await systemAccountId(trx, row.world_id, 'prizes', 'SAR'),
        amountMinor: -missing,
        entryKind: 'system',
      },
      { accountId: fund.id, amountMinor: missing, entryKind: 'system', subject: row.name },
    ],
  });
}

/** رد على اعتراض نتيجة أو تقييم أصل. القبول قرار مسبب، والتصحيح نفسه خطوة مستقلة. */
export async function decideAppeal(
  deps: Deps,
  admin: AdminActor,
  id: string,
  input: { accepted: boolean; decision: string },
): Promise<void> {
  await transact(deps, async (trx) => {
    const now = deps.clock.now();
    const set = {
      status: input.accepted ? ('accepted' as const) : ('rejected' as const),
      decision: input.decision,
      decided_at: now,
    };
    const contest = await trx
      .updateTable('contest_appeals')
      .set(set)
      .where('id', '=', id)
      .where('status', '=', 'open')
      .returning(['world_id', 'character_id', 'contest_id'])
      .executeTakeFirst();
    const valuation =
      contest === undefined
        ? await trx
            .updateTable('leader_appeals')
            .set(set)
            .where('id', '=', id)
            .where('status', '=', 'open')
            .returning(['world_id', 'character_id', 'reference'])
            .executeTakeFirst()
        : undefined;
    const row = contest ?? valuation;
    if (row === undefined) throw new AppError('STAGE_PASSED');
    const owner = { worldId: row.world_id, characterId: row.character_id };
    await notify(trx, deps, {
      ...owner,
      eventKey: `appeal:${id}`,
      kind: 'system',
      subject: `${input.accepted ? 'انقبل اعتراضك' : 'انرفض اعتراضك'}. ${input.decision}`,
      link:
        contest === undefined
          ? { type: 'module', id: 'leaders' }
          : { type: 'module', id: 'contests', ref: contest.contest_id },
    });
    await emit(trx, deps, row.world_id, [
      { characterId: row.character_id, types: ['contest', 'notification'] },
    ]);
    await audit(trx, deps, {
      adminId: admin.adminId,
      action: 'appeal.decide',
      target: (await cardsById(trx, [row.character_id])).get(row.character_id)?.displayName ?? '',
      reason: input.decision,
      details: { id, accepted: input.accepted },
    });
  });
}

/** تنظيف التدريبات القديمة. ما لها جوائز ولا تدخل سجلاً. */
export async function trimPractice(trx: Trx, before: Date): Promise<void> {
  const old = trx
    .selectFrom('contests')
    .select('id')
    .where('cycle', '=', 'practice')
    .where('ends_at', '<', before);
  await trx.deleteFrom('contest_answers').where('contest_id', 'in', old).execute();
  await trx.deleteFrom('contest_entries').where('contest_id', 'in', old).execute();
  await trx.deleteFrom('contests').where('id', 'in', old).execute();
}
