-- المرحلة الثالثة: الشركات والفروع والمخزون والشحن والتصنيع والعقار وسوق اللاعبين والمزادات.

/* ---------- الشركات ---------- */
create table companies (
  id                uuid primary key,
  world_id          uuid not null references worlds,
  -- رقم السجل التجاري داخل اللعبة.
  public_no         text not null,
  name              text not null,
  search_name       text not null,
  bio               text not null default '',
  form              text not null check (form in ('sole', 'llc', 'holding')),
  sector            text not null,
  city_id           text not null references cities,
  currency          text not null references currencies,
  logo              text not null,
  colour            text not null,
  status            text not null check (status in ('draft', 'active', 'restructuring', 'bankrupt', 'closed', 'merged')),
  ledger_account_id uuid not null references ledger_accounts deferrable,
  founder_id        uuid not null,
  total_shares      bigint not null default 1000000 check (total_shares > 0),
  capital_minor     bigint not null check (capital_minor >= 0),
  reputation        integer not null default 50 check (reputation between 0 and 100),
  -- آخر موعد 21:00 صُرفت فيه الرواتب والمصاريف.
  settled_through   timestamptz not null,
  -- بداية التعثر المستمر، وتُصفّر عند سداد كل الذمم.
  trouble_since     timestamptz,
  merged_into       uuid,
  draft_expires_at  timestamptz,
  activated_at      timestamptz,
  closed_at         timestamptz,
  created_at        timestamptz not null,
  updated_at        timestamptz not null,
  unique (world_id, id),
  unique (world_id, public_no),
  foreign key (world_id, founder_id) references characters (world_id, id) deferrable
);
create unique index companies_name on companies (world_id, search_name)
  where status in ('draft', 'active', 'restructuring');
create index companies_due on companies (settled_through) where status in ('active', 'restructuring');

