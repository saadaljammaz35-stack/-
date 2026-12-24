/**
 * النادي نفسه (القسم 27): تأسيسه وخزينته ومرافقه وإدارته ورعاته ويومه المالي.
 *
 * كل يوم مالي ينقفل 21:00 بالرياض مرة وحدة عبر `settled_through`: الرعاة، بعدهم الأجور، بعدها
 * التشغيل، بعدها التدريب وانتهاء العقود. تأخر العامل يحاسب الأيام الفايتة بالترتيب.
 */
import type {
  ClubDto,
  ClubMoneyDto,
  ClubSponsorDto,
  ClubsHomeDto,
  RouteParsed,
} from '@sumu/contracts';
import {
  type ClubPolicy,
  CRESTS,
  defaultFormation,
  type Discipline,
  DISCIPLINE_IDS,
  DISCIPLINES,
  fairTicketMinor,
  lastDailyOccurrence,
  nextDailyOccurrence,
  RIYADH,
  seasonAt,
  sponsorOffers,
  trainingDay,
} from '@sumu/economy';
import { type Selectable, sql } from 'kysely';
import type { ClubLine } from '../db/club-tables.ts';
import { lockFor } from '../db/lock.ts';
import type { DB } from '../db/schema.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { isReservedName, searchKey } from '../util/text.ts';
import { audit } from './admin.ts';
import { book, recentDays } from './books.ts';
import {
  arrearsOf,
  buyoutOf,
  clubById,
  clubCards,
  clubFunds,
  clubLink,
  clubMoves,
  type ClubRow,
  clubRole,
  closeContract,
  DAY,
  disciplineName,
  effectiveLevel,
  holdClub,
  payWages,
  policyAt,
  requirePaid,
  signedPeople,
  type Signed,
  squadDtos,
  tellClub,
} from './club-core.ts';
import { liveMatches, myTeams, teamSummaries, topTeams } from './club-matches.ts';
import { athleteOf, dropTransfers, releaseAthlete, transferDtos } from './club-people.ts';
import { access, requireLive } from './companies.ts';
import { registerCompanyEnd } from './company-end.ts';
import { emit, notify } from './events.ts';
import { registerWealthSource } from './finance.ts';
import { once } from './idempotency.ts';
import { registerLeaderSource } from './leaders.ts';
import { closeHold, openLedgerAccount, placeHold, post, systemAccountId } from './ledger.ts';
import { headline } from './news.ts';
import { audienceOf } from './party.ts';
import { playWorld } from './play-world.ts';
import { cardsById, characterByPublicNo, type PlayerActor } from './players.ts';
import { requirePublicText } from './social.ts';
import { pay, receive } from './wallet.ts';

type SponsorRow = Selectable<DB['club_sponsors']>;
/** اليوم المالي للأندية ينقفل مع الرواتب. */
const CLUB_DAY = '21:00';
const MAX_SPONSORS = 2;
const MAX_MANAGERS = 5;
const SPONSOR_HOURS = 48;
/** نصيب ما انصرف على المرافق من قيمة النادي. */
const FACILITY_VALUE_BPS = 6_000n;
const POINT_DAYS = 90;

/* ---------- القراءة ---------- */

export async function clubsHome(deps: Deps, actor: PlayerActor): Promise<ClubsHomeDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const [policy, own, managed, athlete, live, top] = await Promise.all([
    policyAt(db, now),
    db
      .selectFrom('clubs')
      .selectAll()
      .where('owner_id', '=', actor.characterId)
      .where('status', '=', 'active')
      .execute(),
    db
      .selectFrom('club_managers as m')
      .innerJoin('clubs as c', 'c.id', 'm.club_id')
      .selectAll('c')
      .select('m.status as invite')
      .where('m.character_id', '=', actor.characterId)
      .where('c.status', '=', 'active')
      .orderBy('m.created_at')
      .execute(),
    athleteOf(db, actor, now),
    liveMatches(db, actor, now),
    topTeams(db, actor.worldId),
  ]);
  const active = managed.filter((row) => row.invite === 'active');
  const [mine, invites] = await Promise.all([
    clubCards(db, [...own, ...active]),
    clubCards(
      db,
      managed.filter((row) => row.invite === 'invited'),
    ),
  ]);
  return {
    mine: mine.map((club, index) => ({
      club,
      role: index < own.length ? ('owner' as const) : ('manager' as const),
    })),
    invites,
    athlete,
    founding: {
      licenceMinor: policy.licenceMinor,
      minCapitalMinor: policy.minCapitalMinor,
      currency: 'SAR',
      crests: [...CRESTS],
    },
    disciplines: DISCIPLINE_IDS.map((id) => {
      const def = DISCIPLINES[id];
      return {
        id,
        name: def.name,
        about: def.about,
        esport: def.esport,
        starters: def.starters,
        kickoff: def.kickoff,
        positions: Object.entries(def.positions).map(([key, item]) => ({
          id: key,
          name: item.name,
        })),
      };
    }),
    live,
    top,
  };
}

export async function clubList(deps: Deps, actor: PlayerActor, q: string | undefined) {
  let query = deps.db
    .selectFrom('clubs')
    .selectAll()
    .where('world_id', '=', actor.worldId)
    .where('status', '=', 'active')
    .orderBy('fans', 'desc')
    .orderBy('id')
    .limit(40);
  const text = searchKey(q ?? '').replace(/[%_\\]/g, '');
  if (text !== '') query = query.where('name_key', 'like', `%${text}%`);
  return { items: await clubCards(deps.db, await query.execute()) };
}

const LINE_NAMES: Readonly<Record<ClubLine, string>> = {
  gate: 'تذاكر المباريات',
  sponsor: 'الرعاة',
  prize: 'جوائز البطولات',
  transfer_in: 'بيع لاعبين',
  wages: 'الرواتب',
  signing: 'مقدمات التوقيع',
  transfer_out: 'شراء لاعبين',
  upkeep: 'تشغيل المرافق',
  facility: 'توسعة المرافق',
  compensation: 'تعويضات الفسخ',
  licence: 'رخصة التأسيس',
};

const upkeepOf = (club: ClubRow, policy: ClubPolicy, at: Date): bigint =>
  BigInt(
    policy.venue[effectiveLevel(club.venue_level, club.venue_ready_at, at) - 1]?.upkeepMinor ?? 0,
  ) +
  BigInt(
    policy.ground[effectiveLevel(club.training_level, club.training_ready_at, at) - 1]
      ?.upkeepMinor ?? 0,
  );

