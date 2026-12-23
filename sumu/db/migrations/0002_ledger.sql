-- سُمُوّ 0002: البنوك والحسابات والدفتر مزدوج القيد.
--
-- ما تضمنه القاعدة نفسها، بغض النظر عن كود الخادم:
--   1. الرصيد لا يتغير إلا بإدراج قيد. أي UPDATE مباشر على الرصيد أو المحجوز مرفوض.
--   2. كل معاملة لها قيدان فأكثر ومجموعها صفر لكل عملة، وإلا فشل الاعتماد كله.
--   3. لا يُضاف قيد لاحق إلى معاملة معتمدة.
--   4. المعاملات والقيود لا تُعدَّل ولا تُحذف. التصحيح معاملة عكس واحدة مرتبطة بالأصل.
--   5. المتاح = الدفتري − المحجوز، ولا يصبح سالباً إلا لحساب إصدار العملة.

create table banks (
  id         uuid primary key,
  world_id   uuid not null references worlds deferrable,
  code       text not null,
  name_ar    text not null,
  kind       text not null check (kind in ('system', 'private', 'player')),
  status     text not null check (status in ('open', 'restricted', 'closed')),
  created_at timestamptz not null,
  unique (world_id, id),
  unique (world_id, code)
);

create table ledger_accounts (
  id             uuid primary key,
  world_id       uuid not null references worlds deferrable,
  currency       text not null references currencies,
  -- customer = حساب بنكي للاعب. الباقي حسابات نظام، واحد لكل عملة وعالم.
  kind           text not null check (kind in ('customer', 'issuance', 'treasury', 'training_budget', 'fees', 'market')),
  balance_minor  bigint not null default 0,
  held_minor     bigint not null default 0 check (held_minor >= 0),
  version        bigint not null default 0,
  created_at     timestamptz not null,
  updated_at     timestamptz not null,
  unique (world_id, id),
  unique (id, currency),
  constraint ledger_accounts_available check (kind = 'issuance' or balance_minor - held_minor >= 0)
);
create unique index ledger_accounts_system on ledger_accounts (world_id, currency, kind) where kind <> 'customer';

create table bank_accounts (
  id                uuid primary key,
  world_id          uuid not null,
  bank_id           uuid not null,
  character_id      uuid not null,
  ledger_account_id uuid not null unique,
  account_no        text not null check (account_no ~ '^SU[0-9]{14}$'),
  name              text not null,
  type              text not null check (type in ('current', 'savings')),
  is_primary        boolean not null default false,
  status            text not null default 'open' check (status in ('open', 'frozen', 'closed')),
  opened_at         timestamptz not null,
  closed_at         timestamptz,
  unique (world_id, id),
  unique (world_id, account_no),
  foreign key (world_id, bank_id) references banks (world_id, id) deferrable,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable,
  foreign key (world_id, ledger_account_id) references ledger_accounts (world_id, id) deferrable,
  check ((status = 'closed') = (closed_at is not null))
);
create unique index bank_accounts_primary on bank_accounts (character_id) where is_primary;
create index bank_accounts_by_character on bank_accounts (character_id);

create table cards (
  id              uuid primary key,
  world_id        uuid not null,
  character_id    uuid not null,
  bank_account_id uuid not null,
  product         text not null,
  label           text not null,
  last4           text not null check (last4 ~ '^[0-9]{4}$'),
  is_free_basic   boolean not null default false,
  status          text not null default 'active' check (status in ('active', 'frozen', 'cancelled')),
  issued_at       timestamptz not null,
  updated_at      timestamptz not null,
  unique (world_id, id),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable,
  foreign key (world_id, bank_account_id) references bank_accounts (world_id, id) deferrable
);
create unique index cards_one_free_basic on cards (character_id) where is_free_basic;

create table ledger_transactions (
  id          uuid primary key,
  world_id    uuid not null references worlds deferrable,
  reference   text not null,
  kind        text not null check (kind ~ '^[a-z][a-z_]{2,39}$'),
  -- هوية الحدث الاقتصادي. الحدث نفسه لا يُقيَّد مرتين مهما أعيد التنفيذ.
  dedupe_key  text not null,
  reversal_of uuid unique,
  -- وقت حدوث الحدث داخل اللعبة، ووقت اعتماده في الدفتر.
  occurred_at timestamptz not null,
  posted_at   timestamptz not null,
  metadata    jsonb not null default '{}',
  xid         xid8 not null default pg_current_xact_id(),
  unique (world_id, id),
  unique (world_id, reference),
  unique (world_id, dedupe_key),
  foreign key (world_id, reversal_of) references ledger_transactions (world_id, id) deferrable
);
create index ledger_transactions_by_time on ledger_transactions (posted_at desc, id desc);

