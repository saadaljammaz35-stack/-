-- المجتمع والرسائل والأخبار (القسم 27).

alter table characters add column bio text not null default '' check (char_length(bio) <= 160);
-- open: الكل يراسله مباشرة. requests: غير اللي يتابعهم يدخلون كطلب. closed: اللي يتابعهم بس.
alter table characters add column message_policy text not null default 'requests'
  check (message_policy in ('open', 'requests', 'closed'));
alter table characters add column followers integer not null default 0 check (followers >= 0);
alter table characters add column following integer not null default 0 check (following >= 0);
alter table companies add column followers integer not null default 0 check (followers >= 0);
alter table companies add column verified boolean not null default false;

create table follows (
  world_id    uuid not null,
  follower_id uuid not null,
  target_kind text not null check (target_kind in ('character', 'company')),
  target_id   uuid not null,
  created_at  timestamptz not null,
  primary key (follower_id, target_id),
  check (follower_id <> target_id),
  foreign key (world_id, follower_id) references characters (world_id, id) deferrable
);
create index follows_by_target on follows (target_id, created_at desc);

-- الكتم يخفي منشورات وتنبيهات شخص عن صاحبه بس، والطرف الثاني ما يدري.
create table player_mutes (
  world_id   uuid not null,
  muter_id   uuid not null,
  muted_id   uuid not null,
  created_at timestamptz not null,
  primary key (muter_id, muted_id),
  check (muter_id <> muted_id),
  foreign key (world_id, muter_id) references characters (world_id, id) deferrable,
  foreign key (world_id, muted_id) references characters (world_id, id) deferrable
);

-- الصور تنحفظ بعد ما ينشال منها كل وصف مخفي (الموقع والجهاز).
create table media (
  id         uuid primary key,
  world_id   uuid not null,
  owner_id   uuid not null,
  -- عنوان الصورة عشوائي وما يُستنتج من غيره.
  key        text not null unique check (key ~ '^[0-9a-f]{32}$'),
  mime       text not null check (mime in ('image/jpeg', 'image/png')),
  width      integer not null check (width between 1 and 4096),
  height     integer not null check (height between 1 and 4096),
  bytes      bytea not null check (octet_length(bytes) <= 400000),
  used_at    timestamptz,
  removed_at timestamptz,
  created_at timestamptz not null,
  foreign key (world_id, owner_id) references characters (world_id, id) deferrable
);
create index media_unused on media (created_at) where used_at is null;

create table posts (
  id              uuid primary key,
  world_id        uuid not null,
  author_id       uuid not null,
  -- منشور باسم شركة يديرها الكاتب.
  company_id      uuid,
  city_id         text not null references cities,
  kind            text not null check (kind in ('post', 'reply', 'share')),
  -- المنشور اللي ينرد عليه أو ينشارك، وأصل النقاش.
  parent_id       uuid references posts deferrable,
  root_id         uuid references posts deferrable,
  body            text not null default '' check (char_length(body) <= 500),
  attachment_kind text check (attachment_kind in ('listing', 'auction', 'job', 'property', 'company', 'stock', 'news')),
  attachment_id   uuid,
  status          text not null default 'live' check (status in ('live', 'deleted', 'removed')),
  removed_reason  text,
  removed_at      timestamptz,
  appeal_note     text,
  appeal_status   text check (appeal_status in ('open', 'accepted', 'rejected')),
  appeal_decision text,
  -- يسمح لغيره يرعاه بإعلان موسوم.
  sponsorable     boolean not null default false,
  likes           integer not null default 0 check (likes >= 0),
  replies         integer not null default 0 check (replies >= 0),
  shares          integer not null default 0 check (shares >= 0),
  created_at      timestamptz not null,
  unique (world_id, id),
  check ((kind = 'post') = (parent_id is null)),
  check ((attachment_kind is null) = (attachment_id is null)),
  check ((status = 'removed') = (removed_reason is not null)),
  foreign key (world_id, author_id) references characters (world_id, id) deferrable
);
create index posts_latest on posts (world_id, created_at desc, id desc) where kind <> 'reply' and status = 'live';
create index posts_city on posts (world_id, city_id, created_at desc, id desc) where kind <> 'reply' and status = 'live';
create index posts_by_author on posts (author_id, created_at desc) where company_id is null;
create index posts_by_company on posts (company_id, created_at desc) where company_id is not null;
create index posts_thread on posts (parent_id, created_at) where kind = 'reply';
create index posts_appeals on posts (created_at) where appeal_status = 'open';
-- إعادة النشر بدون كلام مرة وحدة لكل لاعب.
create unique index posts_one_share on posts (author_id, parent_id)
  where kind = 'share' and body = '' and status = 'live' and company_id is null;

