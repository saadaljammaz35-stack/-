/**
 * نواة الأندية (القسم 27): الخزينة والعقود والأجور. كل وحدات النادي تقرأ وتكتب من هنا.
 *
 * كل عملية تمسك قفل النادي أول، بعده صفوفه، وآخرها الدفتر. الأجر يتجمع من `paid_through`،
 * فأي إنهاء أو بيع أو تسوية يومية يحاسب المدة نفسها مرة وحدة.
 */
import type {
  ClubCardDto,
  ClubContractDto,
  ClubPersonDto,
  MoneyKind,
  PlayerCardDto,
  SquadMemberDto,
} from '@sumu/contracts';
import {
  buyoutMinor,
  CLUB_ROLES,
  type ClubPolicy,
  type Discipline,
  DISCIPLINES,
  personValueMinor,
  potentialRange,
  wageDemandMinor,
  wageForMinor,
} from '@sumu/economy';
import { type Selectable, sql } from 'kysely';
import type { ClubLine } from '../db/club-tables.ts';
import { lockFor } from '../db/lock.ts';
import type { DB, PlayerEventType, SystemAccountKind } from '../db/schema.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { dayKey } from './books.ts';
import { emit, type EventBatch, notify, type NotifyInput } from './events.ts';
import { post, systemAccountId } from './ledger.ts';
import { cardsById, type PlayerActor } from './players.ts';
import { setting } from './settings.ts';
import { receive } from './wallet.ts';

export type ClubRow = Selectable<DB['clubs']>;
export type TeamRow = Selectable<DB['club_teams']>;
export type PersonRow = Selectable<DB['club_people']>;
export type SigningRow = Selectable<DB['club_contracts']>;
/** عقد مع صاحبه. */
export interface Signed {
  readonly contract: SigningRow;
  readonly person: PersonRow;
}

export const DAY = 86_400_000;
export const clubLink = (ref?: string) =>
  ({ type: 'module', id: 'clubs', ...(ref === undefined ? {} : { ref }) }) as const;
export const policyAt = async (db: DbOrTrx, now: Date): Promise<ClubPolicy> =>
  (await setting(db, 'club.policy', now)).value as ClubPolicy;

/* ---------- الوصول ---------- */

export async function clubById(db: DbOrTrx, worldId: string, id: string): Promise<ClubRow> {
  return found(
    await db
      .selectFrom('clubs')
      .selectAll()
      .where('world_id', '=', worldId)
      .where('id', '=', id)
      .executeTakeFirst(),
  );
}

export async function clubRole(
  db: DbOrTrx,
  characterId: string,
  club: Pick<ClubRow, 'id' | 'owner_id'>,
): Promise<'owner' | 'manager' | null> {
  if (club.owner_id === characterId) return 'owner';
  const manager = await db
    .selectFrom('club_managers')
    .select('status')
    .where('club_id', '=', club.id)
    .where('character_id', '=', characterId)
    .where('status', '=', 'active')
    .executeTakeFirst();
  return manager === undefined ? null : 'manager';
}

/** يقفل النادي ويتأكد من صلاحية اللاعب عليه. الفلوس للمالك، والملعب للإداري معه. */
export async function holdClub(
  trx: Trx,
  actor: PlayerActor,
  id: string,
  need: 'owner' | 'manager',
): Promise<ClubRow> {
  await lockFor(trx, 'club', id);
  const club = await clubById(trx, actor.worldId, id);
  if (club.status !== 'active') throw new AppError('NOT_FOUND');
  const role = await clubRole(trx, actor.characterId, club);
  if (role === null || (need === 'owner' && role !== 'owner')) throw new AppError('FORBIDDEN');
  return club;
}

/** يقفل أكثر من نادي بترتيب ثابت، فما يتشابك انتقالان متعاكسان. */
export async function lockClubs(trx: Trx, ids: readonly (string | null)[]): Promise<void> {
  const known = [...new Set(ids.filter((id): id is string => id !== null))].sort();
  for (const id of known) await lockFor(trx, 'club', id);
}

