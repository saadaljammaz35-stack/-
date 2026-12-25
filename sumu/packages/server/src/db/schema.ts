import type {
  AdminRoleDto,
  EntryKind,
  HomeWidget,
  ModuleId,
  NotificationDto,
  PlayerEventDto,
  Wallpaper,
} from '@sumu/contracts';
import type { CurrencyCode, EmploymentKind, FieldId } from '@sumu/economy';
import type { ColumnType, Generated } from 'kysely';
import type { ArenaTables } from './arena-tables.ts';
import type { BankingTables } from './banking-tables.ts';
import type { ClubTables } from './club-tables.ts';
import type { ExchangeTables } from './exchange-tables.ts';
import type { JusticeTables } from './justice-tables.ts';
import type { OperationsTables } from './operations-tables.ts';
import type { PaymentTables } from './payment-tables.ts';
import type { ReportTables } from './report-tables.ts';
import type { SocialTables } from './social-tables.ts';
import type { StoreTables } from './store-tables.ts';
import type { VenturesTables } from './ventures-tables.ts';
import type { EconomyTables } from './economy-tables.ts';
import type { IncomeTables } from './income-tables.ts';
import type { WorkTables } from './work-tables.ts';
import type { WorldTables } from './world-tables.ts';

/** أنواع الجداول كما في db/migrations. الأعداد الكبيرة bigint والتواقيت Date. */
type Json<T> = ColumnType<T, unknown, unknown>;
type Defaulted<T> = Generated<T>;

