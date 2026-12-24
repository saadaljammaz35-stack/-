-- الأندية والرياضات الإلكترونية (القسم 27).

create table clubs (
  id                uuid primary key,
  world_id          uuid not null,
  owner_id          uuid not null,
  name              text not null check (char_length(name) between 3 and 24),
  name_key          text not null,
  crest             text not null,
  colour            text not null check (colour ~ '^#[0-9A-F]{6}$'),
  city_id           text not null references cities,
  bio               text not null default '' check (char_length(bio) <= 160),
  ledger_account_id uuid not null unique references ledger_accounts deferrable,
  status            text not null default 'active' check (status in ('active', 'closed')),
  fans              integer not null check (fans >= 0),
  ticket_minor      bigint not null check (ticket_minor > 0),
  -- المستوى يشتغل من وقت جاهزيته، وقبله المستوى اللي تحته.
  venue_level       smallint not null default 1 check (venue_level between 1 and 5),
  venue_ready_at    timestamptz not null,
  training_level    smallint not null default 1 check (training_level between 1 and 5),
  training_ready_at timestamptz not null,
  spent_minor       bigint not null default 0 check (spent_minor >= 0),
  -- تشغيل متأخر ما كفت الخزينة له. يندفع قبل أي توقيع أو توسعة.
  owed_minor        bigint not null default 0 check (owed_minor >= 0),
  settled_through   timestamptz not null,
  founded_at        timestamptz not null,
  closed_at         timestamptz,
  updated_at        timestamptz not null,
  check ((status = 'closed') = (closed_at is not null)),
  unique (world_id, id),
  foreign key (world_id, owner_id) references characters (world_id, id) deferrable
);
create unique index clubs_name on clubs (world_id, name_key) where status = 'active';
create unique index clubs_one_per_owner on clubs (owner_id) where status = 'active';
create index clubs_due on clubs (settled_through) where status = 'active';

-- إداري يعينه المالك: يدير التشكيلة والتدريب والمباريات، وما يلمس الفلوس.
create table club_managers (
  world_id     uuid not null,
  club_id      uuid not null,
  character_id uuid not null,
  status       text not null default 'invited' check (status in ('invited', 'active')),
  created_at   timestamptz not null,
  primary key (club_id, character_id),
  foreign key (world_id, club_id) references clubs (world_id, id) deferrable,
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);

-- فريق لكل لعبة. الفريق بدون نادٍ منافس من النظام بقوة معلنة.
create table club_teams (
  id           uuid primary key,
  world_id     uuid not null,
  club_id      uuid,
  discipline   text not null check (discipline in ('football', 'arena', 'strike', 'pitch')),
  name         text not null,
  crest        text not null,
  colour       text not null check (colour ~ '^#[0-9A-F]{6}$'),
  city_id      text not null references cities,
  tier         text not null default 'local' check (tier in ('local', 'regional', 'world')),
  -- قوة فريق النظام. فرق اللاعبين قوتها من لاعبيها.
  strength     smallint check (strength between 1 and 100),
  rating       integer not null check (rating between 100 and 4000),
  formation    text not null,
  style        text not null default 'balanced' check (style in ('attack', 'balanced', 'defend')),
  training     text not null default 'balanced' check (training in ('light', 'balanced', 'hard')),
  lineup       jsonb not null default '[]',
  auto_enter   boolean not null default true,
  status       text not null default 'active' check (status in ('active', 'closed')),
  created_at   timestamptz not null,
  updated_at   timestamptz not null,
  check ((club_id is null) = (strength is not null)),
  unique (world_id, id),
  foreign key (world_id, club_id) references clubs (world_id, id) deferrable
);
create unique index club_teams_one on club_teams (club_id, discipline) where club_id is not null and status = 'active';
create unique index club_teams_rival on club_teams (world_id, discipline, tier, name) where club_id is null;
create index club_teams_rank on club_teams (world_id, discipline, rating desc) where status = 'active';