-- توقيعات عقد التأسيس. لا تنتقل حصة ولا مال قبل اكتمالها كلها.
create table company_partners (
  id                 uuid primary key,
  world_id           uuid not null,
  company_id         uuid not null,
  character_id       uuid not null,
  shares             bigint not null check (shares > 0),
  contribution_minor bigint not null check (contribution_minor >= 0),
  status             text not null check (status in ('invited', 'signed', 'declined', 'cancelled')),
  hold_id            uuid,
  signed_at          timestamptz,
  created_at         timestamptz not null,
  unique (company_id, character_id),
  foreign key (world_id, company_id) references companies (world_id, id) deferrable,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index company_partners_by_character on company_partners (character_id, status);

create table company_shares (
  world_id    uuid not null,
  company_id  uuid not null,
  holder_kind text not null check (holder_kind in ('character', 'company')),
  holder_id   uuid not null,
  shares      bigint not null check (shares > 0),
  reserved    bigint not null default 0,
  cost_minor  bigint not null default 0,
  updated_at  timestamptz not null,
  primary key (company_id, holder_kind, holder_id),
  check (reserved between 0 and shares),
  check (holder_kind <> 'company' or holder_id <> company_id),
  foreign key (world_id, company_id) references companies (world_id, id) deferrable
);
create index company_shares_by_holder on company_shares (holder_kind, holder_id);

-- مجموع الحصص يساوي إجمالي أسهم الشركة عند الاعتماد دائماً.
create or replace function check_company_shares() returns trigger language plpgsql as $$
declare
  target uuid := coalesce(new.company_id, old.company_id);
  held bigint;
  total bigint;
  state text;
begin
  select total_shares, status into total, state from companies where id = target;
  if total is null or state not in ('active', 'restructuring') then return null; end if;
  select coalesce(sum(shares), 0) into held from company_shares where company_id = target;
  if held <> total then
    raise exception 'company % shares % differ from total %', target, held, total;
  end if;
  return null;
end $$;
create constraint trigger company_shares_total after insert or update or delete on company_shares
  deferrable initially deferred for each row execute function check_company_shares();

create table company_roles (
  world_id     uuid not null,
  company_id   uuid not null,
  character_id uuid not null,
  role         text not null check (role in ('ceo', 'accountant', 'branch_manager', 'auditor')),
  branch_id    uuid,
  created_at   timestamptz not null,
  primary key (company_id, character_id),
  foreign key (world_id, company_id) references companies (world_id, id) deferrable,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index company_roles_by_character on company_roles (character_id);

create table company_proposals (
  id           uuid primary key,
  world_id     uuid not null,
  company_id   uuid not null,
  kind         text not null check (kind in ('dividend', 'raise', 'close', 'merge', 'ceo', 'ipo')),
  payload      jsonb not null,
  proposer_id  uuid not null,
  hold_id      uuid,
  status       text not null default 'open' check (status in ('open', 'done', 'rejected', 'failed', 'cancelled')),
  result       text,
  closes_at    timestamptz not null,
  created_at   timestamptz not null,
  decided_at   timestamptz,
  unique (world_id, id),
  foreign key (world_id, company_id) references companies (world_id, id) deferrable
);
create index company_proposals_by_company on company_proposals (company_id, created_at desc);
create index company_proposals_open on company_proposals (closes_at) where status = 'open';

create table company_votes (
  world_id    uuid not null,
  proposal_id uuid not null,
  holder_kind text not null,
  holder_id   uuid not null,
  shares      bigint not null,
  approve     boolean not null,
  created_at  timestamptz not null,
  primary key (proposal_id, holder_kind, holder_id),
  foreign key (world_id, proposal_id) references company_proposals (world_id, id) deferrable
);

-- قائمة الدخل اليومية لكل وحدة: معرّف الفرع، أو معرّف الشركة لمصاريف الإدارة.
create table company_books (
  world_id     uuid not null,
  company_id   uuid not null,
  unit_id      uuid not null,
  day_key      text not null,
  line         text not null,
  amount_minor bigint not null default 0,
  units        bigint not null default 0,
  primary key (company_id, day_key, unit_id, line),
  foreign key (world_id, company_id) references companies (world_id, id) deferrable
);

/* ---------- العقار ---------- */
create table properties (
  id               uuid primary key,
  world_id         uuid not null references worlds,
  -- رقم الصك داخل اللعبة.
  public_no        text not null,
  title            text not null,
  city_id          text not null references cities,
  district_id      text not null,
  type             text not null,
  area             integer not null check (area > 0),
  development      integer not null default 0 check (development between 0 and 5),
  condition_ppm    integer not null default 1000000 check (condition_ppm between 0 and 1000000),
  condition_at     timestamptz not null,
  currency         text not null references currencies,
  owner_kind       text not null check (owner_kind in ('system', 'character', 'company')),
  owner_id         uuid,
  -- استعمال واحد في الوقت نفسه: مقر أو مؤجر أو فرع، فلا يُحسب المكان مرتين.
  use              text not null default 'idle' check (use in ('idle', 'lease', 'hq', 'branch', 'building')),
  -- قفل يمنع بيع الأصل أو رهنه من مسارين.
  locked_by        text,
  cost_minor       bigint not null default 0,
  acquired_at      timestamptz,
  rent_ask_minor   bigint check (rent_ask_minor > 0),
  tenant_due_at    timestamptz,
  develops_until   timestamptz,
  created_at       timestamptz not null,
  updated_at       timestamptz not null,
  unique (world_id, id),
  unique (world_id, public_no),
  check ((owner_kind = 'system') = (owner_id is null))
);
create index properties_market on properties (world_id, city_id, type) where owner_kind = 'system';
create index properties_by_owner on properties (owner_kind, owner_id) where owner_id is not null;
create index properties_tenants on properties (tenant_due_at) where tenant_due_at is not null;
create index properties_develop on properties (develops_until) where develops_until is not null;

create table leases (
  id             uuid primary key,
  world_id       uuid not null,
  property_id    uuid not null,
  landlord_kind  text not null check (landlord_kind in ('character', 'company')),
  landlord_id    uuid not null,
  -- مستأجر من اللاعبين يدفع من خزينة شركته، ومستأجر النظام يدفع من اقتصاد السوق.
  tenant_kind    text not null check (tenant_kind in ('system', 'company')),
  tenant_id      uuid,
  tenant_name    text not null,
  rent_minor     bigint not null check (rent_minor > 0),
  currency       text not null references currencies,
  starts_at      timestamptz not null,
  ends_at        timestamptz not null,
  paid_through   timestamptz not null,
  status         text not null default 'active' check (status in ('active', 'ended')),
  ended_reason   text,
  created_at     timestamptz not null,
  unique (world_id, id),
  foreign key (world_id, property_id) references properties (world_id, id) deferrable
);
create unique index leases_one_active on leases (property_id) where status = 'active';
create index leases_due on leases (paid_through) where status = 'active';
create index leases_by_tenant on leases (tenant_id) where tenant_id is not null;

create table property_history (
  id            uuid primary key,
  world_id      uuid not null,
  property_id   uuid not null,
  kind          text not null check (kind in ('bought', 'sold', 'developed', 'repaired', 'leased', 'lease_ended', 'auctioned', 'built')),
  price_minor   bigint,
  detail        text,
  created_at    timestamptz not null,
  foreign key (world_id, property_id) references properties (world_id, id) deferrable
);
create index property_history_by_property on property_history (property_id, created_at desc);

/* ---------- الفروع والمخزون ---------- */
create table branches (
  id               uuid primary key,
  world_id         uuid not null,
  company_id       uuid not null,
  name             text not null,
  city_id          text not null references cities,
  district_id      text not null,
  -- عقار مملوك للشركة، أو عقد إيجار من لاعب، وإلا فإيجار من سوق المدينة.
  property_id      uuid,
  lease_id         uuid,
  rent_minor       bigint not null default 0 check (rent_minor >= 0),
  level            integer not null default 1 check (level between 1 and 10),
  equipment_minor  bigint not null default 0 check (equipment_minor >= 0),
  status           text not null check (status in ('preparing', 'open', 'paused', 'closed')),
  opens_at         timestamptz not null,
  open_hour        smallint not null check (open_hour between 0 and 23),
  close_hour       smallint not null check (close_hour between 1 and 24),
  staff            integer not null default 0 check (staff >= 0),
  has_manager      boolean not null default false,
  -- بداية أجر فريق النظام غير المصروف. أي تغيير في الفريق يصرف ما قبله أول.
  crew_since       timestamptz not null,
  quality          integer not null default 60 check (quality between 0 and 100),
  reputation       integer not null default 50 check (reputation between 0 and 100),
  auto_wholesale   boolean not null default false,
  -- المدير يعيد طلب البضاعة من المورد المحلي إذا قاربت تخلص.
  auto_restock     boolean not null default false,
  ticked_through   timestamptz not null,
  -- كسور الطلب والمستهلكات المحفوظة بين الساعات.
  carry            jsonb not null default '{}',
  created_at       timestamptz not null,
  closed_at        timestamptz,
  updated_at       timestamptz not null,
  unique (world_id, id),
  check (close_hour > open_hour),
  foreign key (world_id, company_id) references companies (world_id, id) deferrable,
  foreign key (world_id, property_id) references properties (world_id, id) deferrable
);
create index branches_by_company on branches (company_id) where status <> 'closed';
create index branches_due on branches (ticked_through) where status = 'open';
create index branches_by_city on branches (world_id, city_id) where status = 'open';
create index branches_opening on branches (opens_at) where status = 'preparing';
create unique index branches_one_place on branches (property_id) where property_id is not null and status <> 'closed';

create table branch_products (
  world_id    uuid not null,
  branch_id   uuid not null,
  product_id  text not null,
  price_minor bigint not null check (price_minor > 0),
  active      boolean not null default true,
  -- جاذبية العرض في آخر جولة بيع، ومنها يُقسم زبائن المدينة بين المتنافسين.
  appeal      real not null default 0,
  updated_at  timestamptz not null,
  primary key (branch_id, product_id),
  foreign key (world_id, branch_id) references branches (world_id, id) deferrable
);

-- المخزون بمتوسط تكلفة موزون: الكمية وإجمالي تكلفتها، فلا تضيع هللة في القسمة.
create table stock_items (
  id         uuid primary key,
  world_id   uuid not null,
  company_id uuid not null,
  branch_id  uuid not null,
  good_id    text not null,
  quantity   integer not null check (quantity >= 0),
  reserved   integer not null default 0,
  cost_minor bigint not null check (cost_minor >= 0),
  quality    integer not null default 60 check (quality between 0 and 100),
  updated_at timestamptz not null,
  unique (branch_id, good_id),
  unique (world_id, id),
  check (reserved between 0 and quantity),
  foreign key (world_id, branch_id) references branches (world_id, id) deferrable
);

create table branch_sales (
  world_id      uuid not null,
  branch_id     uuid not null,
  product_id    text not null,
  day_key       text not null,
  units         bigint not null default 0,
  revenue_minor bigint not null default 0,
  cost_minor    bigint not null default 0,
  -- طلب لم يُخدم لنقص المخزون أو الفريق.
  missed        bigint not null default 0,
  primary key (branch_id, product_id, day_key),
  foreign key (world_id, branch_id) references branches (world_id, id) deferrable
);

/* ---------- الشحن ---------- */
-- شحنة واحدة لها سجل واحد في كل الواجهات: طلب مورد، أو نقل بين فرعين، أو صفقة جملة، أو توصيل للاعب.
create table shipments (
  id              uuid primary key,
  world_id        uuid not null references worlds,
  reference       text not null unique,
  kind            text not null check (kind in ('supply', 'transfer', 'trade', 'delivery')),
  source          text not null check (source in ('local', 'international', 'player', 'shop')),
  seller_name     text not null,
  seller_company  uuid,
  buyer_company   uuid,
  buyer_branch    uuid,
  buyer_character uuid,
  from_branch     uuid,
  good_id         text not null,
  quantity        integer not null check (quantity > 0),
  quality         integer not null default 60,
  currency        text not null references currencies,
  unit_minor      bigint not null check (unit_minor >= 0),
  goods_minor     bigint not null check (goods_minor >= 0),
  shipping_minor  bigint not null default 0 check (shipping_minor >= 0),
  duties_minor    bigint not null default 0 check (duties_minor >= 0),
  insurance_minor bigint not null default 0 check (insurance_minor >= 0),
  total_minor     bigint not null check (total_minor >= 0),
  -- تكلفة البضاعة على المستلم عند النقل بين فرعين.
  cost_minor      bigint not null default 0,
  insured         boolean not null default false,
  hold_id         uuid,
  status          text not null check (status in ('transit', 'arrived', 'received', 'returned', 'cancelled')),
  delay_minutes   integer not null default 0,
  damaged         integer not null default 0,
  created_at      timestamptz not null,
  due_at          timestamptz not null,
  arrived_at      timestamptz,
  received_at     timestamptz,
  returned_units  integer not null default 0,
  unique (world_id, id),
  check (damaged between 0 and quantity)
);
create index shipments_due on shipments (due_at) where status = 'transit';
create index shipments_by_company on shipments (buyer_company, created_at desc) where buyer_company is not null;
create index shipments_by_character on shipments (buyer_character, created_at desc) where buyer_character is not null;
create index shipments_by_branch on shipments (buyer_branch) where status in ('transit', 'arrived');

/* ---------- التصنيع ---------- */
create table production_runs (
  id            uuid primary key,
  world_id      uuid not null,
  company_id    uuid not null,
  branch_id     uuid not null,
  recipe        text not null,
  batches       integer not null check (batches between 1 and 48),
  research      integer not null default 0,
  licence_id    uuid,
  inputs        jsonb not null,
  cost_minor    bigint not null check (cost_minor >= 0),
  starts_at     timestamptz not null,
  ends_at       timestamptz not null,
  status        text not null default 'running' check (status in ('running', 'done')),
  good_units    integer,
  waste_units   integer,
  created_at    timestamptz not null,
  foreign key (world_id, branch_id) references branches (world_id, id) deferrable
);
create index production_runs_due on production_runs (ends_at) where status = 'running';
create index production_runs_by_branch on production_runs (branch_id, created_at desc);

create table company_research (
  world_id   uuid not null,
  company_id uuid not null,
  recipe     text not null,
  level      integer not null check (level between 1 and 5),
  updated_at timestamptz not null,
  primary key (company_id, recipe),
  foreign key (world_id, company_id) references companies (world_id, id) deferrable
);

create table recipe_licences (
  id           uuid primary key,
  world_id     uuid not null,
  owner_id     uuid not null,
  licensee_id  uuid not null,
  recipe       text not null,
  level        integer not null,
  royalty_bps  integer not null check (royalty_bps between 0 and 3000),
  status       text not null check (status in ('offered', 'active', 'ended')),
  paid_minor   bigint not null default 0,
  created_at   timestamptz not null,
  updated_at   timestamptz not null,
  foreign key (world_id, owner_id) references companies (world_id, id) deferrable,
  foreign key (world_id, licensee_id) references companies (world_id, id) deferrable
);
create unique index recipe_licences_open on recipe_licences (owner_id, licensee_id, recipe) where status <> 'ended';

-- ما باعه اللاعبون للسوق بالجملة اليوم في كل مدينة، ومنه ينزل السعر مع الإغراق.
create table wholesale_days (
  world_id    uuid not null references worlds,
  city_id     text not null references cities,
  good_id     text not null,
  day_key     text not null,
  value_minor bigint not null default 0,
  primary key (world_id, city_id, good_id, day_key)
);

/* ---------- رواتب الشركات وذممها ---------- */
alter table employment_contracts add column branch_id uuid;
alter table job_openings add column branch_id uuid;
create index employment_contracts_branch on employment_contracts (branch_id) where branch_id is not null and status = 'active';

create table company_payrolls (
  id            uuid primary key,
  world_id      uuid not null,
  company_id    uuid not null,
  period_key    text not null,
  due_minor     bigint not null check (due_minor >= 0),
  paid_minor    bigint not null check (paid_minor >= 0),
  -- ما سددته الخزانة للعاملين عن الشركة.
  covered_minor bigint not null default 0 check (covered_minor >= 0),
  -- ما سددته الشركة لاحقاً خلال المهلة مباشرة للعاملين.
  late_minor    bigint not null default 0 check (late_minor >= 0),
  status        text not null check (status in ('paid', 'partial', 'covered', 'settled')),
  created_at    timestamptz not null,
  unique (company_id, period_key),
  check (paid_minor + covered_minor + late_minor <= due_minor),
  foreign key (world_id, company_id) references companies (world_id, id) deferrable
);

create table company_claims (
  id               uuid primary key,
  world_id         uuid not null,
  company_id       uuid not null,
  reference        text not null unique,
  kind             text not null check (kind in ('wages', 'treasury', 'fine', 'overhead', 'rent')),
  -- لاعب أو شركة مؤجرة، أو جهة نظام عند غيابه.
  creditor_kind    text check (creditor_kind in ('character', 'company')),
  creditor_id      uuid,
  payroll_entry_id uuid,
  payroll_id       uuid,
  subject          text not null,
  amount_minor     bigint not null check (amount_minor > 0),
  paid_minor       bigint not null default 0 check (paid_minor >= 0),
  status           text not null default 'open' check (status in ('open', 'paid', 'moved', 'written_off')),
  -- ترتيب السداد: الرواتب ثم الخزانة ثم الغرامة ثم المصاريف.
  priority         smallint not null,
  due_at           timestamptz not null,
  created_at       timestamptz not null,
  closed_at        timestamptz,
  unique (world_id, id),
  check (paid_minor <= amount_minor),
  foreign key (world_id, company_id) references companies (world_id, id) deferrable
);
create index company_claims_open on company_claims (company_id, priority, created_at) where status = 'open';
create index company_claims_grace on company_claims (due_at) where status = 'open' and kind = 'wages';

/* ---------- مقتنيات اللاعب وسوق اللاعبين ---------- */
create table belongings (
  id           uuid primary key,
  world_id     uuid not null,
  character_id uuid not null,
  good_id      text not null,
  quantity     integer not null check (quantity >= 0),
  reserved     integer not null default 0,
  cost_minor   bigint not null default 0 check (cost_minor >= 0),
  updated_at   timestamptz not null,
  unique (character_id, good_id),
  unique (world_id, id),
  check (reserved between 0 and quantity),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);

create table watchlist (
  world_id     uuid not null,
  character_id uuid not null,
  kind         text not null check (kind in ('good', 'property', 'listing', 'stock', 'auction')),
  ref          text not null,
  created_at   timestamptz not null,
  primary key (character_id, kind, ref),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);

create table listings (
  id          uuid primary key,
  world_id    uuid not null references worlds,
  reference   text not null unique,
  seller_kind text not null check (seller_kind in ('character', 'company')),
  seller_id   uuid not null,
  seller_name text not null,
  asset_kind  text not null check (asset_kind in ('belonging', 'stock', 'property', 'shares', 'branch', 'vehicle')),
  asset_id    uuid not null,
  good_id     text,
  title       text not null,
  detail      text not null default '',
  quantity    bigint not null check (quantity > 0),
  left_units  bigint not null,
  unit_minor  bigint not null check (unit_minor > 0),
  currency    text not null references currencies,
  city_id     text not null references cities,
  negotiable  boolean not null default true,
  status      text not null default 'open' check (status in ('open', 'sold', 'cancelled')),
  created_at  timestamptz not null,
  closed_at   timestamptz,
  unique (world_id, id),
  check (left_units between 0 and quantity)
);
create index listings_open on listings (world_id, asset_kind, created_at desc) where status = 'open';
create index listings_by_seller on listings (seller_kind, seller_id, created_at desc);
-- الأصل المفرد لا يُعرض مرتين.
create unique index listings_one_asset on listings (asset_id) where status = 'open' and asset_kind in ('property', 'branch', 'vehicle');

create table listing_offers (
  id          uuid primary key,
  world_id    uuid not null,
  listing_id  uuid not null,
  buyer_kind  text not null check (buyer_kind in ('character', 'company')),
  buyer_id    uuid not null,
  buyer_name  text not null,
  -- من قدّم العرض، ليُشعر عند الرد حتى لو كان المشتري شركة.
  actor_id    uuid not null,
  branch_id   uuid,
  quantity    bigint not null check (quantity > 0),
  unit_minor  bigint not null check (unit_minor > 0),
  hold_id     uuid,
  status      text not null default 'open' check (status in ('open', 'accepted', 'rejected', 'cancelled', 'expired')),
  expires_at  timestamptz not null,
  created_at  timestamptz not null,
  closed_at   timestamptz,
  foreign key (world_id, listing_id) references listings (world_id, id) deferrable
);
create index listing_offers_by_listing on listing_offers (listing_id, created_at desc);
create index listing_offers_by_actor on listing_offers (actor_id, created_at desc);
create index listing_offers_expiry on listing_offers (expires_at) where status = 'open';
create unique index listing_offers_one_open on listing_offers (listing_id, buyer_kind, buyer_id) where status = 'open';

create table trades (
  id           uuid primary key,
  world_id     uuid not null,
  listing_id   uuid not null,
  offer_id     uuid,
  buyer_kind   text not null,
  buyer_id     uuid not null,
  quantity     bigint not null check (quantity > 0),
  unit_minor   bigint not null check (unit_minor > 0),
  total_minor  bigint not null check (total_minor > 0),
  fee_minor    bigint not null default 0,
  transaction_id uuid not null,
  created_at   timestamptz not null,
  foreign key (world_id, listing_id) references listings (world_id, id) deferrable
);
create index trades_by_listing on trades (listing_id, created_at desc);

/* ---------- المزادات ---------- */
create table auctions (
  id              uuid primary key,
  world_id        uuid not null references worlds,
  reference       text not null unique,
  seller_kind     text not null check (seller_kind in ('system', 'character', 'company')),
  seller_id       uuid,
  seller_name     text not null,
  asset_kind      text not null check (asset_kind in ('property', 'belonging', 'vehicle')),
  asset_id        uuid,
  good_id         text,
  title           text not null,
  detail          text not null default '',
  currency        text not null references currencies,
  start_minor     bigint not null check (start_minor > 0),
  reserve_minor   bigint not null check (reserve_minor >= 0),
  increment_minor bigint not null check (increment_minor > 0),
  fee_bps         integer not null check (fee_bps between 0 and 2000),
  starts_at       timestamptz not null,
  ends_at         timestamptz not null,
  weekly          boolean not null default false,
  status          text not null default 'open' check (status in ('open', 'sold', 'unsold', 'cancelled')),
  top_minor       bigint,
  top_bidder      uuid,
  bids            integer not null default 0,
  closed_at       timestamptz,
  created_at      timestamptz not null,
  unique (world_id, id),
  check (ends_at > starts_at)
);
create index auctions_open on auctions (world_id, ends_at) where status = 'open';
create unique index auctions_one_asset on auctions (asset_id) where status = 'open' and asset_id is not null and asset_kind <> 'belonging';

create table auction_bids (
  id           uuid primary key,
  world_id     uuid not null,
  auction_id   uuid not null,
  bidder_id    uuid not null,
  -- ترتيب القبول في الخادم، وهو ما يفصل بين مزايدتين متساويتين.
  seq          bigint generated always as identity,
  amount_minor bigint not null check (amount_minor > 0),
  hold_id      uuid,
  status       text not null check (status in ('top', 'outbid', 'won', 'released')),
  created_at   timestamptz not null,
  foreign key (world_id, auction_id) references auctions (world_id, id) deferrable,
  foreign key (world_id, bidder_id) references characters (world_id, id) deferrable
);
create index auction_bids_by_auction on auction_bids (auction_id, seq desc);
create index auction_bids_by_bidder on auction_bids (bidder_id, created_at desc);
create unique index auction_bids_one_top on auction_bids (auction_id) where status in ('top', 'won');
