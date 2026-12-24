/**
 * فرق الأندية ومبارياتها وبطولاتها (القسم 27).
 *
 * النتيجة تنحسم لحظة البداية وتنحفظ مع أحداثها، والواجهة تشوف الأحداث بوقتها. إقفال المباراة خطوة
 * وحدة داخل معاملة: التذاكر والتصنيف واللياقة، وبعد آخر مباراة ينحسب الترتيب وتنصرف الجوائز.
 */
import type {
  MatchCardDto,
  MatchPageDto,
  TeamPageDto,
  TeamRefDto,
  TeamSummaryDto,
  TournamentCardDto,
  TournamentPageDto,
} from '@sumu/contracts';
import {
  type ClubPolicy,
  type Discipline,
  DISCIPLINE_IDS,
  DISCIPLINES,
  effectiveSkill,
  fansAfter,
  formationSlots,
  injuryChance,
  leagueNeeds,
  MATCH_SECONDS,
  MATCH_TIRING,
  matchCrowd,
  newPerson,
  nextTier,
  playMatch,
  ratingChange,
  ratingOfStrength,
  RIVALS,
  roundAt,
  roundRobin,
  seasonAt,
  standings,
  teamPower,
  type TeamStyle,
  type TeamTier,
  TIERS_AR,
  TRAINING_PLANS,
  type TrainingPlan,
  unitOf,
  YOUTH_SKILL,
  defaultFormation,
} from '@sumu/economy';
import { type Selectable, sql } from 'kysely';
import type { LineupSlot, MatchSide } from '../db/club-tables.ts';
import { lockFor } from '../db/lock.ts';
import type { DB } from '../db/schema.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId } from '../util/ids.ts';
import {
  clubById,
  clubCards,
  clubLink,
  clubMoves,
  clubRole,
  DAY,
  effectiveLevel,
  holdClub,
  lockClubs,
  type PersonRow,
  policyAt,
  signedPeople,
  squadDtos,
  type TeamRow,
  tellClub,
} from './club-core.ts';
import { once } from './idempotency.ts';
import { headline } from './news.ts';
import type { PlayerActor } from './players.ts';

type TournamentRow = Selectable<DB['tournaments']>;
type MatchRow = Selectable<DB['club_matches']>;
const TRIAL_TEAMS = 4;
const LEAGUE_TEAMS = 8;
const HOUR = 3_600_000;
const YOUTH_NAME = 'ناشئ النادي';
const BATCH = 10;

/* ---------- التشكيلة ---------- */

const memberOf = (person: PersonRow) => ({
  position: person.position ?? '',
  skill: person.skill / 100,
  fitness: person.fitness / 100,
  morale: person.morale / 100,
});

/** كل خانة بصاحبها: اختيار المدرب أول، والباقي من أقوى المتاحين، والفاضي ناشئ. */
export function fieldOf(
  team: Pick<TeamRow, 'discipline' | 'formation' | 'lineup'>,
  squad: readonly PersonRow[],
  now: Date,
): (PersonRow | null)[] {
  const slots = formationSlots(team.discipline, team.formation);
  const ready = new Map(
    squad
      .filter((row) => row.role === 'player' && (row.out_until === null || row.out_until <= now))
      .map((row) => [row.id, row]),
  );
  const field: (PersonRow | null)[] = slots.map(() => null);
  for (const { slot, personId } of team.lineup) {
    const person = ready.get(personId);
    if (person === undefined || slot >= field.length || field[slot] !== null) continue;
    field[slot] = person;
    ready.delete(personId);
  }
  while (ready.size > 0) {
    let best: { slot: number; person: PersonRow; power: number } | null = null;
    for (const [slot, position] of slots.entries()) {
      if (field[slot] !== null) continue;
      for (const person of ready.values()) {
        const power = effectiveSkill(memberOf(person), position);
        if (best === null || power > best.power) best = { slot, person, power };
      }
    }
    if (best === null) break;
    field[best.slot] = best.person;
    ready.delete(best.person.id);
  }
  return field;
}

/** لقطة الفريق وقوته الآن. */
function sideOf(
  team: Pick<TeamRow, 'id' | 'discipline' | 'formation' | 'lineup' | 'style' | 'strength'>,
  squad: readonly PersonRow[],
  now: Date,
  home: boolean,
  seed = '',
): MatchSide {
  const slots = formationSlots(team.discipline, team.formation);
  const round = (value: number) => Math.round(value * 10) / 10;
  let coach: PersonRow | null = null;
  let members: MatchSide['members'];
  if (team.strength !== null) {
    const { strength } = team;
    members = slots.map((position, slot) => {
      const youth = newPerson(`${team.id}:${slot}`, 'player', team.discipline);
      const form = (unitOf(`form:${seed}:${team.id}:${slot}`) - 0.5) * 8;
      return { id: null, name: youth.name, position, rating: round(strength + form) };
    });
  } else {
    coach =
      squad
        .filter((row) => row.role === 'coach' && row.discipline === team.discipline)
        .sort((a, b) => b.skill - a.skill)[0] ?? null;
    members = fieldOf(team, squad, now).map((person, slot) => {
      const position = slots[slot] ?? '';
      return person === null
        ? { id: null, name: YOUTH_NAME, position, rating: YOUTH_SKILL }
        : {
            id: person.id,
            name: person.name,
            position,
            rating: round(effectiveSkill(memberOf(person), position)),
          };
    });
  }
  const power = teamPower({
    discipline: team.discipline,
    formation: team.formation,
    ratings: members.map(({ rating }) => rating),
    style: team.style,
    coach: team.strength !== null ? 40 : coach === null ? null : coach.skill / 100,
    home,
  });
  return {
    formation: team.formation,
    style: team.style,
    attack: round(power.attack),
    defence: round(power.defence),
    coach: coach?.name ?? null,
    members,
  };
}

/* ---------- القراءة ---------- */

const matchRows = (db: DbOrTrx, worldId: string) =>
  db
    .selectFrom('club_matches as m')
    .innerJoin('tournaments as t', 't.id', 'm.tournament_id')
    .innerJoin('club_teams as h', 'h.id', 'm.home_id')
    .innerJoin('club_teams as a', 'a.id', 'm.away_id')
    .selectAll('m')
    .select([
      't.name as tournament_name',
      't.kind as tournament_kind',
      'h.club_id as home_club',
      'h.name as home_name',
      'h.crest as home_crest',
      'h.colour as home_colour',
      'h.rating as home_rating',
      'a.club_id as away_club',
      'a.name as away_name',
      'a.crest as away_crest',
      'a.colour as away_colour',
      'a.rating as away_rating',
    ])
    .where('m.world_id', '=', worldId);
