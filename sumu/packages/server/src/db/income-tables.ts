import type {
  CurrencyCode,
  Decision,
  EmploymentKind,
  FieldId,
  UpgradeKind,
  WorkDayStatus,
} from '@sumu/economy';
import type { ColumnType, Generated } from 'kysely';

type Json<T> = ColumnType<T, unknown, unknown>;

export type Question = Omit<Decision, 'answer'>;

/** جداول المرحلة الثانية كما في 0005_income.sql. */
export interface IncomeTables {
  memberships: {
    id: string;
    world_id: string;
    character_id: string;
    tier: 'silver' | 'gold' | 'diamond';
    source: 'trial' | 'simulated' | 'grant' | 'store';
    starts_at: Date;
    ends_at: Date;
    cancelled_at: Date | null;
    subscription_id: Generated<string | null>;
    transaction_id: Generated<string | null>;
    refunded_at: Generated<Date | null>;
    created_at: Date;
  };
  freelance_profiles: {
    character_id: string;
    world_id: string;
    speed: Generated<number>;
    storage: Generated<number>;
    skill: Generated<number>;
    equipment: Generated<number>;
    hq_score_ppm: bigint | null;
    hq_label: string | null;
    settled_at: Date;
    cycle_ms: bigint;
    cycle_pay_minor: bigint;
    progress_ms: Generated<bigint>;
    stored_ms: Generated<bigint>;
    ready_minor: Generated<bigint>;
    ready_cycles: Generated<number>;
    auto_collect: Generated<boolean>;
    collected_minor: Generated<bigint>;
    collected_cycles: Generated<bigint>;
    spent_minor: Generated<bigint>;
    version: Generated<bigint>;
    full_at: Date | null;
    full_notified: Generated<boolean>;
    started_at: Date;
    updated_at: Date;
  };
  freelance_upgrades: {
    id: string;
    world_id: string;
    character_id: string;
    kind: UpgradeKind;
    level: number;
    price_minor: bigint;
    transaction_id: string;
    created_at: Date;
  };
  experience: { world_id: string; character_id: string; field: FieldId; points: Generated<number> };
  enrolments: {
    id: string;
    world_id: string;
    character_id: string;
    course_id: string;
    price_minor: bigint;
    starts_at: Date;
    ends_at: Date;
    completed_at: Date | null;
    created_at: Date;
  };
  job_openings: {
    id: string;
    world_id: string;
    code: string;
    company_id: string | null;
    branch_id: string | null;
    employer_name: string;
    title: string;
    city_id: string;
    field: FieldId;
    kind: EmploymentKind;
    shift_start: number;
    shift_end: number;
    daily_wage_minor: bigint;
    allowance_minor: Generated<bigint>;
    transport_minor: Generated<bigint>;
    commission_bps: Generated<number>;
    currency: CurrencyCode;
    required_experience: Generated<number>;
    required_course: string | null;
    seats: number;
    filled: Generated<number>;
    status: Generated<'open' | 'closed'>;
    sort: Generated<number>;
    created_at: Date;
    updated_at: Date;
  };
  job_applications: {
    id: string;
    world_id: string;
    character_id: string;
    opening_id: string;
    status: 'review' | 'interview' | 'offer' | 'accepted' | 'rejected' | 'declined' | 'expired';
    review_until: Date;
    question: Json<Question>;
    answer: number;
    offer_wage_minor: bigint | null;
    offer_expires_at: Date | null;
    negotiated: Generated<boolean>;
    reason: string | null;
    contract_id: string | null;
    created_at: Date;
    updated_at: Date;
  };
  payroll_entries: {
    id: string;
    world_id: string;
    contract_id: string;
    character_id: string;
    company_id: string | null;
    period_key: string;
    starts_at: Date;
    ends_at: Date;
    base_minor: bigint;
    allowance_minor: bigint;
    transport_minor: Generated<bigint>;
    bonus_minor: Generated<bigint>;
    extra_minor: Generated<bigint>;
    deduction_minor: Generated<bigint>;
    attendance: Generated<WorkDayStatus>;
    due_minor: bigint;
    paid_minor: bigint;
    covered_minor: Generated<bigint>;
    productivity_ppm: number;
    tasks_done: Generated<number>;
    status: 'paid' | 'partial' | 'covered';
    transaction_id: string | null;
    created_at: Date;
  };
  work_tasks: {
    id: string;
    world_id: string;
    contract_id: string;
    character_id: string;
    period_key: string;
    question: Json<Question>;
    answer: number;
    status: Generated<'open' | 'correct' | 'wrong'>;
    created_at: Date;
    answered_at: Date | null;
  };
  card_days: {
    world_id: string;
    card_id: string;
    day_key: string;
    spent_minor: Generated<bigint>;
  };
  card_charges: {
    id: string;
    world_id: string;
    card_id: string;
    character_id: string;
    transaction_id: string;
    day_key: string;
    subject: string;
    amount_minor: bigint;
    cashback_minor: Generated<bigint>;
    bank_account_id: string | null;
    cashback_bank_id: string | null;
    refunded_at: Date | null;
    created_at: Date;
  };
  savings_goals: {
    id: string;
    world_id: string;
    character_id: string;
    bank_account_id: string;
    name: string;
    target_minor: bigint;
    auto_minor: bigint | null;
    auto_every: 'daily' | 'weekly' | 'monthly' | null;
    next_auto_at: Date | null;
    reached_at: Date | null;
    status: Generated<'active' | 'closed'>;
    created_at: Date;
    updated_at: Date;
  };
  term_deposits: {
    id: string;
    world_id: string;
    character_id: string;
    bank_id: string;
    product: string;
    name: string;
    principal_minor: bigint;
    profit_minor: bigint;
    starts_at: Date;
    matures_at: Date;
    status: Generated<'active' | 'matured' | 'broken' | 'insured'>;
    open_transaction_id: string;
    close_transaction_id: string | null;
    closed_at: Date | null;
    created_at: Date;
  };
}
