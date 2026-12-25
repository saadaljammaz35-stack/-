-- القسمان 5 و6: شاشة القفل والخلفية والويدجت، والملاحظات الخاصة.
alter table phone_settings
  add column lock_screen boolean not null default false,
  add column wallpaper   text,
  -- null يعني الترتيب الأصلي.
  add column widgets     jsonb;

create table notes (
  id           uuid primary key,
  world_id     uuid not null,
  character_id uuid not null,
  body         text not null check (length(body) between 1 and 4000),
  pinned       boolean not null default false,
  created_at   timestamptz not null,
  updated_at   timestamptz not null,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index notes_by_owner on notes (character_id, pinned desc, updated_at desc);

/* ---------- القسم 20: طلب شراء بين اللاعبين ---------- */

-- المشتري يعلن وش يبي وبكم، وثمنه محجوز من لحظتها. أي لاعب عنده البضاعة يبيع له كلها أو بعضها.
create table buy_requests (
  id          uuid primary key,
  world_id    uuid not null references worlds,
  reference   text not null unique,
  buyer_kind  text not null check (buyer_kind in ('character', 'company')),
  buyer_id    uuid not null,
  buyer_name  text not null,
  -- من فتح الطلب، ليُشعر حتى لو كان المشتري شركة.
  actor_id    uuid not null,
  -- فرع الاستلام لطلب الشركة.
  branch_id   uuid,
  good_id     text not null,
  city_id     text not null references cities,
  quantity    bigint not null check (quantity > 0),
  left_units  bigint not null,
  unit_minor  bigint not null check (unit_minor > 0),
  currency    text not null references currencies,
  note        text not null default '',
  hold_id     uuid,
  status      text not null default 'open' check (status in ('open', 'filled', 'cancelled', 'expired')),
  expires_at  timestamptz not null,
  created_at  timestamptz not null,
  closed_at   timestamptz,
  unique (world_id, id),
  check (left_units between 0 and quantity),
  check ((buyer_kind = 'company') = (branch_id is not null))
);
create index buy_requests_open on buy_requests (world_id, good_id, unit_minor desc) where status = 'open';
create index buy_requests_by_buyer on buy_requests (buyer_kind, buyer_id, created_at desc);
create index buy_requests_expiry on buy_requests (expires_at) where status = 'open';

/* ---------- القسم 34: التشغيل ---------- */

-- إيقاف مؤقت لوحدة معطلة. القراءة والإيصالات والاعتراضات والمواعيد تبقى شغالة.
create table module_pauses (
  id         uuid primary key,
  area       text not null,
  -- النص الذي يقرأه اللاعب.
  note       text not null check (length(note) between 5 and 300),
  reason     text not null check (length(reason) between 10 and 300),
  started_by uuid not null references admin_users,
  started_at timestamptz not null,
  ended_by   uuid references admin_users,
  ended_at   timestamptz,
  check ((ended_at is null) = (ended_by is null))
);
create unique index module_pauses_once on module_pauses (area) where ended_at is null;

-- قرار كبير ينتظر مشرف ثاني: تعويض فوق حد المشرف الواحد، أو تغيير واسع في قيمة.
create table admin_approvals (
  id            uuid primary key,
  kind          text not null check (kind in ('compensation', 'setting')),
  target        text not null,
  payload       jsonb not null,
  reason        text not null,
  requested_by  uuid not null references admin_users,
  requested_at  timestamptz not null,
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by    uuid references admin_users,
  decided_at    timestamptz,
  decision_note text,
  check ((status = 'pending') = (decided_at is null))
);
create index admin_approvals_by_time on admin_approvals (requested_at desc);
create unique index admin_approvals_one_setting on admin_approvals (target) where status = 'pending' and kind = 'setting';
