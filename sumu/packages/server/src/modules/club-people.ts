/**
 * سوق اللاعبين والعقود والانتقالات ومسيرة اللاعب الحقيقي (القسم 27).
 *
 * الشخص له عقد ساري واحد، يحميه فهرس فريد وقفل صفه. التوقيع يترتب عليه راتب يومي، وفسخه يدفع
 * تعويض المدة الباقية. اللاعب الحقيقي ما ينتقل ولا يوقع إلا بموافقته.
 */
import type {
  AthleteDto,
  ClubContractDto,
  ClubPersonDto,
  ClubTransferDto,
  RouteParsed,
} from '@sumu/contracts';
import {
  CLUB_DAYS,
  type ClubPolicy,
  type ClubRole,
  type Discipline,
  DISCIPLINE_IDS,
  DISCIPLINES,
  newPerson,
  selfTraining,
} from '@sumu/economy';
import type { Selectable } from 'kysely';
import { lockFor } from '../db/lock.ts';
import type { DB } from '../db/schema.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { dayKey } from './books.ts';
import {
  abroadPrice,
  bookClub,
  buyoutOf,
  clubById,
  clubLink,
  clubMoves,
  type ClubRow,
  clubRole,
  closeContract,
  contractDto,
  DAY,
  demandOf,
  holdClub,
  lockClubs,
  payWages,
  personDtos,
  type PersonRow,
  policyAt,
  requirePaid,
  scoutOf,
  type Signed,
  signedPeople,
  signingFee,
  type SigningRow,
  startContract,
  type TeamRow,
  tellClub,
  valueOf,
} from './club-core.ts';
import { emit, notify } from './events.ts';
import { once } from './idempotency.ts';
import { closeHold, placeHold, post, systemAccountId } from './ledger.ts';
import { headline } from './news.ts';
import type { PlayerActor } from './players.ts';
import { pay, receive } from './wallet.ts';

type TransferRow = Selectable<DB['club_transfers']>;
const OFFER_HOURS = 48;
const TRANSFER_HOURS = 24;
const STAFF: readonly { role: Exclude<ClubRole, 'player'>; count: number }[] = [
  { role: 'coach', count: 5 },
  { role: 'physio', count: 5 },
  { role: 'scout', count: 5 },
];
/** انتقال بهذا المبلغ وفوق يطلع خبر. */
const NEWSWORTHY = 5_000_000n;

/* ---------- السوق ---------- */

/** يطلّع من خلصت مدته بالسوق ويكمل العدد بناس جدد. */
export async function stockPeople(
  trx: Trx,
  deps: Deps,
  worldId: string,
  policy: ClubPolicy,
): Promise<void> {
  const now = deps.clock.now();
  await lockFor(trx, 'club-market', worldId);
  await trx
    .updateTable('club_people')
    .set({ status: 'gone', leaves_at: null, updated_at: now })
    .where('world_id', '=', worldId)
    .where('status', '=', 'free')
    .where('leaves_at', '<=', now)
    .execute();
  const have = await trx
    .selectFrom('club_people')
    .select(['role', 'discipline'])
    .select((eb) => eb.fn.countAll<bigint>().as('count'))
    .where('world_id', '=', worldId)
    .where('status', '=', 'free')
    .where('character_id', 'is', null)
    .groupBy(['role', 'discipline'])
    .execute();
  const missing: { role: ClubRole; discipline: Discipline | null; count: number }[] = [];
  const need = (role: ClubRole, discipline: Discipline | null, count: number) => {
    const known = have.find((row) => row.role === role && row.discipline === discipline);
    if (count > Number(known?.count ?? 0)) {
      missing.push({ role, discipline, count: count - Number(known?.count ?? 0) });
    }
  };
  for (const discipline of DISCIPLINE_IDS) {
    need('player', discipline, policy.freeAgents);
  }
  for (const { role, count } of STAFF) {
    if (role === 'coach') for (const discipline of DISCIPLINE_IDS) need(role, discipline, count);
    else need(role, null, count);
  }
  const rows = missing.flatMap(({ role, discipline, count }) =>
    Array.from({ length: count }, () => {
      const id = newId(deps);
      const person = newPerson(id, role, discipline);
      return {
        id,
        world_id: worldId,
        role,
        discipline: person.discipline,
        position: person.position,
        name: person.name,
        age: person.age,
        skill: Math.round(person.skill * 100),
        potential: Math.round(person.potential * 100),
        leaves_at: new Date(now.getTime() + (2 + deps.random.bytes(1)[0]! / 64) * DAY),
        created_at: now,
        updated_at: now,
      };
    }),
  );
  if (rows.length > 0) await trx.insertInto('club_people').values(rows).execute();
}

export async function clubMarketRound(trx: Trx, deps: Deps): Promise<void> {
  const now = deps.clock.now();
  const policy = await policyAt(trx, now);
  const worlds = await trx.selectFrom('worlds').select('id').where('kind', '=', 'play').execute();
  for (const { id } of worlds) await stockPeople(trx, deps, id, policy);
}

