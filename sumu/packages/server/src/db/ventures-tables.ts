import type {
  BuildKind,
  BuildPlanId,
  CurrencyCode,
  DelayFault,
  SeatClass,
  SeatLayout,
  SupplyId,
} from '@sumu/economy';
import type { ColumnType, Generated } from 'kysely';
import type { PartyKind } from './economy-tables.ts';

type Json<T> = ColumnType<T, unknown, unknown>;

export type RouteStatus = 'active' | 'paused' | 'closed';
export type ProjectStatus =
  'permit' | 'plan' | 'bids' | 'contract' | 'building' | 'payment' | 'done' | 'cancelled';

export interface StoredOffer {
  readonly contractorId: string;
  readonly priceMinor: string;
  readonly hours: number;
}
export interface StoredContract {
  readonly contractorId: string;
  readonly supply: SupplyId;
  readonly priceMinor: string;
  readonly hours: number;
  readonly stages: readonly { readonly minutes: number; readonly amountMinor: string }[];
}

/** شركات طيران اللاعبين ومشاريع البناء كما في 0010_ventures.sql. */
export interface VenturesTables {
  airline_planes: {
    id: string;
    world_id: string;
    airline_id: string;
    model: string;
    registration: string;
    vehicle_id: string | null;
    layout: SeatLayout;
    lease_minor: Generated<bigint>;
    deposit_minor: Generated<bigint>;
    next_lease_at: Date | null;
    status: Generated<'active' | 'returned'>;
    added_at: Date;
    removed_at: Date | null;
  };
  airline_routes: {
    id: string;
    world_id: string;
    airline_id: string;
    plane_id: string;
    from_city: string;
    to_city: string;
    every_minutes: number;
    return_minutes: number;
    fares: Json<Record<SeatClass, string>>;
    status: Generated<RouteStatus>;
    reason: string | null;
    starts_at: Date;
    settled_through: Date;
    created_at: Date;
    updated_at: Date;
    closed_at: Date | null;
  };
  airline_days: {
    world_id: string;
    route_id: string;
    day_key: string;
    flights: Generated<number>;
    seats: Generated<number>;
    passengers: Generated<number>;
    players: Generated<number>;
    revenue_minor: Generated<bigint>;
    fuel_minor: Generated<bigint>;
    crew_minor: Generated<bigint>;
    airport_minor: Generated<bigint>;
    lease_minor: Generated<bigint>;
  };
  construction_projects: {
    id: string;
    world_id: string;
    reference: string;
    property_id: string;
    owner_kind: PartyKind;
    owner_id: string;
    opened_by: string;
    kind: BuildKind;
    land_area: number;
    permit_minor: bigint;
    currency: CurrencyCode;
    status: ProjectStatus;
    plan: BuildPlanId | null;
    offers: ColumnType<StoredOffer[], unknown, unknown>;
    contract: ColumnType<StoredContract | null, unknown, unknown>;
    contract_version: Generated<number>;
    signed_version: number | null;
    signed_by: string | null;
    signed_at: Date | null;
    auto_pay: Generated<boolean>;
    stage: number | null;
    due_at: Date | null;
    paid_minor: Generated<bigint>;
    reason: string | null;
    created_at: Date;
    updated_at: Date;
    closed_at: Date | null;
  };
  construction_stages: {
    world_id: string;
    project_id: string;
    stage: number;
    status: Generated<'waiting' | 'running' | 'delivered' | 'paid'>;
    minutes: number;
    amount_minor: bigint;
    starts_at: Date | null;
    planned_at: Date | null;
    ends_at: Date | null;
    delay_minutes: Generated<number>;
    delay_fault: DelayFault | null;
    delay_reason: string | null;
    objection: string | null;
    objection_result: 'accepted' | 'refused' | null;
    objection_answer: string | null;
    objected_at: Date | null;
    deduction_minor: Generated<bigint>;
    report: string | null;
    delivered_at: Date | null;
    paid_minor: Generated<bigint>;
    paid_at: Date | null;
  };
}
