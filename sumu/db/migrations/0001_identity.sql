-- سُمُوّ 0001: العالم والهوية والجلسات والجوال.
--
-- قواعد عامة:
--   * كل جدول لعب يحمل world_id، والمراجع بين الجداول مركّبة (world_id, id): لا يمكن لصف في عالم
--     العرض أن يشير إلى صف في عالم اللعب حتى لو أخطأ الكود.
--   * التواقيت تأتي من ساعة الخادم صراحة، فلا قيم افتراضية من ساعة قاعدة البيانات.
--   * مفاتيح الربط المركّبة قابلة للتأجيل، لتُحذف عوالم العرض المنتهية دفعة واحدة (0004).

create table currencies (
  code      text primary key check (code ~ '^[A-Z]{3}$'),
  exponent  smallint not null check (exponent between 0 and 4),
  name_ar   text not null,
  symbol_ar text not null
);

create table countries (
  code     text primary key check (code ~ '^[A-Z]{2}$'),
  name_ar  text not null,
  currency text not null references currencies
);

create table cities (
  id                       text primary key,
  country_code             text not null references countries,
  name_ar                  text not null,
  time_zone                text not null,
  living_cost_daily_minor  bigint not null check (living_cost_daily_minor >= 0),
  opportunities_ar         text not null,
  is_start_city            boolean not null default false,
  sort                     smallint not null
);

create table worlds (
  id            uuid primary key,
  kind          text not null check (kind in ('play', 'demo')),
  code          text not null unique,
  name_ar       text not null,
  base_currency text not null references currencies,
  started_at    timestamptz not null,
  expires_at    timestamptz,
  created_at    timestamptz not null,
  -- عالم العرض مؤقت دائماً، وعالم اللعب لا ينتهي.
  check ((kind = 'demo') = (expires_at is not null))
);

create table users (
  id              uuid primary key,
  login_name      text,
  password_hash   text,
  recovery_hash   text,
  origin          text not null check (origin in ('player', 'dev', 'demo')),
  status          text not null default 'active' check (status in ('active', 'suspended', 'deleted')),
  suspended_until timestamptz,
  created_at      timestamptz not null,
  updated_at      timestamptz not null,
  deleted_at      timestamptz,
  check (login_name = lower(login_name)),
  check ((status = 'deleted') = (deleted_at is not null)),
  check (suspended_until is null or status = 'suspended'),
  check (status <> 'deleted' or (login_name is null and password_hash is null and recovery_hash is null)),
  check (status = 'deleted' or origin = 'demo' or (login_name is not null and password_hash is not null))
);
create unique index users_login_name on users (login_name) where login_name is not null;

create table sessions (
  id           uuid primary key,
  user_id      uuid not null references users on delete cascade,
  world_id     uuid not null references worlds on delete cascade,
  -- يُخزَّن بصمة الرمز فقط. تسريب الجدول لا يفتح أي جلسة.
  token_hash   bytea not null unique check (octet_length(token_hash) = 32),
  device_name  text not null,
  platform     text not null check (platform in ('ios', 'android', 'web', 'unknown')),
  created_at   timestamptz not null,
  last_seen_at timestamptz not null,
  expires_at   timestamptz not null,
  revoked_at   timestamptz
);
create index sessions_by_user on sessions (user_id) where revoked_at is null;

create table characters (
  id           uuid primary key,
  world_id     uuid not null references worlds deferrable,
  user_id      uuid not null references users,
  public_no    text not null check (public_no ~ '^[0-9]{7}$'),
  display_name text not null check (char_length(display_name) between 1 and 40),
  search_name  text not null,
  avatar       text not null,
  story_age    smallint not null check (story_age >= 18),
  difficulty   text not null check (difficulty in ('easy', 'medium', 'hard')),
  experience   integer not null default 0 check (experience >= 0),
  city_id      text not null references cities,
  searchable   boolean not null default true,
  status       text not null default 'active' check (status in ('active', 'deleted')),
  -- آخر رقم تسلسلي لأحداث اللاعب. يزيد داخل المعاملة نفسها التي أنشأت الحدث.
  event_seq    bigint not null default 0,
  created_at   timestamptz not null,
  updated_at   timestamptz not null,
  unique (world_id, id),
  unique (world_id, user_id),
  unique (world_id, public_no)
);
create index characters_by_search_name on characters (world_id, search_name text_pattern_ops)
  where status = 'active';

create table phone_settings (
  character_id     uuid primary key,
  world_id         uuid not null,
  layout           jsonb,
  hide_balances    boolean not null default false,
  haptics          boolean not null default true,
  sounds           boolean not null default false,
  notify_transfers boolean not null default true,
  notify_rewards   boolean not null default true,
  welcome_done_at  timestamptz,
  updated_at       timestamptz not null,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);

create table player_blocks (
  world_id   uuid not null,
  blocker_id uuid not null,
  blocked_id uuid not null,
  created_at timestamptz not null,
  primary key (blocker_id, blocked_id),
  foreign key (world_id, blocker_id) references characters (world_id, id) deferrable,
  foreign key (world_id, blocked_id) references characters (world_id, id) deferrable,
  check (blocker_id <> blocked_id)
);
create index player_blocks_by_blocked on player_blocks (blocked_id);

-- نتيجة كل كتابة حساسة محفوظة بمفتاحها. الإعادة بالبيانات نفسها تعيد النتيجة، وبغيرها تُرفض.
create table idempotency_keys (
  actor_id     uuid not null,
  scope        text not null,
  key          uuid not null,
  world_id     uuid not null references worlds deferrable,
  request_hash bytea not null,
  outcome      jsonb,
  created_at   timestamptz not null,
  primary key (actor_id, scope, key)
);
create index idempotency_keys_by_age on idempotency_keys (created_at);

create table rate_limits (
  bucket       text not null,
  window_start timestamptz not null,
  hits         integer not null,
  primary key (bucket, window_start)
);