export async function clubMarket(
  deps: Deps,
  actor: PlayerActor,
  query: RouteParsed<'clubMarket'>['query'],
): Promise<{
  currency: 'SAR';
  items: { person: ClubPersonDto; club: { id: string; name: string } | null }[];
}> {
  const { db } = deps;
  const now = deps.clock.now();
  const policy = await policyAt(db, now);
  // الكشاف ينفع صاحبه بس.
  let scout: number | null = null;
  if (query.clubId !== undefined) {
    const club = await clubById(db, actor.worldId, query.clubId);
    if ((await clubRole(db, actor.characterId, club)) !== null) scout = await scoutOf(db, club.id);
  }
  let rows = db
    .selectFrom('club_people as p')
    .leftJoin('club_contracts as k', (join) =>
      join.onRef('k.person_id', '=', 'p.id').on('k.status', '=', 'active'),
    )
    .leftJoin('clubs as c', 'c.id', 'k.club_id')
    .selectAll('p')
    .select(['c.id as club_id', 'c.name as club_name'])
    .where('p.world_id', '=', actor.worldId)
    .where('p.role', '=', query.role)
    .orderBy('p.skill', 'desc')
    .orderBy('p.id')
    .limit(60);
  if (query.discipline !== undefined && (query.role === 'player' || query.role === 'coach')) {
    rows = rows.where('p.discipline', '=', query.discipline);
  }
  if (query.position !== undefined) rows = rows.where('p.position', '=', query.position);
  if (query.source === 'clubs') {
    rows = rows.where('p.status', '=', 'signed').where('p.character_id', 'is', null);
    if (query.clubId !== undefined) rows = rows.where('c.id', '<>', query.clubId);
  } else {
    rows = rows
      .where('p.status', '=', 'free')
      .where('p.character_id', query.source === 'real' ? 'is not' : 'is', null);
  }
  const people = await rows.execute();
  const dtos = await personDtos(db, people, policy, scout);
  return {
    currency: 'SAR',
    items: people.map((row) => ({
      person: found(dtos.get(row.id)),
      club: row.club_id === null ? null : { id: row.club_id, name: row.club_name ?? '' },
    })),
  };
}

/* ---------- التوقيع ---------- */

const lockPerson = async (trx: Trx, worldId: string, id: string): Promise<PersonRow> =>
  found(
    await trx
      .selectFrom('club_people')
      .selectAll()
      .where('world_id', '=', worldId)
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst(),
  );

/** فريق الشخص بهذا النادي، ومكانه فيه: حد التشكيلة ومدرب واحد ومعالج واحد وكشاف واحد. */
async function placeFor(
  trx: Trx,
  club: ClubRow,
  person: PersonRow,
  { pending = false }: { pending?: boolean } = {},
): Promise<TeamRow | null> {
  const needsTeam = person.role === 'player' || person.role === 'coach';
  let team: TeamRow | null = null;
  if (needsTeam) {
    team =
      (await trx
        .selectFrom('club_teams')
        .selectAll()
        .where('club_id', '=', club.id)
        .where('discipline', '=', person.discipline ?? 'football')
        .where('status', '=', 'active')
        .executeTakeFirst()) ?? null;
    if (team === null) throw new AppError('NOT_SUITABLE');
  }
  let count = trx
    .selectFrom('club_contracts as c')
    .innerJoin('club_people as p', 'p.id', 'c.person_id')
    .select((eb) => eb.fn.countAll<bigint>().as('count'))
    .where('c.club_id', '=', club.id)
    .where('c.status', 'in', pending ? ['active', 'offered'] : ['active'])
    .where('c.person_id', '<>', person.id)
    .where('p.role', '=', person.role);
  if (team !== null) count = count.where('p.discipline', '=', team.discipline);
  const { count: taken } = await count.executeTakeFirstOrThrow();
  const max = person.role === 'player' && team !== null ? DISCIPLINES[team.discipline].squadMax : 1;
  if (Number(taken) >= max) throw new AppError('LIMIT_REACHED', { max });
  return team;
}

/** راتب ومقدم لاعب حقيقي ضمن حدود مستواه، فما يصير العقد طريق لتحويل الفلوس. */
function requireFair(person: PersonRow, wageMinor: bigint, signingMinor: bigint): void {
  const [maxWage, maxSigning] = [demandOf(person) * 5n, valueOf(person)];
  if (wageMinor > maxWage || signingMinor > maxSigning) {
    throw new AppError('AMOUNT_OUT_OF_RANGE', {
      maxWageMinor: maxWage.toString(),
      maxSigningMinor: maxSigning.toString(),
    });
  }
}
const requireDays = (days: number): void => {
  if (!(CLUB_DAYS as readonly number[]).includes(days)) {
    throw new AppError('VALIDATION', { fields: ['body.days'] });
  }
};