create table post_media (
  world_id uuid not null,
  post_id  uuid not null,
  position smallint not null check (position between 0 and 3),
  media_id uuid not null unique references media deferrable,
  primary key (post_id, position),
  foreign key (world_id, post_id) references posts (world_id, id) deferrable
);

create table post_tags (
  world_id   uuid not null,
  post_id    uuid not null,
  tag        text not null,
  label      text not null,
  created_at timestamptz not null,
  primary key (post_id, tag),
  foreign key (world_id, post_id) references posts (world_id, id) deferrable
);
create index post_tags_by_tag on post_tags (world_id, tag, created_at desc);
create index post_tags_recent on post_tags (world_id, created_at desc);

create table post_likes (
  world_id     uuid not null,
  post_id      uuid not null,
  character_id uuid not null,
  created_at   timestamptz not null,
  primary key (post_id, character_id),
  foreign key (world_id, post_id) references posts (world_id, id) deferrable,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index post_likes_by_character on post_likes (character_id, created_at desc);

create table polls (
  world_id uuid not null,
  post_id  uuid primary key,
  options  jsonb not null check (jsonb_array_length(options) between 2 and 4),
  ends_at  timestamptz not null,
  foreign key (world_id, post_id) references posts (world_id, id) deferrable
);
create table poll_votes (
  world_id     uuid not null,
  post_id      uuid not null references polls deferrable,
  character_id uuid not null,
  choice       smallint not null check (choice between 0 and 3),
  created_at   timestamptz not null,
  -- صوت واحد لكل لاعب.
  primary key (post_id, character_id),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);

-- التوثيق قرار من مشرف المحتوى، وما له علاقة بأي اشتراك.
create table verifications (
  id           uuid primary key,
  world_id     uuid not null,
  reference    text not null unique,
  character_id uuid not null,
  company_id   uuid,
  note         text not null,
  status       text not null default 'open' check (status in ('open', 'accepted', 'rejected', 'revoked')),
  decision     text,
  created_at   timestamptz not null,
  decided_at   timestamptz,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create unique index verifications_one_open on verifications
  (character_id, coalesce(company_id, '00000000-0000-0000-0000-000000000000'::uuid)) where status = 'open';

/* ---------- الإعلان والرعاية ---------- */

-- الميزانية تنحجز كاملة في حساب الضمان، وينصرف منها بقدر الوصول الفعلي، والباقي يرجع لصاحبه.
create table campaigns (
  id            uuid primary key,
  world_id      uuid not null,
  reference     text not null unique,
  post_id       uuid not null,
  -- ad: صاحب المنشور يعلن عنه. sponsor: طرف يرعى منشور غيره بموافقته.
  label         text not null check (label in ('ad', 'sponsor')),
  payer_kind    text not null check (payer_kind in ('character', 'company')),
  payer_id      uuid not null,
  payer_name    text not null,
  started_by    uuid not null,
  currency      text not null references currencies,
  budget_minor  bigint not null check (budget_minor > 0),
  price_minor   bigint not null check (price_minor > 0),
  reach         integer not null default 0 check (reach >= 0),
  spent_minor   bigint not null default 0,
  settled_minor bigint not null default 0,
  refunded_minor bigint not null default 0,
  status        text not null check (status in ('asked', 'active', 'done', 'refused')),
  days          integer not null check (days between 1 and 30),
  starts_at     timestamptz,
  ends_at       timestamptz not null,
  closed_at     timestamptz,
  created_at    timestamptz not null,
  unique (world_id, id),
  check (spent_minor between 0 and budget_minor),
  check (settled_minor between 0 and spent_minor),
  check (spent_minor + refunded_minor <= budget_minor),
  foreign key (world_id, post_id) references posts (world_id, id) deferrable
);
create index campaigns_active on campaigns (world_id, ends_at) where status = 'active';
create index campaigns_unsettled on campaigns (world_id) where spent_minor > settled_minor;
create index campaigns_by_payer on campaigns (payer_id, created_at desc);
create unique index campaigns_one_open on campaigns (post_id) where status in ('asked', 'active');

create table campaign_views (
  world_id     uuid not null,
  campaign_id  uuid not null,
  character_id uuid not null,
  created_at   timestamptz not null,
  -- الشخص ينحسب مرة وحدة مهما شاف الإعلان.
  primary key (campaign_id, character_id),
  foreign key (world_id, campaign_id) references campaigns (world_id, id) deferrable
);

-- أرباح صناع المحتوى: من رسوم إعلانات مصروفة فعلاً، بعدد المتفاعلين المختلفين.
create table creator_runs (
  world_id     uuid not null,
  day_key      text not null,
  at           timestamptz not null,
  primary key (world_id, day_key)
);
create table creator_earnings (
  world_id     uuid not null,
  day_key      text not null,
  character_id uuid not null,
  source       text not null check (source in ('pool', 'sponsor')),
  currency     text not null references currencies,
  engaged      integer not null,
  share_ppm    integer not null check (share_ppm between 0 and 1000000),
  amount_minor bigint not null check (amount_minor > 0),
  created_at   timestamptz not null,
  primary key (world_id, day_key, character_id, source, currency),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);

/* ---------- الرسائل ---------- */

create table threads (
  id         uuid primary key,
  world_id   uuid not null,
  kind       text not null check (kind in ('direct', 'group')),
  name       text not null default '' check (char_length(name) <= 40),
  -- المحادثة بين اثنين وحدة، مهما بدأها أي واحد منهم.
  direct_key text,
  last_seq   integer not null default 0,
  last_at    timestamptz not null,
  created_at timestamptz not null,
  unique (world_id, id),
  unique (world_id, direct_key),
  check ((kind = 'direct') = (direct_key is not null))
);

create table thread_members (
  world_id     uuid not null,
  thread_id    uuid not null,
  character_id uuid not null,
  -- request: وصله طلب مراسلة أو دعوة مجموعة وما قبلها.
  state        text not null check (state in ('active', 'request', 'left')),
  role         text not null default 'member' check (role in ('owner', 'member')),
  -- يشوف الرسائل بعد هذا الرقم بس.
  from_seq     integer not null default 0,
  read_seq     integer not null default 0,
  muted        boolean not null default false,
  joined_at    timestamptz not null,
  primary key (thread_id, character_id),
  foreign key (world_id, thread_id) references threads (world_id, id) deferrable,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index thread_members_by_character on thread_members (character_id, state);

create table messages (
  id              uuid primary key,
  world_id        uuid not null,
  thread_id       uuid not null,
  seq             integer not null check (seq > 0),
  author_id       uuid not null,
  -- event: دخول وخروج وتغيير اسم، ينكتب من النظام.
  kind            text not null default 'text' check (kind in ('text', 'event')),
  body            text not null default '' check (char_length(body) <= 1000),
  media_id        uuid unique references media deferrable,
  attachment_kind text check (attachment_kind in ('listing', 'auction', 'job', 'property', 'company', 'stock', 'news')),
  attachment_id   uuid,
  status          text not null default 'live' check (status in ('live', 'deleted', 'removed')),
  removed_reason  text,
  created_at      timestamptz not null,
  unique (thread_id, seq),
  check ((attachment_kind is null) = (attachment_id is null)),
  foreign key (world_id, thread_id) references threads (world_id, id) deferrable,
  foreign key (world_id, author_id) references characters (world_id, id) deferrable
);

/* ---------- الأخبار ---------- */

-- خبر النظام مربوط بحدث حصل ووقته. رأي اللاعب والإعلان لهم جداولهم وما ينكتبون هنا.
create table news (
  id         uuid primary key,
  world_id   uuid not null references worlds,
  topic      text not null check (topic in ('company', 'bank', 'aviation', 'property', 'auction', 'event', 'club', 'city')),
  city_id    text references cities,
  title      text not null,
  body       text not null,
  link       jsonb,
  source_key text not null,
  happened_at timestamptz not null,
  created_at timestamptz not null,
  -- الحدث الواحد له خبر واحد.
  unique (world_id, source_key)
);
create index news_latest on news (world_id, happened_at desc, id desc);
