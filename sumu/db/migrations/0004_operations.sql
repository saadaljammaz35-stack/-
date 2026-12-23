-- سُمُوّ 0004: الإعدادات بإصداراتها، والمهام المجدولة، والإدارة، وسجل التدقيق، والمطابقة.

create table economy_settings (
  key            text not null,
  version        integer not null check (version > 0),
  value          jsonb not null,
  status         text not null check (status in ('approved', 'proposed')),
  effective_from timestamptz not null,
  created_by     uuid,
  reason         text,
  created_at     timestamptz not null,
  primary key (key, version)
);

create table jobs (
  id           uuid primary key,
  kind         text not null,
  -- نوع الحدث والمورد والفترة. الحدث نفسه لا يُجدول مرتين.
  dedupe_key   text not null unique,
  world_id     uuid references worlds deferrable,
  payload      jsonb not null default '{}',
  status       text not null default 'queued' check (status in ('queued', 'running', 'done', 'dead')),
  run_at       timestamptz not null,
  attempts     integer not null default 0,
  max_attempts integer not null default 8,
  locked_by    text,
  locked_until timestamptz,
  last_error   text,
  created_at   timestamptz not null,
  started_at   timestamptz,
  finished_at  timestamptz,
  check ((status = 'running') = (locked_until is not null))
);
create index jobs_due on jobs (run_at) where status = 'queued';
create index jobs_expired_lease on jobs (locked_until) where status = 'running';

create table worker_heartbeats (
  worker_id text primary key,
  seen_at   timestamptz not null
);

create table reconciliation_runs (
  id          uuid primary key,
  checked_at  timestamptz not null,
  accounts    integer not null,
  drifted     integer not null,
  unbalanced  integer not null,
  details     jsonb not null
);
create index reconciliation_runs_latest on reconciliation_runs (checked_at desc);

create table admin_users (
  id            uuid primary key,
  login_name    text not null unique check (login_name = lower(login_name)),
  display_name  text not null,
  password_hash text not null,
  roles         text[] not null check (cardinality(roles) > 0 and roles <@ array['owner', 'finance', 'support', 'content', 'events', 'auditor']),
  origin        text not null check (origin in ('admin', 'dev')),
  status        text not null default 'active' check (status in ('active', 'disabled')),
  created_at    timestamptz not null
);

create table admin_sessions (
  id         uuid primary key,
  admin_id   uuid not null references admin_users,
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  created_at timestamptz not null,
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create table audit_log (
  id         bigint generated always as identity primary key,
  admin_id   uuid references admin_users,
  action     text not null,
  target     text,
  reason     text,
  details    jsonb not null default '{}',
  created_at timestamptz not null
);
create trigger audit_log_append_only before update or delete on audit_log
  for each row execute function refuse_history_change();
create trigger economy_settings_append_only before update or delete on economy_settings
  for each row execute function refuse_history_change();

-- يحذف عالم عرض منتهياً بكل بياناته. يرفض أي عالم لعب، ويرفض عالماً لم ينتهِ.
-- الجداول تُكتشف من عمود world_id، فلا يُنسى جدول يُضاف في مرحلة لاحقة.
create function purge_demo_world(target uuid, at timestamptz) returns void language plpgsql as $$
declare
  tab text;
  visitors uuid[];
begin
  perform 1 from worlds where id = target and kind = 'demo' and expires_at <= at for update;
  if not found then
    raise exception 'purge: world % is not an expired demo', target using errcode = 'P0001';
  end if;
  perform set_config('sumu.purging_world', target::text, true);
  set constraints all deferred;
  select coalesce(array_agg(user_id), '{}') into visitors from characters where world_id = target;
  for tab in
    select c.table_name from information_schema.columns c
      join information_schema.tables t using (table_schema, table_name)
     where c.table_schema = current_schema() and c.column_name = 'world_id' and t.table_type = 'BASE TABLE'
  loop
    execute format('delete from %I where world_id = $1', tab) using target;
  end loop;
  delete from users where origin = 'demo' and id = any (visitors);
  delete from worlds where id = target;
  perform set_config('sumu.purging_world', '', true);
end $$;