/** عرض عقد للاعب حقيقي. يبقى مفتوح يومين وما يخصم شي لين يقبله. */
async function offerContract(
  trx: Trx,
  deps: Deps,
  club: ClubRow,
  person: PersonRow,
  input: { wageMinor: bigint; signingMinor: bigint; days: number; teamId: string | null },
): Promise<string> {
  const now = deps.clock.now();
  requireFair(person, input.wageMinor, input.signingMinor);
  const open = await trx
    .selectFrom('club_contracts')
    .select('id')
    .where('person_id', '=', person.id)
    .where('club_id', '=', club.id)
    .where('status', '=', 'offered')
    .executeTakeFirst();
  if (open !== undefined) throw new AppError('APPLIED_BEFORE');
  const id = newId(deps);
  await trx
    .insertInto('club_contracts')
    .values({
      id,
      world_id: club.world_id,
      person_id: person.id,
      club_id: club.id,
      team_id: input.teamId,
      wage_minor: input.wageMinor,
      signing_minor: input.signingMinor,
      days: input.days,
      status: 'offered',
      paid_through: now,
      offered_at: now,
    })
    .execute();
  const characterId = found(person.character_id);
  await notify(trx, deps, {
    worldId: club.world_id,
    characterId,
    eventKey: `club-offer:${id}`,
    kind: 'club_offer',
    subject: `عرض عقد من ${club.name}`,
    amountMinor: input.wageMinor,
    currency: 'SAR',
    link: clubLink('athlete'),
  });
  await emit(trx, deps, club.world_id, [{ characterId, types: ['club', 'notification'] }]);
  return id;
}

export async function signPerson(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  clubId: string,
  input: { personId: string; wageMinor: string; signingMinor: string; days: number },
): Promise<void> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'clubs.sign',
      key,
      request: { clubId, ...input },
    },
    async (trx) => {
      const club = await holdClub(trx, actor, clubId, 'owner');
      await requirePaid(trx, club);
      requireDays(input.days);
      const person = await lockPerson(trx, actor.worldId, input.personId);
      const policy = await policyAt(trx, deps.clock.now());
      const [wageMinor, signingMinor] = [BigInt(input.wageMinor), BigInt(input.signingMinor)];
      const real = person.character_id !== null;
      if (person.status !== 'free') throw new AppError(real ? 'CONTRACT_ACTIVE' : 'SOLD_OUT');
      const team = await placeFor(trx, club, person, { pending: real });
      if (real) {
        await offerContract(trx, deps, club, person, {
          wageMinor,
          signingMinor,
          days: input.days,
          teamId: team?.id ?? null,
        });
      } else {
        const [demand, fee] = [demandOf(person), signingFee(person, policy)];
        if (wageMinor < demand) {
          throw new AppError('WAGE_REFUSED', { minMinor: demand.toString() });
        }
        if (signingMinor !== fee) {
          throw new AppError('PRICE_CHANGED', { priceMinor: fee.toString() });
        }
        const id = newId(deps);
        await clubMoves(trx, deps, club, {
          line: 'signing',
          amountMinor: -fee,
          with: 'market',
          kind: 'club_signing',
          dedupeKey: `club-sign:${id}`,
          subject: `توقيع ${person.name}`,
        });
        await startContract(trx, deps, club, person, {
          id,
          teamId: team?.id ?? null,
          wageMinor,
          signingMinor: fee,
          days: input.days,
        });
      }
      await tellClub(trx, deps, club, null);
      return {};
    },
  );
}

/* ---------- العقد الساري ---------- */

/** العقد وناديه مقفولين، للمالك. */
async function ownContract(
  trx: Trx,
  actor: PlayerActor,
  id: string,
): Promise<{ club: ClubRow; row: Signed }> {
  const known = found(
    await trx
      .selectFrom('club_contracts')
      .select('club_id')
      .where('world_id', '=', actor.worldId)
      .where('id', '=', id)
      .executeTakeFirst(),
  );
  const club = await holdClub(trx, actor, known.club_id, 'owner');
  const [row] = await signedPeople(trx, { contractId: id });
  if (row === undefined) throw new AppError('STAGE_PASSED');
  await lockPerson(trx, actor.worldId, row.person.id);
  return { club, row };
}

const contractAct = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  scope: string,
  id: string,
  request: unknown,
  work: (trx: Trx, club: ClubRow, row: Signed, policy: ClubPolicy) => Promise<void>,
) =>
  once(
    deps,
    { actorId: actor.characterId, worldId: actor.worldId, scope, key, request: { id, request } },
    async (trx) => {
      const { club, row } = await ownContract(trx, actor, id);
      await work(trx, club, row, await policyAt(trx, deps.clock.now()));
      await tellClub(trx, deps, club, null);
      return {};
    },
  );

export async function renewContract(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { wageMinor: string; days: number },
): Promise<ClubContractDto> {
  await contractAct(deps, actor, key, 'clubs.renew', id, input, async (trx, club, row) => {
    await requirePaid(trx, club);
    requireDays(input.days);
    const now = deps.clock.now();
    const wageMinor = BigInt(input.wageMinor);
    const { contract, person } = row;
    if (person.character_id !== null) {
      await offerContract(trx, deps, club, person, {
        wageMinor,
        signingMinor: 0n,
        days: input.days,
        teamId: contract.team_id,
      });
      return;
    }
    const demand = demandOf(person);
    if (wageMinor < demand) throw new AppError('WAGE_REFUSED', { minMinor: demand.toString() });
    // الأجر القديم يندفع لهذي اللحظة، والجديد يبدأ منها.
    await payWages(trx, deps, club, [row], now, `renew:${now.toISOString()}`, { strict: true });
    await trx
      .updateTable('club_contracts')
      .set({
        wage_minor: wageMinor,
        days: input.days,
        ends_at: new Date(now.getTime() + input.days * DAY),
      })
      .where('id', '=', id)
      .execute();
  });
  const now = deps.clock.now();
  const contract = await deps.db
    .selectFrom('club_contracts as c')
    .innerJoin('clubs as k', 'k.id', 'c.club_id')
    .selectAll('c')
    .select('k.name as club_name')
    .where('c.id', '=', id)
    .executeTakeFirstOrThrow();
  return contractDto(contract, contract.club_name, now, await policyAt(deps.db, now));
}

