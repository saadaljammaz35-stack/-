/* الفعاليات والصدارة (الأقسام 25 و26): نفس العروض لكل اللاعبين، ونتيجة نهائية مرة وحدة، وجوائز محجوزة من صندوقها. */

-- لا يدخل الصدارة ولا ياخذ جائزة: حسابات الاختبار والإدارة.
alter table characters add column unranked boolean not null default false;
-- مركزه بين أول ثلاثة عالمياً، وتوثيقه داخل اللعبة، وإطار صورته. كلها شكلية.
alter table characters add column honour smallint check (honour between 1 and 3);
alter table characters add column verified boolean not null default false;
alter table characters add column frame text;
-- مبيعات زباين المدينة وحدهم. بيع اللاعبين لبعض ما يدخل ترتيب التجارة.
alter table branch_sales add column crowd_minor bigint not null default 0;

-- صندوق كل دورة. الباقي من المراكز الفاضية يبقى فيه وينقص تمويل الفعالية التالية.
create table contest_funds (
  world_id          uuid not null references worlds,
  cycle             text not null check (cycle in ('daily', 'weekly', 'monthly', 'yearly')),
  ledger_account_id uuid not null references ledger_accounts,
  primary key (world_id, cycle)
);

create table contests (
  id           uuid primary key,
  world_id     uuid not null references worlds,
  cycle        text not null check (cycle in ('practice', 'daily', 'weekly', 'monthly', 'yearly')),
  -- التدريب لصاحبه وحده وبدون جوائز.
  owner_id     uuid,
  name         text not null,
  -- لا يخرج للاعبين أبداً. العروض تُحسب منه وقت فتح جولتها.
  seed         text not null,
  -- نسخة ثابتة من الخطة والجوائز وقت الإعلان، فتغيير الإعدادات لا يمس فعالية معلنة.
  plan         jsonb not null,
  pool_minor   bigint not null default 0 check (pool_minor >= 0),
  slots        integer not null default 0 check (slots >= 0),
  first_minor  bigint not null default 0 check (first_minor between 0 and pool_minor),
  opens_at     timestamptz not null,
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  status       text not null check (status in ('open', 'paying', 'final', 'cancelled')),
  entries      integer not null default 0,
  revision     integer not null default 0,
  ranked_at    timestamptz,
  closed_at    timestamptz,
  created_at   timestamptz not null,
  unique (world_id, id),
  check (starts_at < ends_at and opens_at <= starts_at),
  check ((cycle = 'practice') = (owner_id is not null)),
  foreign key (world_id, owner_id) references characters (world_id, id) deferrable
);
create unique index contests_once on contests (world_id, cycle, starts_at) where cycle <> 'practice';
create index contests_active on contests (ends_at) where status in ('open', 'paying') and cycle <> 'practice';
create index contests_by_owner on contests (owner_id, created_at desc) where owner_id is not null;

