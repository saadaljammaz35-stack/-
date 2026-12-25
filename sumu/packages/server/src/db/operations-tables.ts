import type { PauseAreaId } from '@sumu/contracts';
import type { CurrencyCode } from '@sumu/economy';
import type { Generated, JSONColumnType } from 'kysely';

/** جداول 0019_phone_and_operations.sql. */
export interface OperationsTables {
  notes: {
    id: string;
    world_id: string;
    character_id: string;
    body: string;
    pinned: Generated<boolean>;
    created_at: Date;
    updated_at: Date;
  };
  buy_requests: {
    id: string;
    world_id: string;
    reference: string;
    buyer_kind: 'character' | 'company';
    buyer_id: string;
    buyer_name: string;
    actor_id: string;
    branch_id: string | null;
    good_id: string;
    city_id: string;
    quantity: bigint;
    left_units: bigint;
    unit_minor: bigint;
    currency: CurrencyCode;
    note: Generated<string>;
    hold_id: string | null;
    status: Generated<'open' | 'filled' | 'cancelled' | 'expired'>;
    expires_at: Date;
    created_at: Date;
    closed_at: Generated<Date | null>;
  };
  module_pauses: {
    id: string;
    area: PauseAreaId;
    note: string;
    reason: string;
    started_by: string;
    started_at: Date;
    ended_by: Generated<string | null>;
    ended_at: Generated<Date | null>;
  };
  admin_approvals: {
    id: string;
    kind: 'compensation' | 'setting';
    target: string;
    payload: JSONColumnType<Record<string, unknown>>;
    reason: string;
    requested_by: string;
    requested_at: Date;
    status: Generated<'pending' | 'approved' | 'rejected'>;
    decided_by: Generated<string | null>;
    decided_at: Generated<Date | null>;
    decision_note: Generated<string | null>;
  };
}
