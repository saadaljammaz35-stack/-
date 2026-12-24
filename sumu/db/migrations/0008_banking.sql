-- المرحلة الرابعة (ب): البنوك الخاصة وبنوك اللاعبين، السجل الائتماني، التمويل، وضمان الودائع.

/* ---------- البنوك ---------- */
alter table banks add column owner_id          uuid;
-- مال البنك نفسه، ويبقى منفصلاً عن أرصدة المودعين التي تظل بأسماء أصحابها.
alter table banks add column ledger_account_id uuid references ledger_accounts;
alter table banks add column capital_minor     bigint not null default 0 check (capital_minor >= 0);
alter table banks add column colour            text not null default 'green';
alter table banks add column emblem            text not null default 'palm';
alter table banks add column slogan            text not null default '';
alter table banks add column reputation_ppm    integer not null default 600000 check (reputation_ppm between 0 and 1000000);
alter table banks add column tellers           integer not null default 10 check (tellers between 1 and 2000);
alter table banks add column trouble_since     timestamptz;
alter table banks add column settled_through   timestamptz;
alter table banks add column closed_at         timestamptz;
alter table banks add constraint banks_owner check ((kind = 'player') = (owner_id is not null));
create unique index banks_one_per_owner on banks (owner_id) where status <> 'closed';
create unique index banks_name on banks (world_id, name_ar) where status <> 'closed';

create table bank_branches (
  id         uuid primary key,
  world_id   uuid not null,
  bank_id    uuid not null,
  city_id    text not null references cities,
  cost_minor bigint not null check (cost_minor >= 0),
  opened_at  timestamptz not null,
  unique (bank_id, city_id),
  foreign key (world_id, bank_id) references banks (world_id, id) deferrable
);

create table bank_managers (
  world_id     uuid not null,
  bank_id      uuid not null,
  character_id uuid not null,
  created_at   timestamptz not null,
  primary key (bank_id, character_id),
  foreign key (world_id, bank_id) references banks (world_id, id) deferrable,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);

-- كل تغيير سعر إصدار جديد بوقت سريان. العقود الموقعة تحتفظ بشروطها.
create table bank_terms (
  id                  uuid primary key,
  world_id            uuid not null,
  bank_id             uuid not null,
  version             integer not null check (version > 0),
  transfer_flat_minor bigint not null check (transfer_flat_minor >= 0),
  transfer_bps        integer not null check (transfer_bps >= 0),
  card_fee_bps        integer not null check (card_fee_bps >= 0),
  deposit_extra_bps   integer not null check (deposit_extra_bps >= 0),
  loan_margin_ppm     integer not null check (loan_margin_ppm >= 0),
  changed_by          uuid,
  effective_from      timestamptz not null,
  created_at          timestamptz not null,
  unique (bank_id, version),
  foreign key (world_id, bank_id) references banks (world_id, id) deferrable
);

-- نتيجة كل يوم: عملاء السوق بنموذج محاكاة معلن، وعملاء اللاعبين من القيود الفعلية.
create table bank_days (
  world_id          uuid not null,
  bank_id           uuid not null,
  day_key           text not null,
  customers         integer not null,
  retail_deposits   bigint not null,
  retail_loans      bigint not null,
  loan_income       bigint not null,
  fee_income        bigint not null,
  deposit_cost      bigint not null,
  loan_losses       bigint not null,
  running_cost      bigint not null,
  player_income     bigint not null default 0,
  net_minor         bigint not null,
  transaction_id    uuid,
  created_at        timestamptz not null,
  primary key (bank_id, day_key),
  foreign key (world_id, bank_id) references banks (world_id, id) deferrable
);

create table bank_restrictions (
  id           uuid primary key,
  world_id     uuid not null,
  bank_id      uuid not null,
  activity     text not null check (activity in ('lending', 'accounts', 'deposits')),
  reason       text not null,
  measures     jsonb not null default '{}',
  by_rule      boolean not null default true,
  review_note  text,
  review_due   timestamptz,
  review_reply text,
  created_at   timestamptz not null,
  lifted_at    timestamptz,
  foreign key (world_id, bank_id) references banks (world_id, id) deferrable
);
create unique index bank_restrictions_active on bank_restrictions (bank_id, activity) where lifted_at is null;

/* ---------- ضمان الودائع والتصفية ---------- */
create table bank_liquidations (
  id             uuid primary key,
  world_id       uuid not null,
  bank_id        uuid not null unique,
  kind           text not null check (kind in ('insolvent', 'order', 'voluntary')),
  reason         text not null,
  -- أسعار الصرف مثبتة وقت القرار، فلا يتغير حق مودع بتغير السوق.
  rates          jsonb not null,
  deposits_minor bigint not null check (deposits_minor >= 0),
  insured_minor  bigint not null check (insured_minor >= 0),
  estate_minor   bigint not null check (estate_minor >= 0),
  -- خسائر فاقت مال البنك، وتنقص نصيب المطالبات والضامن بالتساوي.
  shortfall_minor bigint not null default 0 check (shortfall_minor >= 0),
  payout_ppm     integer not null check (payout_ppm between 0 and 1000000),
  status         text not null default 'paying' check (status in ('paying', 'closed')),
  decided_at     timestamptz not null,
  closed_at      timestamptz,
  foreign key (world_id, bank_id) references banks (world_id, id) deferrable
);
create index bank_liquidations_open on bank_liquidations (decided_at) where status = 'paying';