export async function endContract(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  quotedMinor: string,
): Promise<void> {
  await contractAct(
    deps,
    actor,
    key,
    'clubs.end',
    id,
    quotedMinor,
    async (trx, club, row, policy) => {
      const cost = buyoutOf(row.contract, deps.clock.now(), policy);
      // التعويض ينقص مع الوقت، فاللي وافق على أكثر يدفع الأقل.
      if (cost > BigInt(quotedMinor)) {
        throw new AppError('PRICE_CHANGED', { priceMinor: cost.toString() });
      }
      await closeContract(trx, deps, club, row, 'club', { compensationMinor: cost, strict: true });
      const { character_id: characterId } = row.person;
      if (characterId === null) return;
      await notify(trx, deps, {
        worldId: club.world_id,
        characterId,
        eventKey: `club-end:${id}`,
        kind: 'club_offer',
        subject: `${club.name} أنهى عقدك ودفع تعويضه`,
        amountMinor: cost,
        currency: 'SAR',
        link: clubLink('athlete'),
      });
      await emit(trx, deps, club.world_id, [
        { characterId, types: ['club', 'balance', 'notification'] },
      ]);
    },
  );
}

export async function sellPerson(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  priceMinor: string,
): Promise<void> {
  await contractAct(
    deps,
    actor,
    key,
    'clubs.sell',
    id,
    priceMinor,
    async (trx, club, row, policy) => {
      if (row.person.character_id !== null || row.person.role !== 'player') {
        throw new AppError('NOT_SUITABLE');
      }
      const price = abroadPrice(row.person, policy);
      if (price !== BigInt(priceMinor)) {
        throw new AppError('PRICE_CHANGED', { priceMinor: price.toString() });
      }
      await clubMoves(trx, deps, club, {
        line: 'transfer_in',
        amountMinor: price,
        with: 'market',
        kind: 'club_transfer',
        dedupeKey: `club-sell:${id}`,
        subject: `بيع ${row.person.name} لنادي خارجي`,
      });
      await dropTransfers(trx, deps, row.person.id, null);
      await closeContract(trx, deps, club, row, 'transfer', { gone: true });
    },
  );
}

/* ---------- الانتقالات بين الأندية ---------- */

/** يرد كل العروض المفتوحة على اللاعب ويفك مبالغها، ما عدا واحد. */
export async function dropTransfers(
  trx: Trx,
  deps: Deps,
  personId: string,
  except: string | null,
): Promise<void> {
  const rows = await trx
    .updateTable('club_transfers')
    .set({ status: 'rejected', closed_at: deps.clock.now() })
    .where('person_id', '=', personId)
    .where('status', '=', 'open')
    .$if(except !== null, (qb) => qb.where('id', '<>', except ?? ''))
    .returningAll()
    .execute();
  for (const row of rows) await freeTransfer(trx, deps, row);
}

/** يفك مبلغ عرض ما كمل ويبلغ المشتري. */
async function freeTransfer(trx: Trx, deps: Deps, row: TransferRow): Promise<void> {
  if (row.hold_id !== null) await closeHold(trx, deps, row.hold_id, 'released');
  if (row.to_club === null) return;
  const buyer = await trx
    .selectFrom('clubs')
    .selectAll()
    .where('id', '=', row.to_club)
    .executeTakeFirstOrThrow();
  if (buyer.status === 'active') await tellClub(trx, deps, buyer, null);
}