/* ---------- الخزينة ---------- */

export async function clubFunds(db: DbOrTrx, club: Pick<ClubRow, 'ledger_account_id'>) {
  const row = await db
    .selectFrom('ledger_accounts')
    .select(['balance_minor', 'held_minor'])
    .where('id', '=', club.ledger_account_id)
    .executeTakeFirstOrThrow();
  return { balanceMinor: row.balance_minor, availableMinor: row.balance_minor - row.held_minor };
}

export async function bookClub(
  trx: Trx,
  club: Pick<ClubRow, 'id' | 'world_id'>,
  at: Date,
  line: ClubLine,
  amountMinor: bigint,
): Promise<void> {
  if (amountMinor === 0n) return;
  await trx
    .insertInto('club_books')
    .values({
      world_id: club.world_id,
      club_id: club.id,
      day_key: dayKey(at),
      line,
      amount_minor: amountMinor,
    })
    .onConflict((oc) =>
      oc.columns(['club_id', 'day_key', 'line']).doUpdateSet((eb) => ({
        amount_minor: eb('club_books.amount_minor', '+', amountMinor),
      })),
    )
    .execute();
}

/** حركة بين خزينة النادي وحساب من حسابات النظام. الموجب دخل للنادي. */
export async function clubMoves(
  trx: Trx,
  deps: Deps,
  club: ClubRow,
  input: {
    readonly line: ClubLine;
    readonly amountMinor: bigint;
    readonly with: SystemAccountKind;
    readonly kind: MoneyKind;
    readonly dedupeKey: string;
    readonly subject: string;
    readonly at?: Date;
  },
): Promise<void> {
  if (input.amountMinor === 0n) return;
  const at = input.at ?? deps.clock.now();
  const moved = await post(trx, deps, {
    worldId: club.world_id,
    kind: input.kind,
    dedupeKey: input.dedupeKey,
    currency: 'SAR',
    occurredAt: at,
    postings: [
      {
        accountId: club.ledger_account_id,
        amountMinor: input.amountMinor,
        entryKind: input.amountMinor > 0n ? 'club_income' : 'club_expense',
        subject: input.subject,
      },
      {
        accountId: await systemAccountId(trx, club.world_id, input.with, 'SAR'),
        amountMinor: -input.amountMinor,
        entryKind: 'system',
        subject: input.subject,
      },
    ],
  });
  if (!moved.duplicate) await bookClub(trx, club, at, input.line, input.amountMinor);
}

/* ---------- الناس والعقود ---------- */

export const signedPeople = async (
  db: DbOrTrx,
  where: { clubId?: string; teamId?: string; contractId?: string },
  owing = false,
): Promise<Signed[]> => {
  let query = db
    .selectFrom('club_contracts as c')
    .innerJoin('club_people as p', 'p.id', 'c.person_id')
    .select(['c.id as contract_id', 'p.id as person_id'])
    .orderBy('p.skill', 'desc')
    .orderBy('c.id');
  if (where.clubId !== undefined) query = query.where('c.club_id', '=', where.clubId);
  if (where.teamId !== undefined) query = query.where('c.team_id', '=', where.teamId);
  if (where.contractId !== undefined) query = query.where('c.id', '=', where.contractId);
  query = owing
    ? query.where((eb) => eb.or([eb('c.status', '=', 'active'), eb('c.owed_minor', '>', 0n)]))
    : query.where('c.status', '=', 'active');
  const rows = await query.execute();
  if (rows.length === 0) return [];
  const contracts = await db
    .selectFrom('club_contracts')
    .selectAll()
    .where(
      'id',
      'in',
      rows.map((row) => row.contract_id),
    )
    .execute();
  const people = await db
    .selectFrom('club_people')
    .selectAll()
    .where(
      'id',
      'in',
      rows.map((row) => row.person_id),
    )
    .execute();
  const contractOf = new Map(contracts.map((row) => [row.id, row]));
  const personOf = new Map(people.map((row) => [row.id, row]));
  return rows.flatMap((row) => {
    const [contract, person] = [contractOf.get(row.contract_id), personOf.get(row.person_id)];
    return contract === undefined || person === undefined ? [] : [{ contract, person }];
  });
};

