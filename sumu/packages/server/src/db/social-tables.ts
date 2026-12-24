import type { CurrencyCode } from '@sumu/economy';
import type { ColumnType, Generated, JSONColumnType } from 'kysely';
import type { NotificationDto } from '@sumu/contracts';

/** جداول 0013_social.sql. */

export type PartyKind = 'character' | 'company';
export type AttachmentKind =
  'listing' | 'auction' | 'job' | 'property' | 'company' | 'stock' | 'news';
export type NewsTopic =
  'company' | 'bank' | 'aviation' | 'property' | 'auction' | 'event' | 'club' | 'city';
type Decision = 'open' | 'accepted' | 'rejected';
type Content = 'live' | 'deleted' | 'removed';

export interface SocialTables {
  follows: {
    world_id: string;
    follower_id: string;
    target_kind: PartyKind;
    target_id: string;
    created_at: Date;
  };
  player_mutes: { world_id: string; muter_id: string; muted_id: string; created_at: Date };
  media: {
    id: string;
    world_id: string;
    owner_id: string;
    key: string;
    mime: 'image/jpeg' | 'image/png';
    width: number;
    height: number;
    bytes: ColumnType<Uint8Array, Uint8Array, never>;
    used_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
    removed_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
    created_at: Date;
  };
  posts: {
    id: string;
    world_id: string;
    author_id: string;
    company_id: string | null;
    city_id: string;
    kind: 'post' | 'reply' | 'share';
    parent_id: string | null;
    root_id: string | null;
    body: string;
    attachment_kind: AttachmentKind | null;
    attachment_id: string | null;
    status: Generated<Content>;
    removed_reason: string | null;
    removed_at: Date | null;
    appeal_note: string | null;
    appeal_status: Decision | null;
    appeal_decision: string | null;
    sponsorable: Generated<boolean>;
    likes: Generated<number>;
    replies: Generated<number>;
    shares: Generated<number>;
    created_at: Date;
  };
  post_media: { world_id: string; post_id: string; position: number; media_id: string };
  post_tags: { world_id: string; post_id: string; tag: string; label: string; created_at: Date };
  post_likes: { world_id: string; post_id: string; character_id: string; created_at: Date };
  polls: {
    world_id: string;
    post_id: string;
    options: JSONColumnType<string[]>;
    ends_at: Date;
  };
  poll_votes: {
    world_id: string;
    post_id: string;
    character_id: string;
    choice: number;
    created_at: Date;
  };
  verifications: {
    id: string;
    world_id: string;
    reference: string;
    character_id: string;
    company_id: string | null;
    note: string;
    status: Generated<Decision | 'revoked'>;
    decision: string | null;
    created_at: Date;
    decided_at: Date | null;
  };
  campaigns: {
    id: string;
    world_id: string;
    reference: string;
    post_id: string;
    label: 'ad' | 'sponsor';
    payer_kind: PartyKind;
    payer_id: string;
    payer_name: string;
    started_by: string;
    currency: CurrencyCode;
    budget_minor: bigint;
    price_minor: bigint;
    reach: Generated<number>;
    spent_minor: Generated<bigint>;
    settled_minor: Generated<bigint>;
    refunded_minor: Generated<bigint>;
    status: 'asked' | 'active' | 'done' | 'refused';
    days: number;
    starts_at: Date | null;
    ends_at: Date;
    closed_at: Date | null;
    created_at: Date;
  };
  campaign_views: {
    world_id: string;
    campaign_id: string;
    character_id: string;
    created_at: Date;
  };
  creator_runs: { world_id: string; day_key: string; at: Date };
  creator_earnings: {
    world_id: string;
    day_key: string;
    character_id: string;
    source: 'pool' | 'sponsor';
    currency: CurrencyCode;
    engaged: number;
    share_ppm: number;
    amount_minor: bigint;
    created_at: Date;
  };
  threads: {
    id: string;
    world_id: string;
    kind: 'direct' | 'group';
    name: Generated<string>;
    direct_key: string | null;
    last_seq: Generated<number>;
    last_at: Date;
    created_at: Date;
  };
  thread_members: {
    world_id: string;
    thread_id: string;
    character_id: string;
    state: 'active' | 'request' | 'left';
    role: Generated<'owner' | 'member'>;
    from_seq: Generated<number>;
    read_seq: Generated<number>;
    muted: Generated<boolean>;
    joined_at: Date;
  };
  messages: {
    id: string;
    world_id: string;
    thread_id: string;
    seq: number;
    author_id: string;
    kind: Generated<'text' | 'event'>;
    body: Generated<string>;
    media_id: string | null;
    attachment_kind: AttachmentKind | null;
    attachment_id: string | null;
    status: Generated<Content>;
    removed_reason: string | null;
    created_at: Date;
  };
  news: {
    id: string;
    world_id: string;
    topic: NewsTopic;
    city_id: string | null;
    title: string;
    body: string;
    link: JSONColumnType<NonNullable<NotificationDto['link']>> | null;
    source_key: string;
    happened_at: Date;
    created_at: Date;
  };
}
