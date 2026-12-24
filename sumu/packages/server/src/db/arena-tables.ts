import type { ContestCycle, ContestPlan, LeaderCategory } from '@sumu/economy';
import type { ColumnType, Generated } from 'kysely';

type Json<T> = ColumnType<T, unknown, unknown>;

export type ContestStatus = 'open' | 'paying' | 'final' | 'cancelled';
export type AppealStatus = 'open' | 'accepted' | 'rejected';

/** نسخة الخطة وقت الإعلان. */
export interface StoredPlan extends Pick<
  ContestPlan,
  'rounds' | 'offers' | 'answerSeconds' | 'pauseSeconds' | 'budgetMinor'
> {
  readonly fastestSeconds: number;
  readonly lateRounds: number;
  readonly appealHours: number;
}

/** الفعاليات والصدارة كما في 0012_contests.sql. */
export interface ArenaTables {
  contest_funds: { world_id: string; cycle: ContestCycle; ledger_account_id: string };
  contests: {
    id: string;
    world_id: string;
    cycle: ContestCycle | 'practice';
    owner_id: string | null;
    name: string;
    seed: string;
    plan: Json<StoredPlan>;
    pool_minor: Generated<bigint>;
    slots: Generated<number>;
    first_minor: Generated<bigint>;
    opens_at: Date;
    starts_at: Date;
    ends_at: Date;
    status: ContestStatus;
    entries: Generated<number>;
    revision: Generated<number>;
    ranked_at: Date | null;
    closed_at: Date | null;
    created_at: Date;
  };
  contest_entries: {
    contest_id: string;
    character_id: string;
    world_id: string;
    registered_at: Date;
    excluded: string | null;
    reminded: Generated<boolean>;
  };
  contest_answers: {
    contest_id: string;
    character_id: string;
    world_id: string;
    round: number;
    offer_id: string;
    took_ms: number;
    answered_at: Date;
  };
  contest_results: {
    contest_id: string;
    character_id: string;
    world_id: string;
    place: number | null;
    net_minor: bigint;
    took_ms: bigint;
    right_answers: number;
    prize_minor: Generated<bigint>;
    paid_minor: Generated<bigint>;
    revision: Generated<number>;
    paid_at: Date | null;
  };
  contest_corrections: {
    contest_id: string;
    character_id: string;
    revision: number;
    world_id: string;
    from_place: number | null;
    to_place: number | null;
    delta_minor: bigint;
    recovered_minor: Generated<bigint>;
    reason: string;
    admin_id: string | null;
    created_at: Date;
  };
  contest_appeals: {
    id: string;
    world_id: string;
    contest_id: string;
    character_id: string;
    note: string;
    status: Generated<AppealStatus>;
    decision: string | null;
    created_at: Date;
    decided_at: Date | null;
  };
  leader_runs: { id: string; world_id: string; at: Date; players: number; took_ms: number };
  leader_rows: {
    world_id: string;
    category: LeaderCategory;
    scope: string;
    character_id: string;
    place: number;
    value: bigint;
    day_key: string;
    day_place: number;
  };
  leader_honours: { world_id: string; place: number; character_id: string; since: Date };
  leader_appeals: {
    id: string;
    world_id: string;
    reference: string;
    character_id: string;
    category: LeaderCategory;
    note: string;
    facts: Json<Record<string, string>>;
    status: Generated<AppealStatus>;
    decision: string | null;
    created_at: Date;
    decided_at: Date | null;
  };
}