export const effectiveLevel = (level: number, readyAt: Date, now: Date): number =>
  readyAt > now ? level - 1 : level;

/** مهارة أفضل كشاف بالنادي، ومنها يضيق تقدير السقف. */
export async function scoutOf(db: DbOrTrx, clubId: string): Promise<number | null> {
  const row = await db
    .selectFrom('club_contracts as c')
    .innerJoin('club_people as p', 'p.id', 'c.person_id')
    .select('p.skill')
    .where('c.club_id', '=', clubId)
    .where('c.status', '=', 'active')
    .where('p.role', '=', 'scout')
    .orderBy('p.skill', 'desc')
    .limit(1)
    .executeTakeFirst();
  return row === undefined ? null : row.skill / 100;
}

const shareOf = (amount: bigint, bps: number): bigint => (amount * BigInt(bps)) / 10_000n;
export const valueOf = (person: PersonRow): bigint =>
  personValueMinor({
    role: person.role,
    skill: person.skill / 100,
    potential: person.potential / 100,
    age: person.age,
  });
export const signingFee = (person: PersonRow, policy: ClubPolicy): bigint =>
  shareOf(valueOf(person), policy.signingBps);
export const abroadPrice = (person: PersonRow, policy: ClubPolicy): bigint =>
  shareOf(valueOf(person), policy.abroadBps);
export const demandOf = (person: PersonRow): bigint =>
  wageDemandMinor(person.role, person.skill / 100);

export async function personDtos(
  db: DbOrTrx,
  people: readonly PersonRow[],
  policy: ClubPolicy,
  scout: number | null,
): Promise<Map<string, ClubPersonDto>> {
  const cards = await cardsById(
    db,
    people.flatMap((row) => (row.character_id === null ? [] : [row.character_id])),
  );
  return new Map(
    people.map((row): [string, ClubPersonDto] => {
      const player: PlayerCardDto | null =
        row.character_id === null ? null : (cards.get(row.character_id) ?? null);
      const position =
        row.discipline === null || row.position === null
          ? null
          : (DISCIPLINES[row.discipline].positions[row.position]?.name ?? null);
      return [
        row.id,
        {
          id: row.id,
          role: row.role,
          roleName: CLUB_ROLES[row.role],
          discipline: row.discipline,
          position: row.position,
          positionName: position,
          name: player?.displayName ?? row.name,
          player,
          age: row.age,
          skill: Math.round(row.skill / 10) / 10,
          potential: [...potentialRange(row.potential / 100, scout)],
          fitness: Math.round(row.fitness / 100),
          morale: Math.round(row.morale / 100),
          outUntil: row.out_until?.toISOString() ?? null,
          matches: row.matches,
          goals: row.goals,
          wageMinor: demandOf(row).toString(),
          signingMinor: (row.character_id === null ? signingFee(row, policy) : 0n).toString(),
          valueMinor: valueOf(row).toString(),
          leavesAt: row.leaves_at?.toISOString() ?? null,
        },
      ];
    }),
  );
}

export const buyoutOf = (contract: SigningRow, now: Date, policy: ClubPolicy): bigint =>
  contract.status === 'active' && contract.ends_at !== null
    ? buyoutMinor(contract.wage_minor, now, contract.ends_at, policy)
    : 0n;

