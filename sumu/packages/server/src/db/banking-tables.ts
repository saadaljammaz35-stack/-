import type { CreditEventKind, CurrencyCode, LoanProductId } from '@sumu/economy';
import type { ColumnType, Generated } from 'kysely';
import type { PartyKind } from './economy-tables.ts';

type Json<T> = ColumnType<T, unknown, unknown>;

export type BankActivity = 'lending' | 'accounts' | 'deposits';
export type LoanStatus = 'active' | 'late' | 'disputed' | 'defaulted' | 'closed' | 'written_off';
export type LoanAsset =
  | { readonly kind: 'property'; readonly id: string }
  | { readonly kind: 'vehicle'; readonly model: string; readonly colour: string };

/** جداول البنوك والائتمان والتمويل كما في 0008_banking.sql. */
export interface BankingTables {
  bank_branches: {
    id: string;
    world_id: string;
    bank_id: string;
    city_id: string;
    cost_minor: bigint;
    opened_at: Date;
  };
  bank_managers: { world_id: string; bank_id: string; character_id: string; created_at: Date };
  bank_terms: {
    id: string;
    world_id: string;
    bank_id: string;
    version: number;
    transfer_flat_minor: bigint;
    transfer_bps: number;
    card_fee_bps: number;
    deposit_extra_bps: number;
    loan_margin_ppm: number;
    changed_by: string | null;
    effective_from: Date;
    created_at: Date;
  };
  bank_days: {
    world_id: string;
    bank_id: string;
    day_key: string;
    customers: number;
    retail_deposits: bigint;
    retail_loans: bigint;
    loan_income: bigint;
    fee_income: bigint;
    deposit_cost: bigint;
    loan_losses: bigint;
    running_cost: bigint;
    player_income: Generated<bigint>;
    net_minor: bigint;
    transaction_id: string | null;
    created_at: Date;
  };
  bank_restrictions: {
    id: string;
    world_id: string;
    bank_id: string;
    activity: BankActivity;
    reason: string;
    measures: Json<Record<string, string | number>>;
    by_rule: Generated<boolean>;
    review_note: string | null;
    review_due: Date | null;
    review_reply: string | null;
    created_at: Date;
    lifted_at: Date | null;
  };
  bank_liquidations: {
    id: string;
    world_id: string;
    bank_id: string;
    kind: 'insolvent' | 'order' | 'voluntary';
    reason: string;
    rates: Json<Record<CurrencyCode, string>>;
    deposits_minor: bigint;
    insured_minor: bigint;
    estate_minor: bigint;
    shortfall_minor: Generated<bigint>;
    payout_ppm: number;
    status: Generated<'paying' | 'closed'>;
    decided_at: Date;
    closed_at: Date | null;
  };
  deposit_claims: {
    id: string;
    world_id: string;
    liquidation_id: string;
    character_id: string;
    total_minor: bigint;
    insured_minor: bigint;
    claim_minor: bigint;
    paid_minor: Generated<bigint>;
    status: Generated<'open' | 'paid'>;
    transaction_id: string | null;
    paid_at: Date | null;
    created_at: Date;
  };
  credit_events: {
    id: string;
    world_id: string;
    party_kind: PartyKind;
    party_id: string;
    kind: CreditEventKind;
    subject: string;
    points: number;
    amount_minor: bigint | null;
    currency: CurrencyCode | null;
    source_kind: string | null;
    source_id: string | null;
    source_key: string;
    voided_at: Date | null;
    appeal_note: string | null;
    appeal_due: Date | null;
    appeal_reply: string | null;
    appealed: Generated<boolean>;
    created_at: Date;
  };
  loan_quotes: {
    id: string;
    world_id: string;
    character_id: string;
    bank_id: string;
    borrower_kind: PartyKind;
    borrower_id: string;
    product: LoanProductId;
    currency: CurrencyCode;
    price_minor: bigint | null;
    down_minor: Generated<bigint>;
    principal_minor: bigint;
    profit_minor: bigint;
    days: number;
    rate_ppm: number;
    asset: Json<LoanAsset | null>;
    version: string;
    status: Generated<'open' | 'signed'>;
    expires_at: Date;
    created_at: Date;
  };
  loans: {
    id: string;
    world_id: string;
    reference: string;
    bank_id: string;
    borrower_kind: PartyKind;
    borrower_id: string;
    signed_by: string;
    product: LoanProductId;
    title: string;
    currency: CurrencyCode;
    principal_minor: bigint;
    profit_minor: bigint;
    paid_principal: Generated<bigint>;
    paid_profit: Generated<bigint>;
    waived_minor: Generated<bigint>;
    down_minor: Generated<bigint>;
    rate_ppm: number;
    days: number;
    contract_version: string;
    collateral_kind: 'property' | 'vehicle' | null;
    collateral_id: string | null;
    status: Generated<LoanStatus>;
    dispute_note: string | null;
    dispute_due: Date | null;
    dispute_reply: string | null;
    disputes: Generated<number>;
    reschedules: Generated<number>;
    late_since: Date | null;
    next_try_at: Date | null;
    transaction_id: string | null;
    signed_at: Date;
    closed_at: Date | null;
    updated_at: Date;
  };
  loan_instalments: {
    world_id: string;
    loan_id: string;
    no: number;
    due_at: Date;
    principal_minor: bigint;
    profit_minor: bigint;
    paid_minor: Generated<bigint>;
    late_fee_minor: Generated<bigint>;
    late_fee_paid: Generated<bigint>;
    status: Generated<'due' | 'late' | 'paid' | 'waived'>;
    paid_at: Date | null;
  };
}