type MatchView = Awaited<ReturnType<ReturnType<typeof matchRows>['execute']>>[number];

const roundsOf = (kind: 'trial' | 'league') => (kind === 'trial' ? TRIAL_TEAMS : LEAGUE_TEAMS) - 1;

/** وش يبان الحين من المباراة: النتيجة لحد هذي الثانية وبس. */
function visible(row: Pick<MatchRow, 'status' | 'kickoff_at' | 'ends_at' | 'events'>, now: Date) {
  if (row.status === 'scheduled' || row.events === null) {
    return { status: 'scheduled' as const, score: null, events: [] };
  }
  const elapsed = (now.getTime() - row.kickoff_at.getTime()) / 1_000;
  const events = row.events.filter((event) => event.at <= elapsed);
  return {
    status: row.status === 'done' || now >= row.ends_at ? ('done' as const) : ('live' as const),
    score: events.at(-1)?.score ?? ([0, 0] as const),
    events,
  };
}

function matchCard(row: MatchView, mine: ReadonlySet<string>, now: Date): MatchCardDto {
  const shown = visible(row, now);
  return {
    id: row.id,
    tournamentId: row.tournament_id,
    tournament: row.tournament_name,
    discipline: row.discipline,
    round: row.round + 1,
    rounds: roundsOf(row.tournament_kind),
    home: {
      id: row.home_id,
      clubId: row.home_club,
      name: row.home_name,
      crest: row.home_crest,
      colour: row.home_colour,
      rating: row.home_rating,
    },
    away: {
      id: row.away_id,
      clubId: row.away_club,
      name: row.away_name,
      crest: row.away_crest,
      colour: row.away_colour,
      rating: row.away_rating,
    },
    kickoffAt: row.kickoff_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    status: shown.status,
    homeScore: shown.score?.[0] ?? null,
    awayScore: shown.score?.[1] ?? null,
    mine: mine.has(row.home_id) ? 'home' : mine.has(row.away_id) ? 'away' : null,
  };
}

const teamRef = (
  row: Pick<TeamRow, 'id' | 'club_id' | 'name' | 'crest' | 'colour' | 'rating'>,
): TeamRefDto => ({
  id: row.id,
  clubId: row.club_id,
  name: row.name,
  crest: row.crest,
  colour: row.colour,
  rating: row.rating,
});

/** فرق اللاعب: اللي يملك ناديها أو يديره. */
export async function myTeams(db: DbOrTrx, characterId: string): Promise<Set<string>> {
  const rows = await db
    .selectFrom('club_teams as t')
    .innerJoin('clubs as c', 'c.id', 't.club_id')
    .leftJoin('club_managers as m', (join) =>
      join
        .onRef('m.club_id', '=', 'c.id')
        .on('m.character_id', '=', characterId)
        .on('m.status', '=', 'active'),
    )
    .select('t.id')
    .where((eb) => eb.or([eb('c.owner_id', '=', characterId), eb('m.club_id', 'is not', null)]))
    .execute();
  return new Set(rows.map((row) => row.id));
}

interface TableRow {
  readonly team: string;
  readonly place: number;
  readonly played: number;
  readonly won: number;
  readonly drawn: number;
  readonly lost: number;
  readonly scored: number;
  readonly against: number;
  readonly points: number;
}
/** الجدول من المباريات المنتهية وحدها، فنتيجة مباراة شغالة ما تنكشف منه. */
async function tableOf(db: DbOrTrx, tournament: TournamentRow, now: Date): Promise<TableRow[]> {
  const [entries, matches] = await Promise.all([
    db
      .selectFrom('tournament_entries')
      .select(['team_id', 'slot'])
      .where('tournament_id', '=', tournament.id)
      .orderBy('slot')
      .execute(),
    db
      .selectFrom('club_matches')
      .select(['home_id', 'away_id', 'home_score', 'away_score'])
      .where('tournament_id', '=', tournament.id)
      .where('status', '<>', 'scheduled')
      .where('ends_at', '<=', now)
      .execute(),
  ]);
  return standings(
    tournament.discipline,
    entries.map((row) => row.team_id),
    matches.map((row) => ({
      home: row.home_id,
      away: row.away_id,
      homeScore: row.home_score ?? 0,
      awayScore: row.away_score ?? 0,
    })),
  ).map((row, index) => ({ ...row, place: index + 1 }));
}

export async function teamSummaries(
  db: DbOrTrx,
  worldId: string,
  teams: readonly TeamRow[],
  mine: ReadonlySet<string>,
  now: Date,
): Promise<TeamSummaryDto[]> {
  return Promise.all(
    teams.map(async (team) => {
      const own = matchRows(db, worldId).where((eb) =>
        eb.or([eb('m.home_id', '=', team.id), eb('m.away_id', '=', team.id)]),
      );
      const [rank, squad, next, last, league] = await Promise.all([
        db
          .selectFrom('club_teams')
          .select((eb) => eb.fn.countAll<bigint>().as('above'))
          .where('world_id', '=', worldId)
          .where('discipline', '=', team.discipline)
          .where('status', '=', 'active')
          .where('rating', '>', team.rating)
          .executeTakeFirstOrThrow(),
        db
          .selectFrom('club_contracts as c')
          .innerJoin('club_people as p', 'p.id', 'c.person_id')
          .select((eb) => eb.fn.countAll<bigint>().as('size'))
          .where('c.team_id', '=', team.id)
          .where('c.status', '=', 'active')
          .where('p.role', '=', 'player')
          .executeTakeFirstOrThrow(),
        own.where('m.ends_at', '>', now).orderBy('m.kickoff_at').limit(1).executeTakeFirst(),
        own
          .where('m.ends_at', '<=', now)
          .where('m.status', '<>', 'scheduled')
          .orderBy('m.kickoff_at', 'desc')
          .limit(1)
          .executeTakeFirst(),
        db
          .selectFrom('tournaments as t')
          .innerJoin('tournament_entries as e', 'e.tournament_id', 't.id')
          .selectAll('t')
          .where('e.team_id', '=', team.id)
          .where('t.kind', '=', 'league')
          .where('t.status', '=', 'running')
          .orderBy('t.starts_at', 'desc')
          .limit(1)
          .executeTakeFirst(),
      ]);
      const table = league === undefined ? [] : await tableOf(db, league, now);
      return {
        id: team.id,
        discipline: team.discipline,
        disciplineName: DISCIPLINES[team.discipline].name,
        tier: team.tier,
        tierName: TIERS_AR[team.tier],
        rating: team.rating,
        rank: Number(rank.above) + 1,
        squad: Number(squad.size),
        starters: DISCIPLINES[team.discipline].starters,
        next: next === undefined ? null : matchCard(next, mine, now),
        last: last === undefined ? null : matchCard(last, mine, now),
        league:
          league === undefined
            ? null
            : {
                id: league.id,
                name: league.name,
                place: table.find((row) => row.team === team.id)?.place ?? table.length,
                of: table.length,
              },
      };
    }),
  );
}