create table contest_entries (
  contest_id    uuid not null,
  character_id  uuid not null,
  world_id      uuid not null,
  registered_at timestamptz not null,
  -- استبعاد بقرار مسبب ومسجل.
  excluded      text,
  reminded      boolean not null default false,
  primary key (contest_id, character_id),
  foreign key (world_id, contest_id) references contests (world_id, id) deferrable,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index contest_entries_by_character on contest_entries (character_id, registered_at desc);

-- جواب واحد لكل جولة. القرارات المسجلة هي مصدر النتيجة الوحيد.
create table contest_answers (
  contest_id   uuid not null,
  character_id uuid not null,
  world_id     uuid not null,
  round        integer not null check (round >= 0),
  offer_id     text not null,
  took_ms      integer not null check (took_ms >= 0),
  answered_at  timestamptz not null,
  primary key (contest_id, character_id, round),
  foreign key (contest_id, character_id) references contest_entries (contest_id, character_id) deferrable,
  foreign key (world_id, contest_id) references contests (world_id, id) deferrable
);

create table contest_results (
  contest_id    uuid not null,
  character_id  uuid not null,
  world_id      uuid not null,
  -- null = شارك وما أجاب على شي، أو مستبعد.
  place         integer check (place > 0),
  net_minor     bigint not null,
  took_ms       bigint not null,
  right_answers integer not null,
  prize_minor   bigint not null default 0 check (prize_minor >= 0),
  paid_minor    bigint not null default 0 check (paid_minor >= 0),
  revision      integer not null default 1,
  paid_at       timestamptz,
  primary key (contest_id, character_id),
  -- المركز لواحد بس، وتبديل المراكز بالتصحيح يتم في معاملة وحدة.
  constraint contest_results_place unique (contest_id, place) deferrable initially deferred,
  foreign key (contest_id, character_id) references contest_entries (contest_id, character_id) deferrable,
  foreign key (world_id, contest_id) references contests (world_id, id) deferrable
);
create index contest_results_due on contest_results (contest_id, place) where paid_minor < prize_minor and paid_at is null;
create index contest_results_by_character on contest_results (character_id);

-- آخر سد قبل الصرف: ما يزيد المدفوع عن حصة المركز مهما تكرر النشر.
create function check_prize_payment() returns trigger language plpgsql as $$
begin
  if new.paid_minor > old.paid_minor and new.paid_minor > new.prize_minor then
    raise exception 'prize payment above the place share' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger contest_results_payment before update of paid_minor on contest_results
  for each row execute function check_prize_payment();

-- فرق موثق بعد قرار تصحيح. النتيجة السابقة تبقى هنا.
create table contest_corrections (
  contest_id   uuid not null,
  character_id uuid not null,
  revision     integer not null,
  world_id     uuid not null,
  from_place   integer,
  to_place     integer,
  delta_minor  bigint not null,
  -- كم رجع فعلاً من جائزة انسحبت.
  recovered_minor bigint not null default 0 check (recovered_minor >= 0),
  reason       text not null,
  admin_id     uuid,
  created_at   timestamptz not null,
  primary key (contest_id, character_id, revision),
  foreign key (world_id, contest_id) references contests (world_id, id) deferrable
);

create table contest_appeals (
  id           uuid primary key,
  world_id     uuid not null,
  contest_id   uuid not null,
  character_id uuid not null,
  note         text not null,
  status       text not null default 'open' check (status in ('open', 'accepted', 'rejected')),
  decision     text,
  created_at   timestamptz not null,
  decided_at   timestamptz,
  unique (contest_id, character_id),
  foreign key (world_id, contest_id) references contests (world_id, id) deferrable,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index contest_appeals_open on contest_appeals (created_at) where status = 'open';

-- مجموع الجوائز ما يتجاوز سقف الفعالية مهما صار في الكود.
create function check_contest_ceiling() returns trigger language plpgsql as $$
declare broken uuid;
begin
  select r.contest_id into broken
    from (select contest_id, sum(prize_minor) as total from contest_results
           where contest_id in (select distinct contest_id from changed) group by contest_id) r
    join contests c on c.id = r.contest_id
   where r.total > c.pool_minor
   limit 1;
  if broken is not null then
    raise exception 'contest % pays more than its pool', broken using errcode = 'check_violation';
  end if;
  return null;
end $$;
create trigger contest_results_ceiling_insert after insert on contest_results
  referencing new table as changed for each statement execute function check_contest_ceiling();
create trigger contest_results_ceiling_update after update on contest_results
  referencing new table as changed for each statement execute function check_contest_ceiling();

/* ---------- الصدارة ---------- */
create table leader_runs (
  id       uuid primary key,
  world_id uuid not null references worlds,
  -- لحظة اللقطة: كل القيم وأسعار الصرف منها.
  at       timestamptz not null,
  players  integer not null,
  took_ms  integer not null
);
create index leader_runs_latest on leader_runs (world_id, at desc);

create table leader_rows (
  world_id     uuid not null,
  category     text not null check (category in ('wealth', 'trade', 'companies', 'property', 'clubs', 'events')),
  -- global أو رمز المدينة.
  scope        text not null,
  character_id uuid not null,
  place        integer not null check (place > 0),
  value        bigint not null,
  -- مركزه أول لقطة في اليوم، لسهم الصعود والنزول.
  day_key      text not null,
  day_place    integer not null,
  primary key (world_id, category, scope, character_id),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index leader_rows_by_place on leader_rows (world_id, category, scope, place);

-- الثلاثة الأوائل عالمياً في الثروة: مزايا شكلية تتبع الترتيب.
create table leader_honours (
  world_id     uuid not null,
  place        integer not null check (place between 1 and 3),
  character_id uuid not null,
  since        timestamptz not null,
  primary key (world_id, place),
  unique (world_id, character_id) deferrable initially deferred,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);

create table leader_appeals (
  id           uuid primary key,
  world_id     uuid not null,
  reference    text not null unique,
  character_id uuid not null,
  category     text not null,
  note         text not null,
  -- قيم اللاعب نفسه وقت الاعتراض.
  facts        jsonb not null,
  status       text not null default 'open' check (status in ('open', 'accepted', 'rejected')),
  decision     text,
  created_at   timestamptz not null,
  decided_at   timestamptz,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index leader_appeals_open on leader_appeals (created_at) where status = 'open';
create unique index leader_appeals_one_open on leader_appeals (character_id, category) where status = 'open';
