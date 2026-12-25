-- القسم 9: التحويل المؤجل والدوري، وطلب الدفع، وتحويلات خزينة الشركة بتفويض منفصل.

-- كل جدولة موعدها القادم معروف، وتتوقف لو ألغاها صاحبها أو كملت مراتها أو تعثرت ثلاث مرات ورا بعض.
create table transfer_schedules (
  id              uuid primary key,
  world_id        uuid not null,
  owner_id        uuid not null,
  from_account_id uuid not null,
  beneficiary_id  uuid not null,
  receiver_id     uuid not null,
  currency        text not null references currencies,
  amount_minor    bigint not null check (amount_minor > 0),
  -- أعلى رسوم وافق عليها صاحبها. لو زادت الرسوم ما تتنفذ إلا بموافقة جديدة.
  max_fee_minor   bigint not null check (max_fee_minor >= 0),
  every           text not null check (every in ('once', 'daily', 'weekly', 'monthly')),
  first_at        timestamptz not null,
  next_at         timestamptz,
  -- كم مرة باقية، وفراغها يعني إلى أن يلغيها.
  times_left      integer check (times_left >= 0),
  times_done      integer not null default 0,
  misses          integer not null default 0,
  status          text not null default 'active' check (status in ('active', 'done', 'cancelled', 'stopped')),
  created_at      timestamptz not null,
  updated_at      timestamptz not null,
  unique (world_id, id),
  foreign key (world_id, owner_id) references characters (world_id, id) deferrable,
  foreign key (world_id, receiver_id) references characters (world_id, id) deferrable,
  foreign key (world_id, from_account_id) references bank_accounts (world_id, id) deferrable,
  foreign key (world_id, beneficiary_id) references beneficiaries (world_id, id) deferrable,
  check ((status = 'active') = (next_at is not null))
);
create index transfer_schedules_due on transfer_schedules (next_at) where status = 'active';
create index transfer_schedules_by_owner on transfer_schedules (owner_id, created_at desc);

-- كل موعد له هوية وحدة: الجدولة ووقتها. فما يتنفذ الموعد مرتين مهما تكرر العامل.
create table transfer_schedule_runs (
  schedule_id    uuid not null,
  world_id       uuid not null,
  due_at         timestamptz not null,
  transfer_id    uuid,
  rejection_code text,
  created_at     timestamptz not null,
  primary key (schedule_id, due_at),
  foreign key (world_id, schedule_id) references transfer_schedules (world_id, id) deferrable,
  foreign key (world_id, transfer_id) references transfers (world_id, id) deferrable,
  check (transfer_id is not null or rejection_code is not null)
);

-- طلب الدفع: رمز يفتح مراجعة وما يخصم شي. له وقت ينتهي فيه وعدد مرات معلن.
create table payment_requests (
  id           uuid primary key,
  world_id     uuid not null,
  code         text not null unique check (code ~ '^[0-9A-HJKMNP-TV-Z]{8}$'),
  party_kind   text not null check (party_kind in ('character', 'company')),
  party_id     uuid not null,
  created_by   uuid not null,
  currency     text not null references currencies,
  amount_minor bigint not null check (amount_minor > 0),
  note         text check (char_length(note) <= 80),
  max_uses     integer not null check (max_uses between 1 and 100),
  uses         integer not null default 0,
  status       text not null default 'open' check (status in ('open', 'paid', 'cancelled')),
  expires_at   timestamptz not null,
  created_at   timestamptz not null,
  closed_at    timestamptz,
  unique (world_id, id),
  foreign key (world_id, created_by) references characters (world_id, id) deferrable,
  check (uses <= max_uses),
  check ((status = 'open') = (closed_at is null))
);
create index payment_requests_by_party on payment_requests (party_id, created_at desc);

-- كل لاعب يدفع الطلب مرة وحدة، حتى لو الطلب ينفع لأكثر من شخص.
create table payment_request_payments (
  request_id     uuid not null,
  world_id       uuid not null,
  payer_id       uuid not null,
  transaction_id uuid not null,
  created_at     timestamptz not null,
  primary key (request_id, payer_id),
  foreign key (world_id, request_id) references payment_requests (world_id, id) deferrable,
  foreign key (world_id, payer_id) references characters (world_id, id) deferrable,
  foreign key (world_id, transaction_id) references ledger_transactions (world_id, id) deferrable
);

alter table transfer_quotes add column request_id uuid;
alter table transfer_quotes
  add foreign key (world_id, request_id) references payment_requests (world_id, id) deferrable;

-- تحويلات خزينة الشركة. من نفذها مسجل، وحد كل مسؤول منفصل عن حد حسابه الشخصي.
create table company_payments (
  id             uuid primary key,
  world_id       uuid not null,
  company_id     uuid not null,
  direction      text not null check (direction in ('in', 'out')),
  other_kind     text not null check (other_kind in ('character', 'company')),
  other_id       uuid not null,
  other_name     text not null,
  actor_id       uuid not null,
  currency       text not null references currencies,
  amount_minor   bigint not null check (amount_minor > 0),
  fee_minor      bigint not null default 0 check (fee_minor >= 0),
  note           text check (char_length(note) <= 80),
  reference      text not null,
  transaction_id uuid not null,
  request_id     uuid,
  created_at     timestamptz not null,
  unique (world_id, id),
  unique (company_id, transaction_id, direction),
  foreign key (world_id, company_id) references companies (world_id, id) deferrable,
  foreign key (world_id, actor_id) references characters (world_id, id) deferrable,
  foreign key (world_id, transaction_id) references ledger_transactions (world_id, id) deferrable,
  foreign key (world_id, request_id) references payment_requests (world_id, id) deferrable
);
create index company_payments_latest on company_payments (company_id, id desc);
create index company_payments_by_actor on company_payments (company_id, actor_id, created_at) where direction = 'out';

-- تفويض المسؤول: أعلى مجموع يحوله من خزينة الشركة باليوم. الفراغ يعني الحد الافتراضي للدور.
alter table company_roles add column daily_limit_minor bigint check (daily_limit_minor >= 0);
