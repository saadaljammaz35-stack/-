import type { CurrencyCode } from '@sumu/economy';
import type { Generated } from 'kysely';
import type { PartyKind } from './economy-tables.ts';

export type ScheduleEvery = 'once' | 'daily' | 'weekly' | 'monthly';

/** جداول 0017_payments.sql. */
export interface PaymentTables {
  transfer_schedules: {
    id: string;
    world_id: string;
    owner_id: string;
    from_account_id: string;
    beneficiary_id: string;
    receiver_id: string;
    currency: CurrencyCode;
    amount_minor: bigint;
    max_fee_minor: bigint;
    every: ScheduleEvery;
    first_at: Date;
    next_at: Date | null;
    times_left: number | null;
    times_done: Generated<number>;
    misses: Generated<number>;
    status: Generated<'active' | 'done' | 'cancelled' | 'stopped'>;
    created_at: Date;
    updated_at: Date;
  };
  transfer_schedule_runs: {
    schedule_id: string;
    world_id: string;
    due_at: Date;
    transfer_id: string | null;
    rejection_code: string | null;
    created_at: Date;
  };
  payment_requests: {
    id: string;
    world_id: string;
    code: string;
    party_kind: PartyKind;
    party_id: string;
    created_by: string;
    currency: CurrencyCode;
    amount_minor: bigint;
    note: string | null;
    max_uses: number;
    uses: Generated<number>;
    status: Generated<'open' | 'paid' | 'cancelled'>;
    expires_at: Date;
    created_at: Date;
    closed_at: Generated<Date | null>;
  };
  payment_request_payments: {
    request_id: string;
    world_id: string;
    payer_id: string;
    transaction_id: string;
    created_at: Date;
  };
  company_payments: {
    id: string;
    world_id: string;
    company_id: string;
    direction: 'in' | 'out';
    other_kind: PartyKind;
    other_id: string;
    other_name: string;
    actor_id: string;
    currency: CurrencyCode;
    amount_minor: bigint;
    fee_minor: Generated<bigint>;
    note: string | null;
    reference: string;
    transaction_id: string;
    request_id: string | null;
    created_at: Date;
  };
}
