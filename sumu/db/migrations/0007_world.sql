-- المرحلة الرابعة (أ): الصرف والوثائق والخدمات الحكومية والمخالفات والسفر وخدمات المدينة.

create index shipments_by_seller on shipments (seller_company, created_at desc) where seller_company is not null;
-- الحساب الذي انخصم منه الشراء فعلاً، وإليه يرجع المبلغ عند الاسترجاع.
alter table card_charges add column bank_account_id uuid;

/* ---------- الصرف ---------- */
create table fx_quotes (
  id              uuid primary key,
  world_id        uuid not null,
  character_id    uuid not null,
  from_account_id uuid not null,
  to_account_id   uuid not null,
  from_currency   text not null references currencies,
  to_currency     text not null references currencies,
  from_minor      bigint not null check (from_minor > 0),
  to_minor        bigint not null check (to_minor > 0),
  from_rate_ppm   bigint not null,
  to_rate_ppm     bigint not null,
  spread_bps      integer not null,
  status          text not null default 'open' check (status in ('open', 'used')),
  transaction_id  uuid,
  expires_at      timestamptz not null,
  created_at      timestamptz not null,
  check (from_currency <> to_currency),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index fx_quotes_by_character on fx_quotes (character_id, created_at desc);

/* ---------- الوثائق والطلبات ---------- */
create table official_documents (
  id           uuid primary key,
  world_id     uuid not null,
  character_id uuid not null,
  kind         text not null check (kind in ('passport', 'visa', 'residency', 'driving', 'flying')),
  country      text not null references countries,
  number       text not null,
  status       text not null default 'valid' check (status in ('valid', 'replaced', 'cancelled')),
  issued_at    timestamptz not null,
  expires_at   timestamptz not null,
  created_at   timestamptz not null,
  unique (world_id, number),
  check (expires_at > issued_at),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create unique index official_documents_one_valid on official_documents (character_id, kind, country)
  where status = 'valid';

create table service_requests (
  id             uuid primary key,
  world_id       uuid not null,
  reference      text not null unique,
  character_id   uuid not null,
  service        text not null,
  status         text not null check (status in ('draft', 'review', 'accepted', 'rejected', 'cancelled')),
  fee_minor      bigint not null default 0 check (fee_minor >= 0),
  -- الشروط كما كانت وقت القرار، ليظهر للاعب سبب كل نتيجة.
  checks         jsonb not null default '[]',
  reason         text,
  appeals        integer not null default 0 check (appeals between 0 and 1),
  appeal_note    text,
  document_id    uuid,
  transaction_id uuid,
  submitted_at   timestamptz,
  due_at         timestamptz,
  decided_at     timestamptz,
  created_at     timestamptz not null,
  updated_at     timestamptz not null,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index service_requests_due on service_requests (due_at) where status = 'review';
create index service_requests_by_character on service_requests (character_id, created_at desc);
create unique index service_requests_one_open on service_requests (character_id, service)
  where status in ('draft', 'review');

create table fines (
  id             uuid primary key,
  world_id       uuid not null,
  reference      text not null unique,
  character_id   uuid not null,
  kind           text not null,
  subject        text not null,
  -- الأصل الذي وقعت عليه المخالفة وقتها. تبقى على صاحبها وقتها ولو انتقلت الملكية.
  source_key     text not null,
  amount_minor   bigint not null check (amount_minor > 0),
  status         text not null default 'open' check (status in ('open', 'paid', 'disputed', 'cancelled')),
  -- سجل الجهاز وقت الرصد، وعليه يُبنى قرار الاعتراض.
  evidence       jsonb not null default '{}',
  dispute_note   text,
  dispute_due_at timestamptz,
  decision       text,
  transaction_id uuid,
  due_at         timestamptz not null,
  created_at     timestamptz not null,
  closed_at      timestamptz,
  unique (world_id, id),
  unique (world_id, source_key),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index fines_open on fines (character_id) where status in ('open', 'disputed');

create index fines_disputes on fines (dispute_due_at) where status = 'disputed';

-- تقييد مؤقت بقرار مسبب فقط. لا يمنع شكوى ولا اعتراضاً ولا كشف حساب.
create table restrictions (
  id           uuid primary key,
  world_id     uuid not null,
  character_id uuid not null,
  kind         text not null check (kind in ('travel', 'trade')),
  reason       text not null,
  source_key   text not null,
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  lifted_at    timestamptz,
  created_at   timestamptz not null,
  unique (world_id, source_key),
  check (ends_at > starts_at),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index restrictions_active on restrictions (character_id, ends_at) where lifted_at is null;

/* ---------- المركبات ---------- */
create table vehicles (
  id             uuid primary key,
  world_id       uuid not null references worlds,
  model          text not null,
  vin            text not null,
  plate          text not null,
  colour         text not null,
  owner_kind     text not null check (owner_kind in ('system', 'character', 'company')),
  owner_id       uuid,
  city_id        text not null references cities,
  condition_ppm  integer not null check (condition_ppm between 0 and 1000000),
  mileage_km     integer not null default 0 check (mileage_km >= 0),
  use            text not null default 'idle' check (use in ('idle', 'rented', 'transit', 'trip', 'fleet')),
  -- عرض أو مزاد أو رهن يقفل البيع.
  locked_by      text,
  insured_until  timestamptz,
  next_rent_at   timestamptz,
  arrives_at     timestamptz,
  cost_minor     bigint not null default 0,
  made_at        timestamptz not null,
  acquired_at    timestamptz not null,
  updated_at     timestamptz not null,
  unique (world_id, id),
  unique (world_id, vin),
  unique (world_id, plate),
  check ((owner_kind = 'system') = (owner_id is null))
);
create index vehicles_by_owner on vehicles (owner_id) where owner_id is not null;
create index vehicles_rent_due on vehicles (next_rent_at) where use = 'rented';
create index vehicles_arriving on vehicles (arrives_at) where use = 'transit';

-- سجل المركبة يبقى معها مهما تغيّر المالك، ولا يُعدَّل ولا يُحذف إلا مع عالم العرض.
create table vehicle_history (
  id          uuid primary key,
  world_id    uuid not null,
  vehicle_id  uuid not null,
  kind        text not null check (kind in ('made', 'bought', 'sold', 'auctioned', 'accident', 'repaired',
                                            'insured', 'inspected', 'delivered', 'rented', 'trip', 'financed')),
  owner_name  text,
  price_minor bigint,
  detail      text,
  event_key   text,
  created_at  timestamptz not null,
  unique (vehicle_id, event_key),
  foreign key (world_id, vehicle_id) references vehicles (world_id, id) deferrable
);
create index vehicle_history_by_vehicle on vehicle_history (vehicle_id, created_at desc);

/* ---------- خدمات المدينة ---------- */
create table perks (
  id             uuid primary key,
  world_id       uuid not null,
  character_id   uuid not null,
  perk           text not null,
  city_id        text not null references cities,
  price_minor    bigint not null check (price_minor > 0),
  currency       text not null references currencies,
  comfort_ppm    integer not null check (comfort_ppm >= 0),
  transaction_id uuid not null,
  starts_at      timestamptz not null,
  ends_at        timestamptz not null,
  created_at     timestamptz not null,
  check (ends_at > starts_at),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index perks_by_character on perks (character_id, ends_at desc);

/* ---------- السفر ---------- */
create table airlines (
  id          uuid primary key,
  world_id    uuid not null references worlds,
  code        text not null,
  name        text not null,
  colour      text not null,
  -- غيابها يعني شركة من شركات النظام.
  company_id  uuid,
  status      text not null default 'active' check (status in ('active', 'closed')),
  created_at  timestamptz not null,
  unique (world_id, id),
  unique (world_id, code),
  foreign key (world_id, company_id) references companies (world_id, id) deferrable
);
create unique index airlines_one_per_company on airlines (company_id) where company_id is not null and status = 'active';

-- رحلة بموعدها. تُنشأ مع أول حجز لاعب، ومقاعدها المتبقية تُحسب من سعتها وحجوزات النظام واللاعبين.
create table flights (
  id          uuid primary key,
  world_id    uuid not null,
  airline_id  uuid not null,
  route_id    uuid,
  flight_no   text not null,
  from_city   text not null references cities,
  to_city     text not null references cities,
  departs_at  timestamptz not null,
  status      text not null default 'scheduled' check (status in ('scheduled', 'cancelled')),
  sold        jsonb not null default '{}',
  created_at  timestamptz not null,
  unique (world_id, id),
  unique (airline_id, from_city, to_city, departs_at),
  check (from_city <> to_city),
  foreign key (world_id, airline_id) references airlines (world_id, id) deferrable
);

create table trips (
  id             uuid primary key,
  world_id       uuid not null,
  reference      text not null unique,
  character_id   uuid not null,
  mode           text not null check (mode in ('flight', 'train', 'bus', 'car')),
  flight_id      uuid,
  carrier        text not null,
  flight_no      text not null,
  cabin          text not null check (cabin in ('economy', 'business', 'first', 'jet')),
  seat           text not null,
  -- مركبة أو طائرة يملكها اللاعب نفسه.
  vehicle_id     uuid,
  from_city      text not null references cities,
  to_city        text not null references cities,
  price_minor    bigint not null check (price_minor >= 0),
  currency       text not null references currencies,
  status         text not null default 'booked' check (status in ('booked', 'arrived', 'cancelled')),
  transaction_id uuid,
  -- ما خرج فعلاً من حساب اللاعب بعملته بعد الاسترجاع النقدي، وعليه تُحسب نسبة الإلغاء.
  by_card        boolean not null default false,
  paid_account   uuid not null,
  paid_currency  text not null references currencies,
  paid_minor     bigint not null check (paid_minor >= 0),
  refund_minor   bigint not null default 0 check (refund_minor >= 0),
  departs_at     timestamptz not null,
  arrives_at     timestamptz not null,
  booked_at      timestamptz not null,
  closed_at      timestamptz,
  unique (world_id, id),
  check (arrives_at > departs_at),
  check (from_city <> to_city),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable,
  foreign key (world_id, flight_id) references flights (world_id, id) deferrable
);
create index trips_arriving on trips (arrives_at) where status = 'booked';
create index trips_by_character on trips (character_id, departs_at desc);
create index trips_by_flight on trips (flight_id) where flight_id is not null;
