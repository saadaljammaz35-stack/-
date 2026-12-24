-- المرحلة الرابعة (ج): أسواق الأسهم، الأوامر والصفقات، التوزيعات، الإفصاحات، والطرح العام.

/* ---------- حالة الخادم ---------- */
-- ملح الأسعار عشوائي لكل قاعدة، فما تُحسب أسعار بكرة من الكود المنشور.
create table server_state (
  key        text primary key,
  value      text not null,
  created_at timestamptz not null
);

/* ---------- الأسواق والأسهم ---------- */
create table stock_exchanges (
  world_id   uuid not null references worlds deferrable,
  id         text not null check (id in ('riyadh', 'dubai', 'london')),
  currency   text not null references currencies,
  -- المؤشر = مجموع القيمة السوقية ÷ المقسوم. المقسوم يتعدل مع كل إدراج وشطب فيبقى المؤشر متصلاً.
  divisor    numeric(40, 10) not null check (divisor > 0),
  market_seed text not null,
  created_at timestamptz not null,
  primary key (world_id, id)
);

create table exchange_days (
  world_id    uuid not null,
  exchange_id text not null,
  day_key     text not null,
  -- قيمة المؤشر × 100.
  open_index  bigint not null,
  close_index bigint not null,
  primary key (world_id, exchange_id, day_key),
  foreign key (world_id, exchange_id) references stock_exchanges (world_id, id) deferrable
);

create table stocks (
  id               uuid primary key,
  world_id         uuid not null,
  exchange_id      text not null,
  code             text not null check (code ~ '^[A-Z]{4}$'),
  name             text not null,
  sector           text not null,
  bio              text not null default '',
  -- شركة لاعبين مدرجة، وسجل ملاكها جدول company_shares نفسه.
  company_id       uuid references companies deferrable,
  seed             text not null,
  base_minor       bigint not null check (base_minor > 0),
  total_shares     bigint not null check (total_shares > 0),
  vol              integer not null check (vol between 10 and 400),
  payout_bps       integer not null check (payout_bps between 0 and 10000),
  status           text not null check (status in ('offering', 'listed', 'halted', 'delisted', 'cancelled')),
  halt_reason      text,
  last_minor       bigint check (last_minor > 0),
  fair_minor       bigint not null check (fair_minor > 0),
  fair_at          timestamptz not null,
  -- إقفال الجلسة السابقة، وحوله حدود سعر اليوم.
  prev_close_minor bigint not null check (prev_close_minor > 0),
  limit_bps        integer not null,
  day_key          text not null,
  open_minor       bigint,
  high_minor       bigint,
  low_minor        bigint,
  volume           bigint not null default 0,
  system_volume    bigint not null default 0,
  value_minor      bigint not null default 0,
  pressure_bps     double precision not null default 0,
  reported_no      integer not null default 0,
  ticked_at        timestamptz not null,
  listed_at        timestamptz,
  created_at       timestamptz not null,
  updated_at       timestamptz not null,
  unique (world_id, id),
  unique (world_id, code),
  foreign key (world_id, exchange_id) references stock_exchanges (world_id, id) deferrable
);
create unique index stocks_one_per_company on stocks (company_id)
  where status in ('offering', 'listed', 'halted');
create index stocks_tick on stocks (ticked_at) where status in ('listed', 'halted');

-- ملاك أسهم الشركات المدرجة من البداية. النظام مالك حقيقي له كمية محدودة، فلا بيع لغير مملوك.
create table stock_positions (
  world_id    uuid not null,
  stock_id    uuid not null references stocks deferrable,
  holder_kind text not null check (holder_kind in ('character', 'company', 'system')),
  holder_id   uuid not null,
  shares      bigint not null check (shares > 0),
  reserved    bigint not null default 0,
  cost_minor  bigint not null default 0,
  updated_at  timestamptz not null,
  primary key (stock_id, holder_kind, holder_id),
  check (reserved between 0 and shares)
);
create index stock_positions_by_holder on stock_positions (holder_kind, holder_id);

-- مجموع المملوك يساوي المصدر دائماً، قبل الصفقة وبعدها.
create function check_stock_positions() returns trigger language plpgsql as $$
declare
  target uuid := coalesce(new.stock_id, old.stock_id);
  held bigint;
  total bigint;
begin
  select total_shares into total from stocks where id = target and company_id is null;
  if total is null then return null; end if;
  select coalesce(sum(shares), 0) into held from stock_positions where stock_id = target;
  if held <> total then
    raise exception 'stock % shares % differ from issued %', target, held, total;
  end if;
  return null;
end $$;
create constraint trigger stock_positions_total after insert or update or delete on stock_positions
  deferrable initially deferred for each row execute function check_stock_positions();

