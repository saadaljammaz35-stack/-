-- المرحلة الخامسة (هـ): الجواهر والمقتنيات والاشتراك والإنجازات ودعوة الأصدقاء.

/* ---------- الاشتراك ---------- */
-- اشتراك المتجر كما يعرفه المتجر. الاستحقاق نفسه في memberships، صف لكل مدة مدفوعة.
create table subscriptions (
  id             uuid primary key,
  world_id       uuid not null,
  character_id   uuid not null,
  store          text not null check (store in ('sandbox', 'app_store', 'play_store')),
  original_id    text not null,
  tier           text not null check (tier in ('silver', 'gold', 'diamond')),
  period         text not null check (period in ('month', 'year')),
  status         text not null default 'active' check (status in ('active', 'ended', 'refunded')),
  auto_renew     boolean not null default true,
  period_ends_at timestamptz not null,
  -- وقت آخر إشعار تطبق، عشان إشعار قديم وصل متأخر ما يقلب قرار أحدث منه.
  changed_at     timestamptz not null,
  created_at     timestamptz not null,
  updated_at     timestamptz not null,
  unique (world_id, id),
  unique (store, original_id),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create unique index subscriptions_one on subscriptions (character_id) where status = 'active';
create index subscriptions_due on subscriptions (period_ends_at) where status = 'active';

-- كل إشعار من المتجر مرة وحدة مهما تكرر إرساله.
create table store_events (
  id             uuid primary key,
  world_id       uuid not null references worlds,
  store          text not null,
  event_id       text not null,
  kind           text not null check (kind in ('purchase', 'renewal', 'cancel', 'resume', 'expire', 'refund', 'restore')),
  original_id    text not null,
  transaction_id text,
  outcome        text not null check (outcome in ('applied', 'ignored')),
  note           text,
  occurred_at    timestamptz not null,
  received_at    timestamptz not null,
  unique (store, event_id)
);
create index store_events_latest on store_events (received_at desc);

alter table memberships drop constraint memberships_source_check;
alter table memberships
  add constraint memberships_source_check check (source in ('trial', 'simulated', 'grant', 'store')),
  add column subscription_id uuid,
  -- عملية المتجر تفتح مدة وحدة بس.
  add column transaction_id  text unique,
  add column refunded_at     timestamptz,
  add foreign key (world_id, subscription_id) references subscriptions (world_id, id) deferrable;

/* ---------- الجواهر ---------- */
-- محفظة مستقلة عن الدفتر المالي: ما لها عملة ولا تدخل في الثروة ولا التأمين.
create table gem_wallets (
  character_id uuid primary key,
  world_id     uuid not null,
  balance      integer not null default 0 check (balance >= 0),
  updated_at   timestamptz not null,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create table gem_entries (
  id            uuid primary key,
  world_id      uuid not null,
  character_id  uuid not null,
  kind          text not null check (kind in ('earn', 'spend', 'refund')),
  amount        integer not null,
  balance_after integer not null check (balance_after >= 0),
  title         text not null,
  -- سبب الحركة. نفسه ما يتكرر للاعب نفسه.
  source_key    text not null,
  created_at    timestamptz not null,
  unique (character_id, source_key),
  check ((kind = 'spend') = (amount < 0) and amount <> 0),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index gem_entries_by_character on gem_entries (character_id, created_at desc, id desc);
create trigger gem_entries_append_only before update or delete on gem_entries
  for each row execute function refuse_history_change();

create table owned_items (
  id           uuid primary key,
  world_id     uuid not null,
  character_id uuid not null,
  item_id      text not null,
  gems         integer not null check (gems > 0),
  acquired_at  timestamptz not null,
  refunded_at  timestamptz,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create unique index owned_items_once on owned_items (character_id, item_id) where refunded_at is null;

-- الإطار يشوفه الناس فمكانه مع الشخصية، والباقي شكل جوال صاحبه.
alter table phone_settings
  add column card_look  text,
  add column theme      text,
  add column icon_look  text;

/* ---------- دعوة الأصدقاء ---------- */
create table referrals (
  invitee_id  uuid primary key,
  inviter_id  uuid not null,
  world_id    uuid not null,
  created_at  timestamptz not null,
  rewarded_at timestamptz,
  -- صاحب الدعوة وصل حده، والمدعو أخذ مكافأته بس.
  capped      boolean not null default false,
  -- واحد منهم حذف حسابه قبل ما يكتمل الشرط.
  closed_at   timestamptz,
  check (invitee_id <> inviter_id),
  foreign key (world_id, invitee_id) references characters (world_id, id) deferrable,
  foreign key (world_id, inviter_id) references characters (world_id, id) deferrable
);
create index referrals_by_inviter on referrals (inviter_id, created_at desc);
create index referrals_open on referrals (created_at) where rewarded_at is null and closed_at is null;

-- أهداف اليوم وملخص المدير المالي يقرون قيود الحساب من وقت معين.
create index ledger_postings_recent on ledger_postings (account_id, posted_at desc);