export async function offerTransfer(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  clubId: string,
  input: { personId: string; feeMinor: string; wageMinor: string; days: number },
): Promise<void> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'clubs.transfer',
      key,
      request: { clubId, ...input },
    },
    async (trx) => {
      const club = await holdClub(trx, actor, clubId, 'owner');
      await requirePaid(trx, club);
      requireDays(input.days);
      const person = await lockPerson(trx, actor.worldId, input.personId);
      const contract = await trx
        .selectFrom('club_contracts')
        .selectAll()
        .where('person_id', '=', person.id)
        .where('status', '=', 'active')
        .executeTakeFirst();
      if (contract === undefined || contract.club_id === club.id || person.character_id !== null) {
        throw new AppError('NOT_SUITABLE');
      }
      await placeFor(trx, club, person);
      const [fee, wage] = [BigInt(input.feeMinor), BigInt(input.wageMinor)];
      const [value, demand] = [valueOf(person), demandOf(person)];
      if (fee < value / 5n || fee > value * 3n) {
        throw new AppError('AMOUNT_OUT_OF_RANGE', {
          minMinor: (value / 5n).toString(),
          maxMinor: (value * 3n).toString(),
        });
      }
      if (wage < demand) throw new AppError('WAGE_REFUSED', { minMinor: demand.toString() });
      const now = deps.clock.now();
      const id = newId(deps);
      const open = await trx
        .selectFrom('club_transfers')
        .select('id')
        .where('person_id', '=', person.id)
        .where('to_club', '=', club.id)
        .where('status', '=', 'open')
        .executeTakeFirst();
      if (open !== undefined) throw new AppError('APPLIED_BEFORE');
      const expiresAt = new Date(now.getTime() + TRANSFER_HOURS * 3_600_000);
      const holdId = await placeHold(trx, deps, {
        worldId: actor.worldId,
        accountId: club.ledger_account_id,
        amountMinor: fee,
        reason: 'عرض انتقال لاعب',
        sourceKey: `club-transfer:${id}`,
        expiresAt,
      });
      await trx
        .insertInto('club_transfers')
        .values({
          id,
          world_id: actor.worldId,
          person_id: person.id,
          from_club: contract.club_id,
          to_club: club.id,
          fee_minor: fee,
          wage_minor: wage,
          days: input.days,
          hold_id: holdId,
          status: 'open',
          created_at: now,
          expires_at: expiresAt,
        })
        .execute();
      await tellClub(trx, deps, club, null);
      const seller = await clubById(trx, actor.worldId, contract.club_id);
      await tellClub(trx, deps, seller, {
        eventKey: `club-transfer:${id}`,
        kind: 'club_offer',
        subject: `${club.name} يبي ${person.name}`,
        amountMinor: fee,
        currency: 'SAR',
        link: clubLink(`club:${seller.id}`),
      });
      return {};
    },
  );
}

export async function answerTransfer(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  accept: boolean,
): Promise<ClubTransferDto> {
  const { clubId } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'clubs.transfer.answer',
      key,
      request: { id, accept },
    },
    async (trx) => {
      const known = found(
        await trx
          .selectFrom('club_transfers')
          .selectAll()
          .where('world_id', '=', actor.worldId)
          .where('id', '=', id)
          .executeTakeFirst(),
      );
      const buyerId = found(known.to_club);
      await lockClubs(trx, [known.from_club, buyerId]);
      const seller = await clubById(trx, actor.worldId, known.from_club);
      const buyer = await clubById(trx, actor.worldId, buyerId);
      const sells = seller.owner_id === actor.characterId;
      if (!sells && buyer.owner_id !== actor.characterId) throw new AppError('NOT_FOUND');
      if (!sells && accept) throw new AppError('FORBIDDEN');
      const person = await lockPerson(trx, actor.worldId, known.person_id);
      const now = deps.clock.now();
      const row = await trx
        .selectFrom('club_transfers')
        .selectAll()
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (row.status !== 'open') throw new AppError('STAGE_PASSED');
      if (accept && row.expires_at <= now) throw new AppError('OFFER_EXPIRED');
      const status = accept ? 'accepted' : sells ? 'rejected' : 'cancelled';
      await trx
        .updateTable('club_transfers')
        .set({ status, closed_at: now })
        .where('id', '=', id)
        .execute();
      if (accept) {
        const [signed] = await signedPeople(trx, { clubId: seller.id }).then((rows) =>
          rows.filter((item) => item.person.id === person.id),
        );
        if (signed === undefined) throw new AppError('STAGE_PASSED');
        const team = await placeFor(trx, buyer, person);
        await closeHold(trx, deps, found(row.hold_id), 'captured');
        const tax = (row.fee_minor * BigInt((await policyAt(trx, now)).transferFeeBps)) / 10_000n;
        await post(trx, deps, {
          worldId: actor.worldId,
          kind: 'club_transfer',
          dedupeKey: `club-transfer:${id}`,
          currency: 'SAR',
          occurredAt: now,
          postings: [
            {
              accountId: buyer.ledger_account_id,
              amountMinor: -row.fee_minor,
              entryKind: 'club_expense',
              subject: `شراء ${person.name}`,
            },
            {
              accountId: seller.ledger_account_id,
              amountMinor: row.fee_minor - tax,
              entryKind: 'club_income',
              subject: `بيع ${person.name}`,
            },
            {
              accountId: await systemAccountId(trx, actor.worldId, 'treasury', 'SAR'),
              amountMinor: tax,
              entryKind: 'system',
            },
          ],
        });
        await bookClub(trx, buyer, now, 'transfer_out', -row.fee_minor);
        await bookClub(trx, seller, now, 'transfer_in', row.fee_minor - tax);
        await dropTransfers(trx, deps, person.id, id);
        await closeContract(trx, deps, seller, signed, 'transfer');
        await startContract(trx, deps, buyer, person, {
          id: newId(deps),
          teamId: team?.id ?? null,
          wageMinor: found(row.wage_minor),
          signingMinor: 0n,
          days: found(row.days),
        });
        if (row.fee_minor >= NEWSWORTHY) {
          await headline(trx, deps, {
            worldId: actor.worldId,
            topic: 'club',
            cityId: buyer.city_id,
            title: `${person.name} ينتقل من ${seller.name} إلى ${buyer.name}`,
            body: `الصفقة تمت بـ${(row.fee_minor / 100n).toLocaleString('en-US')} ر.س لمدة ${row.days} يوم.`,
            link: clubLink(`club:${buyer.id}`),
            sourceKey: `club-transfer:${id}`,
          });
        }
      } else {
        await closeHold(trx, deps, found(row.hold_id), 'released');
      }
      const other = sells ? buyer : seller;
      await tellClub(trx, deps, sells ? seller : buyer, null);
      await tellClub(trx, deps, other, {
        eventKey: `club-transfer:${id}:${status}`,
        kind: 'club_offer',
        subject:
          status === 'accepted'
            ? `${person.name} صار لاعبك`
            : status === 'rejected'
              ? `${seller.name} رفض عرضك على ${person.name}`
              : `${buyer.name} سحب عرضه على ${person.name}`,
        link: clubLink(`club:${other.id}`),
      });
      return { clubId: sells ? seller.id : buyer.id };
    },
  );
  const row = await deps.db
    .selectFrom('club_transfers')
    .selectAll()
    .where('id', '=', id)
    .executeTakeFirstOrThrow();
  const [dto] = await transferDtos(deps.db, clubId, [row], deps.clock.now());
  return found(dto);
}

