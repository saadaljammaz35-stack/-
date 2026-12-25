-- مؤشرات الاقتصاد للإدارة: من وين دخلت الفلوس على اللاعبين ووين راحت، يوم بيوم بتوقيت الرياض.
-- تنحسب مرة وحدة بعد نهاية اليوم من الدفتر نفسه، فما تتغير بعدها ولا تثقّل القراءة.
create table economy_days (
  world_id       uuid not null references worlds deferrable,
  day_key        text not null check (day_key ~ '^\d{4}-\d{2}-\d{2}$'),
  -- لاعبين فتحوا اللعبة خلال اليوم أو بعده بقليل.
  active_players integer not null check (active_players >= 0),
  recorded_at    timestamptz not null,
  primary key (world_id, day_key)
);

-- صافي كل نوع حركة على حسابات اللاعبين وشركاتهم وأنديتهم. اللي ينتقل بينهم صافيه صفر من نفسه.
create table economy_flows (
  world_id  uuid not null,
  day_key   text not null,
  currency  text not null references currencies,
  kind      text not null,
  entries   integer not null check (entries > 0),
  net_minor bigint not null,
  primary key (world_id, day_key, currency, kind),
  foreign key (world_id, day_key) references economy_days deferrable
);

-- مجموع اللي معهم بنهاية اليوم، لكل عملة.
create table economy_supply (
  world_id uuid not null,
  day_key  text not null,
  currency text not null references currencies,
  minor    bigint not null,
  primary key (world_id, day_key, currency),
  foreign key (world_id, day_key) references economy_days deferrable
);
