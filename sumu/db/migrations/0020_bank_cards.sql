/* ---------- القسم 10: بطاقات كل بنك ---------- */

-- اسم الفئة وشروطها ومزاياها عند البنك. غياب الصف يعني شروط البنك المركزي المرجعية، والرسم من
-- «أسعار البنك» المعلنة. التعديل يسري على البطاقات الجديدة فقط.
create table bank_cards (
  world_id          uuid not null,
  bank_id           uuid not null,
  product           text not null check (product in ('gold', 'signature')),
  name              text not null check (char_length(name) between 2 and 24),
  cashback_bps      integer not null check (cashback_bps between 0 and 1000),
  max_daily_minor   bigint not null check (max_daily_minor > 0),
  min_wealth_minor  bigint not null check (min_wealth_minor >= 0),
  offered           boolean not null default true,
  changed_by        uuid,
  updated_at        timestamptz not null,
  primary key (bank_id, product),
  foreign key (world_id, bank_id) references banks (world_id, id) deferrable
);

-- شروط البطاقة وقت إصدارها: ما تتغير على صاحبها. فاضي يعني البطاقة العادية بشروطها المرجعية.
alter table cards
  add column product_name    text,
  add column max_daily_minor bigint check (max_daily_minor > 0),
  add column cashback_bps    integer check (cashback_bps between 0 and 1000);

-- البنك اللي دفع الاسترجاع النقدي من ماله، ويرجع له إذا انردت العملية.
alter table card_charges add column cashback_bank_id uuid;