export async function liveMatches(db: DbOrTrx, actor: PlayerActor, now: Date, max = 5) {
  const mine = await myTeams(db, actor.characterId);
  const rows = await matchRows(db, actor.worldId)
    .where('m.status', '=', 'live')
    .where('m.ends_at', '>', now)
    .where((eb) => eb.or([eb('h.club_id', 'is not', null), eb('a.club_id', 'is not', null)]))
    .orderBy('m.kickoff_at', 'desc')
    .limit(max)
    .execute();
  return rows.map((row) => matchCard(row, mine, now));
}

const teamById = async (db: DbOrTrx, worldId: string, id: string): Promise<TeamRow> =>
  found(
    await db
      .selectFrom('club_teams')
      .selectAll()
      .where('world_id', '=', worldId)
      .where('id', '=', id)
      .executeTakeFirst(),
  );

/** متى يقدر الفريق يدخل البطولة التجريبية. null يعني الحين. */
async function trialAt(db: DbOrTrx, teamId: string, now: Date): Promise<Date | null> {
  const last = await db
    .selectFrom('tournament_entries as e')
    .innerJoin('tournaments as t', 't.id', 'e.tournament_id')
    .select(['t.starts_at', 't.ends_at', 't.status'])
    .where('e.team_id', '=', teamId)
    .where('t.kind', '=', 'trial')
    .orderBy('t.starts_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (last === undefined) return null;
  // مرة باليوم، ومن بكرة إذا دخلتها اليوم.
  const tomorrow = new Date(
    Math.floor((last.starts_at.getTime() + 3 * HOUR) / DAY) * DAY + DAY - 3 * HOUR,
  );
  const next =
    last.status === 'done' ? tomorrow : last.ends_at > tomorrow ? last.ends_at : tomorrow;
  return next > now ? next : null;
}

export async function team(deps: Deps, actor: PlayerActor, id: string): Promise<TeamPageDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const row = await teamById(db, actor.worldId, id);
  if (row.club_id === null) throw new AppError('NOT_FOUND');
  const club = await clubById(db, actor.worldId, row.club_id);
  const [policy, signed, role, mine, [card]] = await Promise.all([
    policyAt(db, now),
    signedPeople(db, { teamId: row.id }),
    clubRole(db, actor.characterId, club),
    myTeams(db, actor.characterId),
    clubCards(db, [club]),
  ]);
  const people = signed.map(({ person }) => person);
  const field = fieldOf(row, people, now);
  const slotOf = new Map(
    field.flatMap((person, slot) => (person === null ? [] : [[person.id, slot] as const])),
  );
  const [members, [summary], recent, coming, trial] = await Promise.all([
    squadDtos(db, club, signed, now, policy, slotOf),
    teamSummaries(db, actor.worldId, [row], mine, now),
    matchRows(db, actor.worldId)
      .where((eb) => eb.or([eb('m.home_id', '=', row.id), eb('m.away_id', '=', row.id)]))
      .where('m.ends_at', '<=', now)
      .orderBy('m.kickoff_at', 'desc')
      .limit(8)
      .execute(),
    matchRows(db, actor.worldId)
      .where((eb) => eb.or([eb('m.home_id', '=', row.id), eb('m.away_id', '=', row.id)]))
      .where('m.ends_at', '>', now)
      .orderBy('m.kickoff_at')
      .limit(8)
      .execute(),
    trialAt(db, row.id, now),
  ]);
  const def = DISCIPLINES[row.discipline];
  const side = sideOf(row, people, now, false);
  return {
    team: found(summary),
    club: found(card),
    canManage: role !== null && club.status === 'active' && row.status === 'active',
    formation: row.formation,
    style: row.style,
    training: row.training,
    autoEnter: row.auto_enter,
    coach: members.find(({ person }) => person.role === 'coach') ?? null,
    power: { attack: side.attack, defence: side.defence },
    slots: side.members.map((member, slot) => ({
      slot,
      position: member.position,
      positionName: def.positions[member.position]?.name ?? '',
      personId: member.id,
      rating: member.rating,
    })),
    squad: members.filter(({ person }) => person.role === 'player'),
    formations: Object.entries(def.formations).map(([key, item]) => ({
      id: key,
      name: item.name,
      about: item.about,
    })),
    plans: Object.entries(TRAINING_PLANS).map(([key, item]) => ({
      id: key as TrainingPlan,
      ...item,
    })),
    matches: [...coming, ...recent].map((match) => matchCard(match, mine, now)),
    trialAt: trial?.toISOString() ?? null,
    leagueAt: seasonAt(now).nextAt.toISOString(),
    leagueNeeds: leagueNeeds(row.discipline),
  };
}

/* ---------- إدارة الفريق ---------- */

export async function setTeam(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  input: {
    formation?: string | undefined;
    style?: TeamStyle | undefined;
    training?: TrainingPlan | undefined;
    autoEnter?: boolean | undefined;
    lineup?: { slot: number; personId: string }[] | undefined;
    arrange?: boolean | undefined;
  },
): Promise<TeamPageDto> {
  await transact(deps, async (trx) => {
    const known = await teamById(trx, actor.worldId, id);
    if (known.club_id === null) throw new AppError('NOT_FOUND');
    const club = await holdClub(trx, actor, known.club_id, 'manager');
    const row = await teamById(trx, actor.worldId, id);
    if (row.status !== 'active') throw new AppError('NOT_FOUND');
    const def = DISCIPLINES[row.discipline];
    const formation = input.formation ?? row.formation;
    if (def.formations[formation] === undefined) {
      throw new AppError('VALIDATION', { fields: ['body.formation'] });
    }
    let lineup: readonly LineupSlot[] = formation === row.formation ? row.lineup : [];
    if (input.lineup !== undefined || input.arrange === true) {
      const squad = (await signedPeople(trx, { teamId: row.id })).map(({ person }) => person);
      if (input.arrange === true) {
        lineup = fieldOf({ ...row, formation, lineup: [] }, squad, deps.clock.now()).flatMap(
          (person, slot) => (person === null ? [] : [{ slot, personId: person.id }]),
        );
      } else {
        const picks = input.lineup ?? [];
        const known = new Set(squad.filter((row) => row.role === 'player').map((row) => row.id));
        const valid =
          picks.every(({ slot, personId }) => slot < def.starters && known.has(personId)) &&
          new Set(picks.map(({ slot }) => slot)).size === picks.length &&
          new Set(picks.map(({ personId }) => personId)).size === picks.length;
        if (!valid) throw new AppError('VALIDATION', { fields: ['body.lineup'] });
        lineup = picks;
      }
    }
    await trx
      .updateTable('club_teams')
      .set({
        formation,
        lineup: JSON.stringify(lineup),
        ...(input.style === undefined ? {} : { style: input.style }),
        ...(input.training === undefined ? {} : { training: input.training }),
        ...(input.autoEnter === undefined ? {} : { auto_enter: input.autoEnter }),
        updated_at: deps.clock.now(),
      })
      .where('id', '=', row.id)
      .execute();
    await tellClub(trx, deps, club, null);
  });
  return team(deps, actor, id);
}

