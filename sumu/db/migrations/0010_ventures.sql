-- المرحلة الرابعة (د): شركات طيران اللاعبين، ومشاريع البناء.

/* ---------- شركات الطيران ---------- */
alter table airlines add column founded_by uuid;
alter table airlines add column updated_at timestamptz;

-- طيارة على مسار: مملوكة للشركة من سوق المركبات، أو مستأجرة من النظام باليوم.
create table airline_planes (
  id             uuid primary key,
  world_id       uuid not null,
  airline_id     uuid not null,
  model          text not null,
  registration   text not null,
  vehicle_id     uuid,
  layout         text not null check (layout in ('economy', 'mixed', 'full')),
  lease_minor    bigint not null default 0 check (lease_minor >= 0),
  deposit_minor  bigint not null default 0 check (deposit_minor >= 0),
  -- موعد إيجار اليوم الجاي للمستأجرة.
  next_lease_at  timestamptz,
  status         text not null default 'active' check (status in ('active', 'returned')),
  added_at       timestamptz not null,
  removed_at     timestamptz,
  unique (world_id, id),
  unique (world_id, registration),
  check ((vehicle_id is null) = (next_lease_at is not null) or status = 'returned'),
  foreign key (world_id, airline_id) references airlines (world_id, id) deferrable,
  foreign key (world_id, vehicle_id) references vehicles (world_id, id) deferrable
);
create index airline_planes_by_airline on airline_planes (airline_id) where status = 'active';
create unique index airline_planes_one_use on airline_planes (vehicle_id) where status = 'active' and vehicle_id is not null;
create index airline_planes_lease_due on airline_planes (next_lease_at) where status = 'active' and next_lease_at is not null;

create table airline_routes (
  id             uuid primary key,
  world_id       uuid not null,
  airline_id     uuid not null,
  plane_id       uuid not null,
  from_city      text not null references cities,
  to_city        text not null references cities,
  every_minutes  integer not null check (every_minutes > 0),
  -- الدقائق من إقلاع الذهاب لإقلاع الإياب، ثابتة من فتح المسار.
  return_minutes integer not null check (return_minutes > 0),
  -- أسعار الدرجات بعملة الشركة: {economy, business, first}.
  fares          jsonb not null,
  status         text not null default 'active' check (status in ('active', 'paused', 'closed')),
  -- سبب الإيقاف كما يظهر للاعب.
  reason         text,
  starts_at      timestamptz not null,
  -- كل إقلاع لحد هذا الوقت تحاسب مرة وحدة.
  settled_through timestamptz not null,
  created_at     timestamptz not null,
  updated_at     timestamptz not null,
  closed_at      timestamptz,
  unique (world_id, id),
  check (from_city <> to_city),
  foreign key (world_id, airline_id) references airlines (world_id, id) deferrable,
  foreign key (world_id, plane_id) references airline_planes (world_id, id) deferrable
);
create index airline_routes_by_airline on airline_routes (airline_id);
create unique index airline_routes_one_plane on airline_routes (plane_id) where status <> 'closed';
create index airline_routes_market on airline_routes (world_id, from_city, to_city) where status = 'active';
create index airline_routes_due on airline_routes (settled_through) where status = 'active';

-- ربحية المسار لكل يوم.
create table airline_days (
  world_id       uuid not null,
  route_id       uuid not null,
  day_key        text not null,
  flights        integer not null default 0,
  seats          integer not null default 0,
  passengers     integer not null default 0,
  players        integer not null default 0,
  revenue_minor  bigint not null default 0,
  fuel_minor     bigint not null default 0,
  crew_minor     bigint not null default 0,
  airport_minor  bigint not null default 0,
  lease_minor    bigint not null default 0,
  primary key (route_id, day_key),
  foreign key (world_id, route_id) references airline_routes (world_id, id) deferrable
);

/* ---------- البناء ---------- */
create table construction_projects (
  id               uuid primary key,
  world_id         uuid not null,
  reference        text not null unique,
  property_id      uuid not null,
  owner_kind       text not null check (owner_kind in ('character', 'company')),
  owner_id         uuid not null,
  opened_by        uuid not null,
  kind             text not null,
  land_area        integer not null check (land_area > 0),
  permit_minor     bigint not null check (permit_minor >= 0),
  currency         text not null references currencies,
  status           text not null check (status in ('permit', 'plan', 'bids', 'contract', 'building', 'payment', 'done', 'cancelled')),
  plan             text check (plan in ('basic', 'standard', 'luxury')),
  -- عروض المقاولين كما وصلت، بسعر يوم اختيار المخطط.
  offers           jsonb not null default '[]',
  -- العقد: المقاول والمواد والسعر والمدة والدفعات. كل تغيير نسخة جديدة، والتوقيع على نسخة بعينها.
  contract         jsonb,
  contract_version integer not null default 0,
  signed_version   integer,
  signed_by        uuid,
  signed_at        timestamptz,
  auto_pay         boolean not null default true,
  stage            integer,
  -- موعد نهاية المرحلة الجارية أو مراجعة التصريح.
  due_at           timestamptz,
  paid_minor       bigint not null default 0 check (paid_minor >= 0),
  reason           text,
  created_at       timestamptz not null,
  updated_at       timestamptz not null,
  closed_at        timestamptz,
  unique (world_id, id),
  check (signed_version is null or signed_version = contract_version),
  foreign key (world_id, property_id) references properties (world_id, id) deferrable
);
create unique index construction_one_per_land on construction_projects (property_id) where status not in ('done', 'cancelled');
create index construction_by_owner on construction_projects (owner_kind, owner_id, created_at desc);
create index construction_due on construction_projects (due_at) where due_at is not null;

create table construction_stages (
  world_id        uuid not null,
  project_id      uuid not null,
  stage           integer not null check (stage between 0 and 4),
  status          text not null default 'waiting' check (status in ('waiting', 'running', 'delivered', 'paid')),
  minutes         integer not null check (minutes > 0),
  amount_minor    bigint not null check (amount_minor > 0),
  starts_at       timestamptz,
  planned_at      timestamptz,
  ends_at         timestamptz,
  delay_minutes   integer not null default 0 check (delay_minutes >= 0),
  delay_fault     text check (delay_fault in ('contractor', 'owner', 'weather')),
  delay_reason    text,
  -- الاعتراض مرة وحدة لكل تأخير، وجوابه مسبب.
  objection       text,
  objection_result text check (objection_result in ('accepted', 'refused')),
  objection_answer text,
  objected_at     timestamptz,
  deduction_minor bigint not null default 0 check (deduction_minor >= 0),
  report          text,
  delivered_at    timestamptz,
  paid_minor      bigint not null default 0 check (paid_minor >= 0),
  paid_at         timestamptz,
  primary key (project_id, stage),
  check (deduction_minor <= amount_minor),
  foreign key (world_id, project_id) references construction_projects (world_id, id) deferrable
);

-- ما بقي بالضمان من تذكرة شركة لاعب. ينقص مع الاسترجاع، وينصرف للشركة بعد الإقلاع مرة وحدة.
alter table trips add column escrow_minor bigint not null default 0 check (escrow_minor >= 0);