export async function transferDtos(
  db: DbOrTrx,
  clubId: string,
  rows: readonly TransferRow[],
  now: Date,
): Promise<ClubTransferDto[]> {
  if (rows.length === 0) return [];
  const [people, clubs, policy] = await Promise.all([
    db
      .selectFrom('club_people')
      .selectAll()
      .where(
        'id',
        'in',
        rows.map((row) => row.person_id),
      )
      .execute(),
    db
      .selectFrom('clubs')
      .select(['id', 'name'])
      .where(
        'id',
        'in',
        rows.flatMap((row) =>
          row.to_club === null ? [row.from_club] : [row.from_club, row.to_club],
        ),
      )
      .execute(),
    policyAt(db, now),
  ]);
  const dtos = await personDtos(db, people, policy, await scoutOf(db, clubId));
  const nameOf = new Map(clubs.map((row) => [row.id, row.name]));
  return rows.map((row) => ({
    id: row.id,
    person: found(dtos.get(row.person_id)),
    from: { id: row.from_club, name: nameOf.get(row.from_club) ?? '' },
    to: row.to_club === null ? null : { id: row.to_club, name: nameOf.get(row.to_club) ?? '' },
    feeMinor: row.fee_minor.toString(),
    wageMinor: row.wage_minor?.toString() ?? null,
    days: row.days,
    incoming: row.from_club === clubId,
    status: row.status,
    expiresAt: row.expires_at.toISOString(),
  }));
}

/* ---------- مسيرة اللاعب ---------- */

const selfRow = (db: DbOrTrx, actor: PlayerActor) =>
  db
    .selectFrom('club_people')
    .selectAll()
    .where('character_id', '=', actor.characterId)
    .where('status', '<>', 'gone')
    .executeTakeFirst();

export async function athleteOf(
  db: DbOrTrx,
  actor: PlayerActor,
  now: Date,
): Promise<AthleteDto | null> {
  const person = await selfRow(db, actor);
  if (person === undefined) return null;
  const [contracts, policy] = await Promise.all([
    db
      .selectFrom('club_contracts as c')
      .innerJoin('clubs as k', 'k.id', 'c.club_id')
      .selectAll('c')
      .select('k.name as club_name')
      .where('c.person_id', '=', person.id)
      .where('c.status', 'in', ['active', 'offered'])
      .where('k.status', '=', 'active')
      .orderBy('c.offered_at', 'desc')
      .execute(),
    policyAt(db, now),
  ]);
  const dtos = await personDtos(db, [person], policy, 100);
  const dto = (row: SigningRow & { club_name: string }) =>
    contractDto(row, row.club_name, now, policy);
  const active = contracts.find((row) => row.status === 'active');
  const today = dayKey(now);
  return {
    person: found(dtos.get(person.id)),
    contract: active === undefined ? null : dto(active),
    offers: contracts
      .filter(
        (row) =>
          row.status === 'offered' &&
          row.offered_at.getTime() + OFFER_HOURS * 3_600_000 > now.getTime(),
      )
      .map(dto),
    trainAt:
      person.trained_on === today
        ? new Date(
            (Math.floor((now.getTime() + 3 * 3_600_000) / DAY) + 1) * DAY - 3 * 3_600_000,
          ).toISOString()
        : null,
  };
}
const athletePage = async (deps: Deps, actor: PlayerActor): Promise<AthleteDto> => {
  const page = await athleteOf(deps.db, actor, deps.clock.now());
  if (page === null) throw new AppError('NOT_FOUND');
  return page;
};
const athleteAct = async (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  scope: string,
  request: unknown,
  work: (trx: Trx) => Promise<void>,
): Promise<AthleteDto> => {
  await once(
    deps,
    { actorId: actor.characterId, worldId: actor.worldId, scope, key, request },
    async (trx) => {
      await work(trx);
      await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['club'] }]);
      return {};
    },
  );
  return athletePage(deps, actor);
};