/* ---------- البطولات ---------- */

const tournamentName = (
  kind: 'trial' | 'league',
  discipline: Discipline,
  tier: TeamTier,
  group = 1,
) =>
  kind === 'trial'
    ? `البطولة التجريبية: ${DISCIPLINES[discipline].name}`
    : `الدوري ${TIERS_AR[tier]} لـ${DISCIPLINES[discipline].name}${group > 1 ? ` (مجموعة ${group})` : ''}`;

const prizesOf = (policy: ClubPolicy, kind: 'trial' | 'league', tier: TeamTier) => [
  ...policy.prizes[kind === 'trial' ? 'trial' : tier],
];

/** المنافسين من النظام بهذي اللعبة والدرجة، ينكتبون أول مرة يحتاجهم العالم. */
async function rivalsFor(
  trx: Trx,
  deps: Deps,
  worldId: string,
  discipline: Discipline,
  tier: TeamTier,
  policy: ClubPolicy,
): Promise<TeamRow[]> {
  const now = deps.clock.now();
  const [low, high] = policy.strength[tier];
  await trx
    .insertInto('club_teams')
    .values(
      RIVALS[tier].map((def) => {
        const strength = Math.round(
          low + (high - low) * unitOf(`rival:${worldId}:${discipline}:${def.name}`),
        );
        return {
          id: newId(deps),
          world_id: worldId,
          club_id: null,
          discipline,
          name: def.name,
          crest: def.crest,
          colour: def.colour,
          city_id: def.cityId,
          tier,
          strength,
          rating: ratingOfStrength(strength),
          formation: defaultFormation(discipline),
          created_at: now,
          updated_at: now,
        };
      }),
    )
    .onConflict((oc) => oc.doNothing())
    .execute();
  return trx
    .selectFrom('club_teams')
    .selectAll()
    .where('world_id', '=', worldId)
    .where('club_id', 'is', null)
    .where('discipline', '=', discipline)
    .where('tier', '=', tier)
    .orderBy('id')
    .execute();
}

const slugHour = (at: Date) => at.toISOString().slice(0, 13);

export async function enterTrial(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  teamId: string,
): Promise<TournamentCardDto> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'clubs.trial',
      key,
      request: { teamId },
    },
    async (trx) => {
      const known = await teamById(trx, actor.worldId, teamId);
      if (known.club_id === null || known.status !== 'active') throw new AppError('NOT_FOUND');
      const club = await holdClub(trx, actor, known.club_id, 'manager');
      const now = deps.clock.now();
      const next = await trialAt(trx, teamId, now);
      if (next !== null) throw new AppError('TOO_SOON', { nextAt: next.toISOString() });
      const squad = await signedPeople(trx, { teamId });
      if (!squad.some(({ person }) => person.role === 'player')) throw new AppError('NO_STAFF');
      // أول ساعة كاملة بعد عشر دقايق، عشان يلحق غيره يدخل.
      const startsAt = new Date(Math.ceil((now.getTime() + 10 * 60_000) / HOUR) * HOUR);
      await lockFor(trx, 'trial', `${actor.worldId}:${known.discipline}`);
      const policy = await policyAt(trx, now);
      const open = await trx
        .selectFrom('tournaments as t')
        .leftJoin('tournament_entries as e', 'e.tournament_id', 't.id')
        .select(['t.id', 't.group_no'])
        .select((eb) => eb.fn.count<bigint>('e.team_id').as('teams'))
        .where('t.world_id', '=', actor.worldId)
        .where('t.kind', '=', 'trial')
        .where('t.discipline', '=', known.discipline)
        .where('t.season', '=', slugHour(startsAt))
        .groupBy(['t.id', 't.group_no'])
        .orderBy('t.group_no', 'desc')
        .limit(1)
        .executeTakeFirst();
      const joins = open !== undefined && Number(open.teams) < TRIAL_TEAMS;
      const tournamentId = joins ? open.id : newId(deps);
      if (!joins) {
        await trx
          .insertInto('tournaments')
          .values({
            id: tournamentId,
            world_id: actor.worldId,
            kind: 'trial',
            discipline: known.discipline,
            tier: 'local',
            season: slugHour(startsAt),
            group_no: (open?.group_no ?? 0) + 1,
            name: tournamentName('trial', known.discipline, 'local'),
            status: 'open',
            prizes: JSON.stringify(prizesOf(policy, 'trial', 'local')),
            starts_at: startsAt,
            ends_at: new Date(
              startsAt.getTime() + (TRIAL_TEAMS - 2) * HOUR + MATCH_SECONDS * 1_000,
            ),
            created_at: now,
          })
          .execute();
      }
      await trx
        .insertInto('tournament_entries')
        .values({
          world_id: actor.worldId,
          tournament_id: tournamentId,
          team_id: teamId,
          slot: joins ? Number(open.teams) : 0,
        })
        .execute();
      await tellClub(trx, deps, club, null);
      return { id: tournamentId };
    },
  );
  const page = await tournament(deps, actor, id);
  return page.card;
}

