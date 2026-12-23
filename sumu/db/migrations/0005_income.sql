-- المرحلة الثانية: العمل الحر والوظائف والدراسة والراتب والبطاقات والادخار والعضوية.

-- حسابات مملوكة لجهة واحدة، وحسابات نظام واحد منها لكل عملة وعالم.
alter table ledger_accounts drop constraint ledger_accounts_kind_check;
alter table ledger_accounts add constraint ledger_accounts_kind_check check (kind in (
  'customer', 'company', 'bank', 'club', 'fund',
  'issuance', 'treasury', 'training_budget', 'fees', 'market',
  'deposits', 'lending', 'clearing', 'prizes', 'insurance', 'escrow'));
drop index ledger_accounts_system;
create unique index ledger_accounts_system on ledger_accounts (world_id, currency, kind)
  where kind not in ('customer', 'company', 'bank', 'club', 'fund');
-- السالب مسموح لثلاثة فقط: الإصدار، وذمم القروض (أصل للبنك)، وتسوية العملات.
alter table ledger_accounts drop constraint ledger_accounts_available;
alter table ledger_accounts add constraint ledger_accounts_available
  check (kind in ('issuance', 'lending', 'clearing') or balance_minor - held_minor >= 0);

create or replace view money_supply as
select w.kind as world_kind, a.currency,
       (-coalesce(sum(a.balance_minor) filter (where a.kind = 'issuance'), 0))::bigint as issued_minor,
       coalesce(sum(a.balance_minor) filter (where a.kind in ('customer', 'company', 'bank', 'club')), 0)::bigint as players_minor,
       coalesce(sum(a.balance_minor) filter (where a.kind not in ('customer', 'company', 'bank', 'club', 'issuance')), 0)::bigint as system_minor,
       coalesce(sum(a.balance_minor), 0)::bigint as imbalance_minor
  from ledger_accounts a join worlds w on w.id = a.world_id
 group by w.kind, a.currency;