async function moneyOf(
  db: DbOrTrx,
  club: ClubRow,
  signed: readonly Signed[],
  policy: ClubPolicy,
  now: Date,
): Promise<ClubMoneyDto> {
  const days = recentDays(now, 7);
  const [funds, owed, rows] = await Promise.all([
    clubFunds(db, club),
    arrearsOf(db, club),
    db
      .selectFrom('club_books')
      .select(['day_key', 'line', 'amount_minor'])
      .where('club_id', '=', club.id)
      .where('day_key', 'in', days)
      .execute(),
  ]);
  const wages = signed.reduce((sum, { contract }) => sum + contract.wage_minor, 0n);
  const lines = new Map<ClubLine, bigint>();
  for (const row of rows) lines.set(row.line, (lines.get(row.line) ?? 0n) + row.amount_minor);
  return {
    balanceMinor: funds.balanceMinor.toString(),
    currency: 'SAR',
    owedMinor: owed.toString(),
    dailyCostMinor: (wages + upkeepOf(club, policy, now)).toString(),
    days: [...days].sort().map((day) => {
      const own = rows.filter((row) => row.day_key === day).map((row) => row.amount_minor);
      const start = new Date(`${day}T00:00:00+03:00`);
      return {
        startsAt: start.toISOString(),
        endsAt: new Date(start.getTime() + DAY).toISOString(),
        label: day,
        inMinor: own.reduce((sum, value) => (value > 0n ? sum + value : sum), 0n).toString(),
        outMinor: own.reduce((sum, value) => (value < 0n ? sum - value : sum), 0n).toString(),
      };
    }),
    lines: [...lines]
      .sort(([, a], [, b]) => Number((b < 0n ? -b : b) - (a < 0n ? -a : a)))
      .map(([line, amount]) => ({
        line,
        name: LINE_NAMES[line],
        amountMinor: amount.toString(),
      })),
  };
}

const sponsorDto = (row: SponsorRow): ClubSponsorDto => ({
  key: row.offer_key ?? row.id,
  id: row.id,
  name: row.name,
  companyId: row.company_id,
  dailyMinor: row.daily_minor.toString(),
  winMinor: row.win_minor.toString(),
  days: row.days,
  paidDays: row.paid_days,
  status: row.status,
  endsAt:
    row.starts_at === null
      ? null
      : new Date(row.starts_at.getTime() + row.days * DAY).toISOString(),
});

/** عروض الأسبوع من النظام اللي ما أخذها النادي، وعروض الشركات المفتوحة. */
async function sponsorOffersOf(db: DbOrTrx, club: ClubRow, now: Date): Promise<ClubSponsorDto[]> {
  const week = seasonAt(now).key;
  const rows = await db
    .selectFrom('club_sponsors')
    .selectAll()
    .where('club_id', '=', club.id)
    .where((eb) => eb.or([eb('status', '=', 'offered'), eb('offer_key', 'like', `${week}:%`)]))
    .execute();
  const taken = new Set(rows.map((row) => row.offer_key));
  return [
    ...rows.filter((row) => row.status === 'offered' && row.expires_at > now).map(sponsorDto),
    ...sponsorOffers(club.id, week, club.fans)
      .filter((offer) => !taken.has(offer.key))
      .map((offer): ClubSponsorDto => ({
        key: offer.key,
        id: null,
        name: offer.name,
        companyId: null,
        dailyMinor: offer.dailyMinor.toString(),
        winMinor: offer.winMinor.toString(),
        days: offer.days,
        paidDays: 0,
        status: 'offered',
        endsAt: null,
      })),
  ];
}

export async function club(deps: Deps, actor: PlayerActor, id: string): Promise<ClubDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const row = await clubById(db, actor.worldId, id);
  if (row.status !== 'active') throw new AppError('NOT_FOUND');
  const [policy, role, teams, mine, honours, sponsors, [card]] = await Promise.all([
    policyAt(db, now),
    clubRole(db, actor.characterId, row),
    db
      .selectFrom('club_teams')
      .selectAll()
      .where('club_id', '=', id)
      .where('status', '=', 'active')
      .orderBy('created_at')
      .execute(),
    myTeams(db, actor.characterId),
    db
      .selectFrom('tournament_entries as e')
      .innerJoin('tournaments as t', 't.id', 'e.tournament_id')
      .innerJoin('club_teams as k', 'k.id', 'e.team_id')
      .select(['t.name', 'e.place', 't.closed_at'])
      .where('k.club_id', '=', id)
      .where('t.status', '=', 'done')
      .where('e.place', '<=', 3)
      .orderBy('t.closed_at', 'desc')
      .limit(12)
      .execute(),
    db
      .selectFrom('club_sponsors')
      .selectAll()
      .where('club_id', '=', id)
      .where('status', '=', 'active')
      .orderBy('starts_at')
      .execute(),
    clubCards(db, [row]),
  ]);
  const level = (kind: 'venue' | 'ground') => {
    const steps = policy[kind];
    const [stored, readyAt] =
      kind === 'venue'
        ? [row.venue_level, row.venue_ready_at]
        : [row.training_level, row.training_ready_at];
    const next = readyAt > now ? undefined : steps[stored];
    const about = (step: number) =>
      kind === 'venue'
        ? `${(policy.venue[step]?.capacity ?? 0).toLocaleString('en-US')} مقعد`
        : `تطور أسرع بـ${Math.round(((policy.ground[step]?.growth ?? 1) - 1) * 100)}%`;
    return {
      level: effectiveLevel(stored, readyAt, now),
      readyAt: readyAt > now ? readyAt.toISOString() : null,
      upkeepMinor: steps[effectiveLevel(stored, readyAt, now) - 1]?.upkeepMinor ?? '0',
      next:
        next === undefined
          ? null
          : {
              level: stored + 1,
              costMinor: next.costMinor,
              hours: next.hours,
              about: about(stored),
            },
    };
  };
  const venue = level('venue');
  let desk: ClubDto['desk'] = null;
  if (role !== null) {
    const [signed, offers, transfers, managers] = await Promise.all([
      signedPeople(db, { clubId: id }),
      sponsorOffersOf(db, row, now),
      db
        .selectFrom('club_transfers')
        .selectAll()
        .where((eb) => eb.or([eb('from_club', '=', id), eb('to_club', '=', id)]))
        .where('status', '=', 'open')
        .where('expires_at', '>', now)
        .orderBy('created_at', 'desc')
        .execute(),
      db
        .selectFrom('club_managers')
        .select(['character_id', 'status'])
        .where('club_id', '=', id)
        .orderBy('created_at')
        .execute(),
    ]);
    const [money, members, dtos, cards] = await Promise.all([
      moneyOf(db, row, signed, policy, now),
      squadDtos(
        db,
        row,
        signed.filter(({ person }) => person.role !== 'player'),
        now,
        policy,
      ),
      transferDtos(db, id, transfers, now),
      cardsById(
        db,
        managers.map((manager) => manager.character_id),
      ),
    ]);
    desk = {
      money,
      staff: members,
      offers,
      transfers: dtos,
      managers: managers.flatMap((manager) => {
        const player = cards.get(manager.character_id);
        return player === undefined ? [] : [{ player, waiting: manager.status === 'invited' }];
      }),
    };
  }
  const known = new Set(teams.map((team) => team.discipline));
  return {
    card: found(card),
    bio: row.bio,
    role,
    ticketMinor: row.ticket_minor.toString(),
    fairTicketMinor: fairTicketMinor(venue.level).toString(),
    capacity: policy.venue[venue.level - 1]?.capacity ?? 0,
    venue,
    ground: level('ground'),
    teams: await teamSummaries(db, actor.worldId, teams, mine, now),
    openable:
      role === 'owner'
        ? DISCIPLINE_IDS.filter((item) => !known.has(item)).map((item) => ({
            id: item,
            name: DISCIPLINES[item].name,
            about: DISCIPLINES[item].about,
          }))
        : [],
    honours: honours.flatMap((item) =>
      item.place === null || item.closed_at === null
        ? []
        : [{ name: item.name, place: item.place, at: item.closed_at.toISOString() }],
    ),
    sponsors: sponsors.map(sponsorDto),
    desk,
  };
}

