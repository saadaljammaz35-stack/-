import type { MemberTier } from '@sumu/economy';
import type { Generated } from 'kysely';

export type StoreName = 'sandbox' | 'app_store' | 'play_store';
export type StoreEventKind =
  'purchase' | 'renewal' | 'cancel' | 'resume' | 'expire' | 'refund' | 'restore';

/** جداول 0015_store.sql. */
export interface StoreTables {
  subscriptions: {
    id: string;
    world_id: string;
    character_id: string;
    store: StoreName;
    original_id: string;
    tier: MemberTier;
    period: 'month' | 'year';
    status: Generated<'active' | 'ended' | 'refunded'>;
    auto_renew: Generated<boolean>;
    period_ends_at: Date;
    changed_at: Date;
    created_at: Date;
    updated_at: Date;
  };
  store_events: {
    id: string;
    world_id: string;
    store: StoreName;
    event_id: string;
    kind: StoreEventKind;
    original_id: string;
    transaction_id: string | null;
    outcome: 'applied' | 'ignored';
    note: string | null;
    occurred_at: Date;
    received_at: Date;
  };
  gem_wallets: {
    character_id: string;
    world_id: string;
    balance: Generated<number>;
    updated_at: Date;
  };
  gem_entries: {
    id: string;
    world_id: string;
    character_id: string;
    kind: 'earn' | 'spend' | 'refund';
    amount: number;
    balance_after: number;
    title: string;
    source_key: string;
    created_at: Date;
  };
  owned_items: {
    id: string;
    world_id: string;
    character_id: string;
    item_id: string;
    gems: number;
    acquired_at: Date;
    refunded_at: Generated<Date | null>;
  };
  referrals: {
    invitee_id: string;
    inviter_id: string;
    world_id: string;
    created_at: Date;
    rewarded_at: Generated<Date | null>;
    capped: Generated<boolean>;
    closed_at: Generated<Date | null>;
  };
}