export const contractDto = (
  row: SigningRow,
  clubName: string,
  now: Date,
  policy: ClubPolicy,
): ClubContractDto => ({
  id: row.id,
  personId: row.person_id,
  clubId: row.club_id,
  clubName,
  teamId: row.team_id,
  status: row.status,
  wageMinor: row.wage_minor.toString(),
  signingMinor: row.signing_minor.toString(),
  days: row.days,
  startsAt: row.starts_at?.toISOString() ?? null,
  endsAt: row.ends_at?.toISOString() ?? null,
  owedMinor: row.owed_minor.toString(),
  buyoutMinor: buyoutOf(row, now, policy).toString(),
});

export async function squadDtos(
  db: DbOrTrx,
  club: ClubRow,
  rows: readonly Signed[],
  now: Date,
  policy: ClubPolicy,
  slotOf: ReadonlyMap<string, number> = new Map(),
): Promise<SquadMemberDto[]> {
  const people = await personDtos(
    db,
    rows.map(({ person }) => person),
    policy,
    await scoutOf(db, club.id),
  );
  return rows.map(({ contract, person }) => ({
    person: found(people.get(person.id)),
    contract: contractDto(contract, club.name, now, policy),
    slot: slotOf.get(person.id) ?? null,
    abroadMinor:
      person.character_id === null && person.role === 'player' && contract.status === 'active'
        ? abroadPrice(person, policy).toString()
        : null,
  }));
}

/** ما على النادي من أجور وتشغيل متأخر. وجوده يوقف التوقيع والتوسعة. */
export async function arrearsOf(db: DbOrTrx, club: ClubRow): Promise<bigint> {
  const { owed } = await db
    .selectFrom('club_contracts')
    .select((eb) => eb.fn.sum<bigint | null>('owed_minor').as('owed'))
    .where('club_id', '=', club.id)
    .where('owed_minor', '>', 0n)
    .executeTakeFirstOrThrow();
  return BigInt(owed ?? 0) + club.owed_minor;
}
export async function requirePaid(db: DbOrTrx, club: ClubRow): Promise<void> {
  const owed = await arrearsOf(db, club);
  if (owed > 0n) throw new AppError('CLUB_UNPAID', { owedMinor: owed.toString() });
}

/* ---------- الأجور ---------- */

/**
 * يدفع أجور العقود إلى `until` من المتاح، واللي ما تكفيه الخزينة يبقى متأخراً على النادي.
 * اللاعب الحقيقي يستلم بحسابه وله الأولوية، وأجور غيره تطلع بقيد واحد.
 */