create table deposit_claims (
  id             uuid primary key,
  world_id       uuid not null,
  liquidation_id uuid not null references bank_liquidations deferrable,
  character_id   uuid not null,
  total_minor    bigint not null check (total_minor >= 0),
  insured_minor  bigint not null check (insured_minor >= 0),
  claim_minor    bigint not null check (claim_minor >= 0),
  paid_minor     bigint not null default 0 check (paid_minor between 0 and claim_minor),
  status         text not null default 'open' check (status in ('open', 'paid')),
  transaction_id uuid,
  paid_at        timestamptz,
  created_at     timestamptz not null,
  -- تعويض واحد لكل مودع في كل تصفية مهما تعددت حساباته.
  unique (liquidation_id, character_id),
  check (total_minor = insured_minor + claim_minor),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index deposit_claims_open on deposit_claims (liquidation_id, id) where status = 'open';
create index deposit_claims_by_character on deposit_claims (character_id, created_at desc);

/* ---------- السجل الائتماني ---------- */
create table credit_events (
  id            uuid primary key,
  world_id      uuid not null,
  party_kind    text not null check (party_kind in ('character', 'company')),
  party_id      uuid not null,
  kind          text not null,
  subject       text not null,
  points        integer not null,
  amount_minor  bigint,
  currency      text references currencies,
  source_kind   text,
  source_id     uuid,
  source_key    text not null,
  -- ملغى باعتراض مقبول. السجل نفسه ما يُحذف.
  voided_at     timestamptz,
  appeal_note   text,
  appeal_due    timestamptz,
  appeal_reply  text,
  appealed      boolean not null default false,
  created_at    timestamptz not null,
  unique (world_id, source_key)
);
create index credit_events_by_party on credit_events (party_kind, party_id, created_at desc);
create index credit_events_appeals on credit_events (appeal_due) where appeal_due is not null;

/* ---------- التمويل ---------- */
create table loan_quotes (
  id             uuid primary key,
  world_id       uuid not null,
  character_id   uuid not null,
  bank_id        uuid not null,
  borrower_kind  text not null check (borrower_kind in ('character', 'company')),
  borrower_id    uuid not null,
  product        text not null check (product in ('personal', 'property', 'vehicle', 'project')),
  currency       text not null references currencies,
  price_minor    bigint,
  down_minor     bigint not null default 0,
  principal_minor bigint not null check (principal_minor > 0),
  profit_minor   bigint not null check (profit_minor >= 0),
  days           integer not null check (days > 0),
  rate_ppm       integer not null,
  asset          jsonb,
  version        text not null,
  status         text not null default 'open' check (status in ('open', 'signed')),
  expires_at     timestamptz not null,
  created_at     timestamptz not null,
  foreign key (world_id, bank_id) references banks (world_id, id) deferrable,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index loan_quotes_old on loan_quotes (created_at);

create table loans (
  id                uuid primary key,
  world_id          uuid not null,
  reference         text not null unique,
  bank_id           uuid not null,
  borrower_kind     text not null check (borrower_kind in ('character', 'company')),
  borrower_id       uuid not null,
  signed_by         uuid not null,
  product           text not null check (product in ('personal', 'property', 'vehicle', 'project')),
  title             text not null,
  currency          text not null references currencies,
  principal_minor   bigint not null check (principal_minor > 0),
  profit_minor      bigint not null check (profit_minor >= 0),
  paid_principal    bigint not null default 0,
  paid_profit       bigint not null default 0,
  waived_minor      bigint not null default 0 check (waived_minor >= 0),
  down_minor        bigint not null default 0,
  rate_ppm          integer not null,
  days              integer not null check (days > 0),
  contract_version  text not null,
  collateral_kind   text check (collateral_kind in ('property', 'vehicle')),
  collateral_id     uuid,
  status            text not null default 'active'
    check (status in ('active', 'late', 'disputed', 'defaulted', 'closed', 'written_off')),
  dispute_note      text,
  dispute_due       timestamptz,
  dispute_reply     text,
  disputes          integer not null default 0 check (disputes between 0 and 1),
  reschedules       integer not null default 0 check (reschedules between 0 and 1),
  late_since        timestamptz,
  next_try_at       timestamptz,
  transaction_id    uuid,
  signed_at         timestamptz not null,
  closed_at         timestamptz,
  updated_at        timestamptz not null,
  check (paid_principal between 0 and principal_minor),
  check (paid_profit + waived_minor between 0 and profit_minor),
  foreign key (world_id, bank_id) references banks (world_id, id) deferrable
);
create index loans_by_borrower on loans (borrower_kind, borrower_id, signed_at desc);
create index loans_by_bank on loans (bank_id) where status not in ('closed', 'written_off');
create index loans_due on loans (next_try_at) where next_try_at is not null;
create unique index loans_one_per_collateral on loans (collateral_kind, collateral_id)
  where collateral_id is not null and status not in ('closed', 'written_off');

create table loan_instalments (
  world_id        uuid not null,
  loan_id         uuid not null references loans deferrable,
  no              integer not null check (no > 0),
  due_at          timestamptz not null,
  principal_minor bigint not null check (principal_minor >= 0),
  profit_minor    bigint not null check (profit_minor >= 0),
  paid_minor      bigint not null default 0,
  late_fee_minor  bigint not null default 0 check (late_fee_minor >= 0),
  late_fee_paid   bigint not null default 0,
  status          text not null default 'due' check (status in ('due', 'late', 'paid', 'waived')),
  paid_at         timestamptz,
  primary key (loan_id, no),
  check (paid_minor between 0 and principal_minor + profit_minor),
  check (late_fee_paid between 0 and late_fee_minor)
);
create index loan_instalments_due on loan_instalments (due_at) where status in ('due', 'late');

-- الأصل الممول مرهون: يُستعمل ويُؤجر، وما يُباع إلا بعد إقفال التمويل.
alter table properties add column pledged_to uuid references loans deferrable;
alter table vehicles   add column pledged_to uuid references loans deferrable;