/* ---------- العضوية ---------- */
create table memberships (
  id           uuid primary key,
  world_id     uuid not null,
  character_id uuid not null,
  tier         text not null check (tier in ('silver', 'gold', 'diamond')),
  source       text not null check (source in ('trial', 'simulated', 'grant')),
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  -- الإلغاء يوقف التجديد فقط، والميزة تبقى إلى نهاية المدة.
  cancelled_at timestamptz,
  created_at   timestamptz not null,
  check (ends_at > starts_at),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index memberships_by_character on memberships (character_id, ends_at desc);
create unique index memberships_one_trial on memberships (character_id) where source = 'trial';

/* ---------- العمل الحر ---------- */
create table freelance_profiles (
  character_id     uuid primary key,
  world_id         uuid not null,
  speed            integer not null default 0 check (speed between 0 and 50),
  storage          integer not null default 0 check (storage between 0 and 50),
  skill            integer not null default 0 check (skill between 0 and 100),
  equipment        integer not null default 0 check (equipment between 0 and 75),
  hq_score_ppm     bigint check (hq_score_ppm between 0 and 1000000),
  hq_label         text,
  settled_at       timestamptz not null,
  cycle_ms         bigint not null check (cycle_ms > 0),
  cycle_pay_minor  bigint not null check (cycle_pay_minor > 0),
  progress_ms      bigint not null default 0 check (progress_ms >= 0),
  stored_ms        bigint not null default 0 check (stored_ms >= 0),
  ready_minor      bigint not null default 0 check (ready_minor >= 0),
  ready_cycles     integer not null default 0 check (ready_cycles >= 0),
  auto_collect     boolean not null default false,
  collected_minor  bigint not null default 0,
  collected_cycles bigint not null default 0,
  spent_minor      bigint not null default 0,
  version          bigint not null default 0,
  -- لحظة امتلاء السعة إن استمر الإنتاج، ومنها يُرسل تنبيه واحد لكل امتلاء.
  full_at          timestamptz,
  full_notified    boolean not null default false,
  started_at       timestamptz not null,
  updated_at       timestamptz not null,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index freelance_auto on freelance_profiles (settled_at) where auto_collect;
create index freelance_full on freelance_profiles (full_at) where not full_notified;

-- كل مستوى يُشترى مرة واحدة.
create table freelance_upgrades (
  id             uuid primary key,
  world_id       uuid not null,
  character_id   uuid not null,
  kind           text not null check (kind in ('speed', 'storage', 'skill', 'equipment')),
  level          integer not null check (level > 0),
  price_minor    bigint not null check (price_minor > 0),
  transaction_id uuid not null,
  created_at     timestamptz not null,
  unique (character_id, kind, level),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);

/* ---------- الدراسة والخبرة ---------- */
create table experience (
  world_id     uuid not null,
  character_id uuid not null,
  field        text not null,
  points       integer not null default 0 check (points >= 0),
  primary key (character_id, field),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);

create table enrolments (
  id           uuid primary key,
  world_id     uuid not null,
  character_id uuid not null,
  course_id    text not null,
  price_minor  bigint not null check (price_minor >= 0),
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  completed_at timestamptz,
  created_at   timestamptz not null,
  unique (character_id, course_id),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index enrolments_due on enrolments (ends_at) where completed_at is null;
create unique index enrolments_one_open on enrolments (character_id) where completed_at is null;

/* ---------- الوظائف ---------- */
create table job_openings (
  id                  uuid primary key,
  world_id            uuid not null,
  -- مرجع القالب لجهات النظام، ومعرّف الشركة لفرص اللاعبين.
  code                text not null,
  company_id          uuid,
  employer_name       text not null,
  title               text not null,
  city_id             text not null references cities,
  field               text not null,
  kind                text not null check (kind in ('full', 'part', 'flexible', 'remote')),
  shift_start         smallint not null check (shift_start between 0 and 23),
  shift_end           smallint not null check (shift_end between 1 and 24),
  daily_wage_minor    bigint not null check (daily_wage_minor > 0),
  allowance_minor     bigint not null default 0 check (allowance_minor >= 0),
  currency            text not null references currencies,
  required_experience integer not null default 0 check (required_experience >= 0),
  required_course     text,
  seats               integer not null check (seats > 0),
  filled              integer not null default 0,
  status              text not null default 'open' check (status in ('open', 'closed')),
  sort                integer not null default 0,
  created_at          timestamptz not null,
  updated_at          timestamptz not null,
  unique (world_id, id),
  unique (world_id, code),
  check (filled between 0 and seats),
  check (shift_end > shift_start)
);

create table job_applications (
  id                uuid primary key,
  world_id          uuid not null,
  character_id      uuid not null,
  opening_id        uuid not null,
  status            text not null check (status in ('review', 'interview', 'offer', 'accepted', 'rejected', 'declined', 'expired')),
  review_until      timestamptz not null,
  question          jsonb not null,
  answer            smallint not null,
  offer_wage_minor  bigint,
  offer_expires_at  timestamptz,
  negotiated        boolean not null default false,
  reason            text,
  contract_id       uuid,
  created_at        timestamptz not null,
  updated_at        timestamptz not null,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable,
  foreign key (world_id, opening_id) references job_openings (world_id, id) deferrable
);
create unique index job_applications_open on job_applications (character_id, opening_id)
  where status in ('review', 'interview', 'offer');
create index job_applications_by_character on job_applications (character_id, created_at desc);

alter table employment_contracts
  add column opening_id      uuid,
  add column company_id      uuid,
  add column field           text not null default 'retail',
  add column kind            text not null default 'full' check (kind in ('full', 'part', 'flexible', 'remote')),
  add column shift_start     smallint not null default 8,
  add column shift_end       smallint not null default 16,
  add column allowance_minor bigint not null default 0 check (allowance_minor >= 0),
  -- لاعب واحد له عقدان نشطان بالكثير، وتعارض الورديات يُفحص عند القبول.
  add column slot            text not null default 'main' check (slot in ('main', 'side')),
  add column paid_through    timestamptz not null default now(),
  add column paid_days       integer not null default 0,
  add column ended_reason    text;
drop index employment_contracts_active;
create unique index employment_contracts_active on employment_contracts (character_id, slot) where status = 'active';
create index employment_contracts_due on employment_contracts (paid_through) where status = 'active';
create index employment_contracts_company on employment_contracts (company_id) where company_id is not null;

create table payroll_entries (
  id               uuid primary key,
  world_id         uuid not null,
  contract_id      uuid not null,
  character_id     uuid not null,
  company_id       uuid,
  period_key       text not null,
  starts_at        timestamptz not null,
  ends_at          timestamptz not null,
  base_minor       bigint not null check (base_minor >= 0),
  allowance_minor  bigint not null check (allowance_minor >= 0),
  bonus_minor      bigint not null default 0 check (bonus_minor >= 0),
  due_minor        bigint not null check (due_minor >= 0),
  paid_minor       bigint not null check (paid_minor >= 0),
  -- ما سددته الخزانة عن صاحب العمل المتعثر.
  covered_minor    bigint not null default 0 check (covered_minor >= 0),
  productivity_ppm integer not null,
  tasks_done       integer not null default 0,
  status           text not null check (status in ('paid', 'partial', 'covered')),
  transaction_id   uuid,
  created_at       timestamptz not null,
  -- راتب واحد لكل عقد وفترة مهما تعدد العمّال وأُعيد التشغيل.
  unique (contract_id, period_key),
  check (paid_minor + covered_minor <= due_minor),
  foreign key (world_id, contract_id) references employment_contracts (world_id, id) deferrable
);
create index payroll_entries_by_character on payroll_entries (character_id, ends_at desc);

create table work_tasks (
  id           uuid primary key,
  world_id     uuid not null,
  contract_id  uuid not null,
  character_id uuid not null,
  period_key   text not null,
  question     jsonb not null,
  answer       smallint not null,
  status       text not null default 'open' check (status in ('open', 'correct', 'wrong')),
  created_at   timestamptz not null,
  answered_at  timestamptz,
  foreign key (world_id, contract_id) references employment_contracts (world_id, id) deferrable
);
create index work_tasks_by_period on work_tasks (contract_id, period_key);
create unique index work_tasks_one_open on work_tasks (contract_id) where status = 'open';

/* ---------- البطاقات ---------- */
alter table cards
  add column daily_limit_minor bigint not null default 10000000 check (daily_limit_minor >= 0),
  add column cancelled_at timestamptz;

create table card_days (
  world_id    uuid not null,
  card_id     uuid not null,
  day_key     text not null,
  spent_minor bigint not null default 0 check (spent_minor >= 0),
  primary key (card_id, day_key),
  foreign key (world_id, card_id) references cards (world_id, id) deferrable
);

create table card_charges (
  id             uuid primary key,
  world_id       uuid not null,
  card_id        uuid not null,
  character_id   uuid not null,
  transaction_id uuid not null unique,
  day_key        text not null,
  subject        text not null,
  amount_minor   bigint not null check (amount_minor > 0),
  cashback_minor bigint not null default 0 check (cashback_minor >= 0),
  refunded_at    timestamptz,
  created_at     timestamptz not null,
  foreign key (world_id, card_id) references cards (world_id, id) deferrable
);
create index card_charges_by_card on card_charges (card_id, created_at desc);

/* ---------- الادخار والودائع ---------- */
create table savings_goals (
  id              uuid primary key,
  world_id        uuid not null,
  character_id    uuid not null,
  bank_account_id uuid not null,
  name            text not null,
  target_minor    bigint not null check (target_minor > 0),
  auto_minor      bigint check (auto_minor > 0),
  auto_every      text check (auto_every in ('daily', 'weekly', 'monthly')),
  next_auto_at    timestamptz,
  reached_at      timestamptz,
  status          text not null default 'active' check (status in ('active', 'closed')),
  created_at      timestamptz not null,
  updated_at      timestamptz not null,
  check ((auto_minor is null) = (auto_every is null) and (auto_minor is null) = (next_auto_at is null)),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable,
  foreign key (world_id, bank_account_id) references bank_accounts (world_id, id) deferrable
);
create index savings_goals_by_character on savings_goals (character_id) where status = 'active';
create index savings_goals_due on savings_goals (next_auto_at) where status = 'active' and next_auto_at is not null;

create table term_deposits (
  id                   uuid primary key,
  world_id             uuid not null,
  character_id         uuid not null,
  bank_id              uuid not null,
  product              text not null,
  name                 text not null,
  principal_minor      bigint not null check (principal_minor > 0),
  profit_minor         bigint not null check (profit_minor >= 0),
  starts_at            timestamptz not null,
  matures_at           timestamptz not null,
  status               text not null default 'active' check (status in ('active', 'matured', 'broken', 'insured')),
  open_transaction_id  uuid not null,
  close_transaction_id uuid,
  closed_at            timestamptz,
  created_at           timestamptz not null,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index term_deposits_by_character on term_deposits (character_id, created_at desc);
create index term_deposits_due on term_deposits (matures_at) where status = 'active';