export async function payWages(
  trx: Trx,
  deps: Deps,
  club: ClubRow,
  rows: readonly Signed[],
  until: Date,
  key: string,
  { strict = false }: { strict?: boolean } = {},
): Promise<Map<string, bigint>> {
  const owed = new Map<string, bigint>();
  if (rows.length === 0) return owed;
  let left = (await clubFunds(trx, club)).availableMinor;
  const order = [...rows].sort(
    (a, b) =>
      Number(b.person.character_id !== null) - Number(a.person.character_id !== null) ||
      Number(a.contract.wage_minor - b.contract.wage_minor) ||
      a.contract.id.localeCompare(b.contract.id),
  );
  const updates: { id: string; through: Date; owed: bigint }[] = [];
  let crowd = 0n;
  let real = 0n;
  for (const { contract, person } of order) {
    const end = contract.ends_at !== null && contract.ends_at < until ? contract.ends_at : until;
    const active = contract.status === 'active';
    const due =
      contract.owed_minor +
      (active ? wageForMinor(contract.wage_minor, contract.paid_through, end) : 0n);
    const paid = due <= left ? due : left < 0n ? 0n : left;
    if (strict && paid < due) throw new AppError('INSUFFICIENT_FUNDS');
    left -= paid;
    owed.set(contract.id, due - paid);
    updates.push({
      id: contract.id,
      through: active && end > contract.paid_through ? end : contract.paid_through,
      owed: due - paid,
    });
    if (paid === 0n) continue;
    if (person.character_id === null) {
      crowd += paid;
      continue;
    }
    real += paid;
    const owner = { worldId: club.world_id, characterId: person.character_id };
    const wage = await receive(trx, deps, {
      owner,
      amountMinor: paid,
      currency: 'SAR',
      kind: 'club_wage',
      entryKind: 'salary',
      subject: `راتبك من ${club.name}`,
      dedupeKey: `club-wage:${contract.id}:${key}`,
      occurredAt: until,
      from: { ledgerId: club.ledger_account_id, entryKind: 'club_expense' },
    });
    await notify(trx, deps, {
      ...owner,
      eventKey: `club-wage:${contract.id}:${key}`,
      kind: due > paid ? 'salary_partial' : 'salary',
      subject: club.name,
      amountMinor: wage.ownMinor,
      currency: wage.currency,
      link: { type: 'entry', id: wage.entryId },
    });
    await emit(trx, deps, club.world_id, [
      { characterId: person.character_id, types: ['balance', 'club', 'notification'] },
    ]);
  }
  if (crowd > 0n) {
    await clubMoves(trx, deps, club, {
      line: 'wages',
      amountMinor: -crowd,
      with: 'market',
      kind: 'club_wages',
      dedupeKey: `club-wages:${club.id}:${key}`,
      subject: 'رواتب اللاعبين والطاقم',
      at: until,
    });
  }
  await bookClub(trx, club, until, 'wages', -real);
  await sql`
    update club_contracts c set paid_through = v.through, owed_minor = v.owed
      from jsonb_to_recordset(${JSON.stringify(
        updates.map((row) => ({
          id: row.id,
          through: row.through.toISOString(),
          owed: row.owed.toString(),
        })),
      )}::jsonb) as v(id uuid, through timestamptz, owed bigint)
     where c.id = v.id`.execute(trx);
  return owed;
}

/** ينهي عقداً ويحرر صاحبه. الأجر المستحق يندفع أو يبقى ديناً على النادي. */
export async function closeContract(
  trx: Trx,
  deps: Deps,
  club: ClubRow,
  row: Signed,
  by: NonNullable<SigningRow['closed_by']>,
  options: { compensationMinor?: bigint; strict?: boolean; gone?: boolean } = {},
): Promise<void> {
  const now = deps.clock.now();
  const { contract, person } = row;
  invariant(contract.status === 'active', 'closing a contract that is not active');
  await payWages(trx, deps, club, [row], now, `close:${now.toISOString()}`, {
    strict: options.strict ?? false,
  });
  const compensation = options.compensationMinor ?? 0n;
  if (compensation > 0n) {
    const subject = `تعويض فسخ عقد ${person.name}`;
    if (person.character_id === null) {
      await clubMoves(trx, deps, club, {
        line: 'compensation',
        amountMinor: -compensation,
        with: 'market',
        kind: 'club_buyout',
        dedupeKey: `club-buyout:${contract.id}`,
        subject,
      });
    } else {
      const owner = { worldId: club.world_id, characterId: person.character_id };
      await receive(trx, deps, {
        owner,
        amountMinor: compensation,
        currency: 'SAR',
        kind: 'club_buyout',
        entryKind: 'end_of_service',
        subject: `تعويض من ${club.name}`,
        dedupeKey: `club-buyout:${contract.id}`,
        from: { ledgerId: club.ledger_account_id, entryKind: 'club_expense' },
      });
      await bookClub(trx, club, now, 'compensation', -compensation);
    }
  }
  await trx
    .updateTable('club_contracts')
    .set({
      status: by === 'term' ? 'ended' : 'terminated',
      closed_at: now,
      closed_by: by,
      compensation_minor: compensation,
    })
    .where('id', '=', contract.id)
    .execute();
  await trx
    .updateTable('club_people')
    .set({
      status: options.gone === true ? 'gone' : 'free',
      // النجم الحر يبقى أسبوع بالسوق ثم يمشي، واللاعب الحقيقي ما يختفي.
      leaves_at:
        options.gone === true || person.character_id !== null
          ? null
          : new Date(now.getTime() + 7 * DAY),
      updated_at: now,
    })
    .where('id', '=', person.id)
    .execute();
}

