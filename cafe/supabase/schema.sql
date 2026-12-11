-- ═══════════════════════════════════════════════════════════════
--  قاعدة بيانات موقع الكوفي — Supabase
--  شغّل هذا الملف كامل مرة وحدة من: Supabase → SQL Editor → New query → Run
--  آمن لإعادة التشغيل (ما يمسح بيانات موجودة).
-- ═══════════════════════════════════════════════════════════════

create extension if not exists pgcrypto;

-- ── الصلاحيات ──
-- الموظف/المدير يتحدد من app_metadata.role في حسابه (ما يقدر المستخدم يغيرها بنفسه)
create or replace function public.is_staff() returns boolean
language sql stable set search_path = public as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') in ('staff', 'admin')
$$;

create or replace function public.is_admin() returns boolean
language sql stable set search_path = public as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
$$;

-- تاريخ اليوم بتوقيت الكوفي
create or replace function public.cafe_today() returns date
language sql stable set search_path = public as $$
  select (now() at time zone 'Asia/Riyadh')::date
$$;

-- ── الجداول ──
create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  queue_open boolean not null default true,
  ordering_open boolean not null default true,
  booking_open boolean not null default true,
  grace_minutes int not null default 5 check (grace_minutes between 1 and 60),
  minutes_per_party int not null default 6 check (minutes_per_party between 1 and 60),
  prep_minutes int not null default 5 check (prep_minutes between 1 and 120),
  slot_capacity int not null default 6 check (slot_capacity between 1 and 100),
  loyalty_goal int not null default 8 check (loyalty_goal between 2 and 50),
  notice text not null default '' check (char_length(notice) <= 200),
  updated_at timestamptz not null default now()
);
insert into public.settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.menu_items (
  id text primary key check (id ~ '^[a-z0-9-]{1,40}$'),
  name text not null check (char_length(name) between 1 and 60),
  description text not null default '' check (char_length(description) <= 200),
  category text not null check (category in ('hot', 'cold', 'sweets')),
  price numeric(8, 2) not null check (price >= 0 and price < 10000),
  art text not null default 'hot' check (art in ('hot', 'iced', 'cake', 'croissant', 'cookie', 'dallah')),
  color text not null default '#c9a27e' check (color ~ '^#[0-9a-fA-F]{6}$'),
  available boolean not null default true,
  featured boolean not null default false,
  sort int not null default 0
);

create table if not exists public.customers (
  phone text primary key check (phone ~ '^05[0-9]{8}$'),
  name text not null default '' check (char_length(name) <= 40),
  stamps int not null default 0 check (stamps >= 0),
  rewards int not null default 0 check (rewards >= 0),
  visits int not null default 0 check (visits >= 0),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);

create sequence if not exists public.order_code_seq start 1001;
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  name text not null check (char_length(name) between 2 and 40),
  phone text not null check (phone ~ '^05[0-9]{8}$'),
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  total numeric(10, 2) not null check (total >= 0),
  pickup text not null default 'asap' check (pickup ~ '^(asap|[0-2][0-9]:[0-5][0-9])$'),
  note text not null default '' check (char_length(note) <= 200),
  status text not null default 'new' check (status in ('new', 'preparing', 'ready', 'done', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists orders_created_idx on public.orders (created_at desc);

create sequence if not exists public.booking_code_seq start 101;
create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  name text not null check (char_length(name) between 2 and 40),
  phone text not null check (phone ~ '^05[0-9]{8}$'),
  day date not null,
  time text not null check (time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  party int not null check (party between 1 and 20),
  area text not null default 'any' check (area in ('indoor', 'outdoor', 'any')),
  note text not null default '' check (char_length(note) <= 200),
  status text not null default 'confirmed' check (status in ('confirmed', 'seated', 'cancelled', 'no_show')),
  created_at timestamptz not null default now()
);
create index if not exists bookings_day_idx on public.bookings (day, time);

create table if not exists public.queue (
  id uuid primary key default gen_random_uuid(),
  day date not null default public.cafe_today(),
  number int not null,
  code text not null,
  name text not null check (char_length(name) between 2 and 40),
  phone text not null check (phone ~ '^05[0-9]{8}$'),
  party int not null check (party between 1 and 20),
  status text not null default 'waiting' check (status in ('waiting', 'called', 'seated', 'cancelled', 'expired')),
  created_at timestamptz not null default now(),
  called_at timestamptz,
  closed_at timestamptz,
  unique (day, number)
);
create index if not exists queue_day_idx on public.queue (day, status);

create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 40),
  rating int not null check (rating between 1 and 5),
  comment text not null default '' check (char_length(comment) <= 400),
  visible boolean not null default true,
  created_at timestamptz not null default now()
);

