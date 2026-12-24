/** أهداف اليوم والإنجازات. التقدم ينحسب من سجلات اللعبة نفسها، والاستلام مرة وحدة لكل هدف. */
import type { GoalDto, GoalsDto } from '@sumu/contracts';
import {
  ACHIEVEMENTS,
  civilDateKey,
  DAILY_GOALS,
  type DailyMetric,
  lastDailyOccurrence,
  type Metric,
  nextDailyOccurrence,
  RIYADH,
} from '@sumu/economy';
import { sql } from 'kysely';
import type { DbOrTrx, Deps } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { standingOf } from './credit.ts';
import { emit } from './events.ts';
import { wealthOf } from './finance.ts';
import { gemBalance, moveGems } from './gems.ts';
import { once } from './idempotency.ts';
import { character } from './party.ts';
import type { PlayerActor } from './players.ts';

type Counted = Exclude<Metric, 'excellent' | 'wealth'>;

/** كل الأعداد بقراءة وحدة. الشركات اللي أسسها اللاعب تنحسب له بيعها وعقارها وفروعها. */
async function counts(db: DbOrTrx, id: string): Promise<Record<Counted, number>> {
  const { rows } = await sql<Record<Counted, bigint | number | null>>`
    with firms as (select id, activated_at from companies where founder_id = ${id})
    select
      (select collected_cycles from freelance_profiles where character_id = ${id}) as collected,
      (select count(*) from employment_contracts where character_id = ${id}) as jobs,
      (select count(*) from payroll_entries
        where character_id = ${id} and paid_minor + covered_minor > 0) as salaries,
      (select count(*) from enrolments
        where character_id = ${id} and completed_at is not null) as courses,
      (select count(*) from firms where activated_at is not null) as companies,
      (select count(*) from branches
        where company_id in (select id from firms) and status in ('open', 'paused')) as branches,
      (select count(*) from properties
        where (owner_kind = 'character' and owner_id = ${id})
           or (owner_kind = 'company' and owner_id in (select id from firms))) as properties,
      (select count(*) from trades t join listings l on l.id = t.listing_id
        where (l.seller_kind = 'character' and l.seller_id = ${id})
           or (l.seller_kind = 'company' and l.seller_id in (select id from firms))) as sales,
      (select count(distinct city) from trips t, lateral (values (t.from_city), (t.to_city)) v (city)
        where t.character_id = ${id} and t.status = 'arrived') as cities,
      (select count(*) from contest_entries e join contests c on c.id = e.contest_id
        where e.character_id = ${id} and c.cycle <> 'practice') as contests,
      (select count(*) from contest_results r join contests c on c.id = r.contest_id
        where r.character_id = ${id} and r.place <= 100 and c.cycle <> 'practice'
          and c.status in ('paying', 'final')) as "topHundred",
      (select followers from characters where id = ${id}) as followers,
      (select count(*) from tournament_entries e
          join tournaments t on t.id = e.tournament_id
          join club_teams m on m.id = e.team_id
          join clubs c on c.id = m.club_id
        where c.owner_id = ${id} and t.kind = 'league' and e.place = 1) as "clubTitles"
  `.execute(db);
  const row = rows[0]!;
  return Object.fromEntries(
    Object.entries(row).map(([metric, value]) => [metric, Number(value ?? 0)]),
  ) as Record<Counted, number>;
}

async function daily(db: DbOrTrx, id: string, since: Date): Promise<Record<DailyMetric, boolean>> {
  const { rows } = await sql<Record<DailyMetric, boolean>>`
    select
      exists (select 1 from ledger_postings p
        where p.account_id in (select ledger_account_id from bank_accounts where character_id = ${id})
          and p.posted_at >= ${since} and p.entry_kind = 'freelance_income') as collect,
      exists (select 1 from work_tasks
        where character_id = ${id} and status = 'correct' and answered_at >= ${since}) as work,
      exists (select 1 from contest_answers
        where character_id = ${id} and answered_at >= ${since}) as contest
  `.execute(db);
  return rows[0]!;
}

const dayStart = (now: Date) => lastDailyOccurrence(now, '00:00', RIYADH);

export async function goals(deps: Deps, actor: PlayerActor): Promise<GoalsDto> {
  const { db } = deps;
  const { characterId: id, worldId } = actor;
  const now = deps.clock.now();
  const since = dayStart(now);
  const day = civilDateKey(now, RIYADH);
  const [gems, counted, today, claimed, standing, wealth] = await Promise.all([
    gemBalance(db, id),
    counts(db, id),
    daily(db, id, since),
    db
      .selectFrom('gem_entries')
      .select('source_key')
      .where('character_id', '=', id)
      .where((eb) =>
        eb.or([eb('source_key', 'like', 'goal:%'), eb('source_key', 'like', `daily:%:${day}`)]),
      )
      .execute(),
    standingOf(db, worldId, character(id), now),
    wealthOf(db, { worldId, characterId: id }, now),
  ]);
  const taken = new Set(claimed.map((row) => row.source_key));
  const have: Record<Metric, number> = {
    ...counted,
    excellent: standing.grade === 'excellent' ? 1 : 0,
    wealth: Math.max(0, Number(wealth.netMinor / 100n)),
  };
  const stateOf = (key: string, done: boolean): GoalDto['state'] =>
    taken.has(key) ? 'claimed' : done ? 'ready' : 'open';
  return {
    gems,
    dailyResetsAt: nextDailyOccurrence(now, '00:00', RIYADH).toISOString(),
    daily: DAILY_GOALS.map((item) => ({
      ...item,
      have: today[item.id] ? 1 : 0,
      need: 1,
      state: stateOf(`daily:${item.id}:${day}`, today[item.id]),
    })),
    items: ACHIEVEMENTS.map(({ metric, goal, ...item }) => ({
      ...item,
      have: Math.min(have[metric], goal),
      need: goal,
      state: stateOf(`goal:${item.id}`, have[metric] >= goal),
    })),
  };
}

export async function claimGoal(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
): Promise<GoalsDto> {
  const { characterId, worldId } = actor;
  const view = await goals(deps, actor);
  const isDaily = DAILY_GOALS.some((item) => item.id === id);
  const goal = found([...view.daily, ...view.items].find((item) => item.id === id));
  const day = civilDateKey(deps.clock.now(), RIYADH);
  await once(
    deps,
    { actorId: characterId, worldId, scope: 'goals.claim', key, request: { id } },
    async (trx) => {
      if (goal.state === 'open') throw new AppError('NOTHING_READY');
      const { duplicate } = await moveGems(trx, deps, {
        worldId,
        characterId,
        kind: 'earn',
        amount: goal.gems,
        title: goal.name,
        sourceKey: isDaily ? `daily:${id}:${day}` : `goal:${id}`,
      });
      if (duplicate) throw new AppError('STAGE_PASSED');
      await emit(trx, deps, worldId, [{ characterId, types: ['store'] }]);
      return {};
    },
  );
  return goals(deps, actor);
}
