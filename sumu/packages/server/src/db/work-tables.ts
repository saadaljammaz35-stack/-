import type { DeductionCode, WorkDayStatus } from '@sumu/economy';
import type { Generated } from 'kysely';

export type AdjustmentKind =
  'bonus' | 'annual' | 'overtime' | 'commission' | 'leave' | 'compensation' | 'deduction';

/** جداول 0018_work_files.sql. */
export interface WorkTables {
  work_days: {
    contract_id: string;
    world_id: string;
    character_id: string;
    day_key: string;
    status: WorkDayStatus;
    checked_in_at: Generated<Date | null>;
    checked_out_at: Generated<Date | null>;
    created_at: Date;
  };
  work_leaves: {
    id: string;
    world_id: string;
    contract_id: string;
    character_id: string;
    from_day: string;
    to_day: string;
    days: number;
    note: string | null;
    status: 'requested' | 'approved' | 'rejected' | 'cancelled';
    decided_by: string | null;
    reason: string | null;
    created_at: Date;
    decided_at: Date | null;
  };
  pay_adjustments: {
    id: string;
    world_id: string;
    contract_id: string;
    character_id: string;
    kind: AdjustmentKind;
    code: DeductionCode | null;
    day_key: string;
    amount_minor: bigint;
    reason: string;
    status: 'pending' | 'applied' | 'returned' | 'cancelled';
    payroll_entry_id: string | null;
    created_by: string | null;
    created_at: Date;
    objection: Generated<string | null>;
    objected_at: Generated<Date | null>;
    outcome: Generated<string | null>;
  };
  work_offers: {
    id: string;
    world_id: string;
    contract_id: string;
    character_id: string;
    kind: 'change' | 'overtime' | 'training';
    title: Generated<string | null>;
    daily_wage_minor: Generated<bigint | null>;
    allowance_minor: Generated<bigint | null>;
    transport_minor: Generated<bigint | null>;
    commission_bps: Generated<number | null>;
    hours: Generated<number | null>;
    day_key: Generated<string | null>;
    course_id: Generated<string | null>;
    amount_minor: Generated<bigint | null>;
    status: 'open' | 'accepted' | 'done' | 'declined' | 'cancelled' | 'expired';
    created_by: string;
    created_at: Date;
    expires_at: Date;
    effective_at: Generated<Date | null>;
    closed_at: Generated<Date | null>;
  };
  work_reviews: {
    id: string;
    world_id: string;
    contract_id: string;
    character_id: string;
    stars: number;
    final_stars: number;
    note: string;
    created_by: string;
    created_at: Date;
    objection: Generated<string | null>;
    objected_at: Generated<Date | null>;
    outcome: Generated<string | null>;
  };
}