/** يكمل الناقص بمنافسين من النظام، يخلط الأماكن، ويكتب كل المباريات بمواعيدها. */
async function startTournament(
  trx: Trx,
  deps: Deps,
  row: TournamentRow,
  policy: ClubPolicy,
): Promise<void> {
  const size = row.kind === 'trial' ? TRIAL_TEAMS : LEAGUE_TEAMS;
  const entries = await trx
    .selectFrom('tournament_entries')
    .select('team_id')
    .where('tournament_id', '=', row.id)
    .orderBy('slot')
    .execute();
  const rivals = (await rivalsFor(trx, deps, row.world_id, row.discipline, row.tier, policy))
    .sort((a, b) =>
      row.kind === 'trial'
        ? (a.strength ?? 0) - (b.strength ?? 0)
        : unitOf(`draw:${row.id}:${a.id}`) - unitOf(`draw:${row.id}:${b.id}`),
    )
    .slice(0, size - entries.length);
  const teams = [...entries.map((entry) => entry.team_id), ...rivals.map((team) => team.id)];
  invariant(teams.length === size, 'tournament field is not full');
  if (rivals.length > 0) {
    await trx
      .insertInto('tournament_entries')
      .values(
        rivals.map((team, index) => ({
          world_id: row.world_id,
          tournament_id: row.id,
          team_id: team.id,
          slot: entries.length + index,
        })),
      )
      .execute();
  }
  const drawn = [...teams].sort(
    (a, b) => unitOf(`slot:${row.id}:${a}`) - unitOf(`slot:${row.id}:${b}`) || (a < b ? -1 : 1),
  );
  await trx
    .insertInto('club_matches')
    .values(
      roundRobin(size).map(({ round, home, away }) => {
        const kickoff =
          row.kind === 'trial'
            ? new Date(row.starts_at.getTime() + round * HOUR)
            : new Date(row.starts_at.getTime() + round * DAY);
        return {
          id: newId(deps),
          world_id: row.world_id,
          tournament_id: row.id,
          discipline: row.discipline,
          round,
          home_id: found(drawn[home]),
          away_id: found(drawn[away]),
          kickoff_at: kickoff,
          ends_at: new Date(kickoff.getTime() + MATCH_SECONDS * 1_000),
        };
      }),
    )
    .execute();
  await trx
    .updateTable('tournaments')
    .set({ status: 'running' })
    .where('id', '=', row.id)
    .execute();
}

const clubsOf = async (trx: Trx, teamIds: readonly string[]): Promise<(string | null)[]> =>
  (await trx.selectFrom('club_teams').select('club_id').where('id', 'in', teamIds).execute()).map(
    (row) => row.club_id,
  );

async function tellTeams(trx: Trx, deps: Deps, clubIds: readonly (string | null)[]): Promise<void> {
  for (const id of new Set(clubIds)) {
    if (id === null) continue;
    const club = await trx.selectFrom('clubs').selectAll().where('id', '=', id).executeTakeFirst();
    if (club !== undefined && club.status === 'active') await tellClub(trx, deps, club, null);
  }
}

/** القرعة: كل بطولة تجريبية حان وقتها. */
export async function drawTournaments(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const rows = await trx
    .selectFrom('tournaments')
    .selectAll()
    .where('status', '=', 'open')
    .where('starts_at', '<=', now)
    .orderBy('starts_at')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  const policy = await policyAt(trx, now);
  for (const row of rows) {
    await startTournament(trx, deps, row, policy);
    const entries = await trx
      .selectFrom('tournament_entries')
      .select('team_id')
      .where('tournament_id', '=', row.id)
      .execute();
    await tellTeams(
      trx,
      deps,
      await clubsOf(
        trx,
        entries.map((entry) => entry.team_id),
      ),
    );
  }
  return rows.length === BATCH;
}

/** قرعة الموسم الأسبوعي: كل فريق جاهز بدرجته، والأعلى تصنيفاً مع بعض. */
export async function openSeasons(trx: Trx, deps: Deps): Promise<void> {
  const now = deps.clock.now();
  const season = seasonAt(now);
  // قرعة فاتت بأكثر من يومين تنتظر الموسم الجاي، فما تنلعب جولات كثيرة ورا بعض.
  if (now.getTime() - season.drawAt.getTime() > 2 * DAY) return;
  const worlds = await trx
    .selectFrom('clubs as c')
    .select('c.world_id')
    .distinct()
    .where('c.status', '=', 'active')
    .execute();
  const policy = await policyAt(trx, now);
  for (const { world_id: worldId } of worlds) {
    await lockFor(trx, 'season', worldId);
    const known = await trx
      .selectFrom('tournaments')
      .select('id')
      .where('world_id', '=', worldId)
      .where('kind', '=', 'league')
      .where('season', '=', season.key)
      .limit(1)
      .executeTakeFirst();
    if (known !== undefined) continue;
    const { rows: ready } = await sql<{ id: string; discipline: Discipline; tier: TeamTier }>`
      select t.id, t.discipline, t.tier
        from club_teams t
        join clubs c on c.id = t.club_id and c.status = 'active'
       where t.world_id = ${worldId} and t.status = 'active' and t.auto_enter
         and c.founded_at <= ${season.drawAt}
         and (select count(*) from club_contracts k join club_people p on p.id = k.person_id
               where k.team_id = t.id and k.status = 'active' and p.role = 'player')
             >= (case t.discipline ${sql.join(
               DISCIPLINE_IDS.map((id) => sql`when ${id} then ${leagueNeeds(id)}::int`),
               sql` `,
             )} else 99 end)
       order by t.rating desc, t.id`.execute(trx);
    for (const discipline of DISCIPLINE_IDS) {
      for (const tier of ['local', 'regional', 'world'] as const) {
        const teams = ready.filter((row) => row.discipline === discipline && row.tier === tier);
        for (let start = 0; start < teams.length; start += LEAGUE_TEAMS) {
          const group = start / LEAGUE_TEAMS + 1;
          const first = roundAt(season.drawAt, discipline, 0);
          const id = newId(deps);
          const row = await trx
            .insertInto('tournaments')
            .values({
              id,
              world_id: worldId,
              kind: 'league',
              discipline,
              tier,
              season: season.key,
              group_no: group,
              name: tournamentName('league', discipline, tier, group),
              status: 'open',
              prizes: JSON.stringify(prizesOf(policy, 'league', tier)),
              starts_at: first,
              ends_at: new Date(first.getTime() + (LEAGUE_TEAMS - 2) * DAY + MATCH_SECONDS * 1_000),
              created_at: now,
            })
            .returningAll()
            .executeTakeFirstOrThrow();
          const field = teams.slice(start, start + LEAGUE_TEAMS);
          await trx
            .insertInto('tournament_entries')
            .values(
              field.map((team, slot) => ({
                world_id: worldId,
                tournament_id: id,
                team_id: team.id,
                slot,
              })),
            )
            .execute();
          await startTournament(trx, deps, row, policy);
          for (const club of new Set(
            await clubsOf(
              trx,
              field.map((team) => team.id),
            ),
          )) {
            if (club === null) continue;
            await tellClub(trx, deps, await clubById(trx, worldId, club), {
              eventKey: `club-season:${id}`,
              kind: 'contest_soon',
              subject: row.name,
              link: clubLink(`tournament:${id}`),
            });
          }
        }
      }
    }
  }
}

/* ---------- اللعب ---------- */

const peopleOf = async (trx: Trx, team: TeamRow): Promise<PersonRow[]> =>
  team.strength !== null || team.status !== 'active'
    ? []
    : (await signedPeople(trx, { teamId: team.id })).map(({ person }) => person);