-- لاعبون ومدربون وطاقم. من له شخصية لاعب حقيقي سجّل نفسه.
create table club_people (
  id           uuid primary key,
  world_id     uuid not null,
  role         text not null check (role in ('player', 'coach', 'physio', 'scout')),
  discipline   text check (discipline in ('football', 'arena', 'strike', 'pitch')),
  position     text,
  name         text not null,
  character_id uuid,
  age          smallint not null check (age between 15 and 70),
  -- بأجزاء المئة: 4520 يعني 45.20.
  skill        integer not null check (skill between 0 and 10000),
  potential    integer not null check (potential between skill and 10000),
  fitness      integer not null default 10000 check (fitness between 0 and 10000),
  morale       integer not null default 6000 check (morale between 0 and 10000),
  out_until    timestamptz,
  matches      integer not null default 0,
  goals        integer not null default 0,
  trained_on   text,
  -- الحر يطلع من السوق بهذا الوقت إذا ما وقّع مع أحد.
  leaves_at    timestamptz,
  status       text not null default 'free' check (status in ('free', 'signed', 'gone')),
  created_at   timestamptz not null,
  updated_at   timestamptz not null,
  check ((role = 'player') = (position is not null)),
  check (role not in ('player', 'coach') or discipline is not null),
  unique (world_id, id),
  foreign key (world_id, character_id) references characters (world_id, id) deferrable
);
create unique index club_people_one_self on club_people (character_id) where character_id is not null and status <> 'gone';
create index club_people_market on club_people (world_id, role, discipline, skill desc) where status = 'free';

create table club_contracts (
  id                 uuid primary key,
  world_id           uuid not null,
  person_id          uuid not null,
  club_id            uuid not null,
  team_id            uuid,
  wage_minor         bigint not null check (wage_minor > 0),
  signing_minor      bigint not null check (signing_minor >= 0),
  days               smallint not null check (days between 1 and 90),
  status             text not null check (status in ('offered', 'active', 'ended', 'terminated', 'declined')),
  -- الراتب يتجمع من هنا لين التاسعة، وما يندفع مرتين عن نفس المدة.
  paid_through       timestamptz not null,
  owed_minor         bigint not null default 0 check (owed_minor >= 0),
  compensation_minor bigint not null default 0 check (compensation_minor >= 0),
  offered_at         timestamptz not null,
  starts_at          timestamptz,
  ends_at            timestamptz,
  closed_at          timestamptz,
  closed_by          text check (closed_by in ('club', 'person', 'term', 'transfer', 'unpaid', 'closing')),
  check ((status = 'active') <= (starts_at is not null and ends_at is not null and closed_at is null)),
  unique (world_id, id),
  foreign key (world_id, person_id) references club_people (world_id, id) deferrable,
  foreign key (world_id, club_id) references clubs (world_id, id) deferrable,
  foreign key (world_id, team_id) references club_teams (world_id, id) deferrable
);
-- الشخص الواحد له عقد واحد ساري، والنادي ما يقدم له عرضين مفتوحين.
create unique index club_contracts_one on club_contracts (person_id) where status = 'active';
create unique index club_contracts_offer on club_contracts (person_id, club_id) where status = 'offered';
create index club_contracts_club on club_contracts (club_id, status);

-- انتقال بين ناديين: مبلغه محجوز من المشتري لين يرد البائع.
create table club_transfers (
  id          uuid primary key,
  world_id    uuid not null,
  person_id   uuid not null,
  from_club   uuid not null,
  to_club     uuid,
  fee_minor   bigint not null check (fee_minor > 0),
  wage_minor  bigint check (wage_minor > 0),
  days        smallint check (days between 1 and 90),
  hold_id     uuid,
  status      text not null check (status in ('open', 'accepted', 'rejected', 'cancelled', 'expired')),
  created_at  timestamptz not null,
  expires_at  timestamptz not null,
  closed_at   timestamptz,
  check (from_club is distinct from to_club),
  foreign key (world_id, person_id) references club_people (world_id, id) deferrable,
  foreign key (world_id, from_club) references clubs (world_id, id) deferrable,
  foreign key (world_id, to_club) references clubs (world_id, id) deferrable
);
create unique index club_transfers_one on club_transfers (person_id, to_club) where status = 'open';
create index club_transfers_due on club_transfers (expires_at) where status = 'open';

create table club_sponsors (
  id            uuid primary key,
  world_id      uuid not null,
  club_id       uuid not null,
  -- شركة لاعب، أو راعٍ من النظام بمفتاح عرضه.
  company_id    uuid,
  offer_key     text,
  name          text not null,
  daily_minor   bigint not null check (daily_minor > 0),
  win_minor     bigint not null default 0 check (win_minor >= 0),
  days          smallint not null check (days between 1 and 60),
  paid_days     smallint not null default 0 check (paid_days between 0 and days),
  hold_id       uuid,
  status        text not null check (status in ('offered', 'active', 'done', 'declined', 'cancelled')),
  created_at    timestamptz not null,
  expires_at    timestamptz not null,
  starts_at     timestamptz,
  paid_through  timestamptz,
  closed_at     timestamptz,
  check ((company_id is null) = (offer_key is not null)),
  unique (club_id, offer_key),
  foreign key (world_id, club_id) references clubs (world_id, id) deferrable,
  foreign key (world_id, company_id) references companies (world_id, id) deferrable
);
create index club_sponsors_open on club_sponsors (club_id, status);