/* ---------- التأسيس ---------- */

/** اسم صالح وغير مأخوذ. */
async function requireName(trx: Trx, worldId: string, name: string, except = ''): Promise<string> {
  if (isReservedName(name)) throw new AppError('NAME_NOT_ALLOWED');
  requirePublicText(name);
  const key = searchKey(name);
  await lockFor(trx, 'club-name', `${worldId}:${key}`);
  const taken = await trx
    .selectFrom('clubs')
    .select('id')
    .where('world_id', '=', worldId)
    .where('name_key', '=', key)
    .where('status', '=', 'active')
    .executeTakeFirst();
  if (taken !== undefined && taken.id !== except) throw new AppError('NAME_TAKEN');
  return key;
}

const newTeam = (deps: Deps, row: ClubRow, discipline: Discipline, now: Date) => ({
  id: newId(deps),
  world_id: row.world_id,
  club_id: row.id,
  discipline,
  name: row.name,
  crest: row.crest,
  colour: row.colour,
  city_id: row.city_id,
  rating: 1_000,
  formation: defaultFormation(discipline),
  created_at: now,
  updated_at: now,
});

export async function foundClub(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: RouteParsed<'foundClub'>['body'],
): Promise<{ id: string }> {
  return once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'clubs.found',
      key,
      request: input,
    },
    async (trx) => {
      const now = deps.clock.now();
      const policy = await policyAt(trx, now);
      await lockFor(trx, 'club-owner', actor.characterId);
      const own = await trx
        .selectFrom('clubs')
        .select('id')
        .where('owner_id', '=', actor.characterId)
        .where('status', '=', 'active')
        .executeTakeFirst();
      if (own !== undefined) throw new AppError('LIMIT_REACHED', { max: 1 });
      if (!(CRESTS as readonly string[]).includes(input.crest)) {
        throw new AppError('VALIDATION', { fields: ['body.crest'] });
      }
      const [capital, licence] = [BigInt(input.capitalMinor), BigInt(policy.licenceMinor)];
      if (BigInt(input.licenceMinor) !== licence) {
        throw new AppError('PRICE_CHANGED', { priceMinor: licence.toString() });
      }
      if (capital < BigInt(policy.minCapitalMinor)) {
        throw new AppError('AMOUNT_TOO_SMALL', { minMinor: policy.minCapitalMinor });
      }
      const nameKey = await requireName(trx, actor.worldId, input.name);
      const { city_id: cityId } = await trx
        .selectFrom('characters')
        .select('city_id')
        .where('id', '=', actor.characterId)
        .executeTakeFirstOrThrow();
      const id = newId(deps);
      const ledgerId = await openLedgerAccount(trx, deps, actor.worldId, 'club', 'SAR');
      const row = await trx
        .insertInto('clubs')
        .values({
          id,
          world_id: actor.worldId,
          owner_id: actor.characterId,
          name: input.name,
          name_key: nameKey,
          crest: input.crest,
          colour: input.colour,
          city_id: cityId,
          ledger_account_id: ledgerId,
          fans: policy.startFans,
          ticket_minor: BigInt(policy.startTicketMinor),
          venue_ready_at: now,
          training_ready_at: now,
          settled_through: lastDailyOccurrence(now, CLUB_DAY, RIYADH),
          founded_at: now,
          updated_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      await pay(trx, deps, {
        owner: actor,
        amountMinor: capital + licence,
        currency: 'SAR',
        kind: 'club_founding',
        entryKind: 'club_expense',
        subject: `تأسيس ${input.name}`,
        dedupeKey: `club-found:${id}`,
        accountId: input.accountId,
        to: { ledgerId, entryKind: 'club_income', characterId: actor.characterId },
      });
      await clubMoves(trx, deps, row, {
        line: 'licence',
        amountMinor: -licence,
        with: 'treasury',
        kind: 'club_licence',
        dedupeKey: `club-licence:${id}`,
        subject: 'رخصة التأسيس',
      });
      await trx
        .insertInto('club_teams')
        .values(newTeam(deps, row, input.discipline, now))
        .execute();
      await headline(trx, deps, {
        worldId: actor.worldId,
        topic: 'club',
        cityId,
        title: `نادي جديد: ${input.name}`,
        body: `انطلق ${input.name} بفريق ${disciplineName(input.discipline)} ويدور على لاعبين.`,
        link: clubLink(`club:${id}`),
        sourceKey: `club:${id}`,
      });
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['balance', 'club'] },
      ]);
      return { id };
    },
  );
}

/* ---------- قرارات المالك ---------- */

const act = async (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  scope: string,
  id: string,
  request: unknown,
  work: (trx: Trx, row: ClubRow, policy: ClubPolicy, now: Date) => Promise<void>,
): Promise<ClubDto> => {
  await once(
    deps,
    { actorId: actor.characterId, worldId: actor.worldId, scope, key, request: { id, request } },
    async (trx) => {
      const row = await holdClub(trx, actor, id, 'owner');
      const now = deps.clock.now();
      await work(trx, row, await policyAt(trx, now), now);
      await tellClub(trx, deps, row, null, ['club']);
      return {};
    },
  );
  return club(deps, actor, id);
};

export async function updateClub(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  input: { bio?: string | undefined; ticketMinor?: string | undefined },
): Promise<ClubDto> {
  if (input.bio !== undefined) requirePublicText(input.bio);
  await transact(deps, async (trx) => {
    const row = await holdClub(trx, actor, id, 'owner');
    const now = deps.clock.now();
    if (input.ticketMinor !== undefined) {
      const fair = fairTicketMinor(effectiveLevel(row.venue_level, row.venue_ready_at, now));
      const price = BigInt(input.ticketMinor);
      if (price < fair / 5n || price > fair * 5n) {
        throw new AppError('AMOUNT_OUT_OF_RANGE', {
          minMinor: (fair / 5n).toString(),
          maxMinor: (fair * 5n).toString(),
        });
      }
    }
    await trx
      .updateTable('clubs')
      .set({
        ...(input.bio === undefined ? {} : { bio: input.bio }),
        ...(input.ticketMinor === undefined ? {} : { ticket_minor: BigInt(input.ticketMinor) }),
        updated_at: now,
      })
      .where('id', '=', id)
      .execute();
    await tellClub(trx, deps, row, null);
  });
  return club(deps, actor, id);
}