-- ── تريقرات: أوقات من الخادم + الأختام ──
create or replace function public.queue_times() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- كل نداء (أو إعادة نداء) يبدأ المهلة من جديد
  if new.status = 'called' then
    new.called_at := now();
    new.closed_at := null;
  elsif new.status = 'waiting' then
    new.called_at := null;
    new.closed_at := null;
  elsif new.status in ('seated', 'cancelled', 'expired') and old.status not in ('seated', 'cancelled', 'expired') then
    new.closed_at := coalesce(new.closed_at, now());
  end if;
  if new.status = 'seated' and old.status <> 'seated' then
    update customers set visits = visits + 1, last_seen = now() where phone = new.phone;
  end if;
  return new;
end $$;
drop trigger if exists queue_times on public.queue;
create trigger queue_times before update of status on public.queue for each row execute function public.queue_times();

create or replace function public.order_done() returns trigger
language plpgsql security definer set search_path = public as $$
declare goal int;
begin
  new.updated_at := now();
  if new.status = 'done' and old.status <> 'done' then
    select loyalty_goal into goal from settings where id = 1;
    insert into customers (phone, name) values (new.phone, new.name) on conflict (phone) do nothing;
    update customers
       set stamps = (stamps + 1) % goal,
           rewards = rewards + (stamps + 1) / goal,
           visits = visits + 1,
           last_seen = now()
     where phone = new.phone;
  end if;
  return new;
end $$;
drop trigger if exists order_done on public.orders;
create trigger order_done before update of status on public.orders for each row execute function public.order_done();

create or replace function public.booking_seated() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'seated' and old.status <> 'seated' then
    update customers set visits = visits + 1, last_seen = now() where phone = new.phone;
  end if;
  return new;
end $$;
drop trigger if exists booking_seated on public.bookings;
create trigger booking_seated before update of status on public.bookings for each row execute function public.booking_seated();

-- ── دوال داخلية ──
create or replace function public.touch_customer(p_phone text, p_name text) returns void
language sql security definer set search_path = public as $$
  insert into customers (phone, name) values (p_phone, p_name)
  on conflict (phone) do update set name = excluded.name, last_seen = now()
$$;

