-- سُمُوّ 0003: المستفيدون والتحويلات والمهام والتنبيهات والعقد الوظيفي المختصر.

create table beneficiaries (
  id               uuid primary key,
  world_id         uuid not null,
  owner_id         uuid not null,
  target_id        uuid not null,
  nickname         text check (char_length(nickname) between 1 and 40),
  sort             integer not null default 0,
  created_at       timestamptz not null,
  last_used_at     timestamptz,
  -- الحذف يزيل الرابط فقط. السجل والإيصالات لا تعتمد على هذا الجدول.
  removed_at       timestamptz,
  unique (world_id, id),
  foreign key (world_id, owner_id) references characters (world_id, id) deferrable,
  foreign key (world_id, target_id) references characters (world_id, id) deferrable,
  check (owner_id <> target_id)
);
create unique index beneficiaries_active on beneficiaries (owner_id, target_id) where removed_at is null;

create table transfer_quotes (
  id                  uuid primary key,
  world_id            uuid not null,
  sender_id           uuid not null,
  receiver_id         uuid not null,
  from_account_id     uuid not null,
  to_account_id       uuid not null,
  beneficiary_id      uuid,
  currency            text not null references currencies,
  amount_minor        bigint not null check (amount_minor > 0),
  fee_minor           bigint not null check (fee_minor >= 0),
  fee_version         integer not null,
  balance_before_minor bigint not null,
  status              text not null default 'open' check (status in ('open', 'used')),
  expires_at          timestamptz not null,
  created_at          timestamptz not null,
  unique (world_id, id),
  foreign key (world_id, sender_id) references characters (world_id, id) deferrable,
  foreign key (world_id, receiver_id) references characters (world_id, id) deferrable,
  foreign key (world_id, from_account_id) references bank_accounts (world_id, id) deferrable,
  foreign key (world_id, to_account_id) references bank_accounts (world_id, id) deferrable,
  foreign key (world_id, beneficiary_id) references beneficiaries (world_id, id) deferrable,
  check (from_account_id <> to_account_id)
);
create index transfer_quotes_expired on transfer_quotes (expires_at) where status = 'open';

create table transfers (
  id              uuid primary key,
  world_id        uuid not null,
  request_key     uuid not null,
  quote_id        uuid not null,
  sender_id       uuid not null,
  receiver_id     uuid not null,
  from_account_id uuid not null,
  to_account_id   uuid not null,
  currency        text not null references currencies,
  amount_minor    bigint not null check (amount_minor > 0),
  fee_minor       bigint not null check (fee_minor >= 0),
  status          text not null check (status in ('posted', 'rejected')),
  reference       text not null,
  transaction_id  uuid unique,
  rejection_code  text,
  created_at      timestamptz not null,
  posted_at       timestamptz,
  unique (world_id, id),
  unique (world_id, reference),
  unique (sender_id, request_key),
  foreign key (world_id, quote_id) references transfer_quotes (world_id, id) deferrable,
  foreign key (world_id, sender_id) references characters (world_id, id) deferrable,
  foreign key (world_id, receiver_id) references characters (world_id, id) deferrable,
  foreign key (world_id, from_account_id) references bank_accounts (world_id, id) deferrable,
  foreign key (world_id, to_account_id) references bank_accounts (world_id, id) deferrable,
  foreign key (world_id, transaction_id) references ledger_transactions (world_id, id) deferrable,
  -- المعتمد له قيد، والمرفوض له سبب وليس له قيد مالي.
  check (status <> 'posted' or (transaction_id is not null and posted_at is not null and rejection_code is null)),
  check (status <> 'rejected' or (transaction_id is null and posted_at is null and rejection_code is not null))
);
create unique index transfers_one_per_quote on transfers (quote_id) where status = 'posted';
create index transfers_by_sender on transfers (sender_id, created_at desc, id desc);
create index transfers_by_receiver on transfers (receiver_id, created_at desc, id desc) where status = 'posted';

create table task_definitions (
  id          text not null,
  version     integer not null,
  title_ar    text not null,
  summary_ar  text not null,
  kind        text not null check (kind in ('match_shipment')),
  reward_key  text not null,
  repeat_rule text not null check (repeat_rule in ('once')),
  payload     jsonb not null,
  active      boolean not null default true,
  created_at  timestamptz not null,
  primary key (id, version)
);

create table task_assignments (
  id                    uuid primary key,
  world_id              uuid not null,
  character_id          uuid not null,
  task_id               text not null,
  task_version          integer not null,
  -- «once» للمهمة التي تُصرف مرة واحدة في العمر. مهام يومية لاحقة تستعمل تاريخ اليوم.
  period_key            text not null,
  scenario              text not null,
  reward_minor          bigint not null check (reward_minor > 0),
  currency              text not null references currencies,
  status                text not null default 'available' check (status in ('available', 'accepted', 'completed')),
  attempts              integer not null default 0,
  accepted_at           timestamptz,
  completed_at          timestamptz,
  reward_transaction_id uuid unique,
  created_at            timestamptz not null,
  unique (world_id, id),
  unique (character_id, task_id, period_key),
  foreign key (task_id, task_version) references task_definitions,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable,
  foreign key (world_id, reward_transaction_id) references ledger_transactions (world_id, id) deferrable,
  check ((status = 'completed') = (reward_transaction_id is not null))
);

create table task_submissions (
  id            uuid primary key,
  world_id      uuid not null,
  assignment_id uuid not null,
  option_id     text not null,
  correct       boolean not null,
  created_at    timestamptz not null,
  foreign key (world_id, assignment_id) references task_assignments (world_id, id) deferrable
);
create index task_submissions_by_assignment on task_submissions (assignment_id);

-- الحد الأدنى من العقد الوظيفي ليظهر الراتب القادم. تتوسع أعمدته في المرحلة الثانية.
create table employment_contracts (
  id               uuid primary key,
  world_id         uuid not null,
  character_id     uuid not null,
  employer_name    text not null,
  job_title        text not null,
  daily_wage_minor bigint not null check (daily_wage_minor > 0),
  currency         text not null references currencies,
  status           text not null default 'active' check (status in ('active', 'ended')),
  starts_at        timestamptz not null,
  ends_at          timestamptz,
  created_at       timestamptz not null,
  unique (world_id, id),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create unique index employment_contracts_active on employment_contracts (character_id) where status = 'active';

create table notifications (
  id           uuid primary key,
  world_id     uuid not null,
  character_id uuid not null,
  -- مرجع الحدث يمنع تكرار التنبيه نفسه.
  event_key    text not null,
  kind         text not null,
  subject      text,
  amount_minor bigint,
  currency     text references currencies,
  link         jsonb,
  read_at      timestamptz,
  created_at   timestamptz not null,
  unique (character_id, event_key),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable,
  check ((amount_minor is null) = (currency is null))
);
create index notifications_inbox on notifications (character_id, created_at desc, id desc);
create index notifications_unread on notifications (character_id) where read_at is null;

-- أحداث المزامنة: إشارات بلا مبالغ، بترتيب تسلسلي لكل لاعب.
create table player_events (
  world_id     uuid not null,
  character_id uuid not null,
  seq          bigint not null,
  type         text not null,
  created_at   timestamptz not null,
  primary key (character_id, seq),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index player_events_by_age on player_events (created_at);