export const fundClub = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: RouteParsed<'fundClub'>['body'],
): Promise<ClubDto> =>
  act(deps, actor, key, 'clubs.funds', id, input, async (trx, row, policy, now) => {
    const amount = BigInt(input.amountMinor);
    const move = {
      owner: actor,
      amountMinor: amount,
      currency: 'SAR' as const,
      subject: row.name,
      accountId: input.accountId,
    };
    const ledger = { ledgerId: row.ledger_account_id, characterId: actor.characterId };
    if (input.direction === 'in') {
      await pay(trx, deps, {
        ...move,
        kind: 'club_deposit',
        entryKind: 'club_expense',
        dedupeKey: `club-fund:${actor.characterId}:${key}`,
        to: { ...ledger, entryKind: 'club_income' },
      });
    } else {
      const signed = await signedPeople(trx, { clubId: id });
      const daily =
        signed.reduce((sum, { contract }) => sum + contract.wage_minor, 0n) +
        upkeepOf(row, policy, now);
      const reserve = daily * 3n + (await arrearsOf(trx, row));
      const { availableMinor } = await clubFunds(trx, row);
      if (availableMinor < amount) throw new AppError('INSUFFICIENT_FUNDS');
      if (availableMinor - amount < reserve) {
        throw new AppError('CLUB_RESERVE', { reserveMinor: reserve.toString() });
      }
      await receive(trx, deps, {
        ...move,
        kind: 'club_withdraw',
        entryKind: 'club_income',
        dedupeKey: `club-fund:${actor.characterId}:${key}`,
        from: { ...ledger, entryKind: 'club_expense' },
      });
    }
    await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['balance'] }]);
  });

export const upgradeClub = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { facility: 'venue' | 'ground'; level: number; costMinor: string },
): Promise<ClubDto> =>
  act(deps, actor, key, 'clubs.upgrade', id, input, async (trx, row, policy, now) => {
    await requirePaid(trx, row);
    const venue = input.facility === 'venue';
    const [stored, readyAt] = venue
      ? [row.venue_level, row.venue_ready_at]
      : [row.training_level, row.training_ready_at];
    if (readyAt > now) throw new AppError('ASSET_BUSY');
    if (input.level !== stored + 1) throw new AppError('STAGE_PASSED');
    const next = policy[input.facility][stored];
    if (next === undefined) throw new AppError('STAGE_PASSED');
    if (next.costMinor !== input.costMinor) {
      throw new AppError('PRICE_CHANGED', { priceMinor: next.costMinor });
    }
    await clubMoves(trx, deps, row, {
      line: 'facility',
      amountMinor: -BigInt(next.costMinor),
      with: 'market',
      kind: 'club_facility',
      dedupeKey: `club-upgrade:${id}:${input.facility}:${input.level}`,
      subject: venue ? 'توسعة الملعب' : 'توسعة مركز التدريب',
    });
    const ready = new Date(now.getTime() + next.hours * 3_600_000);
    await trx
      .updateTable('clubs')
      .set((eb) => ({
        ...(venue
          ? { venue_level: input.level, venue_ready_at: ready }
          : { training_level: input.level, training_ready_at: ready }),
        spent_minor: eb('spent_minor', '+', BigInt(next.costMinor)),
        updated_at: now,
      }))
      .where('id', '=', id)
      .execute();
  });

export const openTeam = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  discipline: Discipline,
): Promise<ClubDto> =>
  act(deps, actor, key, 'clubs.team', id, discipline, async (trx, row, _policy, now) => {
    const known = await trx
      .selectFrom('club_teams')
      .select('id')
      .where('club_id', '=', id)
      .where('discipline', '=', discipline)
      .where('status', '=', 'active')
      .executeTakeFirst();
    if (known !== undefined) throw new AppError('STAGE_PASSED');
    await trx
      .insertInto('club_teams')
      .values(newTeam(deps, row, discipline, now))
      .execute();
  });

export async function setClubManager(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  input: { publicNo: string; on: boolean },
): Promise<ClubDto> {
  await transact(deps, async (trx) => {
    const row = await holdClub(trx, actor, id, 'owner');
    const person = await characterByPublicNo(trx, actor.worldId, input.publicNo);
    if (person === undefined || person.status !== 'active') throw new AppError('NOT_FOUND');
    if (person.id === actor.characterId) {
      throw new AppError('VALIDATION', { fields: ['body.publicNo'] });
    }
    const now = deps.clock.now();
    if (input.on) {
      const { count } = await trx
        .selectFrom('club_managers')
        .select((eb) => eb.fn.countAll<bigint>().as('count'))
        .where('club_id', '=', id)
        .executeTakeFirstOrThrow();
      if (Number(count) >= MAX_MANAGERS) throw new AppError('LIMIT_REACHED', { max: MAX_MANAGERS });
      await trx
        .insertInto('club_managers')
        .values({
          world_id: actor.worldId,
          club_id: id,
          character_id: person.id,
          created_at: now,
        })
        .onConflict((oc) => oc.doNothing())
        .execute();
      await notify(trx, deps, {
        worldId: actor.worldId,
        characterId: person.id,
        eventKey: `club-manager:${id}:${now.toISOString().slice(0, 10)}`,
        kind: 'club_offer',
        subject: `${row.name} يبيك إداري`,
        link: clubLink(),
      });
    } else {
      await trx
        .deleteFrom('club_managers')
        .where('club_id', '=', id)
        .where('character_id', '=', person.id)
        .execute();
    }
    await emit(trx, deps, actor.worldId, [
      { characterId: actor.characterId, types: ['club'] },
      { characterId: person.id, types: ['club', 'notification'] },
    ]);
  });
  return club(deps, actor, id);
}

export async function answerClubInvite(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  accept: boolean,
): Promise<void> {
  await transact(deps, async (trx) => {
    const row = await clubById(trx, actor.worldId, id);
    const invited = trx
      .selectFrom('club_managers')
      .select('club_id')
      .where('club_id', '=', id)
      .where('character_id', '=', actor.characterId)
      .where('status', '=', 'invited')
      .forUpdate();
    if ((await invited.executeTakeFirst()) === undefined || row.status !== 'active') {
      throw new AppError('NOT_FOUND');
    }
    if (accept) {
      await trx
        .updateTable('club_managers')
        .set({ status: 'active' })
        .where('club_id', '=', id)
        .where('character_id', '=', actor.characterId)
        .execute();
    } else {
      await trx
        .deleteFrom('club_managers')
        .where('club_id', '=', id)
        .where('character_id', '=', actor.characterId)
        .execute();
    }
    await emit(trx, deps, actor.worldId, [
      { characterId: actor.characterId, types: ['club'] },
      { characterId: row.owner_id, types: ['club'] },
    ]);
  });
}

/* ---------- الرعاة ---------- */