create or replace function public.clean_text(p text, p_max int) returns text
language sql immutable as $$
  select left(regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g'), p_max)
$$;

-- أي رقم نودي وانتهت مهلته يتحول "انتهت المهلة"
create or replace function public.expire_called() returns void
language sql security definer set search_path = public as $$
  update queue q set status = 'expired', closed_at = q.called_at + make_interval(mins => s.grace_minutes)
    from settings s
   where s.id = 1 and q.status = 'called' and q.called_at + make_interval(mins => s.grace_minutes) < now()
$$;

-- ── دوال العملاء (تشتغل بدون تسجيل دخول) ──
create or replace function public.place_order(p_name text, p_phone text, p_items jsonb, p_pickup text, p_note text)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_name text := clean_text(p_name, 40);
  v_lines jsonb := '[]'::jsonb;
  v_total numeric := 0;
  v_item jsonb; v_qty int; m menu_items;
  v_id uuid; v_code text;
begin
  if not (select ordering_open from settings where id = 1) then raise exception 'الطلب المسبق متوقف مؤقتًا، تقدر تطلب من الكاشير'; end if;
  if char_length(v_name) < 2 then raise exception 'اكتب اسمك (حرفين على الأقل)'; end if;
  if p_phone !~ '^05[0-9]{8}$' then raise exception 'رقم الجوال غير صحيح، اكتبه بهذا الشكل 05XXXXXXXX'; end if;
  if coalesce(p_pickup, '') !~ '^(asap|[0-2][0-9]:[0-5][0-9])$' then raise exception 'وقت الاستلام غير صحيح'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 30 then raise exception 'السلة فاضية'; end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    select * into m from menu_items where id = v_item ->> 'id' and available;
    if not found then raise exception 'أحد الأصناف غير متوفر حاليًا، حدّث السلة'; end if;
    v_qty := floor(coalesce((v_item ->> 'qty')::numeric, 0));
    if v_qty < 1 or v_qty > 20 then raise exception 'الكمية غير صحيحة'; end if;
    v_lines := v_lines || jsonb_build_object('id', m.id, 'name', m.name, 'price', m.price, 'qty', v_qty);
    v_total := v_total + m.price * v_qty;
  end loop;
  v_code := '#' || nextval('order_code_seq');
  insert into orders (code, name, phone, items, total, pickup, note)
  values (v_code, v_name, p_phone, v_lines, v_total, p_pickup, clean_text(p_note, 200))
  returning id into v_id;
  perform touch_customer(p_phone, v_name);
  return json_build_object('id', v_id, 'code', v_code);
end $$;

create or replace function public.get_order(p_id uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('id', id, 'code', code, 'name', name, 'items', items, 'total', total, 'pickup', pickup,
                           'status', status, 'created_at', created_at)
    from orders where id = p_id
$$;

create or replace function public.slot_availability(p_day date) returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_object_agg(time, n), '{}'::json)
    from (select time, count(*) n from bookings where day = p_day and status in ('confirmed', 'seated') group by time) x
$$;

create or replace function public.create_booking(p_name text, p_phone text, p_day date, p_time text, p_party int, p_area text, p_note text)
returns json language plpgsql security definer set search_path = public as $$
declare
  s settings; v_name text := clean_text(p_name, 40); v_now text; v_taken int; v_id uuid; v_code text;
begin
  select * into s from settings where id = 1;
  if not s.booking_open then raise exception 'الحجز متوقف مؤقتًا'; end if;
  if char_length(v_name) < 2 then raise exception 'اكتب اسمك (حرفين على الأقل)'; end if;
  if p_phone !~ '^05[0-9]{8}$' then raise exception 'رقم الجوال غير صحيح، اكتبه بهذا الشكل 05XXXXXXXX'; end if;
  if p_day is null or p_day < cafe_today() or p_day > cafe_today() + 14 then raise exception 'اختر يوم الحجز'; end if;
  if coalesce(p_time, '') !~ '^[0-2][0-9]:[0-5][0-9]$' then raise exception 'اختر وقت الحجز'; end if;
  v_now := to_char(now() at time zone 'Asia/Riyadh', 'HH24:MI');
  if p_day = cafe_today() and p_time <= v_now then raise exception 'هذا الوقت فات، اختر وقت لاحق'; end if;
  if p_party is null or p_party < 1 or p_party > 20 then raise exception 'عدد الأشخاص غير صحيح'; end if;
  if p_area not in ('indoor', 'outdoor', 'any') then raise exception 'اختر الجلسة'; end if;
  perform pg_advisory_xact_lock(hashtext('booking:' || p_day || p_time));
  if exists (select 1 from bookings where day = p_day and time = p_time and phone = p_phone and status in ('confirmed', 'seated')) then
    raise exception 'عندك حجز بنفس الموعد';
  end if;
  select count(*) into v_taken from bookings where day = p_day and time = p_time and status in ('confirmed', 'seated');
  if v_taken >= s.slot_capacity then raise exception 'هذا الموعد اكتمل، جرّب وقت ثاني'; end if;
  v_code := 'B-' || nextval('booking_code_seq');
  insert into bookings (code, name, phone, day, time, party, area, note)
  values (v_code, v_name, p_phone, p_day, p_time, p_party, p_area, clean_text(p_note, 200))
  returning id into v_id;
  perform touch_customer(p_phone, v_name);
  return json_build_object('id', v_id, 'code', v_code);
end $$;

create or replace function public.get_booking(p_id uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('id', id, 'code', code, 'name', name, 'day', day, 'time', time, 'party', party, 'area', area, 'status', status)
    from bookings where id = p_id
$$;

create or replace function public.queue_status() returns json
language plpgsql security definer set search_path = public as $$
declare s settings; n int;
begin
  perform expire_called();
  select * into s from settings where id = 1;
  select count(*) into n from queue where day = cafe_today() and status = 'waiting';
  return json_build_object('open', s.queue_open, 'waiting', n, 'est_minutes', n * s.minutes_per_party);
end $$;

create or replace function public.join_queue(p_name text, p_phone text, p_party int) returns json
language plpgsql security definer set search_path = public as $$
declare v_name text := clean_text(p_name, 40); t queue; n int;
begin
  if not (select queue_open from settings where id = 1) then raise exception 'قائمة الانتظار مقفلة حاليًا'; end if;
  if char_length(v_name) < 2 then raise exception 'اكتب اسمك (حرفين على الأقل)'; end if;
  if p_phone !~ '^05[0-9]{8}$' then raise exception 'رقم الجوال غير صحيح، اكتبه بهذا الشكل 05XXXXXXXX'; end if;
  if p_party is null or p_party < 1 or p_party > 20 then raise exception 'عدد الأشخاص غير صحيح'; end if;
  perform expire_called();
  perform pg_advisory_xact_lock(hashtext('queue'));
  select * into t from queue where day = cafe_today() and phone = p_phone and status in ('waiting', 'called') limit 1;
  if found then return json_build_object('id', t.id, 'code', t.code, 'existing', true); end if;
  select coalesce(max(number), 0) + 1 into n from queue where day = cafe_today();
  insert into queue (day, number, code, name, phone, party)
  -- 'N' هي بادئة أرقام الانتظار، خلّها نفس ticketPrefix في config.js
  values (cafe_today(), n, 'N-' || lpad(n::text, 2, '0'), v_name, p_phone, p_party)
  returning * into t;
  perform touch_customer(p_phone, v_name);
  return json_build_object('id', t.id, 'code', t.code);
end $$;

create or replace function public.get_ticket(p_id uuid) returns json
language plpgsql security definer set search_path = public as $$
declare t queue; s settings; ahead int := 0;
begin
  perform expire_called();
  select * into t from queue where id = p_id;
  if not found then return null; end if;
  select * into s from settings where id = 1;
  if t.status = 'waiting' then
    select count(*) into ahead from queue where day = t.day and status = 'waiting' and number < t.number;
  end if;
  return json_build_object('id', t.id, 'code', t.code, 'name', t.name, 'phone', t.phone, 'party', t.party, 'status', t.status,
    'created_at', t.created_at, 'called_at', t.called_at, 'closed_at', t.closed_at, 'ahead', ahead,
    'grace_minutes', s.grace_minutes, 'minutes_per_party', s.minutes_per_party, 'server_now', now());
end $$;

create or replace function public.find_ticket(p_phone text) returns uuid
language sql stable security definer set search_path = public as $$
  select id from queue where day = cafe_today() and phone = p_phone
   order by (status in ('waiting', 'called')) desc, number desc limit 1
$$;

create or replace function public.cancel_ticket(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update queue set status = 'cancelled' where id = p_id and status in ('waiting', 'called')
$$;

create or replace function public.get_loyalty(p_phone text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('name', split_part(c.name, ' ', 1), 'stamps', c.stamps, 'rewards', c.rewards, 'goal', s.loyalty_goal)
    from customers c, settings s where c.phone = p_phone and s.id = 1
$$;

-- ── دوال الموظفين ──
create or replace function public.add_stamps(p_phone text, p_n int) returns void
language plpgsql security definer set search_path = public as $$
declare goal int;
begin
  if not is_staff() then raise exception 'غير مصرح'; end if;
  if p_phone !~ '^05[0-9]{8}$' then raise exception 'رقم الجوال غير صحيح'; end if;
  if p_n < 1 or p_n > 20 then raise exception 'عدد غير صحيح'; end if;
  select loyalty_goal into goal from settings where id = 1;
  insert into customers (phone) values (p_phone) on conflict (phone) do nothing;
  update customers set stamps = (stamps + p_n) % goal, rewards = rewards + (stamps + p_n) / goal, last_seen = now() where phone = p_phone;
end $$;

create or replace function public.redeem_reward(p_phone text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_staff() then raise exception 'غير مصرح'; end if;
  update customers set rewards = rewards - 1 where phone = p_phone and rewards > 0;
  if not found then raise exception 'ما عنده مكافآت متاحة'; end if;
end $$;

-- ── صلاحيات تنفيذ الدوال ──
revoke execute on function public.touch_customer(text, text) from public, anon, authenticated;
revoke execute on function public.queue_times() from public, anon, authenticated;
revoke execute on function public.order_done() from public, anon, authenticated;
revoke execute on function public.booking_seated() from public, anon, authenticated;
grant execute on function public.place_order(text, text, jsonb, text, text), public.get_order(uuid),
  public.slot_availability(date), public.create_booking(text, text, date, text, int, text, text), public.get_booking(uuid),
  public.queue_status(), public.join_queue(text, text, int), public.get_ticket(uuid), public.find_ticket(text),
  public.cancel_ticket(uuid), public.get_loyalty(text), public.expire_called()
  to anon, authenticated;
grant execute on function public.add_stamps(text, int), public.redeem_reward(text) to authenticated;

-- ── حماية الصفوف (RLS) ──
alter table public.settings enable row level security;
alter table public.menu_items enable row level security;
alter table public.customers enable row level security;
alter table public.orders enable row level security;
alter table public.bookings enable row level security;
alter table public.queue enable row level security;
alter table public.reviews enable row level security;

drop policy if exists settings_read on public.settings;
create policy settings_read on public.settings for select using (true);
drop policy if exists settings_admin on public.settings;
create policy settings_admin on public.settings for update to authenticated using (is_admin()) with check (is_admin());
-- الموظف يقدر يفتح ويقفل قائمة الانتظار فقط (يتحقق منها التريقر تحت)
drop policy if exists settings_staff on public.settings;
create policy settings_staff on public.settings for update to authenticated using (is_staff()) with check (is_staff());

create or replace function public.settings_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if not is_admin() and (to_jsonb(new) - 'queue_open' - 'updated_at') <> (to_jsonb(old) - 'queue_open' - 'updated_at') then
    raise exception 'هذا التعديل للإدارة فقط';
  end if;
  return new;
end $$;
drop trigger if exists settings_guard on public.settings;
create trigger settings_guard before update on public.settings for each row execute function public.settings_guard();
revoke execute on function public.settings_guard() from public, anon, authenticated;

drop policy if exists menu_read on public.menu_items;
create policy menu_read on public.menu_items for select using (true);
drop policy if exists menu_admin on public.menu_items;
create policy menu_admin on public.menu_items for all to authenticated using (is_admin()) with check (is_admin());

drop policy if exists customers_staff on public.customers;
create policy customers_staff on public.customers for select to authenticated using (is_staff());

drop policy if exists orders_staff_read on public.orders;
create policy orders_staff_read on public.orders for select to authenticated using (is_staff());
drop policy if exists orders_staff_update on public.orders;
create policy orders_staff_update on public.orders for update to authenticated using (is_staff()) with check (is_staff());

drop policy if exists bookings_staff_read on public.bookings;
create policy bookings_staff_read on public.bookings for select to authenticated using (is_staff());
drop policy if exists bookings_staff_update on public.bookings;
create policy bookings_staff_update on public.bookings for update to authenticated using (is_staff()) with check (is_staff());

drop policy if exists queue_staff_read on public.queue;
create policy queue_staff_read on public.queue for select to authenticated using (is_staff());
drop policy if exists queue_staff_update on public.queue;
create policy queue_staff_update on public.queue for update to authenticated using (is_staff()) with check (is_staff());

drop policy if exists reviews_read on public.reviews;
create policy reviews_read on public.reviews for select using (visible or is_admin());
drop policy if exists reviews_insert on public.reviews;
create policy reviews_insert on public.reviews for insert to anon, authenticated with check (visible);
drop policy if exists reviews_admin_update on public.reviews;
create policy reviews_admin_update on public.reviews for update to authenticated using (is_admin()) with check (is_admin());
drop policy if exists reviews_admin_delete on public.reviews;
create policy reviews_admin_delete on public.reviews for delete to authenticated using (is_admin());

-- الموظف يعدّل الحالة فقط، ما يغيّر المبلغ أو بيانات العميل
revoke update on public.orders from anon, authenticated;
grant update (status) on public.orders to authenticated;
revoke update on public.bookings from anon, authenticated;
grant update (status) on public.bookings to authenticated;
revoke update on public.queue from anon, authenticated;
grant update (status) on public.queue to authenticated;
revoke insert, update, delete on public.customers from anon, authenticated;
revoke insert, update, delete on public.orders, public.bookings, public.queue from anon;
revoke insert, delete on public.orders, public.bookings, public.queue from authenticated;

-- ── التحديث اللحظي للوحة الموظف ──
do $$
begin
  alter publication supabase_realtime add table public.orders, public.queue, public.bookings;
exception when duplicate_object or undefined_object then null;
end $$;

-- ── المنيو الافتراضي (عدّله بعدين من لوحة الإدارة) ──
insert into public.menu_items (id, category, name, description, price, art, color, featured, sort) values
  ('espresso', 'hot', 'إسبريسو', 'شوت مركّز من محصول اليوم', 9, 'hot', '#5b3a26', false, 0),
  ('cortado', 'hot', 'كورتادو', 'إسبريسو مع حليب مبخّر بنفس الكمية', 14, 'hot', '#9a6a45', false, 1),
  ('flat-white', 'hot', 'فلات وايت', 'دبل شوت مع حليب ناعم', 16, 'hot', '#b4875f', true, 2),
  ('latte', 'hot', 'لاتيه', 'إسبريسو وحليب كريمي ورغوة خفيفة', 17, 'hot', '#c9a27e', false, 3),
  ('v60', 'hot', 'قهوة مقطّرة V60', 'محصول إثيوبي بنكهات زهرية وتوتية', 19, 'hot', '#7a4b2c', true, 4),
  ('saudi-coffee', 'hot', 'قهوة سعودية', 'دلّة صغيرة بالهيل والزعفران مع تمر', 22, 'dallah', '#d9b45a', false, 5),
  ('iced-spanish', 'cold', 'سبانش لاتيه بارد', 'إسبريسو وحليب محلّى بالكراميل', 19, 'iced', '#c08a5b', true, 6),
  ('iced-latte', 'cold', 'آيس لاتيه', 'إسبريسو على حليب بارد وثلج', 18, 'iced', '#b98d68', false, 7),
  ('cold-brew', 'cold', 'كولد برو', 'منقوعة ١٨ ساعة، ناعمة وقليلة الحموضة', 17, 'iced', '#4a2d1c', false, 8),
  ('iced-matcha', 'cold', 'ماتشا لاتيه بارد', 'ماتشا ياباني مع حليب', 21, 'iced', '#8fae6b', false, 9),
  ('date-cake', 'sweets', 'كيكة التمر', 'دافئة مع صوص التوفي', 18, 'cake', '#7b4a2a', true, 10),
  ('san-sebastian', 'sweets', 'سان سباستيان', 'تشيز كيك محروق مع صوص بستاشيو', 24, 'cake', '#e7c48d', false, 11),
  ('croissant', 'sweets', 'كرواسون زبدة', 'مخبوز كل صباح', 12, 'croissant', '#d79b4f', false, 12),
  ('cookie', 'sweets', 'كوكيز شوكولاتة', 'طري من الداخل ومقرمش الأطراف', 10, 'cookie', '#c48a4e', false, 13)
on conflict (id) do nothing;
