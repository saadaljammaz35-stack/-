/* القضاء والأمن داخل اللعبة (القسم 24): قضايا بأدلة من السجلات، وأحكام مسببة، وصلح موثق، وبلاغات بمسارين. */

create table court_cases (
  id             uuid primary key,
  world_id       uuid not null references worlds,
  reference      text not null unique,
  court          text not null check (court in ('commercial', 'labour', 'property', 'finance', 'criminal')),
  claim          text not null check (claim in ('wages', 'rent', 'shipment', 'hidden_accident', 'double_transfer',
                                                'late_fee', 'building_delay', 'fine_review', 'conduct')),
  -- السجل الذي بدأت منه الدعوى: ذمة، شحنة، صفقة، حوالة، تمويل، مرحلة بناء، مخالفة، أو بلاغ.
  subject_id     uuid not null,
  title          text not null,
  plaintiff_kind text not null check (plaintiff_kind in ('character', 'company', 'system')),
  plaintiff_id   uuid,
  plaintiff_name text not null,
  defendant_kind text not null check (defendant_kind in ('character', 'company', 'system')),
  defendant_id   uuid,
  defendant_name text not null,
  currency       text not null references currencies,
  asked_minor    bigint not null check (asked_minor >= 0),
  statement      text not null,
  -- وقائع ثابتة وقت فتح الملف، مثل نتيجة التحقيق.
  facts          jsonb not null default '{}',
  reply          text,
  admitted       boolean not null default false,
  replied_at     timestamptz,
  status         text not null check (status in ('reply', 'hearing', 'judged', 'appeal', 'enforcing', 'closed', 'settled', 'withdrawn')),
  -- متى تتحرك القضية لخطوتها التالية بدون تدخل أحد.
  next_at        timestamptz,
  plaintiff_ok   boolean not null default false,
  defendant_ok   boolean not null default false,
  appealed_by    text check (appealed_by in ('plaintiff', 'defendant')),
  appeal_note    text,
  award_minor    bigint check (award_minor >= 0),
  paid_minor     bigint not null default 0 check (paid_minor >= 0),
  pay_by         timestamptz,
  close_reason   text,
  created_by     uuid,
  created_at     timestamptz not null,
  updated_at     timestamptz not null,
  closed_at      timestamptz,
  unique (world_id, id),
  check ((plaintiff_kind = 'system') = (plaintiff_id is null)),
  check ((defendant_kind = 'system') = (defendant_id is null))
);
-- الموضوع الواحد ما يُنظر مرتين.
create unique index court_cases_once on court_cases (world_id, claim, subject_id) where status <> 'withdrawn';
create index court_cases_due on court_cases (next_at) where next_at is not null;
create index court_cases_by_plaintiff on court_cases (plaintiff_id, created_at desc) where plaintiff_id is not null;
create index court_cases_by_defendant on court_cases (defendant_id, created_at desc) where defendant_id is not null;

create table court_evidence (
  id          uuid primary key,
  world_id    uuid not null,
  case_id     uuid not null,
  side        text not null check (side in ('plaintiff', 'defendant', 'court')),
  kind        text not null,
  ref_id      uuid not null,
  title       text not null,
  detail      text not null,
  -- نسخة من الوقائع وقت الإضافة. تغيّر السجل بعدها ما يغيّر الملف.
  facts       jsonb not null default '{}',
  happened_at timestamptz not null,
  created_at  timestamptz not null,
  unique (case_id, kind, ref_id),
  foreign key (world_id, case_id) references court_cases (world_id, id) deferrable
);

-- حكم أول درجة ثم حكم استئناف واحد. الأول يبقى محفوظاً ولو تغيرت النتيجة.
create table court_verdicts (
  id          uuid primary key,
  world_id    uuid not null,
  case_id     uuid not null,
  level       smallint not null check (level in (1, 2)),
  outcome     text not null check (outcome in ('granted', 'partial', 'refused')),
  award_minor bigint not null check (award_minor >= 0),
  reasons     jsonb not null,
  penalty     jsonb,
  created_at  timestamptz not null,
  unique (case_id, level),
  foreign key (world_id, case_id) references court_cases (world_id, id) deferrable
);

create table court_events (
  id         uuid primary key,
  world_id   uuid not null,
  case_id    uuid not null,
  body       text not null,
  created_at timestamptz not null,
  foreign key (world_id, case_id) references court_cases (world_id, id) deferrable
);
create index court_events_by_case on court_events (case_id, created_at, id);

create table court_settlements (
  id           uuid primary key,
  world_id     uuid not null,
  case_id      uuid not null,
  offered_by   text not null check (offered_by in ('plaintiff', 'defendant')),
  amount_minor bigint not null check (amount_minor > 0),
  note         text not null,
  status       text not null default 'open' check (status in ('open', 'accepted', 'declined', 'expired')),
  created_at   timestamptz not null,
  answered_at  timestamptz,
  foreign key (world_id, case_id) references court_cases (world_id, id) deferrable
);
create unique index court_settlements_one_open on court_settlements (case_id) where status = 'open';

/* ---------- البلاغات ---------- */
create table reports (
  id            uuid primary key,
  world_id      uuid not null references worlds,
  reference     text not null unique,
  -- عقوبات القصة مفصولة عن مخالفات استخدام المنصة.
  track         text not null check (track in ('world', 'platform')),
  category      text not null,
  sensitive     boolean not null default false,
  reporter_id   uuid not null,
  target_kind   text not null check (target_kind in ('character', 'company')),
  target_id     uuid not null,
  target_name   text not null,
  -- المحتوى أو العملية التي يشير إليها البلاغ.
  ref_kind      text,
  ref_id        uuid,
  note          text not null,
  status        text not null check (status in ('investigating', 'review', 'dismissed', 'acted')),
  findings      jsonb not null default '[]',
  decision      text,
  action        text check (action in ('none', 'warning', 'suspension', 'removal', 'case')),
  case_id       uuid,
  appealed      boolean not null default false,
  appeal_note   text,
  decided_by    uuid,
  next_at       timestamptz,
  created_at    timestamptz not null,
  updated_at    timestamptz not null,
  closed_at     timestamptz,
  foreign key (world_id, reporter_id) references characters (world_id, id) deferrable
);
create unique index reports_one_open on reports (reporter_id, target_id, category, coalesce(ref_id, target_id))
  where status in ('investigating', 'review');
create index reports_due on reports (next_at) where next_at is not null;
create index reports_open on reports (created_at) where status = 'review';
create index reports_by_reporter on reports (reporter_id, created_at desc);

/* ---------- القيود بحكم ---------- */
alter table restrictions drop constraint restrictions_kind_check;
alter table restrictions add constraint restrictions_kind_check check (kind in ('travel', 'trade', 'custody'));
alter table restrictions add column case_id uuid;

/* ---------- الذمة المحكوم بها على شركة ---------- */
alter table company_claims drop constraint company_claims_kind_check;
alter table company_claims add constraint company_claims_kind_check
  check (kind in ('wages', 'verdict', 'treasury', 'fine', 'overhead', 'rent'));
alter table company_claims add column case_id uuid;
create index company_claims_by_case on company_claims (case_id) where case_id is not null;