async function requireSponsorSlot(trx: Trx, clubId: string): Promise<void> {
  const { count } = await trx
    .selectFrom('club_sponsors')
    .select((eb) => eb.fn.countAll<bigint>().as('count'))
    .where('club_id', '=', clubId)
    .where('status', '=', 'active')
    .executeTakeFirstOrThrow();
  if (Number(count) >= MAX_SPONSORS) throw new AppError('LIMIT_REACHED', { max: MAX_SPONSORS });
}

export const takeSponsor = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  offerKey: string,
): Promise<ClubDto> =>
  act(deps, actor, key, 'clubs.sponsor', id, offerKey, async (trx, row, _policy, now) => {
    await requireSponsorSlot(trx, id);
    const offer = sponsorOffers(id, seasonAt(now).key, row.fans).find(
      (item) => item.key === offerKey,
    );
    if (offer === undefined) throw new AppError('OFFER_EXPIRED');
    const added = await trx
      .insertInto('club_sponsors')
      .values({
        id: newId(deps),
        world_id: row.world_id,
        club_id: id,
        company_id: null,
        offer_key: offer.key,
        name: offer.name,
        daily_minor: offer.dailyMinor,
        win_minor: offer.winMinor,
        days: offer.days,
        status: 'active',
        created_at: now,
        expires_at: now,
        starts_at: now,
        paid_through: now,
      })
      .onConflict((oc) => oc.columns(['club_id', 'offer_key']).doNothing())
      .returning('id')
      .executeTakeFirst();
    if (added === undefined) throw new AppError('STAGE_PASSED');
  });

export async function offerSponsorship(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { companyId: string; dailyMinor: string; days: number },
): Promise<ClubSponsorDto> {
  const { sponsorId } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'clubs.sponsorship',
      key,
      request: { id, ...input },
    },
    async (trx) => {
      await lockFor(trx, 'club', id);
      await lockFor(trx, 'company', input.companyId);
      const row = await clubById(trx, actor.worldId, id);
      if (row.status !== 'active') throw new AppError('NOT_FOUND');
      const { company } = await access(trx, actor, input.companyId, 'money');
      requireLive(company);
      if (company.currency !== 'SAR') throw new AppError('CURRENCY_MISMATCH', { currency: 'SAR' });
      // رعاية لناديك من شركتك إعلان مع نفسك، والدخل يصير دوّار.
      if (row.owner_id === actor.characterId) throw new AppError('OWN_SIDE');
      const open = await trx
        .selectFrom('club_sponsors')
        .select('id')
        .where('club_id', '=', id)
        .where('company_id', '=', company.id)
        .where('status', 'in', ['offered', 'active'])
        .executeTakeFirst();
      if (open !== undefined) throw new AppError('APPLIED_BEFORE');
      const now = deps.clock.now();
      const sponsorId = newId(deps);
      const daily = BigInt(input.dailyMinor);
      const expiresAt = new Date(now.getTime() + SPONSOR_HOURS * 3_600_000);
      const holdId = await placeHold(trx, deps, {
        worldId: actor.worldId,
        accountId: company.ledger_account_id,
        amountMinor: daily * BigInt(input.days),
        reason: `رعاية ${row.name}`,
        sourceKey: `club-sponsor:${sponsorId}`,
        expiresAt,
      });
      await trx
        .insertInto('club_sponsors')
        .values({
          id: sponsorId,
          world_id: actor.worldId,
          club_id: id,
          company_id: company.id,
          offer_key: null,
          name: company.name,
          daily_minor: daily,
          days: input.days,
          hold_id: holdId,
          status: 'offered',
          created_at: now,
          expires_at: expiresAt,
        })
        .execute();
      await tellClub(trx, deps, row, {
        eventKey: `club-sponsor:${sponsorId}`,
        kind: 'club_offer',
        subject: `${company.name} تبي ترعى النادي`,
        amountMinor: daily,
        currency: 'SAR',
        link: clubLink(`club:${id}`),
      });
      return { sponsorId };
    },
  );
  return sponsorDto(await sponsorById(deps.db, actor.worldId, sponsorId));
}

const sponsorById = async (db: DbOrTrx, worldId: string, id: string): Promise<SponsorRow> =>
  found(
    await db
      .selectFrom('club_sponsors')
      .selectAll()
      .where('world_id', '=', worldId)
      .where('id', '=', id)
      .executeTakeFirst(),
  );

/** ينهي الرعاية: العرض ينفك حجزه، والساري يرجع باقيه للشركة من الضمان. */
async function closeSponsor(
  trx: Trx,
  deps: Deps,
  row: SponsorRow,
  status: 'done' | 'declined' | 'cancelled',
): Promise<void> {
  const now = deps.clock.now();
  await trx
    .updateTable('club_sponsors')
    .set({ status, closed_at: now })
    .where('id', '=', row.id)
    .execute();
  if (row.company_id === null) return;
  if (row.status === 'offered') {
    if (row.hold_id !== null) await closeHold(trx, deps, row.hold_id, 'released');
    return;
  }
  const left = row.daily_minor * BigInt(row.days - row.paid_days);
  if (left === 0n) return;
  const company = await trx
    .selectFrom('companies')
    .select(['ledger_account_id', 'status'])
    .where('id', '=', row.company_id)
    .executeTakeFirstOrThrow();
  // شركة انتهت قبل ما تخلص رعايتها: الباقي للخزينة العامة.
  const closed = company.status === 'closed' || company.status === 'bankrupt';
  await post(trx, deps, {
    worldId: row.world_id,
    kind: 'club_sponsor_back',
    dedupeKey: `club-sponsor-back:${row.id}`,
    currency: 'SAR',
    occurredAt: now,
    postings: [
      {
        accountId: await systemAccountId(trx, row.world_id, 'escrow', 'SAR'),
        amountMinor: -left,
        entryKind: 'system',
      },
      closed
        ? {
            accountId: await systemAccountId(trx, row.world_id, 'treasury', 'SAR'),
            amountMinor: left,
            entryKind: 'system',
          }
        : {
            accountId: company.ledger_account_id,
            amountMinor: left,
            entryKind: 'refund',
            subject: `باقي رعاية ${row.name}`,
          },
    ],
  });
  if (!closed) {
    await book(
      trx,
      { worldId: row.world_id, companyId: row.company_id, branchId: null },
      now,
      'other',
      left,
    );
  }
}

const tellSponsor = async (trx: Trx, deps: Deps, row: SponsorRow): Promise<void> => {
  if (row.company_id === null) return;
  await emit(
    trx,
    deps,
    row.world_id,
    (await audienceOf(trx, row.company_id)).map((characterId) => ({
      characterId,
      types: ['company', 'club'] as const,
    })),
  );
};