/** يبدأ كل مباراة حان وقتها وخلص فريقاها مباراتهم اللي قبلها. */
export async function kickoffMatches(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const due = await trx
    .selectFrom('club_matches as m')
    .select(['m.id', 'm.home_id', 'm.away_id'])
    .where('m.status', '=', 'scheduled')
    .where('m.kickoff_at', '<=', now)
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom('club_matches as e')
            .select('e.id')
            .where('e.status', '<>', 'done')
            .whereRef('e.kickoff_at', '<', 'm.kickoff_at')
            .where((eb) =>
              eb.or([
                eb('e.home_id', 'in', [eb.ref('m.home_id'), eb.ref('m.away_id')]),
                eb('e.away_id', 'in', [eb.ref('m.home_id'), eb.ref('m.away_id')]),
              ]),
            ),
        ),
      ),
    )
    .orderBy('m.kickoff_at')
    .orderBy('m.id')
    .limit(BATCH)
    .execute();
  for (const { id, home_id: homeId, away_id: awayId } of due) {
    await lockClubs(trx, await clubsOf(trx, [homeId, awayId]));
    const match = await trx
      .selectFrom('club_matches')
      .selectAll()
      .where('id', '=', id)
      .where('status', '=', 'scheduled')
      .forUpdate()
      .executeTakeFirst();
    if (match === undefined) continue;
    const [home, away] = [
      await teamById(trx, match.world_id, homeId),
      await teamById(trx, match.world_id, awayId),
    ];
    const sides = {
      home: sideOf(home, await peopleOf(trx, home), now, true, match.id),
      away: sideOf(away, await peopleOf(trx, away), now, false, match.id),
    };
    const teamOf = (row: TeamRow, side: MatchSide) => ({
      name: row.name,
      power: { attack: side.attack, defence: side.defence },
      members: side.members,
    });
    const result = playMatch(
      match.discipline,
      match.id,
      teamOf(home, sides.home),
      teamOf(away, sides.away),
    );
    await trx
      .updateTable('club_matches')
      .set({
        status: 'live',
        lineups: JSON.stringify(sides),
        events: JSON.stringify(result.events),
        home_score: result.home,
        away_score: result.away,
        detail: result.detail,
      })
      .where('id', '=', match.id)
      .execute();
    await tellTeams(trx, deps, [home.club_id, away.club_id]);
  }
  return due.length === BATCH;
}

/** أثر المباراة على لاعبي الفريق: لعبوا وتعبوا وتعلموا، ومعنوياتهم مع النتيجة. */
async function tireOut(
  trx: Trx,
  match: MatchRow,
  side: MatchSide,
  outcome: 'win' | 'draw' | 'loss',
  now: Date,
): Promise<void> {
  const goals = new Map<string, number>();
  for (const event of match.events ?? []) {
    if ((event.kind === 'goal' || event.kind === 'map') && event.personId !== null) {
      goals.set(event.personId, (goals.get(event.personId) ?? 0) + 1);
    }
  }
  const rows = side.members.flatMap((member) => {
    if (member.id === null) return [];
    const roll = (key: string) => unitOf(`after:${match.id}:${member.id}:${key}`);
    return [
      {
        id: member.id,
        goals: goals.get(member.id) ?? 0,
        mood: outcome === 'win' ? 400 : outcome === 'draw' ? 0 : -300,
        // الإصابة تعتمد على لياقته قبل المباراة، فتنحسب داخل القاعدة.
        roll: roll('injury'),
        out: new Date(now.getTime() + (2 + Math.floor(roll('days') * 5)) * DAY).toISOString(),
      },
    ];
  });
  if (rows.length === 0) return;
  await sql`
    update club_people p set
        matches = p.matches + 1,
        goals = p.goals + v.goals,
        skill = least(p.potential, p.skill + 5),
        fitness = greatest(0, p.fitness - ${MATCH_TIRING * 100}::int),
        morale = least(10000, greatest(0, p.morale + v.mood)),
        out_until = case when v.roll < (case when p.fitness < 5000 then ${injuryChance(0)}::float8 else ${injuryChance(100)}::float8 end)
                         then v.out else p.out_until end,
        updated_at = ${now}
      from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
        as v(id uuid, goals int, mood int, roll float8, out timestamptz)
     where p.id = v.id and p.status <> 'gone'`.execute(trx);
}

