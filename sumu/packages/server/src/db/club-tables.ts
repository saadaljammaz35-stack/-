import type { Discipline, MatchEvent, TeamStyle, TeamTier, TrainingPlan } from '@sumu/economy';
import type { ColumnType, Generated, JSONColumnType } from 'kysely';

/** جداول 0014_clubs.sql. */

export type PersonRole = 'player' | 'coach' | 'physio' | 'scout';
export type ClubLine =
  | 'gate'
  | 'sponsor'
  | 'prize'
  | 'transfer_in'
  | 'wages'
  | 'signing'
  | 'transfer_out'
  | 'upkeep'
  | 'facility'
  | 'compensation'
  | 'licence';
export interface LineupSlot {
  readonly slot: number;
  readonly personId: string;
}
/** من لعب، بمركزه وقوته لحظة البداية. */
export interface MatchMember {
  readonly id: string | null;
  readonly name: string;
  readonly position: string;
  readonly rating: number;
}
export interface MatchSide {
  readonly formation: string;
  readonly style: TeamStyle;
  readonly attack: number;
  readonly defence: number;
  readonly coach: string | null;
  readonly members: readonly MatchMember[];
}
type Later<T> = ColumnType<T | null, T | null | undefined, T | null>;

export interface ClubTables {
  clubs: {
    id: string;
    world_id: string;
    owner_id: string;
    name: string;
    name_key: string;
    crest: string;
    colour: string;
    city_id: string;
    bio: Generated<string>;
    ledger_account_id: string;
    status: Generated<'active' | 'closed'>;
    fans: number;
    ticket_minor: bigint;
    venue_level: Generated<number>;
    venue_ready_at: Date;
    training_level: Generated<number>;
    training_ready_at: Date;
    spent_minor: Generated<bigint>;
    owed_minor: Generated<bigint>;
    settled_through: Date;
    founded_at: Date;
    closed_at: Later<Date>;
    updated_at: Date;
  };
  club_managers: {
    world_id: string;
    club_id: string;
    character_id: string;
    status: Generated<'invited' | 'active'>;
    created_at: Date;
  };
  club_teams: {
    id: string;
    world_id: string;
    club_id: string | null;
    discipline: Discipline;
    name: string;
    crest: string;
    colour: string;
    city_id: string;
    tier: Generated<TeamTier>;
    strength: number | null;
    rating: number;
    formation: string;
    style: Generated<TeamStyle>;
    training: Generated<TrainingPlan>;
    lineup: JSONColumnType<LineupSlot[], string | undefined, string>;
    auto_enter: Generated<boolean>;
    status: Generated<'active' | 'closed'>;
    created_at: Date;
    updated_at: Date;
  };
  club_people: {
    id: string;
    world_id: string;
    role: PersonRole;
    discipline: Discipline | null;
    position: string | null;
    name: string;
    character_id: Later<string>;
    age: number;
    skill: number;
    potential: number;
    fitness: Generated<number>;
    morale: Generated<number>;
    out_until: Later<Date>;
    matches: Generated<number>;
    goals: Generated<number>;
    trained_on: Later<string>;
    leaves_at: Later<Date>;
    status: Generated<'free' | 'signed' | 'gone'>;
    created_at: Date;
    updated_at: Date;
  };
  club_contracts: {
    id: string;
    world_id: string;
    person_id: string;
    club_id: string;
    team_id: string | null;
    wage_minor: bigint;
    signing_minor: bigint;
    days: number;
    status: 'offered' | 'active' | 'ended' | 'terminated' | 'declined';
    paid_through: Date;
    owed_minor: Generated<bigint>;
    compensation_minor: Generated<bigint>;
    offered_at: Date;
    starts_at: Later<Date>;
    ends_at: Later<Date>;
    closed_at: Later<Date>;
    closed_by: Later<'club' | 'person' | 'term' | 'transfer' | 'unpaid' | 'closing'>;
  };
  club_transfers: {
    id: string;
    world_id: string;
    person_id: string;
    from_club: string;
    to_club: string | null;
    fee_minor: bigint;
    wage_minor: bigint | null;
    days: number | null;
    hold_id: Later<string>;
    status: 'open' | 'accepted' | 'rejected' | 'cancelled' | 'expired';
    created_at: Date;
    expires_at: Date;
    closed_at: Later<Date>;
  };
  club_sponsors: {
    id: string;
    world_id: string;
    club_id: string;
    company_id: string | null;
    offer_key: string | null;
    name: string;
    daily_minor: bigint;
    win_minor: Generated<bigint>;
    days: number;
    paid_days: Generated<number>;
    hold_id: Later<string>;
    status: 'offered' | 'active' | 'done' | 'declined' | 'cancelled';
    created_at: Date;
    expires_at: Date;
    starts_at: Later<Date>;
    paid_through: Later<Date>;
    closed_at: Later<Date>;
  };
  tournaments: {
    id: string;
    world_id: string;
    kind: 'trial' | 'league';
    discipline: Discipline;
    tier: TeamTier;
    season: string;
    group_no: Generated<number>;
    name: string;
    status: 'open' | 'running' | 'done';
    prizes: JSONColumnType<string[], string, string>;
    starts_at: Date;
    ends_at: Date;
    closed_at: Later<Date>;
    created_at: Date;
  };
  tournament_entries: {
    world_id: string;
    tournament_id: string;
    team_id: string;
    slot: number;
    place: Later<number>;
    points: Later<number>;
    prize_minor: Generated<bigint>;
    prize_paid_at: Later<Date>;
    honour_points: Generated<number>;
  };
  club_matches: {
    id: string;
    world_id: string;
    tournament_id: string;
    discipline: Discipline;
    round: number;
    home_id: string;
    away_id: string;
    kickoff_at: Date;
    ends_at: Date;
    status: Generated<'scheduled' | 'live' | 'done'>;
    lineups: JSONColumnType<
      { home: MatchSide; away: MatchSide } | null,
      string | null | undefined,
      string
    >;
    events: JSONColumnType<MatchEvent[] | null, string | null | undefined, string>;
    home_score: Later<number>;
    away_score: Later<number>;
    detail: Later<string>;
    crowd: Later<number>;
    gate_minor: Later<bigint>;
    rating_change: Later<number>;
    finished_at: Later<Date>;
  };
  club_books: {
    world_id: string;
    club_id: string;
    day_key: string;
    line: ClubLine;
    amount_minor: bigint;
  };
}