export async function answerSponsorship(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  accept: boolean,
): Promise<ClubSponsorDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'clubs.sponsorship.answer',
      key,
      request: { id, accept },
    },
    async (trx) => {
      const known = await sponsorById(trx, actor.worldId, id);
      const club = await holdClub(trx, actor, known.club_id, 'owner');
      if (known.company_id !== null) await lockFor(trx, 'company', known.company_id);
      const row = await sponsorById(trx, actor.worldId, id);
      const now = deps.clock.now();
      if (!accept) {
        if (row.status !== 'offered' && row.status !== 'active') {
          throw new AppError('STAGE_PASSED');
        }
        await closeSponsor(trx, deps, row, row.status === 'offered' ? 'declined' : 'cancelled');
      } else {
        if (row.status !== 'offered' || row.company_id === null) throw new AppError('STAGE_PASSED');
        if (row.expires_at <= now) throw new AppError('OFFER_EXPIRED');
        await requireSponsorSlot(trx, club.id);
        const total = row.daily_minor * BigInt(row.days);
        const company = await trx
          .selectFrom('companies')
          .select('ledger_account_id')
          .where('id', '=', row.company_id)
          .executeTakeFirstOrThrow();
        await closeHold(trx, deps, found(row.hold_id), 'captured');
        await post(trx, deps, {
          worldId: row.world_id,
          kind: 'club_sponsorship',
          dedupeKey: `club-sponsorship:${id}`,
          currency: 'SAR',
          occurredAt: now,
          postings: [
            {
              accountId: company.ledger_account_id,
              amountMinor: -total,
              entryKind: 'ad_spend',
              subject: `رعاية ${club.name}`,
            },
            {
              accountId: await systemAccountId(trx, row.world_id, 'escrow', 'SAR'),
              amountMinor: total,
              entryKind: 'system',
            },
          ],
        });
        await book(
          trx,
          { worldId: row.world_id, companyId: row.company_id, branchId: null },
          now,
          'other',
          -total,
        );
        await trx
          .updateTable('club_sponsors')
          .set({ status: 'active', starts_at: now, paid_through: now })
          .where('id', '=', id)
          .execute();
      }
      await tellClub(trx, deps, club, null);
      await tellSponsor(trx, deps, row);
      return {};
    },
  );
  return sponsorDto(await sponsorById(deps.db, actor.worldId, id));
}

export async function expireSponsors(trx: Trx, deps: Deps): Promise<boolean> {
  const rows = await trx
    .selectFrom('club_sponsors')
    .selectAll()
    .where('status', '=', 'offered')
    .where('expires_at', '<=', deps.clock.now())
    .orderBy('id')
    .limit(20)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of rows) {
    await closeSponsor(trx, deps, row, 'declined');
    await tellSponsor(trx, deps, row);
  }
  return rows.length === 20;
}

registerCompanyEnd({
  // العروض اللي ما انقبلت تفك حجوزها قبل ما تنقفل خزينة الشركة.
  stop: async (trx, deps, company) => {
    const rows = await trx
      .selectFrom('club_sponsors')
      .selectAll()
      .where('company_id', '=', company.id)
      .where('status', '=', 'offered')
      .forUpdate()
      .execute();
    for (const row of rows) await closeSponsor(trx, deps, row, 'cancelled');
  },
  merge: async (trx, _deps, company, into) => {
    await trx
      .updateTable('club_sponsors')
      .set({ company_id: into.id, name: into.name })
      .where('company_id', '=', company.id)
      .where('status', 'in', ['offered', 'active'])
      .execute();
  },
});

/* ---------- اليوم المالي ---------- */

/** يوم واحد لنادي واحد: دخله ثم التزاماته ثم تدريبه. */
async function closeDay(trx: Trx, deps: Deps, row: ClubRow, policy: ClubPolicy): Promise<void> {
  const end = nextDailyOccurrence(row.settled_through, CLUB_DAY, RIYADH);
  const day = end.toISOString().slice(0, 10);
  const now = deps.clock.now();
  const sponsors = await trx
    .selectFrom('club_sponsors')
    .selectAll()
    .where('club_id', '=', row.id)
    .where('status', '=', 'active')
    .where('starts_at', '<', end)
    .execute();
  for (const sponsor of sponsors) {
    await clubMoves(trx, deps, row, {
      line: 'sponsor',
      amountMinor: sponsor.daily_minor,
      with: sponsor.company_id === null ? 'market' : 'escrow',
      kind: 'club_sponsor',
      dedupeKey: `club-sponsor:${sponsor.id}:${sponsor.paid_days + 1}`,
      subject: `رعاية ${sponsor.name}`,
      at: end,
    });
    const paid = sponsor.paid_days + 1;
    await trx
      .updateTable('club_sponsors')
      .set({
        paid_days: paid,
        paid_through: end,
        ...(paid >= sponsor.days ? { status: 'done' as const, closed_at: now } : {}),
      })
      .where('id', '=', sponsor.id)
      .execute();
    if (paid >= sponsor.days) await tellSponsor(trx, deps, sponsor);
  }

  const signed = await signedPeople(trx, { clubId: row.id }, true);
  const owed = await payWages(trx, deps, row, signed, end, day);
  const { availableMinor } = await clubFunds(trx, row);
  const due = upkeepOf(row, policy, end) + row.owed_minor;
  const paid = due <= availableMinor ? due : availableMinor < 0n ? 0n : availableMinor;
  await clubMoves(trx, deps, row, {
    line: 'upkeep',
    amountMinor: -paid,
    with: 'market',
    kind: 'club_upkeep',
    dedupeKey: `club-upkeep:${row.id}:${day}`,
    subject: 'تشغيل الملعب ومركز التدريب',
    at: end,
  });
  await trx
    .updateTable('clubs')
    .set({ settled_through: end, owed_minor: due - paid, updated_at: now })
    .where('id', '=', row.id)
    .execute();
  await trainSquads(trx, row, signed, owed, policy, end);

  // العقد اللي خلصت مدته ينقفل، ولاعب النظام اللي تأخر راتبه ثلاث أيام يمشي.
  const fresh = await signedPeople(trx, { clubId: row.id });
  for (const item of fresh) {
    const { contract, person } = item;
    const over = contract.ends_at !== null && contract.ends_at <= end;
    const fedUp =
      person.character_id === null &&
      contract.owed_minor >= contract.wage_minor * BigInt(policy.unpaidDays);
    if (!over && !fedUp) continue;
    await closeContract(trx, deps, row, item, over ? 'term' : 'unpaid');
    if (person.character_id !== null) {
      await notify(trx, deps, {
        worldId: row.world_id,
        characterId: person.character_id,
        eventKey: `club-over:${contract.id}`,
        kind: 'club_offer',
        subject: `انتهى عقدك مع ${row.name}`,
        link: clubLink('athlete'),
      });
      await emit(trx, deps, row.world_id, [
        { characterId: person.character_id, types: ['club', 'notification'] },
      ]);
    }
  }
  const late = [...owed.values()].reduce((sum, value) => sum + value, 0n) + due - paid;
  await tellClub(
    trx,
    deps,
    row,
    late > 0n
      ? {
          eventKey: `club-unpaid:${row.id}:${day}`,
          kind: 'club_unpaid',
          subject: row.name,
          amountMinor: late,
          currency: 'SAR',
          link: clubLink(`club:${row.id}`),
        }
      : null,
  );
}

