import type { Cabin, CurrencyCode, DocumentKind, CivicServiceId, TravelMode } from '@sumu/economy';
import type { ColumnType, Generated } from 'kysely';

type Json<T> = ColumnType<T, unknown, unknown>;

export interface CheckResult {
  readonly id: string;
  readonly label: string;
  readonly met: boolean;
}

export interface FineEvidence {
  readonly speed?: number;
  readonly limit?: number;
  readonly cameraChecked?: boolean;
  readonly plate?: string;
}

/** جداول المرحلة الرابعة كما في 0007_world.sql. */
export interface WorldTables {
  fx_quotes: {
    id: string;
    world_id: string;
    character_id: string;
    from_account_id: string;
    to_account_id: string;
    from_currency: CurrencyCode;
    to_currency: CurrencyCode;
    from_minor: bigint;
    to_minor: bigint;
    from_rate_ppm: bigint;
    to_rate_ppm: bigint;
    spread_bps: number;
    status: Generated<'open' | 'used'>;
    transaction_id: string | null;
    expires_at: Date;
    created_at: Date;
  };
  official_documents: {
    id: string;
    world_id: string;
    character_id: string;
    kind: DocumentKind;
    country: 'SA' | 'AE' | 'GB';
    number: string;
    status: Generated<'valid' | 'replaced' | 'cancelled'>;
    issued_at: Date;
    expires_at: Date;
    created_at: Date;
  };
  service_requests: {
    id: string;
    world_id: string;
    reference: string;
    character_id: string;
    service: CivicServiceId;
    status: 'draft' | 'review' | 'accepted' | 'rejected' | 'cancelled';
    fee_minor: Generated<bigint>;
    checks: Json<CheckResult[]>;
    reason: string | null;
    appeals: Generated<number>;
    appeal_note: string | null;
    document_id: string | null;
    transaction_id: string | null;
    submitted_at: Date | null;
    due_at: Date | null;
    decided_at: Date | null;
    created_at: Date;
    updated_at: Date;
  };
  fines: {
    id: string;
    world_id: string;
    reference: string;
    character_id: string;
    kind: string;
    subject: string;
    source_key: string;
    amount_minor: bigint;
    status: Generated<'open' | 'paid' | 'disputed' | 'cancelled'>;
    evidence: Json<FineEvidence>;
    dispute_note: string | null;
    dispute_due_at: Date | null;
    decision: string | null;
    transaction_id: string | null;
    due_at: Date;
    created_at: Date;
    closed_at: Date | null;
  };
  restrictions: {
    id: string;
    world_id: string;
    character_id: string;
    kind: 'travel' | 'trade' | 'custody';
    reason: string;
    source_key: string;
    starts_at: Date;
    ends_at: Date;
    lifted_at: Date | null;
    created_at: Date;
    case_id: string | null;
  };
  vehicles: {
    id: string;
    world_id: string;
    model: string;
    vin: string;
    plate: string;
    colour: string;
    owner_kind: 'system' | 'character' | 'company';
    owner_id: string | null;
    city_id: string;
    condition_ppm: number;
    mileage_km: Generated<number>;
    use: Generated<'idle' | 'rented' | 'transit' | 'trip' | 'fleet'>;
    locked_by: string | null;
    insured_until: Date | null;
    next_rent_at: Date | null;
    arrives_at: Date | null;
    cost_minor: Generated<bigint>;
    pledged_to: string | null;
    made_at: Date;
    acquired_at: Date;
    updated_at: Date;
  };
  vehicle_history: {
    id: string;
    world_id: string;
    vehicle_id: string;
    kind:
      | 'made'
      | 'bought'
      | 'sold'
      | 'auctioned'
      | 'accident'
      | 'repaired'
      | 'insured'
      | 'inspected'
      | 'delivered'
      | 'rented'
      | 'trip'
      | 'financed';
    owner_name: string | null;
    price_minor: bigint | null;
    detail: string | null;
    event_key: string | null;
    created_at: Date;
  };
  perks: {
    id: string;
    world_id: string;
    character_id: string;
    perk: string;
    city_id: string;
    price_minor: bigint;
    currency: CurrencyCode;
    comfort_ppm: number;
    transaction_id: string;
    starts_at: Date;
    ends_at: Date;
    created_at: Date;
  };
  airlines: {
    id: string;
    world_id: string;
    code: string;
    name: string;
    colour: string;
    company_id: string | null;
    status: Generated<'active' | 'closed'>;
    founded_by: ColumnType<string | null, string | null | undefined, string | null>;
    created_at: Date;
    updated_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  };
  flights: {
    id: string;
    world_id: string;
    airline_id: string;
    route_id: string | null;
    flight_no: string;
    from_city: string;
    to_city: string;
    departs_at: Date;
    status: Generated<'scheduled' | 'cancelled'>;
    sold: Json<Partial<Record<Cabin, number>>>;
    created_at: Date;
  };
  trips: {
    id: string;
    world_id: string;
    reference: string;
    character_id: string;
    mode: TravelMode;
    flight_id: string | null;
    carrier: string;
    flight_no: string;
    cabin: Cabin;
    seat: string;
    vehicle_id: string | null;
    from_city: string;
    to_city: string;
    price_minor: bigint;
    currency: CurrencyCode;
    status: Generated<'booked' | 'arrived' | 'cancelled'>;
    transaction_id: string | null;
    by_card: Generated<boolean>;
    paid_account: string;
    paid_currency: CurrencyCode;
    paid_minor: bigint;
    refund_minor: Generated<bigint>;
    escrow_minor: Generated<bigint>;
    departs_at: Date;
    arrives_at: Date;
    booked_at: Date;
    closed_at: Date | null;
  };
}
