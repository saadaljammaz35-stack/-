-- القسمان 13 و14: ملف الموظف. الحضور والإجازة والإضافي والمكافأة والخصم المسبب والترقية والتقييم.

-- البدلات مجموع واحد في allowance_minor، وهذا نصيب النقل منها والباقي سكن.
alter table job_openings
  add column transport_minor bigint not null default 0 check (transport_minor >= 0),
  add column commission_bps  integer not null default 0 check (commission_bps between 0 and 500),
  add check (transport_minor <= allowance_minor);

alter table employment_contracts
  add column transport_minor bigint not null default 0 check (transport_minor >= 0),
  add column commission_bps  integer not null default 0 check (commission_bps between 0 and 500),
  add check (transport_minor <= allowance_minor);

update job_openings set transport_minor = allowance_minor * 4 / 10 where company_id is null;
update employment_contracts set transport_minor = allowance_minor * 4 / 10 where company_id is null;

-- الكشف: المضاف (عمولة وإضافي ومكافآت وتعويض) والمخصوم بسبب مكتوب، وحضور اليوم كما أثبته الخادم.
alter table payroll_entries
  add column transport_minor bigint not null default 0 check (transport_minor >= 0),
  add column extra_minor     bigint not null default 0 check (extra_minor >= 0),
  add column deduction_minor bigint not null default 0 check (deduction_minor >= 0),
  add column attendance      text not null default 'present'
    check (attendance in ('present', 'away', 'leave'));

-- يوم العمل بتوقيت الورديات. الغياب يعني إنه مو في مدينة الدوام، وإقفال التطبيق ما ينحسب غياب.
create table work_days (
  contract_id    uuid not null,
  world_id       uuid not null,
  character_id   uuid not null,
  day_key        text not null check (day_key ~ '^\d{4}-\d{2}-\d{2}$'),
  status         text not null check (status in ('present', 'away', 'leave')),
  checked_in_at  timestamptz,
  checked_out_at timestamptz,
  created_at     timestamptz not null,
  primary key (contract_id, day_key),
  foreign key (world_id, contract_id) references employment_contracts (world_id, id) deferrable,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);

create table work_leaves (
  id           uuid primary key,
  world_id     uuid not null,
  contract_id  uuid not null,
  character_id uuid not null,
  from_day     text not null check (from_day ~ '^\d{4}-\d{2}-\d{2}$'),
  to_day       text not null check (to_day ~ '^\d{4}-\d{2}-\d{2}$'),
  days         integer not null check (days between 1 and 5),
  note         text check (char_length(note) <= 200),
  status       text not null check (status in ('requested', 'approved', 'rejected', 'cancelled')),
  -- فراغه مع الموافقة يعني إن المهلة خلصت بدون رد فانقبلت من نفسها.
  decided_by   uuid,
  reason       text check (char_length(reason) <= 200),
  created_at   timestamptz not null,
  decided_at   timestamptz,
  unique (world_id, id),
  foreign key (world_id, contract_id) references employment_contracts (world_id, id) deferrable,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable,
  foreign key (world_id, decided_by) references characters (world_id, id) deferrable,
  check (from_day <= to_day),
  check ((status = 'requested') = (decided_at is null))
);
create index work_leaves_by_contract on work_leaves (contract_id, from_day);
create index work_leaves_waiting on work_leaves (created_at) where status = 'requested';