/** تدريب اليوم لكل فريق بخطته، على قد المدرب والمرافق. اللي ما استلم راتبه معنوياته تنزل. */
async function trainSquads(
  trx: Trx,
  row: ClubRow,
  signed: readonly Signed[],
  owed: ReadonlyMap<string, bigint>,
  policy: ClubPolicy,
  at: Date,
): Promise<void> {
  const teams = await trx
    .selectFrom('club_teams')
    .select(['id', 'training'])
    .where('club_id', '=', row.id)
    .where('status', '=', 'active')
    .execute();
  const ground =
    policy.ground[effectiveLevel(row.training_level, row.training_ready_at, at) - 1]?.growth ?? 1;
  const active = signed.filter(({ contract }) => contract.status === 'active');
  const best = (role: 'coach' | 'physio', teamId: string | null) =>
    active
      .filter(({ person, contract }) => person.role === role && contract.team_id === teamId)
      .reduce<number | null>((top, { person }) => Math.max(top ?? 0, person.skill / 100), null);
  const physio = best('physio', null);
  const updates = teams.flatMap((team) => {
    const coach = best('coach', team.id);
    return active
      .filter(({ contract, person }) => contract.team_id === team.id && person.role === 'player')
      .map(({ contract, person }) => {
        const effect = trainingDay({
          plan: team.training,
          skill: person.skill / 100,
          potential: person.potential / 100,
          age: person.age,
          fitness: person.fitness / 100,
          coach,
          physio,
          growth: ground,
        });
        // المصاب يرتاح: لياقته ترجع ومهارته ما تتحرك.
        const out = person.out_until !== null && person.out_until > at;
        return {
          id: person.id,
          skill: out ? 0 : Math.round(effect.skill * 100),
          fitness: Math.round(effect.fitness * 100),
          morale: (owed.get(contract.id) ?? 0n) > 0n ? -1_500 : 100,
        };
      });
  });
  if (updates.length === 0) return;
  await sql`
    update club_people p set
        skill = greatest(0, least(p.potential, p.skill + v.skill)),
        fitness = least(10000, greatest(0, p.fitness + v.fitness)),
        morale = least(10000, greatest(0, p.morale + v.morale)),
        updated_at = ${at}
      from jsonb_to_recordset(${JSON.stringify(updates)}::jsonb)
        as v(id uuid, skill int, fitness int, morale int)
     where p.id = v.id`.execute(trx);
}

export async function clubDays(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const cutoff = lastDailyOccurrence(now, CLUB_DAY, RIYADH);
  const due = await trx
    .selectFrom('clubs')
    .select('id')
    .where('status', '=', 'active')
    .where('settled_through', '<', cutoff)
    .orderBy('settled_through')
    .orderBy('id')
    .limit(5)
    .execute();
  const policy = await policyAt(trx, now);
  for (const { id } of due) {
    await lockFor(trx, 'club', id);
    const row = await trx
      .selectFrom('clubs')
      .selectAll()
      .where('id', '=', id)
      .where('status', '=', 'active')
      .where('settled_through', '<', cutoff)
      .forUpdate()
      .executeTakeFirst();
    if (row !== undefined) await closeDay(trx, deps, row, policy);
  }
  return due.length > 0;
}

/* ---------- الإقفال ---------- */

/** يقفل النادي: الأجور والتعويضات من خزينته، الرعاة يستردون باقيهم، والباقي للمالك. */
async function shutClub(trx: Trx, deps: Deps, row: ClubRow, policy: ClubPolicy): Promise<void> {
  const now = deps.clock.now();
  for (const sponsor of await trx
    .selectFrom('club_sponsors')
    .selectAll()
    .where('club_id', '=', row.id)
    .where('status', 'in', ['offered', 'active'])
    .execute()) {
    await closeSponsor(trx, deps, sponsor, 'cancelled');
    await tellSponsor(trx, deps, sponsor);
  }
  const mine = await trx
    .updateTable('club_transfers')
    .set({ status: 'cancelled', closed_at: now })
    .where('to_club', '=', row.id)
    .where('status', '=', 'open')
    .returning('hold_id')
    .execute();
  for (const { hold_id: holdId } of mine) {
    if (holdId !== null) await closeHold(trx, deps, holdId, 'released');
  }
  await trx
    .updateTable('club_contracts')
    .set({ status: 'declined', closed_at: now, closed_by: 'closing' })
    .where('club_id', '=', row.id)
    .where('status', '=', 'offered')
    .execute();
  const signed = await signedPeople(trx, { clubId: row.id });
  // اللاعب الحقيقي أول واحد ياخذ حقه.
  signed.sort(
    (a, b) => Number(b.person.character_id !== null) - Number(a.person.character_id !== null),
  );
  for (const item of signed) {
    await dropTransfers(trx, deps, item.person.id, null);
    const due = buyoutOf(item.contract, now, policy);
    const wages = await payWages(trx, deps, row, [item], now, `shut:${now.toISOString()}`);
    const { availableMinor } = await clubFunds(trx, row);
    const clean = (wages.get(item.contract.id) ?? 0n) === 0n;
    const compensationMinor = !clean ? 0n : due < availableMinor ? due : availableMinor;
    const [again] = await signedPeople(trx, { contractId: item.contract.id });
    if (again !== undefined) {
      await closeContract(trx, deps, row, again, 'closing', { compensationMinor });
    }
    if (item.person.character_id !== null) {
      await notify(trx, deps, {
        worldId: row.world_id,
        characterId: item.person.character_id,
        eventKey: `club-shut:${item.contract.id}`,
        kind: 'club_offer',
        subject: `${row.name} انقفل وانتهى عقدك`,
        amountMinor: compensationMinor,
        currency: 'SAR',
        link: clubLink('athlete'),
      });
      await emit(trx, deps, row.world_id, [
        { characterId: item.person.character_id, types: ['club', 'balance', 'notification'] },
      ]);
    }
  }
  const { availableMinor } = await clubFunds(trx, row);
  if (availableMinor > 0n) {
    await receive(trx, deps, {
      owner: { worldId: row.world_id, characterId: row.owner_id },
      amountMinor: availableMinor,
      currency: 'SAR',
      kind: 'club_closing',
      entryKind: 'club_income',
      subject: `إقفال ${row.name}`,
      dedupeKey: `club-close:${row.id}`,
      from: { ledgerId: row.ledger_account_id, entryKind: 'club_expense' },
    });
  }
  await trx
    .updateTable('club_teams')
    .set({ status: 'closed', updated_at: now })
    .where('club_id', '=', row.id)
    .execute();
  // تجريبية ما بدت: يطلع منها قبل القرعة.
  await sql`
    delete from tournament_entries e using tournaments t, club_teams k
     where t.id = e.tournament_id and k.id = e.team_id
       and k.club_id = ${row.id} and t.status = 'open'`.execute(trx);
  await trx
    .updateTable('clubs')
    .set({ status: 'closed', closed_at: now, updated_at: now })
    .where('id', '=', row.id)
    .execute();
  await tellClub(trx, deps, row, null, ['club', 'balance']);
  await trx.deleteFrom('club_managers').where('club_id', '=', row.id).execute();
}