-- مستثمرو النظام يصيرون ملاكاً في شركة لاعبين بعد الطرح العام فقط.
alter table company_shares drop constraint company_shares_holder_kind_check;
alter table company_shares add constraint company_shares_holder_kind_check
  check (holder_kind in ('character', 'company', 'system'));

-- الربح المحقق والتوزيعات لكل مالك، وتبقى بعد بيع آخر سهم.
create table stock_results (
  world_id        uuid not null,
  stock_id        uuid not null references stocks deferrable,
  holder_kind     text not null check (holder_kind in ('character', 'company')),
  holder_id       uuid not null,
  realised_minor  bigint not null default 0,
  dividends_minor bigint not null default 0,
  fees_minor      bigint not null default 0,
  updated_at      timestamptz not null,
  primary key (stock_id, holder_kind, holder_id)
);
create index stock_results_by_holder on stock_results (holder_kind, holder_id);

/* ---------- الأوامر والصفقات ---------- */
create table stock_orders (
  id           uuid primary key,
  -- ترتيب الوصول للخادم، وهو الحكم بين أمرين بنفس السعر.
  seq          bigint generated always as identity unique,
  world_id     uuid not null,
  stock_id     uuid not null,
  side         text not null check (side in ('buy', 'sell')),
  kind         text not null check (kind in ('limit', 'market')),
  source       text not null check (source in ('player', 'system')),
  party_kind   text check (party_kind in ('character', 'company')),
  party_id     uuid,
  placed_by    uuid,
  account_id   uuid references bank_accounts deferrable,
  quantity     bigint not null check (quantity > 0),
  filled       bigint not null default 0,
  -- سعر الحد، أو سقف الانزلاق المعلن لأمر السوق.
  price_minor  bigint not null check (price_minor > 0),
  spent_minor  bigint not null default 0,
  fee_minor    bigint not null default 0,
  hold_id      uuid references ledger_holds deferrable,
  status       text not null default 'open' check (status in ('open', 'filled', 'cancelled', 'expired')),
  close_reason text,
  expires_at   timestamptz,
  created_at   timestamptz not null,
  closed_at    timestamptz,
  check (filled between 0 and quantity),
  check ((source = 'player') = (party_id is not null and party_kind is not null and placed_by is not null)),
  foreign key (world_id, stock_id) references stocks (world_id, id) deferrable
);
create index stock_orders_book on stock_orders (stock_id, side, price_minor, seq) where status = 'open';
create index stock_orders_by_party on stock_orders (party_kind, party_id, created_at desc) where source = 'player';
create index stock_orders_expiring on stock_orders (expires_at) where status = 'open' and expires_at is not null;

create table stock_trades (
  id             uuid primary key,
  world_id       uuid not null,
  stock_id       uuid not null,
  price_minor    bigint not null check (price_minor > 0),
  shares         bigint not null check (shares > 0),
  -- player: طرفاها لاعبون، mixed: لاعب مع صانع السوق، system: تداول مستثمري النظام بينهم.
  source         text not null check (source in ('player', 'mixed', 'system')),
  buy_order_id   uuid,
  sell_order_id  uuid,
  buyer_kind     text,
  buyer_id       uuid,
  buyer_actor    uuid,
  seller_kind    text,
  seller_id      uuid,
  seller_actor   uuid,
  buyer_fee      bigint not null default 0,
  seller_fee     bigint not null default 0,
  transaction_id uuid,
  created_at     timestamptz not null,
  foreign key (world_id, stock_id) references stocks (world_id, id) deferrable
);
create index stock_trades_by_stock on stock_trades (stock_id, created_at desc);
create index stock_trades_by_buyer on stock_trades (buyer_id, created_at desc) where buyer_id is not null;
create index stock_trades_by_seller on stock_trades (seller_id, created_at desc) where seller_id is not null;

create table stock_candles (
  world_id      uuid not null,
  stock_id      uuid not null references stocks deferrable,
  day_key       text not null,
  open_minor    bigint not null,
  high_minor    bigint not null,
  low_minor     bigint not null,
  close_minor   bigint not null,
  volume        bigint not null,
  system_volume bigint not null,
  value_minor   bigint not null,
  primary key (stock_id, day_key)
);

