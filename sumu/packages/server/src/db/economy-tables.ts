import type { CurrencyCode, PropertyType, SectorId } from '@sumu/economy';
import type { ColumnType, Generated } from 'kysely';

type Json<T> = ColumnType<T, unknown, unknown>;
export type PartyKind = 'character' | 'company';
/** مالك الحصص: طرف حقيقي، أو مستثمرو النظام بعد الطرح العام. */
export type HolderKind = PartyKind | 'system';

export type CompanyStatus = 'draft' | 'active' | 'restructuring' | 'bankrupt' | 'closed' | 'merged';
export type CompanyRole = 'ceo' | 'accountant' | 'branch_manager' | 'auditor';
export type ProposalKind = 'dividend' | 'raise' | 'close' | 'merge' | 'ceo' | 'ipo';
export type BookLine =
  | 'sales'
  | 'cogs'
  | 'wages'
  | 'rent'
  | 'utilities'
  | 'maintenance'
  | 'setup'
  | 'research'
  | 'royalty'
  | 'spoilage'
  | 'fines'
  | 'fees'
  | 'other';

/** جداول المرحلة الثالثة كما في 0006_economy.sql. */
export interface EconomyTables {
  companies: {
    id: string;
    world_id: string;
    public_no: string;
    name: string;
    search_name: string;
    bio: Generated<string>;
    form: 'sole' | 'llc' | 'holding';
    sector: SectorId;
    city_id: string;
    currency: CurrencyCode;
    logo: string;
    colour: string;
    status: CompanyStatus;
    ledger_account_id: string;
    founder_id: string;
    total_shares: Generated<bigint>;
    capital_minor: bigint;
    reputation: Generated<number>;
    followers: Generated<number>;
    verified: Generated<boolean>;
    settled_through: Date;
    trouble_since: Date | null;
    merged_into: string | null;
    draft_expires_at: Date | null;
    activated_at: Date | null;
    closed_at: Date | null;
    created_at: Date;
    updated_at: Date;
  };
  company_partners: {
    id: string;
    world_id: string;
    company_id: string;
    character_id: string;
    shares: bigint;
    contribution_minor: bigint;
    status: 'invited' | 'signed' | 'declined' | 'cancelled';
    hold_id: string | null;
    signed_at: Date | null;
    created_at: Date;
  };
  company_shares: {
    world_id: string;
    company_id: string;
    holder_kind: HolderKind;
    holder_id: string;
    shares: bigint;
    reserved: Generated<bigint>;
    cost_minor: Generated<bigint>;
    updated_at: Date;
  };
  company_roles: {
    world_id: string;
    company_id: string;
    character_id: string;
    role: CompanyRole;
    branch_id: string | null;
    daily_limit_minor: Generated<bigint | null>;
    created_at: Date;
  };
  company_proposals: {
    id: string;
    world_id: string;
    company_id: string;
    kind: ProposalKind;
    payload: Json<Record<string, string>>;
    proposer_id: string;
    hold_id: string | null;
    status: Generated<'open' | 'done' | 'rejected' | 'failed' | 'cancelled'>;
    result: string | null;
    closes_at: Date;
    created_at: Date;
    decided_at: Date | null;
  };
  company_votes: {
    world_id: string;
    proposal_id: string;
    holder_kind: PartyKind;
    holder_id: string;
    shares: bigint;
    approve: boolean;
    created_at: Date;
  };
  company_books: {
    world_id: string;
    company_id: string;
    unit_id: string;
    day_key: string;
    line: BookLine;
    amount_minor: Generated<bigint>;
    units: Generated<bigint>;
  };
  properties: {
    id: string;
    world_id: string;
    public_no: string;
    title: string;
    city_id: string;
    district_id: string;
    type: PropertyType;
    area: number;
    development: Generated<number>;
    condition_ppm: Generated<number>;
    condition_at: Date;
    currency: CurrencyCode;
    owner_kind: 'system' | PartyKind;
    owner_id: string | null;
    use: Generated<'idle' | 'lease' | 'hq' | 'branch' | 'building'>;
    locked_by: string | null;
    cost_minor: Generated<bigint>;
    acquired_at: Date | null;
    rent_ask_minor: bigint | null;
    tenant_due_at: Date | null;
    develops_until: Date | null;
    pledged_to: string | null;
    created_at: Date;
    updated_at: Date;
  };
  leases: {
    id: string;
    world_id: string;
    property_id: string;
    landlord_kind: PartyKind;
    landlord_id: string;
    tenant_kind: 'system' | 'company';
    tenant_id: string | null;
    tenant_name: string;
    rent_minor: bigint;
    currency: CurrencyCode;
    starts_at: Date;
    ends_at: Date;
    paid_through: Date;
    status: Generated<'active' | 'ended'>;
    ended_reason: string | null;
    created_at: Date;
  };
  property_history: {
    id: string;
    world_id: string;
    property_id: string;
    kind:
      | 'bought'
      | 'sold'
      | 'developed'
      | 'repaired'
      | 'leased'
      | 'lease_ended'
      | 'auctioned'
      | 'built';
    price_minor: bigint | null;
    detail: string | null;
    created_at: Date;
  };
  branches: {
    id: string;
    world_id: string;
    company_id: string;
    name: string;
    city_id: string;
    district_id: string;
    property_id: string | null;
    lease_id: string | null;
    rent_minor: Generated<bigint>;
    level: Generated<number>;
    equipment_minor: Generated<bigint>;
    status: 'preparing' | 'open' | 'paused' | 'closed';
    opens_at: Date;
    open_hour: number;
    close_hour: number;
    staff: Generated<number>;
    has_manager: Generated<boolean>;
    crew_since: Date;
    quality: Generated<number>;
    reputation: Generated<number>;
    auto_wholesale: Generated<boolean>;
    auto_restock: Generated<boolean>;
    ticked_through: Date;
    carry: Json<Record<string, number>>;
    created_at: Date;
    closed_at: Date | null;
    updated_at: Date;
  };
  branch_products: {
    world_id: string;
    branch_id: string;
    product_id: string;
    price_minor: bigint;
    active: Generated<boolean>;
    appeal: Generated<number>;
    updated_at: Date;
  };
  stock_items: {
    id: string;
    world_id: string;
    company_id: string;
    branch_id: string;
    good_id: string;
    quantity: number;
    reserved: Generated<number>;
    cost_minor: bigint;
    quality: Generated<number>;
    updated_at: Date;
  };
  branch_sales: {
    world_id: string;
    branch_id: string;
    product_id: string;
    day_key: string;
    units: Generated<bigint>;
    revenue_minor: Generated<bigint>;
    /** من زباين المدينة وحدهم. */
    crowd_minor: Generated<bigint>;
    cost_minor: Generated<bigint>;
    missed: Generated<bigint>;
  };
  shipments: {
    id: string;
    world_id: string;
    reference: string;
    kind: 'supply' | 'transfer' | 'trade' | 'delivery';
    source: 'local' | 'international' | 'player' | 'shop';
    seller_name: string;
    seller_company: string | null;
    buyer_company: string | null;
    buyer_branch: string | null;
    buyer_character: string | null;
    from_branch: string | null;
    good_id: string;
    quantity: number;
    quality: Generated<number>;
    currency: CurrencyCode;
    unit_minor: bigint;
    goods_minor: bigint;
    shipping_minor: Generated<bigint>;
    duties_minor: Generated<bigint>;
    insurance_minor: Generated<bigint>;
    total_minor: bigint;
    cost_minor: Generated<bigint>;
    insured: Generated<boolean>;
    hold_id: string | null;
    status: 'transit' | 'arrived' | 'received' | 'returned' | 'cancelled';
    delay_minutes: Generated<number>;
    damaged: Generated<number>;
    created_at: Date;
    due_at: Date;
    arrived_at: Date | null;
    received_at: Date | null;
    returned_units: Generated<number>;
  };
  production_runs: {
    id: string;
    world_id: string;
    company_id: string;
    branch_id: string;
    recipe: string;
    batches: number;
    research: Generated<number>;
    licence_id: string | null;
    inputs: Json<Record<string, number>>;
    cost_minor: bigint;
    starts_at: Date;
    ends_at: Date;
    status: Generated<'running' | 'done'>;
    good_units: number | null;
    waste_units: number | null;
    created_at: Date;
  };
  company_research: {
    world_id: string;
    company_id: string;
    recipe: string;
    level: number;
    updated_at: Date;
  };
  recipe_licences: {
    id: string;
    world_id: string;
    owner_id: string;
    licensee_id: string;
    recipe: string;
    level: number;
    royalty_bps: number;
    status: 'offered' | 'active' | 'ended';
    paid_minor: Generated<bigint>;
    created_at: Date;
    updated_at: Date;
  };
  wholesale_days: {
    world_id: string;
    city_id: string;
    good_id: string;
    day_key: string;
    value_minor: Generated<bigint>;
  };
  company_payrolls: {
    id: string;
    world_id: string;
    company_id: string;
    period_key: string;
    due_minor: bigint;
    paid_minor: bigint;
    covered_minor: Generated<bigint>;
    late_minor: Generated<bigint>;
    status: 'paid' | 'partial' | 'covered' | 'settled';
    created_at: Date;
  };
  company_claims: {
    id: string;
    world_id: string;
    company_id: string;
    reference: string;
    kind: 'wages' | 'verdict' | 'treasury' | 'fine' | 'overhead' | 'rent';
    creditor_kind: PartyKind | null;
    creditor_id: string | null;
    payroll_entry_id: string | null;
    payroll_id: string | null;
    subject: string;
    amount_minor: bigint;
    paid_minor: Generated<bigint>;
    status: Generated<'open' | 'paid' | 'moved' | 'written_off'>;
    /** القضية التي حكمت بهذه الذمة. */
    case_id: string | null;
    priority: number;
    due_at: Date;
    created_at: Date;
    closed_at: Date | null;
  };
  belongings: {
    id: string;
    world_id: string;
    character_id: string;
    good_id: string;
    quantity: number;
    reserved: Generated<number>;
    cost_minor: Generated<bigint>;
    updated_at: Date;
  };
  watchlist: {
    world_id: string;
    character_id: string;
    kind: 'good' | 'property' | 'listing' | 'stock' | 'auction';
    ref: string;
    created_at: Date;
  };
  listings: {
    id: string;
    world_id: string;
    reference: string;
    seller_kind: PartyKind;
    seller_id: string;
    seller_name: string;
    asset_kind: 'belonging' | 'stock' | 'property' | 'shares' | 'branch' | 'vehicle';
    asset_id: string;
    good_id: string | null;
    title: string;
    detail: Generated<string>;
    quantity: bigint;
    left_units: bigint;
    unit_minor: bigint;
    currency: CurrencyCode;
    city_id: string;
    negotiable: Generated<boolean>;
    status: Generated<'open' | 'sold' | 'cancelled'>;
    created_at: Date;
    closed_at: Date | null;
  };
  listing_offers: {
    id: string;
    world_id: string;
    listing_id: string;
    buyer_kind: PartyKind;
    buyer_id: string;
    buyer_name: string;
    actor_id: string;
    branch_id: string | null;
    quantity: bigint;
    unit_minor: bigint;
    hold_id: string | null;
    status: Generated<'open' | 'accepted' | 'rejected' | 'cancelled' | 'expired'>;
    expires_at: Date;
    created_at: Date;
    closed_at: Date | null;
  };
  trades: {
    id: string;
    world_id: string;
    listing_id: string;
    offer_id: string | null;
    buyer_kind: PartyKind;
    buyer_id: string;
    quantity: bigint;
    unit_minor: bigint;
    total_minor: bigint;
    fee_minor: Generated<bigint>;
    transaction_id: string;
    created_at: Date;
  };
  auctions: {
    id: string;
    world_id: string;
    reference: string;
    seller_kind: 'system' | PartyKind;
    seller_id: string | null;
    seller_name: string;
    asset_kind: 'property' | 'belonging' | 'vehicle';
    asset_id: string | null;
    good_id: string | null;
    title: string;
    detail: Generated<string>;
    currency: CurrencyCode;
    start_minor: bigint;
    reserve_minor: bigint;
    increment_minor: bigint;
    fee_bps: number;
    starts_at: Date;
    ends_at: Date;
    weekly: Generated<boolean>;
    status: Generated<'open' | 'sold' | 'unsold' | 'cancelled'>;
    top_minor: bigint | null;
    top_bidder: string | null;
    bids: Generated<number>;
    closed_at: Date | null;
    created_at: Date;
  };
  auction_bids: {
    id: string;
    world_id: string;
    auction_id: string;
    bidder_id: string;
    seq: Generated<bigint>;
    amount_minor: bigint;
    hold_id: string | null;
    status: 'top' | 'outbid' | 'won' | 'released';
    created_at: Date;
  };
}