create table ledger_postings (
  id                  bigint generated always as identity primary key,
  world_id            uuid not null,
  transaction_id      uuid not null,
  account_id          uuid not null,
  currency            text not null,
  amount_minor        bigint not null check (amount_minor <> 0),
  -- يملؤهما المشغّل من الحساب المقفل، فلا يعتمدان على حساب الخادم.
  balance_after_minor bigint not null default 0,
  account_version     bigint not null default 0,
  -- كيف تظهر الحركة لصاحب هذا الحساب تحديداً.
  entry_kind          text not null,
  subject             text,
  counterparty_id     uuid,
  posted_at           timestamptz not null,
  unique (account_id, account_version),
  foreign key (world_id, transaction_id) references ledger_transactions (world_id, id) deferrable,
  foreign key (world_id, account_id) references ledger_accounts (world_id, id) deferrable,
  foreign key (account_id, currency) references ledger_accounts (id, currency) deferrable,
  foreign key (world_id, counterparty_id) references characters (world_id, id) deferrable
);
create index ledger_postings_by_transaction on ledger_postings (transaction_id);

create table ledger_holds (
  id           uuid primary key,
  world_id     uuid not null,
  account_id   uuid not null,
  amount_minor bigint not null check (amount_minor > 0),
  reason       text not null,
  source_key   text not null,
  status       text not null default 'active' check (status in ('active', 'captured', 'released')),
  expires_at   timestamptz not null,
  created_at   timestamptz not null,
  closed_at    timestamptz,
  unique (world_id, source_key),
  foreign key (world_id, account_id) references ledger_accounts (world_id, id) deferrable,
  check ((status = 'active') = (closed_at is null))
);
create index ledger_holds_active on ledger_holds (expires_at) where status = 'active';

create function ledger_guard_account() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.balance_minor <> 0 or new.held_minor <> 0 or new.version <> 0 then
      raise exception 'ledger: accounts start empty' using errcode = 'P0001';
    end if;
    return new;
  end if;
  if new.world_id <> old.world_id or new.currency <> old.currency or new.kind <> old.kind then
    raise exception 'ledger: account identity is immutable' using errcode = 'P0001';
  end if;
  -- العمق 1 = أمر مباشر. القيود والحجوزات تصل من مشغّلاتها بعمق أكبر.
  if pg_trigger_depth() < 2
     and (new.balance_minor, new.held_minor, new.version)
         is distinct from (old.balance_minor, old.held_minor, old.version) then
    raise exception 'ledger: balances change only through postings' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger ledger_accounts_guard before insert or update on ledger_accounts
  for each row execute function ledger_guard_account();

create function ledger_apply_posting() returns trigger language plpgsql as $$
declare
  opened_in xid8;
  acc record;
begin
  select xid into opened_in from ledger_transactions where id = new.transaction_id;
  if opened_in is distinct from pg_current_xact_id() then
    raise exception 'ledger: transaction % is already closed', new.transaction_id using errcode = 'P0001';
  end if;
  update ledger_accounts
     set balance_minor = balance_minor + new.amount_minor,
         version = version + 1,
         updated_at = new.posted_at
   where world_id = new.world_id and id = new.account_id
  returning balance_minor, version into acc;
  if not found then
    raise exception 'ledger: account % not in world %', new.account_id, new.world_id using errcode = 'P0001';
  end if;
  new.balance_after_minor := acc.balance_minor;
  new.account_version := acc.version;
  return new;
end $$;
create trigger ledger_postings_apply before insert on ledger_postings
  for each row execute function ledger_apply_posting();