create table stock_alerts (
  id           uuid primary key,
  world_id     uuid not null,
  character_id uuid not null,
  stock_id     uuid not null references stocks deferrable,
  direction    text not null check (direction in ('above', 'below')),
  price_minor  bigint not null check (price_minor > 0),
  created_at   timestamptz not null,
  fired_at     timestamptz,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create index stock_alerts_waiting on stock_alerts (stock_id) where fired_at is null;
create index stock_alerts_by_character on stock_alerts (character_id, created_at desc);

/* ---------- القوائم المالية والإفصاحات ---------- */
create table stock_reports (
  world_id       uuid not null,
  stock_id       uuid not null references stocks deferrable,
  no             integer not null,
  from_at        timestamptz not null,
  to_at          timestamptz not null,
  revenue_minor  bigint not null,
  profit_minor   bigint not null,
  assets_minor   bigint,
  debt_minor     bigint,
  dividend_minor bigint not null default 0,
  published_at   timestamptz not null,
  primary key (stock_id, no)
);

create table stock_news (
  id         uuid primary key,
  world_id   uuid not null,
  stock_id   uuid not null references stocks deferrable,
  kind       text not null check (kind in ('listing', 'results', 'dividend', 'owner', 'management', 'halt', 'trouble', 'offer')),
  title      text not null,
  body       text not null,
  created_at timestamptz not null
);
create index stock_news_by_stock on stock_news (stock_id, created_at desc);
create index stock_news_by_world on stock_news (world_id, created_at desc);

create table stock_dividends (
  id              uuid primary key,
  world_id        uuid not null,
  stock_id        uuid not null references stocks deferrable,
  -- إجمالي معلن على كل الأسهم المصدرة.
  total_minor     bigint not null check (total_minor > 0),
  record_at       timestamptz not null,
  status          text not null default 'announced' check (status in ('announced', 'paid', 'cancelled')),
  hold_id         uuid references ledger_holds deferrable,
  source_key      text not null,
  announced_at    timestamptz not null,
  closed_at       timestamptz,
  unique (stock_id, source_key)
);
create index stock_dividends_due on stock_dividends (record_at) where status = 'announced';

-- استحقاق واحد لكل مالك في كل توزيع مهما أُعيد التشغيل.
create table stock_dividend_payments (
  world_id     uuid not null,
  dividend_id  uuid not null references stock_dividends deferrable,
  holder_kind  text not null,
  holder_id    uuid not null,
  shares       bigint not null,
  amount_minor bigint not null,
  paid_at      timestamptz not null,
  primary key (dividend_id, holder_kind, holder_id)
);

/* ---------- الطرح العام ---------- */
create table stock_offers (
  id            uuid primary key,
  world_id      uuid not null,
  stock_id      uuid not null references stocks deferrable,
  company_id    uuid not null references companies deferrable,
  proposal_id   uuid not null unique,
  shares        bigint not null check (shares > 0),
  price_minor   bigint not null check (price_minor > 0),
  status        text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  demand_shares bigint not null default 0,
  system_shares bigint not null default 0,
  sold_shares   bigint not null default 0,
  opens_at      timestamptz not null,
  closes_at     timestamptz not null,
  closed_at     timestamptz,
  close_reason  text
);
create unique index stock_offers_open on stock_offers (company_id) where status = 'open';
create index stock_offers_due on stock_offers (closes_at) where status = 'open';

create table stock_subscriptions (
  id         uuid primary key,
  world_id   uuid not null,
  offer_id   uuid not null references stock_offers deferrable,
  party_kind text not null check (party_kind in ('character', 'company')),
  party_id   uuid not null,
  placed_by  uuid not null,
  account_id uuid references bank_accounts deferrable,
  shares     bigint not null check (shares > 0),
  allotted   bigint not null default 0,
  hold_id    uuid not null references ledger_holds deferrable,
  status     text not null default 'open' check (status in ('open', 'allotted', 'refunded', 'cancelled')),
  created_at timestamptz not null,
  closed_at  timestamptz,
  check (allotted between 0 and shares)
);
create unique index stock_subscriptions_one on stock_subscriptions (offer_id, party_kind, party_id) where status = 'open';
create index stock_subscriptions_by_party on stock_subscriptions (party_kind, party_id, created_at desc);

/* ---------- الرقابة ---------- */
-- اشتباه يراجعه شخص. لا يترتب عليه أي عقوبة من نفسه.
create table stock_flags (
  id          uuid primary key,
  world_id    uuid not null,
  stock_id    uuid not null references stocks deferrable,
  kind        text not null check (kind in ('circular', 'linked')),
  pair_key    text not null,
  day_key     text not null,
  parties     jsonb not null,
  shares      bigint not null,
  value_minor bigint not null,
  trades      integer not null,
  status      text not null default 'open' check (status in ('open', 'cleared', 'confirmed')),
  note        text,
  created_at  timestamptz not null,
  closed_at   timestamptz,
  unique (stock_id, kind, pair_key, day_key)
);
create index stock_flags_open on stock_flags (created_at desc) where status = 'open';