export async function closeClub(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
): Promise<void> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'clubs.close',
      key,
      request: { id },
    },
    async (trx) => {
      const row = await holdClub(trx, actor, id, 'owner');
      await shutClub(trx, deps, row, await policyAt(trx, deps.clock.now()));
      return {};
    },
  );
}

/** حذف الحساب: ناديه ينقفل بحقوق لاعبيه، ومسيرته ودوره الإداري ينتهون. */
export async function releaseClubs(trx: Trx, deps: Deps, characterId: string): Promise<void> {
  await releaseAthlete(trx, deps, characterId);
  await trx.deleteFrom('club_managers').where('character_id', '=', characterId).execute();
  const own = await trx
    .selectFrom('clubs')
    .select('id')
    .where('owner_id', '=', characterId)
    .where('status', '=', 'active')
    .execute();
  for (const { id } of own) {
    await lockFor(trx, 'club', id);
    const row = await trx
      .selectFrom('clubs')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    await shutClub(trx, deps, row, await policyAt(trx, deps.clock.now()));
  }
}

/* ---------- الثروة والصدارة ---------- */

registerWealthSource(async (db, owners) => {
  const rows = await db
    .selectFrom('clubs as c')
    .innerJoin('ledger_accounts as l', 'l.id', 'c.ledger_account_id')
    .select(['c.owner_id', 'c.spent_minor', 'c.owed_minor', 'l.balance_minor'])
    .select((eb) =>
      eb
        .selectFrom('club_contracts as k')
        .select((sub) => sub.fn.sum<bigint | null>('k.owed_minor').as('owed'))
        .whereRef('k.club_id', '=', 'c.id')
        .where('k.owed_minor', '>', 0n)
        .as('wages'),
    )
    .where('c.owner_id', 'in', owners)
    .where('c.status', '=', 'active')
    .execute();
  return {
    kind: 'clubs',
    assets: new Map(
      rows.map((row) => [
        row.owner_id,
        row.balance_minor + (row.spent_minor * FACILITY_VALUE_BPS) / 10_000n,
      ]),
    ),
    liabilities: new Map(
      rows.map((row) => [row.owner_id, row.owed_minor + BigInt(row.wages ?? 0)]),
    ),
  };
});

registerLeaderSource('clubs', async (db, worldId, now) => {
  const rows = await db
    .selectFrom('tournament_entries as e')
    .innerJoin('tournaments as t', 't.id', 'e.tournament_id')
    .innerJoin('club_teams as k', 'k.id', 'e.team_id')
    .innerJoin('clubs as c', 'c.id', 'k.club_id')
    .select('c.owner_id')
    .select((eb) => eb.fn.sum<bigint>('e.honour_points').as('points'))
    .where('t.world_id', '=', worldId)
    .where('t.kind', '=', 'league')
    .where('t.closed_at', '>', new Date(now.getTime() - POINT_DAYS * DAY))
    .where('c.status', '=', 'active')
    .groupBy('c.owner_id')
    .execute();
  return new Map(rows.map((row) => [row.owner_id, BigInt(row.points)]));
});

/* ---------- الإدارة ---------- */

export async function adminClubs(deps: Deps, q: string | undefined) {
  const worldId = await playWorld(deps);
  const now = deps.clock.now();
  const text = searchKey(q ?? '').replace(/[%_\\]/g, '');
  let query = deps.db
    .selectFrom('clubs as c')
    .innerJoin('characters as p', 'p.id', 'c.owner_id')
    .innerJoin('ledger_accounts as l', 'l.id', 'c.ledger_account_id')
    .select(['c.id', 'c.name', 'c.fans', 'c.owed_minor', 'c.founded_at'])
    .select(['p.display_name', 'p.public_no', 'l.balance_minor'])
    .select((eb) => [
      eb
        .selectFrom('club_contracts as k')
        .select((sub) => sub.fn.sum<bigint | null>('k.owed_minor').as('owed'))
        .whereRef('k.club_id', '=', 'c.id')
        .as('wages'),
      eb
        .selectFrom('club_teams as t')
        .select((sub) => sub.fn.countAll<bigint>().as('teams'))
        .whereRef('t.club_id', '=', 'c.id')
        .where('t.status', '=', 'active')
        .as('teams'),
    ])
    .where('c.world_id', '=', worldId)
    .where('c.status', '=', 'active')
    .orderBy('c.founded_at', 'desc')
    .limit(100);
  if (text !== '') query = query.where('c.name_key', 'like', `%${text}%`);
  const [rows, late, open] = await Promise.all([
    query.execute(),
    // مباراة فات وقتها بعشر دقايق وما انقفلت تعني عامل متوقف.
    deps.db
      .selectFrom('club_matches')
      .select((eb) => eb.fn.countAll<bigint>().as('count'))
      .where('world_id', '=', worldId)
      .where('status', '<>', 'done')
      .where('ends_at', '<', new Date(now.getTime() - 600_000))
      .executeTakeFirstOrThrow(),
    deps.db
      .selectFrom('tournaments')
      .select((eb) => eb.fn.countAll<bigint>().as('count'))
      .where('world_id', '=', worldId)
      .where('status', '=', 'running')
      .executeTakeFirstOrThrow(),
  ]);
  return {
    items: rows.map((row) => ({
      id: row.id,
      name: row.name,
      owner: row.display_name,
      publicNo: row.public_no,
      fans: row.fans,
      balanceMinor: row.balance_minor.toString(),
      owedMinor: (row.owed_minor + BigInt(row.wages ?? 0)).toString(),
      teams: Number(row.teams ?? 0),
      foundedAt: row.founded_at.toISOString(),
    })),
    stuck: Number(late.count),
    running: Number(open.count),
  };
}

export async function adminRenameClub(
  deps: Deps,
  adminId: string,
  id: string,
  input: { name: string; reason: string },
): Promise<void> {
  const worldId = await playWorld(deps);
  await transact(deps, async (trx) => {
    await lockFor(trx, 'club', id);
    const row = await clubById(trx, worldId, id);
    if (row.status !== 'active') throw new AppError('NOT_FOUND');
    const nameKey = await requireName(trx, worldId, input.name, id);
    const now = deps.clock.now();
    await trx
      .updateTable('clubs')
      .set({ name: input.name, name_key: nameKey, updated_at: now })
      .where('id', '=', id)
      .execute();
    await trx
      .updateTable('club_teams')
      .set({ name: input.name, updated_at: now })
      .where('club_id', '=', id)
      .execute();
    await audit(trx, deps, {
      adminId,
      action: 'club.rename',
      target: id,
      reason: input.reason,
      details: { from: row.name, to: input.name },
    });
    await tellClub(
      trx,
      deps,
      { ...row, name: input.name },
      {
        eventKey: `club-renamed:${id}:${now.toISOString()}`,
        kind: 'system',
        subject: `تغيّر اسم ناديك إلى ${input.name}: ${input.reason}`,
        link: clubLink(`club:${id}`),
      },
    );
  });
}