-- كل زيادة أو خصم سطر مستقل بسببه، ويدخل كشفاً واحداً بس.
create table pay_adjustments (
  id               uuid primary key,
  world_id         uuid not null,
  contract_id      uuid not null,
  character_id     uuid not null,
  kind             text not null check (kind in ('bonus', 'annual', 'overtime', 'commission', 'leave', 'compensation', 'deduction')),
  code             text check (code in ('absence', 'mistakes', 'other')),
  day_key          text not null check (day_key ~ '^\d{4}-\d{2}-\d{2}$'),
  amount_minor     bigint not null check (amount_minor > 0),
  reason           text not null check (char_length(reason) between 1 and 200),
  status           text not null check (status in ('pending', 'applied', 'returned', 'cancelled')),
  payroll_entry_id uuid references payroll_entries deferrable,
  created_by       uuid,
  created_at       timestamptz not null,
  -- الاعتراض مرة وحدة، والجواب من السجل المثبت.
  objection        text check (char_length(objection) <= 200),
  objected_at      timestamptz,
  outcome          text check (char_length(outcome) <= 200),
  unique (world_id, id),
  foreign key (world_id, contract_id) references employment_contracts (world_id, id) deferrable,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable,
  foreign key (world_id, created_by) references characters (world_id, id) deferrable,
  check ((kind = 'deduction') = (code is not null)),
  check ((objection is null) = (objected_at is null))
);
create index pay_adjustments_by_contract on pay_adjustments (contract_id, created_at desc);
create index pay_adjustments_pending on pay_adjustments (contract_id) where status = 'pending';
create index pay_adjustments_by_entry on pay_adjustments (payroll_entry_id) where payroll_entry_id is not null;
-- يوم الغياب أو الأخطاء ما ينخصم إلا مرة.
create unique index pay_adjustments_once on pay_adjustments (contract_id, code, day_key)
  where kind = 'deduction' and status <> 'cancelled';

-- عرض من صاحب العمل على موظف قائم: تعديل عقد أو إضافي أو تدريب. ما يسري شي بدون قبول الموظف.
create table work_offers (
  id               uuid primary key,
  world_id         uuid not null,
  contract_id      uuid not null,
  character_id     uuid not null,
  kind             text not null check (kind in ('change', 'overtime', 'training')),
  title            text,
  daily_wage_minor bigint check (daily_wage_minor > 0),
  allowance_minor  bigint check (allowance_minor >= 0),
  transport_minor  bigint check (transport_minor >= 0),
  commission_bps   integer check (commission_bps between 0 and 500),
  hours            integer check (hours between 1 and 4),
  -- يوم الإضافي.
  day_key          text,
  course_id        text,
  -- قيمة الإضافي أو رسوم الدورة.
  amount_minor     bigint check (amount_minor >= 0),
  status           text not null check (status in ('open', 'accepted', 'done', 'declined', 'cancelled', 'expired')),
  created_by       uuid not null,
  created_at       timestamptz not null,
  expires_at       timestamptz not null,
  -- تعديل العقد يبدأ من موعد الصرف الجاي، فما تنحسب فترة بأجرين.
  effective_at     timestamptz,
  closed_at        timestamptz,
  unique (world_id, id),
  foreign key (world_id, contract_id) references employment_contracts (world_id, id) deferrable,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable,
  foreign key (world_id, created_by) references characters (world_id, id) deferrable,
  check (kind <> 'change' or (title is not null and daily_wage_minor is not null and allowance_minor is not null
    and transport_minor <= allowance_minor and commission_bps is not null)),
  check (kind <> 'overtime' or (hours is not null and day_key is not null and amount_minor is not null)),
  check (kind <> 'training' or (course_id is not null and amount_minor is not null))
);
create index work_offers_by_contract on work_offers (contract_id, created_at desc);
create index work_offers_open on work_offers (expires_at) where status = 'open';
create unique index work_offers_one_open on work_offers (contract_id, kind) where status = 'open';
create index work_offers_overtime on work_offers (contract_id, day_key) where kind = 'overtime' and status = 'accepted';

-- تقييم المدير: أثره محدود، وعليه اعتراض يحتكم للسجل المقاس.
create table work_reviews (
  id           uuid primary key,
  world_id     uuid not null,
  contract_id  uuid not null,
  character_id uuid not null,
  stars        integer not null check (stars between 1 and 5),
  final_stars  integer not null check (final_stars between 1 and 5),
  note         text not null check (char_length(note) between 1 and 200),
  created_by   uuid not null,
  created_at   timestamptz not null,
  objection    text check (char_length(objection) <= 200),
  objected_at  timestamptz,
  outcome      text check (char_length(outcome) <= 200),
  unique (world_id, id),
  foreign key (world_id, contract_id) references employment_contracts (world_id, id) deferrable,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable,
  foreign key (world_id, created_by) references characters (world_id, id) deferrable,
  check ((objection is null) = (objected_at is null))
);
create index work_reviews_by_contract on work_reviews (contract_id, created_at desc);