export const startAthlete = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: { discipline: Discipline; position: string },
): Promise<AthleteDto> =>
  athleteAct(deps, actor, key, 'clubs.athlete', input, async (trx) => {
    if (DISCIPLINES[input.discipline].positions[input.position] === undefined) {
      throw new AppError('VALIDATION', { fields: ['body.position'] });
    }
    await lockFor(trx, 'athlete', actor.characterId);
    if ((await selfRow(trx, actor)) !== undefined) throw new AppError('STAGE_PASSED');
    const now = deps.clock.now();
    const me = await trx
      .selectFrom('characters')
      .select(['display_name', 'story_age'])
      .where('id', '=', actor.characterId)
      .executeTakeFirstOrThrow();
    await trx
      .insertInto('club_people')
      .values({
        id: newId(deps),
        world_id: actor.worldId,
        role: 'player',
        discipline: input.discipline,
        position: input.position,
        name: me.display_name,
        character_id: actor.characterId,
        age: Math.min(40, Math.max(17, me.story_age)),
        skill: 4_500,
        potential: 9_200,
        created_at: now,
        updated_at: now,
      })
      .execute();
  });

export const trainAthlete = (deps: Deps, actor: PlayerActor, key: string): Promise<AthleteDto> =>
  athleteAct(deps, actor, key, 'clubs.train', {}, async (trx) => {
    const known = await selfRow(trx, actor);
    if (known === undefined) throw new AppError('NOT_FOUND');
    const person = await lockPerson(trx, actor.worldId, known.id);
    const now = deps.clock.now();
    if (person.trained_on === dayKey(now)) throw new AppError('TOO_SOON');
    const gain = Math.round(selfTraining(person.skill / 100, person.potential / 100) * 100);
    await trx
      .updateTable('club_people')
      .set({
        skill: Math.min(person.potential, person.skill + gain),
        fitness: Math.min(10_000, person.fitness + 300),
        trained_on: dayKey(now),
        updated_at: now,
      })
      .where('id', '=', person.id)
      .execute();
  });

export async function retireAthlete(deps: Deps, actor: PlayerActor): Promise<void> {
  await transact(deps, async (trx) => {
    const known = await selfRow(trx, actor);
    if (known === undefined) throw new AppError('NOT_FOUND');
    const person = await lockPerson(trx, actor.worldId, known.id);
    if (person.status === 'signed') throw new AppError('CONTRACT_ACTIVE');
    const now = deps.clock.now();
    await trx
      .updateTable('club_contracts')
      .set({ status: 'declined', closed_at: now, closed_by: 'person' })
      .where('person_id', '=', person.id)
      .where('status', '=', 'offered')
      .execute();
    await trx
      .updateTable('club_people')
      .set({ status: 'gone', updated_at: now })
      .where('id', '=', person.id)
      .execute();
    await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['club'] }]);
  });
}

/** عقد أو عرض باسم اللاعب نفسه، وناديه مقفول. */
async function selfContract(trx: Trx, actor: PlayerActor, id: string) {
  const known = found(
    await trx
      .selectFrom('club_contracts as c')
      .innerJoin('club_people as p', 'p.id', 'c.person_id')
      .select(['c.club_id', 'c.person_id'])
      .where('c.id', '=', id)
      .where('p.character_id', '=', actor.characterId)
      .executeTakeFirst(),
  );
  const current = await trx
    .selectFrom('club_contracts')
    .select('club_id')
    .where('person_id', '=', known.person_id)
    .where('status', '=', 'active')
    .executeTakeFirst();
  await lockClubs(trx, [known.club_id, current?.club_id ?? null]);
  const person = await lockPerson(trx, actor.worldId, known.person_id);
  const contract = await trx
    .selectFrom('club_contracts')
    .selectAll()
    .where('id', '=', id)
    .forUpdate()
    .executeTakeFirstOrThrow();
  return { person, contract, club: await clubById(trx, actor.worldId, known.club_id) };
}

export const answerContract = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  accept: boolean,
): Promise<AthleteDto> =>
  athleteAct(deps, actor, key, 'clubs.contract.answer', { id, accept }, async (trx) => {
    const { person, contract, club } = await selfContract(trx, actor, id);
    const now = deps.clock.now();
    if (contract.status !== 'offered' || club.status !== 'active')
      throw new AppError('STAGE_PASSED');
    if (!accept) {
      await trx
        .updateTable('club_contracts')
        .set({ status: 'declined', closed_at: now, closed_by: 'person' })
        .where('id', '=', id)
        .execute();
      await tellClub(trx, deps, club, {
        eventKey: `club-offer:${id}:declined`,
        kind: 'club_offer',
        subject: `${person.name} رفض عرضك`,
        link: clubLink(`club:${club.id}`),
      });
      return;
    }
    if (contract.offered_at.getTime() + OFFER_HOURS * 3_600_000 <= now.getTime()) {
      throw new AppError('STAGE_PASSED');
    }
    const current = (await signedPeople(trx, { clubId: club.id })).find(
      (row) => row.person.id === person.id,
    );
    if (person.status === 'signed' && current === undefined) throw new AppError('CONTRACT_ACTIVE');
    // تمديد مع نفس النادي: القديم ينقفل بأجره والجديد يبدأ من اللحظة نفسها.
    if (current !== undefined) await closeContract(trx, deps, club, current, 'term');
    const team = await placeFor(trx, club, person);
    if (contract.signing_minor > 0n) {
      try {
        await receive(trx, deps, {
          owner: actor,
          amountMinor: contract.signing_minor,
          currency: 'SAR',
          kind: 'club_signing',
          entryKind: 'work_bonus',
          subject: `مقدم توقيع من ${club.name}`,
          dedupeKey: `club-sign:${id}`,
          from: { ledgerId: club.ledger_account_id, entryKind: 'club_expense' },
        });
      } catch (error) {
        if (error instanceof AppError && error.code === 'INSUFFICIENT_FUNDS') {
          throw new AppError('OTHER_FUNDS');
        }
        throw error;
      }
      await bookClub(trx, club, now, 'signing', -contract.signing_minor);
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['balance'] },
      ]);
    }
    await startContract(trx, deps, club, person, {
      id,
      teamId: team?.id ?? null,
      wageMinor: contract.wage_minor,
      signingMinor: contract.signing_minor,
      days: contract.days,
    });
    await tellClub(trx, deps, club, {
      eventKey: `club-offer:${id}:accepted`,
      kind: 'club_offer',
      subject: `${person.name} وقّع معك`,
      link: clubLink(`club:${club.id}`),
    });
  });