async function closeMatch(trx: Trx, deps: Deps, id: string, policy: ClubPolicy): Promise<void> {
  const now = deps.clock.now();
  const known = await trx
    .selectFrom('club_matches')
    .select(['tournament_id', 'home_id', 'away_id'])
    .where('id', '=', id)
    .executeTakeFirstOrThrow();
  const clubIds = await clubsOf(trx, [known.home_id, known.away_id]);
  await lockClubs(trx, clubIds);
  // صف البطولة يصطفّ عنده إقفال آخر مباراتين بنفس اللحظة، فواحد منهم بس يقفل البطولة.
  const tournamentRow = await trx
    .selectFrom('tournaments')
    .selectAll()
    .where('id', '=', known.tournament_id)
    .forUpdate()
    .executeTakeFirstOrThrow();
  const match = await trx
    .selectFrom('club_matches')
    .selectAll()
    .where('id', '=', id)
    .where('status', '=', 'live')
    .forUpdate()
    .executeTakeFirst();
  if (match === undefined || match.lineups === null) return;
  const teams = await trx
    .selectFrom('club_teams')
    .selectAll()
    .where('id', 'in', [match.home_id, match.away_id])
    .orderBy('id')
    .forUpdate()
    .execute();
  const home = found(teams.find((row) => row.id === match.home_id));
  const away = found(teams.find((row) => row.id === match.away_id));
  const [hs, as] = [match.home_score ?? 0, match.away_score ?? 0];
  const change = ratingChange(home.rating, away.rating, hs, as);
  const league = tournamentRow.kind === 'league';
  let gate: { crowd: number; minor: bigint } | null = null;
  for (const [row, side, own, other, points] of [
    [home, match.lineups.home, hs, as, change],
    [away, match.lineups.away, as, hs, -change],
  ] as const) {
    await trx
      .updateTable('club_teams')
      .set({ rating: Math.max(100, row.rating + points), updated_at: now })
      .where('id', '=', row.id)
      .execute();
    if (row.club_id === null) continue;
    const outcome = own > other ? 'win' : own === other ? 'draw' : 'loss';
    await tireOut(trx, match, side, outcome, now);
    const club = await trx
      .selectFrom('clubs')
      .selectAll()
      .where('id', '=', row.club_id)
      .executeTakeFirstOrThrow();
    if (club.status !== 'active') continue;
    if (league && row === home) {
      const level = effectiveLevel(club.venue_level, club.venue_ready_at, now);
      const crowd = matchCrowd({
        fans: club.fans,
        interest: DISCIPLINES[row.discipline].interest,
        capacity: policy.venue[level - 1]?.capacity ?? 500,
        ticketMinor: club.ticket_minor,
        level,
        noise: unitOf(`crowd:${match.id}`),
      });
      gate = { crowd, minor: BigInt(crowd) * club.ticket_minor };
      await clubMoves(trx, deps, club, {
        line: 'gate',
        amountMinor: gate.minor,
        with: 'market',
        kind: 'club_gate',
        dedupeKey: `club-gate:${match.id}`,
        subject: `تذاكر ${home.name} و${away.name}`,
      });
    }
    if (league && outcome === 'win') {
      const sponsors = await trx
        .selectFrom('club_sponsors')
        .select(['id', 'name', 'win_minor'])
        .where('club_id', '=', club.id)
        .where('status', '=', 'active')
        .where('win_minor', '>', 0n)
        .execute();
      for (const sponsor of sponsors) {
        await clubMoves(trx, deps, club, {
          line: 'sponsor',
          amountMinor: sponsor.win_minor,
          with: 'market',
          kind: 'club_sponsor',
          dedupeKey: `club-win:${sponsor.id}:${match.id}`,
          subject: `مكافأة فوز من ${sponsor.name}`,
        });
      }
    }
    await trx
      .updateTable('clubs')
      .set({
        fans: league
          ? fansAfter(club.fans, outcome, policy.fansCap[row.tier])
          : club.fans + (outcome === 'win' && club.fans < policy.fansCap[row.tier] ? 4 : 0),
        updated_at: now,
      })
      .where('id', '=', club.id)
      .execute();
    await tellClub(
      trx,
      deps,
      club,
      {
        eventKey: `match:${match.id}`,
        kind: 'match_result',
        subject: `${home.name} ${hs} - ${as} ${away.name}`,
        ...(gate !== null && row === home
          ? { amountMinor: gate.minor, currency: 'SAR' as const }
          : {}),
        link: clubLink(`match:${match.id}`),
      },
      ['club'],
    );
  }
  await trx
    .updateTable('club_matches')
    .set({
      status: 'done',
      crowd: gate?.crowd ?? null,
      gate_minor: gate?.minor ?? null,
      rating_change: change,
      finished_at: now,
    })
    .where('id', '=', match.id)
    .execute();
  const { left } = await trx
    .selectFrom('club_matches')
    .select((eb) => eb.fn.countAll<bigint>().as('left'))
    .where('tournament_id', '=', tournamentRow.id)
    .where('status', '<>', 'done')
    .executeTakeFirstOrThrow();
  if (Number(left) === 0) await closeTournament(trx, deps, tournamentRow, policy);
}

/** الترتيب النهائي والجوائز والصعود والهبوط. تصير مرة وحدة لأن صف البطولة مقفول وحالته تتغير. */
async function closeTournament(
  trx: Trx,
  deps: Deps,
  row: TournamentRow,
  policy: ClubPolicy,
): Promise<void> {
  if (row.status !== 'running') return;
  const now = deps.clock.now();
  const table = await tableOf(trx, row, now);
  const teams = await trx
    .selectFrom('club_teams')
    .selectAll()
    .where(
      'id',
      'in',
      table.map((line) => line.team),
    )
    .execute();
  const teamOf = new Map(teams.map((team) => [team.id, team]));
  await lockClubs(
    trx,
    teams.map((team) => team.club_id),
  );
  const league = row.kind === 'league';
  for (const line of table) {
    const entry = found(teamOf.get(line.team));
    const club =
      entry.club_id === null
        ? undefined
        : await trx
            .selectFrom('clubs')
            .selectAll()
            .where('id', '=', entry.club_id)
            .executeTakeFirst();
    const live = club !== undefined && club.status === 'active';
    const prize = live ? BigInt(row.prizes[line.place - 1] ?? '0') : 0n;
    await trx
      .updateTable('tournament_entries')
      .set({
        place: line.place,
        points: line.points,
        prize_minor: prize,
        prize_paid_at: prize > 0n ? now : null,
        honour_points: live && league ? (policy.points[row.tier][line.place - 1] ?? 0) : 0,
      })
      .where('tournament_id', '=', row.id)
      .where('team_id', '=', line.team)
      .execute();
    if (!live) continue;
    const subject = `${row.name}، المركز ${line.place}`;
    if (prize > 0n) {
      await clubMoves(trx, deps, club, {
        line: 'prize',
        amountMinor: prize,
        with: 'prizes',
        kind: 'club_prize',
        dedupeKey: `club-prize:${row.id}:${entry.id}`,
        subject,
      });
    }
    if (league) {
      const bonus = line.place === 1 ? 1.08 : line.place === 2 ? 1.04 : 1;
      await trx
        .updateTable('clubs')
        .set({
          fans: Math.max(
            club.fans,
            Math.min(policy.fansCap[row.tier], Math.round(club.fans * bonus)),
          ),
        })
        .where('id', '=', club.id)
        .execute();
      await trx
        .updateTable('club_teams')
        .set({ tier: nextTier(row.tier, line.place, table.length), updated_at: now })
        .where('id', '=', entry.id)
        .execute();
    }
    await tellClub(
      trx,
      deps,
      club,
      {
        eventKey: `tournament:${row.id}`,
        kind: 'prize',
        subject,
        ...(prize > 0n ? { amountMinor: prize, currency: 'SAR' as const } : {}),
        link: clubLink(`tournament:${row.id}`),
      },
      ['club'],
    );
  }
  await trx
    .updateTable('tournaments')
    .set({ status: 'done', closed_at: now })
    .where('id', '=', row.id)
    .execute();
  const champion = teamOf.get(table[0]?.team ?? '');
  if (league && champion !== undefined && champion.club_id !== null) {
    await headline(trx, deps, {
      worldId: row.world_id,
      topic: 'club',
      cityId: champion.city_id,
      title: `${champion.name} بطل ${row.name}`,
      body: `خلص الموسم و${champion.name} بالصدارة بـ${table[0]?.points ?? 0} نقطة من سبع جولات.`,
      link: clubLink(`tournament:${row.id}`),
      sourceKey: `tournament:${row.id}`,
    });
  }
}

export async function finishMatches(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const due = await trx
    .selectFrom('club_matches')
    .select('id')
    .where('status', '=', 'live')
    .where('ends_at', '<=', now)
    .orderBy('ends_at')
    .orderBy('id')
    .limit(BATCH)
    .execute();
  const policy = await policyAt(trx, now);
  for (const { id } of due) await closeMatch(trx, deps, id, policy);
  return due.length === BATCH;
}