create table tournaments (
  id          uuid primary key,
  world_id    uuid not null,
  kind        text not null check (kind in ('trial', 'league')),
  discipline  text not null check (discipline in ('football', 'arena', 'strike', 'pitch')),
  tier        text not null check (tier in ('local', 'regional', 'world')),
  season      text not null,
  group_no    smallint not null default 1,
  name        text not null,
  status      text not null check (status in ('open', 'running', 'done')),
  prizes      jsonb not null,
  starts_at   timestamptz not null,
  ends_at     timestamptz not null,
  closed_at   timestamptz,
  created_at  timestamptz not null,
  unique (world_id, id),
  unique (world_id, kind, discipline, tier, season, group_no)
);
create index tournaments_live on tournaments (world_id, status, ends_at);

create table tournament_entries (
  world_id      uuid not null,
  tournament_id uuid not null,
  team_id       uuid not null,
  slot          smallint not null,
  -- تنكتب مرة وحدة مع إقفال البطولة.
  place         smallint,
  points        smallint,
  prize_minor   bigint not null default 0 check (prize_minor >= 0),
  prize_paid_at timestamptz,
  honour_points integer not null default 0,
  primary key (tournament_id, team_id),
  unique (tournament_id, slot),
  unique (tournament_id, place),
  foreign key (world_id, tournament_id) references tournaments (world_id, id) deferrable,
  foreign key (world_id, team_id) references club_teams (world_id, id) deferrable
);
create index tournament_entries_team on tournament_entries (team_id);

create table club_matches (
  id            uuid primary key,
  world_id      uuid not null,
  tournament_id uuid not null,
  discipline    text not null,
  round         smallint not null,
  home_id       uuid not null,
  away_id       uuid not null,
  kickoff_at    timestamptz not null,
  ends_at       timestamptz not null,
  status        text not null default 'scheduled' check (status in ('scheduled', 'live', 'done')),
  -- لقطة التشكيلتين لحظة البداية، وأحداثها بثوانيها.
  lineups       jsonb,
  events        jsonb,
  home_score    smallint,
  away_score    smallint,
  detail        text,
  crowd         integer check (crowd >= 0),
  gate_minor    bigint check (gate_minor >= 0),
  rating_change smallint,
  finished_at   timestamptz,
  check (home_id <> away_id),
  check (status = 'scheduled' or (home_score is not null and away_score is not null and events is not null)),
  check ((status = 'done') = (finished_at is not null)),
  unique (world_id, id),
  -- كل فريقين يتقابلون مرة وحدة بالبطولة، وكل فريق له مباراة وحدة بالجولة.
  unique (tournament_id, home_id, away_id),
  unique (tournament_id, round, home_id),
  unique (tournament_id, round, away_id),
  foreign key (world_id, tournament_id) references tournaments (world_id, id) deferrable,
  foreign key (world_id, home_id) references club_teams (world_id, id) deferrable,
  foreign key (world_id, away_id) references club_teams (world_id, id) deferrable
);
create index club_matches_due on club_matches (kickoff_at) where status = 'scheduled';
create index club_matches_live on club_matches (ends_at) where status = 'live';
create index club_matches_home on club_matches (home_id, kickoff_at desc);
create index club_matches_away on club_matches (away_id, kickoff_at desc);

-- النتيجة تنكتب مرة وحدة لحظة البداية، والمنتهية ما تتغير ولا ترجع تشتغل.
create function protect_match_result() returns trigger language plpgsql as $$
begin
  if old.status <> 'scheduled' and (
       new.home_score is distinct from old.home_score
    or new.away_score is distinct from old.away_score
    or new.events is distinct from old.events
    or new.status = 'scheduled') then
    raise exception 'match result is final' using errcode = 'check_violation';
  end if;
  if old.status = 'done' and new is distinct from old then
    raise exception 'match is closed' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger club_matches_final before update on club_matches
  for each row execute function protect_match_result();

-- دخل ومصروف النادي باليوم والبند.
create table club_books (
  world_id     uuid not null,
  club_id      uuid not null,
  day_key      text not null,
  line         text not null check (line in (
    'gate', 'sponsor', 'prize', 'transfer_in', 'wages', 'signing', 'transfer_out', 'upkeep', 'facility', 'compensation', 'licence')),
  amount_minor bigint not null,
  primary key (club_id, day_key, line),
  foreign key (world_id, club_id) references clubs (world_id, id) deferrable
);