create function ledger_check_balanced() returns trigger language plpgsql as $$
begin
  if (select count(*) from ledger_postings where transaction_id = new.id) < 2 then
    raise exception 'ledger: transaction % needs at least two postings', new.reference using errcode = 'P0001';
  end if;
  if exists (
    select 1 from ledger_postings where transaction_id = new.id
     group by currency having sum(amount_minor) <> 0
  ) then
    raise exception 'ledger: transaction % is not balanced', new.reference using errcode = 'P0001';
  end if;
  return null;
end $$;
create constraint trigger ledger_transactions_balanced after insert on ledger_transactions
  deferrable initially deferred for each row execute function ledger_check_balanced();

create function ledger_apply_hold() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'active' then
      raise exception 'ledger: a hold starts active' using errcode = 'P0001';
    end if;
    update ledger_accounts set held_minor = held_minor + new.amount_minor, updated_at = new.created_at
     where world_id = new.world_id and id = new.account_id;
    return new;
  end if;
  if (new.world_id, new.account_id, new.amount_minor, new.source_key)
     is distinct from (old.world_id, old.account_id, old.amount_minor, old.source_key)
     or (old.status <> 'active' and new.status <> old.status) then
    raise exception 'ledger: hold is immutable once closed' using errcode = 'P0001';
  end if;
  if old.status = 'active' and new.status <> 'active' then
    update ledger_accounts set held_minor = held_minor - old.amount_minor, updated_at = new.closed_at
     where world_id = old.world_id and id = old.account_id;
  end if;
  return new;
end $$;
create trigger ledger_holds_apply before insert or update on ledger_holds
  for each row execute function ledger_apply_hold();

-- سجل لا يُكتب فوقه. الاستثناء الوحيد حذف عالم عرض منتهٍ كاملاً عبر purge_demo_world.
create function refuse_history_change() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and tg_table_name <> 'audit_log'
     and current_setting('sumu.purging_world', true) = to_jsonb(old) ->> 'world_id'
     and exists (select 1 from worlds where id = (to_jsonb(old) ->> 'world_id')::uuid and kind = 'demo') then
    return old;
  end if;
  raise exception '% is append-only', tg_table_name using errcode = 'P0001';
end $$;
create trigger ledger_transactions_append_only before update or delete on ledger_transactions
  for each row execute function refuse_history_change();
create trigger ledger_postings_append_only before update or delete on ledger_postings
  for each row execute function refuse_history_change();
create trigger ledger_accounts_no_delete before delete on ledger_accounts
  for each row execute function refuse_history_change();

-- الفروقات: الرصيد المخزن مقابل مجموع القيود، والمحجوز مقابل الحجوزات الفعالة. الأصل أنها فارغة.
create view ledger_drift as
select a.id as account_id, a.world_id, a.kind, a.currency,
       a.balance_minor as stored_minor, coalesce(p.total, 0)::bigint as computed_minor,
       a.held_minor as stored_held_minor, coalesce(h.total, 0)::bigint as computed_held_minor
  from ledger_accounts a
  left join (select account_id, sum(amount_minor) as total from ledger_postings group by account_id) p
    on p.account_id = a.id
  left join (select account_id, sum(amount_minor) as total from ledger_holds where status = 'active' group by account_id) h
    on h.account_id = a.id
 where a.balance_minor <> coalesce(p.total, 0) or a.held_minor <> coalesce(h.total, 0);

create view ledger_unbalanced as
select t.id as transaction_id, t.world_id, t.reference, p.currency, sum(p.amount_minor)::bigint as sum_minor
  from ledger_transactions t join ledger_postings p on p.transaction_id = t.id
 group by t.id, t.world_id, t.reference, p.currency having sum(p.amount_minor) <> 0;

-- العرض النقدي: ما صدر، وما بيد اللاعبين، وما بحسابات النظام. الفرق صفر دائماً.
create view money_supply as
select w.kind as world_kind, a.currency,
       (-coalesce(sum(a.balance_minor) filter (where a.kind = 'issuance'), 0))::bigint as issued_minor,
       coalesce(sum(a.balance_minor) filter (where a.kind = 'customer'), 0)::bigint as players_minor,
       coalesce(sum(a.balance_minor) filter (where a.kind not in ('customer', 'issuance')), 0)::bigint as system_minor,
       coalesce(sum(a.balance_minor), 0)::bigint as imbalance_minor
  from ledger_accounts a join worlds w on w.id = a.world_id
 group by w.kind, a.currency;