/* ---------- الصفحات ---------- */

async function tournamentCards(
  db: DbOrTrx,
  rows: readonly TournamentRow[],
  mine: ReadonlySet<string>,
): Promise<TournamentCardDto[]> {
  if (rows.length === 0) return [];
  const entries = await db
    .selectFrom('tournament_entries')
    .select(['tournament_id', 'team_id'])
    .where(
      'tournament_id',
      'in',
      rows.map((row) => row.id),
    )
    .execute();
  return rows.map((row) => {
    const teams = entries.filter((entry) => entry.tournament_id === row.id);
    return {
      id: row.id,
      kind: row.kind,
      name: row.name,
      discipline: row.discipline,
      disciplineName: DISCIPLINES[row.discipline].name,
      tier: row.tier,
      tierName: TIERS_AR[row.tier],
      status: row.status,
      startsAt: row.starts_at.toISOString(),
      endsAt: row.ends_at.toISOString(),
      teams: teams.length,
      firstMinor: row.prizes[0] ?? '0',
      mine: teams.some((entry) => mine.has(entry.team_id)),
    };
  });
}

export async function tournaments(
  deps: Deps,
  actor: PlayerActor,
  discipline: Discipline | undefined,
): Promise<{ items: TournamentCardDto[] }> {
  const mine = await myTeams(deps.db, actor.characterId);
  let query = deps.db
    .selectFrom('tournaments')
    .selectAll()
    .where('world_id', '=', actor.worldId)
    .orderBy(sql`case status when 'running' then 0 when 'open' then 1 else 2 end`)
    .orderBy('starts_at', 'desc')
    .limit(30);
  if (discipline !== undefined) query = query.where('discipline', '=', discipline);
  const cards = await tournamentCards(deps.db, await query.execute(), mine);
  return { items: cards.sort((a, b) => Number(b.mine) - Number(a.mine)) };
}

const RULES = {
  trial: [
    'أربع فرق، وكل فريق يقابل الباقين مرة: ثلاث جولات بين كل وحدة ساعة.',
    'تدخلها مرة باليوم لكل فريق، وبدون تذاكر ولا نقاط صدارة.',
    'الأماكن الفاضية يسدها منافسين من النظام، وجائزتهم ما تنصرف لأحد.',
  ],
  league: [
    'ثمان فرق، جولة كل يوم من السبت للجمعة، وكل فريقين يتقابلون مرة.',
    'أول فريقين يصعدون درجة، وآخر فريقين ينزلون.',
    'الترتيب: النقاط، بعدها الفارق، بعدها الأكثر تسجيل، بعدها ترتيب القرعة.',
    'الأماكن الفاضية يسدها منافسين من النظام، وجائزتهم ما تنصرف لأحد.',
  ],
} as const;

export async function tournament(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<TournamentPageDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const row = found(
    await db
      .selectFrom('tournaments')
      .selectAll()
      .where('world_id', '=', actor.worldId)
      .where('id', '=', id)
      .executeTakeFirst(),
  );
  const mine = await myTeams(db, actor.characterId);
  const [table, matches, [card]] = await Promise.all([
    tableOf(db, row, now),
    matchRows(db, actor.worldId)
      .where('m.tournament_id', '=', row.id)
      .orderBy('m.kickoff_at')
      .orderBy('m.id')
      .execute(),
    tournamentCards(db, [row], mine),
  ]);
  const teams = await db
    .selectFrom('club_teams')
    .selectAll()
    .where('id', 'in', [...table.map((line) => line.team), row.id])
    .execute();
  const teamOf = new Map(teams.map((team) => [team.id, team]));
  return {
    card: found(card),
    currency: 'SAR',
    table: table.map(({ team: teamId, ...line }) => ({
      ...line,
      team: teamRef(found(teamOf.get(teamId))),
      prizeMinor: row.prizes[line.place - 1] ?? '0',
      mine: mine.has(teamId),
    })),
    matches: matches.map((match) => matchCard(match, mine, now)),
    rules: [...RULES[row.kind]],
  };
}

export async function match(deps: Deps, actor: PlayerActor, id: string): Promise<MatchPageDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const row = found(await matchRows(db, actor.worldId).where('m.id', '=', id).executeTakeFirst());
  const mine = await myTeams(db, actor.characterId);
  const shown = visible(row, now);
  const positions = DISCIPLINES[row.discipline].positions;
  return {
    match: matchCard(row, mine, now),
    detail: shown.status === 'done' ? (row.detail ?? '') : '',
    crowd: row.status === 'done' ? row.crowd : null,
    gateMinor: row.status === 'done' ? (row.gate_minor?.toString() ?? null) : null,
    ratingChange: row.status === 'done' ? row.rating_change : null,
    sides:
      row.lineups === null
        ? []
        : [row.lineups.home, row.lineups.away].map((side) => ({
            formation:
              DISCIPLINES[row.discipline].formations[side.formation]?.name ?? side.formation,
            coach: side.coach,
            attack: side.attack,
            defence: side.defence,
            members: side.members.map((member) => ({
              name: member.name,
              positionName: positions[member.position]?.name ?? '',
              rating: member.rating,
            })),
          })),
    events: shown.events.map((event) => ({
      at: new Date(row.kickoff_at.getTime() + event.at * 1_000).toISOString(),
      kind: event.kind,
      side: event.side,
      mark: event.mark,
      text: event.text,
      score: [event.score[0], event.score[1]] as [number, number],
    })),
  };
}

export async function clubRanking(deps: Deps, actor: PlayerActor, discipline: Discipline) {
  const mine = await myTeams(deps.db, actor.characterId);
  const rows = await deps.db
    .selectFrom('club_teams')
    .selectAll()
    .where('world_id', '=', actor.worldId)
    .where('discipline', '=', discipline)
    .where('status', '=', 'active')
    .orderBy('rating', 'desc')
    .orderBy('id')
    .limit(50)
    .execute();
  return {
    items: rows.map((row, index) => ({
      ...teamRef(row),
      rank: index + 1,
      tierName: TIERS_AR[row.tier],
      mine: mine.has(row.id),
    })),
  };
}

/** أول فريق بكل لعبة حسب التصنيف الدولي. */
export async function topTeams(db: DbOrTrx, worldId: string) {
  const { rows } = await sql<TeamRow>`
    select distinct on (discipline) * from club_teams
     where world_id = ${worldId} and status = 'active'
     order by discipline, rating desc, id`.execute(db);
  return DISCIPLINE_IDS.flatMap((discipline) => {
    const row = rows.find((item) => item.discipline === discipline);
    return row === undefined ? [] : [{ ...teamRef(row), rank: 1, discipline }];
  });
}