export interface DB
  extends
    IncomeTables,
    EconomyTables,
    WorldTables,
    BankingTables,
    ExchangeTables,
    VenturesTables,
    JusticeTables,
    ArenaTables,
    SocialTables,
    ClubTables,
    PaymentTables,
    ReportTables,
    WorkTables,
    OperationsTables,
    StoreTables {
  currencies: { code: CurrencyCode; exponent: number; name_ar: string; symbol_ar: string };
  countries: { code: string; name_ar: string; currency: CurrencyCode };
  cities: {
    id: string;
    country_code: string;
    name_ar: string;
    time_zone: string;
    living_cost_daily_minor: bigint;
    opportunities_ar: string;
    is_start_city: boolean;
    sort: number;
  };
  worlds: {
    id: string;
    kind: 'play' | 'demo';
    code: string;
    name_ar: string;
    base_currency: CurrencyCode;
    started_at: Date;
    expires_at: Date | null;
    created_at: Date;
  };
  users: {
    id: string;
    login_name: string | null;
    password_hash: string | null;
    recovery_hash: string | null;
    origin: 'player' | 'dev' | 'demo';
    status: Defaulted<'active' | 'suspended' | 'deleted'>;
    suspended_until: Date | null;
    created_at: Date;
    updated_at: Date;
    deleted_at: Date | null;
  };
  sessions: {
    id: string;
    user_id: string;
    world_id: string;
    token_hash: Uint8Array;
    device_name: string;
    platform: 'ios' | 'android' | 'web' | 'unknown';
    created_at: Date;
    last_seen_at: Date;
    expires_at: Date;
    revoked_at: Date | null;
  };
  characters: {
    id: string;
    world_id: string;
    user_id: string;
    public_no: string;
    display_name: string;
    search_name: string;
    avatar: string;
    story_age: number;
    difficulty: 'easy' | 'medium' | 'hard';
    experience: Defaulted<number>;
    city_id: string;
    searchable: Defaulted<boolean>;
    /** خارج الصدارة والجوائز. */
    unranked: Defaulted<boolean>;
    honour: 1 | 2 | 3 | null;
    verified: Defaulted<boolean>;
    frame: string | null;
    bio: Defaulted<string>;
    message_policy: Defaulted<'open' | 'requests' | 'closed'>;
    followers: Defaulted<number>;
    following: Defaulted<number>;
    status: Defaulted<'active' | 'deleted'>;
    event_seq: Defaulted<bigint>;
    created_at: Date;
    updated_at: Date;
  };
  phone_settings: {
    character_id: string;
    world_id: string;
    layout: Json<{ apps: ModuleId[]; other: ModuleId[]; removed?: ModuleId[] } | null>;
    hide_balances: Defaulted<boolean>;
    haptics: Defaulted<boolean>;
    sounds: Defaulted<boolean>;
    notify_transfers: Defaulted<boolean>;
    notify_rewards: Defaulted<boolean>;
    welcome_done_at: Date | null;
    card_look: Defaulted<string | null>;
    theme: Defaulted<string | null>;
    icon_look: Defaulted<string | null>;
    lock_screen: Defaulted<boolean>;
    wallpaper: Defaulted<Wallpaper | null>;
    widgets: Json<HomeWidget[] | null>;
    updated_at: Date;
  };
  player_blocks: { world_id: string; blocker_id: string; blocked_id: string; created_at: Date };
  idempotency_keys: {
    actor_id: string;
    scope: string;
    key: string;
    world_id: string;
    request_hash: Uint8Array;
    outcome: Json<{
      ok?: unknown;
      error?: { code: string; details: Record<string, unknown> };
    } | null>;
    created_at: Date;
  };
  rate_limits: { bucket: string; window_start: Date; hits: number };
  banks: {
    id: string;
    world_id: string;
    code: string;
    name_ar: string;
    kind: 'system' | 'private' | 'player';
    status: 'open' | 'restricted' | 'closed';
    owner_id: string | null;
    ledger_account_id: string | null;
    capital_minor: Generated<bigint>;
    colour: Generated<string>;
    emblem: Generated<string>;
    slogan: Generated<string>;
    reputation_ppm: Generated<number>;
    tellers: Generated<number>;
    trouble_since: Date | null;
    settled_through: Date | null;
    closed_at: Date | null;
    created_at: Date;
  };
  ledger_accounts: {
    id: string;
    world_id: string;
    currency: CurrencyCode;
    kind: SystemAccountKind | OwnedAccountKind;
    balance_minor: Defaulted<bigint>;
    held_minor: Defaulted<bigint>;
    version: Defaulted<bigint>;
    created_at: Date;
    updated_at: Date;
  };
  bank_accounts: {
    id: string;
    world_id: string;
    bank_id: string;
    character_id: string;
    ledger_account_id: string;
    account_no: string;
    name: string;
    type: 'current' | 'savings';
    is_primary: Defaulted<boolean>;
    status: Defaulted<'open' | 'frozen' | 'closed'>;
    opened_at: Date;
    closed_at: Date | null;
  };
  cards: {
    id: string;
    world_id: string;
    character_id: string;
    bank_account_id: string;
    product: string;
    label: string;
    last4: string;
    is_free_basic: Defaulted<boolean>;
    daily_limit_minor: Defaulted<bigint>;
    product_name: string | null;
    max_daily_minor: bigint | null;
    cashback_bps: number | null;
    cancelled_at: Date | null;
    status: Defaulted<'active' | 'frozen' | 'cancelled'>;
    issued_at: Date;
    updated_at: Date;
  };
  ledger_transactions: {
    id: string;
    world_id: string;
    reference: string;
    kind: string;
    dedupe_key: string;
    reversal_of: string | null;
    occurred_at: Date;
    posted_at: Date;
    metadata: Json<Record<string, unknown>>;
    xid: Generated<string>;
  };
  ledger_postings: {
    id: Generated<bigint>;
    world_id: string;
    transaction_id: string;
    account_id: string;
    currency: CurrencyCode;
    amount_minor: bigint;
    balance_after_minor: Generated<bigint>;
    account_version: Generated<bigint>;
    entry_kind: EntryKind | 'system';
    subject: string | null;
    counterparty_id: string | null;
    posted_at: Date;
  };
  ledger_holds: {
    id: string;
    world_id: string;
    account_id: string;
    amount_minor: bigint;
    reason: string;
    source_key: string;
    status: Defaulted<'active' | 'captured' | 'released'>;
    expires_at: Date;
    created_at: Date;
    closed_at: Date | null;
  };
  ledger_drift: {
    account_id: string;
    world_id: string;
    kind: string;
    currency: CurrencyCode;
    stored_minor: bigint;
    computed_minor: bigint;
    stored_held_minor: bigint;
    computed_held_minor: bigint;
  };
  ledger_unbalanced: {
    transaction_id: string;
    world_id: string;
    reference: string;
    currency: CurrencyCode;
    sum_minor: bigint;
  };
  money_supply: {
    world_kind: 'play' | 'demo';
    currency: CurrencyCode;
    issued_minor: bigint;
    players_minor: bigint;
    system_minor: bigint;
    imbalance_minor: bigint;
  };
  beneficiaries: {
    id: string;
    world_id: string;
    owner_id: string;
    target_id: string;
    nickname: string | null;
    sort: Defaulted<number>;
    created_at: Date;
    last_used_at: Date | null;
    removed_at: Date | null;
  };
  transfer_quotes: {
    id: string;
    world_id: string;
    sender_id: string;
    receiver_id: string;
    from_account_id: string;
    to_account_id: string;
    beneficiary_id: string | null;
    currency: CurrencyCode;
    amount_minor: bigint;
    fee_minor: bigint;
    fee_version: number;
    balance_before_minor: bigint;
    request_id: Defaulted<string | null>;
    status: Defaulted<'open' | 'used'>;
    expires_at: Date;
    created_at: Date;
  };
  transfers: {
    id: string;
    world_id: string;
    request_key: string;
    quote_id: string;
    sender_id: string;
    receiver_id: string;
    from_account_id: string;
    to_account_id: string;
    currency: CurrencyCode;
    amount_minor: bigint;
    fee_minor: bigint;
    status: 'posted' | 'rejected';
    reference: string;
    transaction_id: string | null;
    rejection_code: string | null;
    created_at: Date;
    posted_at: Date | null;
  };
  task_definitions: {
    id: string;
    version: number;
    title_ar: string;
    summary_ar: string;
    kind: 'match_shipment';
    reward_key: string;
    repeat_rule: 'once';
    payload: Json<MatchShipmentPayload>;
    active: Defaulted<boolean>;
    created_at: Date;
  };
  task_assignments: {
    id: string;
    world_id: string;
    character_id: string;
    task_id: string;
    task_version: number;
    period_key: string;
    scenario: string;
    reward_minor: bigint;
    currency: CurrencyCode;
    status: Defaulted<'available' | 'accepted' | 'completed'>;
    attempts: Defaulted<number>;
    accepted_at: Date | null;
    completed_at: Date | null;
    reward_transaction_id: string | null;
    created_at: Date;
  };
  task_submissions: {
    id: string;
    world_id: string;
    assignment_id: string;
    option_id: string;
    correct: boolean;
    created_at: Date;
  };
  employment_contracts: {
    id: string;
    world_id: string;
    character_id: string;
    employer_name: string;
    job_title: string;
    daily_wage_minor: bigint;
    currency: CurrencyCode;
    status: Defaulted<'active' | 'ended'>;
    starts_at: Date;
    ends_at: Date | null;
    created_at: Date;
    opening_id: string | null;
    company_id: string | null;
    branch_id: string | null;
    field: Defaulted<FieldId>;
    kind: Defaulted<EmploymentKind>;
    shift_start: Defaulted<number>;
    shift_end: Defaulted<number>;
    allowance_minor: Defaulted<bigint>;
    /** نصيب النقل من البدلات، والباقي سكن. */
    transport_minor: Defaulted<bigint>;
    commission_bps: Defaulted<number>;
    slot: Defaulted<'main' | 'side'>;
    /** آخر صرف مكتمل. كل ما بعده مستحق، وبه تُسترجع الفترات الفائتة بالترتيب. */
    paid_through: Defaulted<Date>;
    paid_days: Defaulted<number>;
    ended_reason: string | null;
  };
  notifications: {
    id: string;
    world_id: string;
    character_id: string;
    event_key: string;
    kind: NotificationKind;
    subject: string | null;
    amount_minor: bigint | null;
    currency: CurrencyCode | null;
    link: Json<Record<string, string> | null>;
    read_at: Date | null;
    created_at: Date;
  };
  player_events: {
    world_id: string;
    character_id: string;
    seq: bigint;
    type: PlayerEventType;
    created_at: Date;
  };
  economy_settings: {
    key: string;
    version: number;
    value: Json<unknown>;
    status: 'approved' | 'proposed';
    effective_from: Date;
    created_by: string | null;
    reason: string | null;
    created_at: Date;
  };
  jobs: {
    id: string;
    kind: string;
    dedupe_key: string;
    world_id: string | null;
    payload: Json<Record<string, unknown>>;
    status: Defaulted<'queued' | 'running' | 'done' | 'dead'>;
    run_at: Date;
    attempts: Defaulted<number>;
    max_attempts: Defaulted<number>;
    locked_by: string | null;
    locked_until: Date | null;
    last_error: string | null;
    created_at: Date;
    started_at: Date | null;
    finished_at: Date | null;
  };
  worker_heartbeats: { worker_id: string; seen_at: Date };
  reconciliation_runs: {
    id: string;
    checked_at: Date;
    accounts: number;
    drifted: number;
    unbalanced: number;
    details: Json<Record<string, unknown>>;
  };
  admin_users: {
    id: string;
    login_name: string;
    display_name: string;
    password_hash: string;
    roles: AdminRoleDto[];
    origin: 'admin' | 'dev';
    status: Defaulted<'active' | 'disabled'>;
    created_at: Date;
  };
  admin_sessions: {
    id: string;
    admin_id: string;
    token_hash: Uint8Array;
    created_at: Date;
    expires_at: Date;
    revoked_at: Date | null;
  };
  audit_log: {
    id: Generated<bigint>;
    admin_id: string | null;
    action: string;
    target: string | null;
    reason: string | null;
    details: Json<Record<string, unknown>>;
    created_at: Date;
  };
}

/** لكل عالم وعملة حساب واحد من كل نوع. */
export type SystemAccountKind =
  | 'issuance'
  | 'treasury'
  | 'training_budget'
  | 'fees'
  | 'market'
  | 'deposits'
  | 'lending'
  | 'clearing'
  | 'prizes'
  | 'insurance'
  | 'escrow';
/** حسابات لها صاحب: لاعب أو شركة أو بنك لاعب أو نادٍ أو صندوق. */
export type OwnedAccountKind = 'customer' | 'company' | 'bank' | 'club' | 'fund';
export type PlayerEventType = PlayerEventDto['type'];
export type NotificationKind = NotificationDto['kind'];

export interface ShipmentFacts {
  readonly orderNo: string;
  readonly destination: string;
  readonly items: string;
}

export interface MatchShipmentPayload {
  readonly scenarios: Record<
    string,
    {
      readonly order: ShipmentFacts;
      readonly options: readonly (ShipmentFacts & { readonly id: string; readonly code: string })[];
      readonly answer: string;
    }
  >;
}