/** عقد ساري جديد من هذي اللحظة. */
export async function startContract(
  trx: Trx,
  deps: Deps,
  club: ClubRow,
  person: PersonRow,
  input: {
    readonly id: string;
    readonly teamId: string | null;
    readonly wageMinor: bigint;
    readonly signingMinor: bigint;
    readonly days: number;
  },
): Promise<void> {
  const now = deps.clock.now();
  await trx
    .insertInto('club_contracts')
    .values({
      id: input.id,
      world_id: club.world_id,
      person_id: person.id,
      club_id: club.id,
      team_id: input.teamId,
      wage_minor: input.wageMinor,
      signing_minor: input.signingMinor,
      days: input.days,
      status: 'active',
      paid_through: now,
      offered_at: now,
      starts_at: now,
      ends_at: new Date(now.getTime() + input.days * DAY),
    })
    .onConflict((oc) =>
      oc.column('id').doUpdateSet({
        status: 'active',
        paid_through: now,
        starts_at: now,
        ends_at: new Date(now.getTime() + input.days * DAY),
        team_id: input.teamId,
      }),
    )
    .execute();
  await trx
    .updateTable('club_people')
    .set({ status: 'signed', leaves_at: null, updated_at: now })
    .where('id', '=', person.id)
    .execute();
}

/* ---------- الواجهة ---------- */

export async function clubCards(db: DbOrTrx, rows: readonly ClubRow[]): Promise<ClubCardDto[]> {
  if (rows.length === 0) return [];
  const [owners, teams, cities] = await Promise.all([
    cardsById(
      db,
      rows.map((row) => row.owner_id),
    ),
    db
      .selectFrom('club_teams')
      .select(['club_id', 'discipline'])
      .where(
        'club_id',
        'in',
        rows.map((row) => row.id),
      )
      .where('status', '=', 'active')
      .orderBy('created_at')
      .execute(),
    db.selectFrom('cities').select(['id', 'name_ar']).execute(),
  ]);
  const cityName = new Map(cities.map((row) => [row.id, row.name_ar]));
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    crest: row.crest,
    colour: row.colour,
    cityName: cityName.get(row.city_id) ?? '',
    fans: row.fans,
    owner: found(owners.get(row.owner_id)),
    disciplines: teams
      .filter((team) => team.club_id === row.id)
      .map((team) => DISCIPLINES[team.discipline].name),
  }));
}

export const disciplineName = (id: Discipline): string => DISCIPLINES[id].name;

/** المالك والإداريين: من توصلهم أخبار النادي. */
export async function clubAudience(db: DbOrTrx, club: ClubRow): Promise<string[]> {
  const managers = await db
    .selectFrom('club_managers')
    .select('character_id')
    .where('club_id', '=', club.id)
    .where('status', '=', 'active')
    .execute();
  return [club.owner_id, ...managers.map((row) => row.character_id)];
}

export async function tellClub(
  trx: Trx,
  deps: Deps,
  club: ClubRow,
  note: Omit<NotifyInput, 'worldId' | 'characterId'> | null,
  types: EventBatch['types'] = ['club'],
): Promise<void> {
  const people = await clubAudience(trx, club);
  if (note !== null) {
    for (const characterId of people) {
      await notify(trx, deps, { ...note, worldId: club.world_id, characterId });
    }
  }
  const all: PlayerEventType[] =
    note === null ? [...types] : [...new Set([...types, 'notification' as const])];
  await emit(
    trx,
    deps,
    club.world_id,
    people.map((characterId) => ({ characterId, types: all })),
  );
}