export const leaveClub = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
): Promise<AthleteDto> =>
  athleteAct(deps, actor, key, 'clubs.leave', { id }, async (trx) => {
    const { person, contract, club } = await selfContract(trx, actor, id);
    if (contract.status !== 'active') throw new AppError('STAGE_PASSED');
    const now = deps.clock.now();
    const policy = await policyAt(trx, now);
    const row = { contract, person };
    // نادي متأخر عليه ثلاثة أيام: يطلع بدون ما يرجع شي.
    const unpaid = contract.owed_minor >= contract.wage_minor * BigInt(policy.unpaidDays);
    const [from, to] = [found(contract.starts_at), found(contract.ends_at)];
    const left = BigInt(Math.max(0, to.getTime() - now.getTime()));
    const back =
      unpaid || contract.signing_minor === 0n
        ? 0n
        : (contract.signing_minor * left) / BigInt(to.getTime() - from.getTime());
    if (back > 0n) {
      await pay(trx, deps, {
        owner: actor,
        amountMinor: back,
        currency: 'SAR',
        kind: 'club_signing_back',
        entryKind: 'work_bonus',
        subject: `باقي مقدم التوقيع لـ${club.name}`,
        dedupeKey: `club-leave:${id}`,
        to: { ledgerId: club.ledger_account_id, entryKind: 'club_income' },
      });
      await bookClub(trx, club, now, 'signing', back);
    }
    await closeContract(trx, deps, club, row, unpaid ? 'unpaid' : 'person');
    await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['balance'] }]);
    await tellClub(trx, deps, club, {
      eventKey: `club-leave:${id}`,
      kind: 'club_offer',
      subject: `${person.name} ترك النادي`,
      ...(back > 0n ? { amountMinor: back, currency: 'SAR' as const } : {}),
      link: clubLink(`club:${club.id}`),
    });
  });

/* ---------- انتهاء المهل ---------- */

export async function expireClubOffers(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  await trx
    .updateTable('club_contracts')
    .set({ status: 'declined', closed_at: now, closed_by: 'term' })
    .where('status', '=', 'offered')
    .where('offered_at', '<=', new Date(now.getTime() - OFFER_HOURS * 3_600_000))
    .execute();
  const rows = await trx
    .selectFrom('club_transfers')
    .selectAll()
    .where('status', '=', 'open')
    .where('expires_at', '<=', now)
    .orderBy('id')
    .limit(20)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of rows) {
    await trx
      .updateTable('club_transfers')
      .set({ status: 'expired', closed_at: now })
      .where('id', '=', row.id)
      .execute();
    await freeTransfer(trx, deps, row);
  }
  return rows.length === 20;
}

/** حذف الحساب: عقده ينتهي واسمه يطلع من السوق. */
export async function releaseAthlete(trx: Trx, deps: Deps, characterId: string): Promise<void> {
  const now = deps.clock.now();
  const person = await trx
    .selectFrom('club_people')
    .selectAll()
    .where('character_id', '=', characterId)
    .where('status', '<>', 'gone')
    .executeTakeFirst();
  if (person === undefined) return;
  const contract = await trx
    .selectFrom('club_contracts')
    .selectAll()
    .where('person_id', '=', person.id)
    .where('status', '=', 'active')
    .executeTakeFirst();
  if (contract !== undefined) {
    await lockClubs(trx, [contract.club_id]);
    const club = await clubById(trx, person.world_id, contract.club_id);
    await closeContract(trx, deps, club, { contract, person }, 'person', { gone: true });
    await tellClub(trx, deps, club, null);
  }
  await trx
    .updateTable('club_contracts')
    .set({ status: 'declined', closed_at: now, closed_by: 'person' })
    .where('person_id', '=', person.id)
    .where('status', '=', 'offered')
    .execute();
  // الأجر المتأخر ما له صاحب يستلمه بعد الحذف.
  await trx
    .updateTable('club_contracts')
    .set({ owed_minor: 0n })
    .where('person_id', '=', person.id)
    .where('owed_minor', '>', 0n)
    .execute();
  await trx
    .updateTable('club_people')
    .set({ status: 'gone', name: 'لاعب معتزل', character_id: null, updated_at: now })
    .where('id', '=', person.id)
    .execute();
}
