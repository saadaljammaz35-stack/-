/**
 * سير القضية (القسم 24): رفع من سجل فعلي ← رد ← جلسة ← حكم مسبب ← استئناف واحد ← تنفيذ أو صلح.
 *
 * كل خطوة لها موعد معلن وتمشي لحالها. القيد على اللاعب ما يجي إلا بحكم نهائي، وله سبب ومدة،
 * وينرفع فور السداد. الشكوى وكشف الحساب ما ينقفلون بأي حال.
 */
import type { CaseCardDto, CaseDetailsDto, CaseGroundDto, RouteParsed } from '@sumu/contracts';
import {
  APPEAL_COURT,
  CLAIMS,
  type ClaimKind,
  conductPenalty,
  convertMinor,
  COURTS,
  formatMinor,
  type Judgement,
  type JusticePolicy,
  type Penalty,
} from '@sumu/economy';
import { sql } from 'kysely';
import type { CaseFacts, CaseSide } from '../db/justice-tables.ts';
import { attempt, lockFor } from '../db/lock.ts';
import { json } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId, newReference } from '../util/ids.ts';
import { book } from './books.ts';
import {
  addClaim,
  claimLeft,
  type ClaimRow,
  clearTrouble,
  openClaims,
  payClaim,
} from './claims.ts';
import { access, type CompanyRow } from './companies.ts';
import { registerCompanyEnd } from './company-end.ts';
import {
  type CaseRow,
  defendantRef,
  enforceOnSystem,
  type EvidenceRow,
  findOpenings,
  judgeCase,
  type Opening,
  plaintiffRef,
  recordsOf,
} from './court-claims.ts';
import { recordCredit } from './credit-log.ts';
import { emit, notify } from './events.ts';
import { wealthOf } from './finance.ts';
import { addFine } from './government.ts';
import { once } from './idempotency.ts';
import {
  accountOf,
  audienceOf,
  character,
  company as firm,
  eventsFor,
  type PartyRef,
  partyName,
  settle,
} from './party.ts';
import type { PlayerActor } from './players.ts';
import { setting } from './settings.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MAX_EVIDENCE = 10;
const PROSECUTION = 'النيابة العامة';
const OPEN = ['reply', 'hearing', 'judged', 'appeal', 'enforcing'] as const;
const PENDING = ['reply', 'hearing', 'judged', 'appeal'] as const;

const policyOf = async (db: DbOrTrx, now: Date): Promise<JusticePolicy> =>
  (await setting(db, 'justice.policy', now)).value;
const later = (now: Date, ms: number) => new Date(now.getTime() + ms);
const other = (side: CaseSide): CaseSide => (side === 'plaintiff' ? 'defendant' : 'plaintiff');
const refOf = (row: CaseRow, side: CaseSide) =>
  side === 'plaintiff' ? plaintiffRef(row) : defendantRef(row);
const isOpen = (row: CaseRow) => (OPEN as readonly string[]).includes(row.status);

/* ---------- الأطراف ---------- */

interface Seat {
  readonly side: CaseSide;
  readonly party: PartyRef;
  readonly companyId: string | null;
}

/** أين يجلس اللاعب في القضية. من ليس طرفاً يرى أنها غير موجودة. */
async function seatOf(
  db: DbOrTrx,
  actor: PlayerActor,
  row: CaseRow,
  need: 'view' | 'manage' | 'money' = 'view',
): Promise<Seat> {
  if (row.world_id === actor.worldId) {
    let denied: AppError | null = null;
    for (const side of ['defendant', 'plaintiff'] as const) {
      const party = refOf(row, side);
      if (party === null) continue;
      if (party.kind === 'character') {
        if (party.id === actor.characterId) return { side, party, companyId: null };
        continue;
      }
      try {
        await access(db, actor, party.id, need);
        return { side, party, companyId: party.id };
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        if (error.code !== 'NOT_FOUND') denied = error;
      }
    }
    if (denied !== null) throw denied;
  }
  throw new AppError('NOT_FOUND');
}

async function managedCompanies(db: DbOrTrx, actor: PlayerActor): Promise<string[]> {
  const rows = await db
    .selectFrom('companies as c')
    .select('c.id')
    .where('c.world_id', '=', actor.worldId)
    .where((eb) =>
      eb.or([
        eb.exists(
          eb
            .selectFrom('company_shares as s')
            .select('s.company_id')
            .whereRef('s.company_id', '=', 'c.id')
            .where('s.holder_kind', '=', 'character')
            .where('s.holder_id', '=', actor.characterId),
        ),
        eb.exists(
          eb
            .selectFrom('company_roles as r')
            .select('r.company_id')
            .whereRef('r.company_id', '=', 'c.id')
            .where('r.character_id', '=', actor.characterId),
        ),
      ]),
    )
    .execute();
  const managed: string[] = [];
  for (const { id } of rows) {
    try {
      await access(db, actor, id, 'manage');
      managed.push(id);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
    }
  }
  return managed;
}

const say = async (trx: Trx, deps: Deps, row: CaseRow, body: string): Promise<void> => {
  await trx
    .insertInto('court_events')
    .values({
      id: newId(deps),
      world_id: row.world_id,
      case_id: row.id,
      body,
      created_at: deps.clock.now(),
    })
    .execute();
};

/** يبلّغ كل من يمثل الطرف، ويحدّث القضية عند الطرفين. */
async function tell(
  trx: Trx,
  deps: Deps,
  row: CaseRow,
  key: string,
  text: Partial<Record<CaseSide, string>>,
  amountMinor?: bigint,
): Promise<void> {
  const batches = new Map<string, Set<'court' | 'notification' | 'balance'>>();
  for (const side of ['plaintiff', 'defendant'] as const) {
    const party = refOf(row, side);
    if (party === null) continue;
    const people = party.kind === 'character' ? [party.id] : await audienceOf(trx, party.id);
    const body = text[side];
    for (const characterId of people) {
      const types = batches.get(characterId) ?? new Set();
      types.add('court');
      types.add('balance');
      if (body !== undefined) {
        types.add('notification');
        await notify(trx, deps, {
          worldId: row.world_id,
          characterId,
          eventKey: `case:${row.id}:${key}:${side}`,
          kind: 'case_update',
          subject: `${body} (${row.reference})`,
          ...(amountMinor === undefined ? {} : { amountMinor, currency: row.currency }),
          link: { type: 'module', id: 'courts', ref: row.id },
        });
      }
      batches.set(characterId, types);
    }
  }
  await emit(
    trx,
    deps,
    row.world_id,
    [...batches].map(([characterId, types]) => ({ characterId, types: [...types] })),
  );
}

const change = (trx: Trx, id: string, now: Date, values: Record<string, unknown>) =>
  trx
    .updateTable('court_cases')
    .set({ ...values, updated_at: now } as never)
    .where('id', '=', id)
    .returningAll()
    .executeTakeFirstOrThrow() as Promise<CaseRow>;

const lockCase = async (trx: Trx, id: string): Promise<CaseRow> =>
  found(
    await trx
      .selectFrom('court_cases')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst(),
  );
const evidenceOf = (db: DbOrTrx, id: string): Promise<EvidenceRow[]> =>
  db
    .selectFrom('court_evidence')
    .selectAll()
    .where('case_id', '=', id)
    .orderBy('created_at')
    .orderBy('id')
    .execute();

/* ---------- المتبقي من الحكم ---------- */

/** ذمم الشركة الناتجة عن الحكم: الأصل المسجل من قبل، وما زاد عليه بالحكم. */
const companyDebts = (db: DbOrTrx, row: CaseRow): Promise<ClaimRow[]> =>
  db
    .selectFrom('company_claims')
    .selectAll()
    .where((eb) =>
      eb.or([
        eb('case_id', '=', row.id),
        ...(row.claim === 'wages' || row.claim === 'rent' ? [eb('id', '=', row.subject_id)] : []),
      ]),
    )
    .orderBy('priority')
    .orderBy('id')
    .execute();

async function leftOf(db: DbOrTrx, row: CaseRow): Promise<bigint> {
  const award = row.award_minor ?? 0n;
  if (row.defendant_kind !== 'company') return award - row.paid_minor;
  const debts = await companyDebts(db, row);
  if (!debts.some((claim) => claim.case_id === row.id)) {
    // الذمة ما انفتحت بعد: الأصل المتبقي مع الزيادة المحكوم بها.
    const original = debts.find((claim) => claim.id === row.subject_id);
    if (original === undefined) return award - row.paid_minor;
    const extra = award - BigInt(row.facts.valueMinor ?? '0');
    return (original.status === 'open' ? claimLeft(original) : 0n) + extra;
  }
  return debts.reduce((sum, claim) => sum + (claim.status === 'open' ? claimLeft(claim) : 0n), 0n);
}

/* ---------- العرض ---------- */

function card(row: CaseRow, seat: Seat, offer: boolean): CaseCardDto {
  const ok = seat.side === 'plaintiff' ? row.plaintiff_ok : row.defendant_ok;
  return {
    id: row.id,
    reference: row.reference,
    court: row.court,
    courtName: row.status === 'appeal' ? APPEAL_COURT : COURTS[row.court],
    claim: row.claim,
    claimName: CLAIMS[row.claim].name,
    title: row.title,
    side: seat.side,
    companyId: seat.companyId,
    plaintiff: row.plaintiff_name,
    defendant: row.defendant_name,
    status: row.status,
    nextAt: row.next_at?.toISOString() ?? null,
    currency: row.currency,
    askedMinor: row.asked_minor.toString(),
    awardMinor: row.award_minor?.toString() ?? null,
    paidMinor: row.paid_minor.toString(),
    createdAt: row.created_at.toISOString(),
    closedAt: row.closed_at?.toISOString() ?? null,
    myTurn:
      offer ||
      (seat.side === 'defendant' && (row.status === 'reply' || row.status === 'enforcing')) ||
      (row.status === 'judged' && !ok),
  };
}

const groundDto = (item: Opening, companyId: string | null): CaseGroundDto => {
  const def = CLAIMS[item.claim];
  return {
    claim: item.claim,
    claimName: def.name,
    court: def.court,
    courtName: COURTS[def.court],
    subjectId: item.subjectId,
    title: item.title,
    against: item.defendant.name,
    asks: def.asks,
    askedMinor: item.askedMinor.toString(),
    currency: item.currency,
    companyId,
    at: item.at.toISOString(),
    needs: [...def.needs],
  };
};

/** قضايا اللاعب وشركاته. الدور المطلوب منه يظهر أول. */
export async function myCases(deps: Deps, actor: PlayerActor): Promise<CaseCardDto[]> {
  const { db } = deps;
  const companies = await managedCompanies(db, actor);
  const ids = [actor.characterId, ...companies];
  const rows = await db
    .selectFrom('court_cases')
    .selectAll()
    .where('world_id', '=', actor.worldId)
    .where((eb) => eb.or([eb('plaintiff_id', 'in', ids), eb('defendant_id', 'in', ids)]))
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(60)
    .execute();
  if (rows.length === 0) return [];
  const offers = await db
    .selectFrom('court_settlements')
    .select(['case_id', 'offered_by'])
    .where('status', '=', 'open')
    .where(
      'case_id',
      'in',
      rows.map((row) => row.id),
    )
    .execute();
  return rows.map((row) => {
    const side: CaseSide =
      row.defendant_id !== null && ids.includes(row.defendant_id) ? 'defendant' : 'plaintiff';
    const party = refOf(row, side);
    const offer = offers.find((item) => item.case_id === row.id);
    return card(
      row,
      {
        side,
        party: party ?? character(actor.characterId),
        companyId: party?.kind === 'company' ? party.id : null,
      },
      isOpen(row) && offer !== undefined && offer.offered_by !== side,
    );
  });
}

/** السجلات اللي يقدر يبدأ منها دعوى، بدون اللي انرفع عليها من قبل. */
export async function myGrounds(deps: Deps, actor: PlayerActor): Promise<CaseGroundDto[]> {
  const { db } = deps;
  const now = deps.clock.now();
  const policy = await policyOf(db, now);
  const parties: [PartyRef, string | null][] = [
    [character(actor.characterId), null],
    ...(await managedCompanies(db, actor)).map((id): [PartyRef, string | null] => [firm(id), id]),
  ];
  const all: [Opening, string | null][] = [];
  for (const [party, companyId] of parties) {
    for (const item of await findOpenings({ db, worldId: actor.worldId, party, now, policy })) {
      all.push([item, companyId]);
    }
  }
  if (all.length === 0) return [];
  const filed = await db
    .selectFrom('court_cases')
    .select(['claim', 'subject_id'])
    .where('status', '<>', 'withdrawn')
    .where(
      'subject_id',
      'in',
      all.map(([item]) => item.subjectId),
    )
    .execute();
  const known = new Set(filed.map((row) => `${row.claim}:${row.subject_id}`));
  return all
    .filter(([item]) => !known.has(`${item.claim}:${item.subjectId}`))
    .map(([item, companyId]) => groundDto(item, companyId));
}

export async function caseGround(
  deps: Deps,
  actor: PlayerActor,
  claim: ClaimKind,
  id: string,
  companyId?: string,
): Promise<CaseGroundDto> {
  const { opening } = await openingFor(deps.db, deps, actor, claim, id, companyId);
  return groundDto(opening, companyId ?? null);
}

async function openingFor(
  db: DbOrTrx,
  deps: Deps,
  actor: PlayerActor,
  claim: ClaimKind,
  subjectId: string,
  companyId?: string,
): Promise<{ opening: Opening; party: PartyRef; policy: JusticePolicy }> {
  const now = deps.clock.now();
  if (companyId !== undefined) await access(db, actor, companyId, 'manage');
  const party = companyId === undefined ? character(actor.characterId) : firm(companyId);
  const policy = await policyOf(db, now);
  const [opening] = await findOpenings({
    db,
    worldId: actor.worldId,
    party,
    now,
    policy,
    claim,
    subjectId,
  });
  if (opening === undefined) throw new AppError('NOT_FOUND');
  const existing = await db
    .selectFrom('court_cases')
    .select('id')
    .where('world_id', '=', actor.worldId)
    .where('claim', '=', claim)
    .where('subject_id', '=', subjectId)
    .where('status', '<>', 'withdrawn')
    .executeTakeFirst();
  if (existing !== undefined) throw new AppError('CASE_EXISTS', { caseId: existing.id });
  return { opening, party, policy };
}

export async function courtCase(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<CaseDetailsDto> {
  const { db } = deps;
  const row = found(
    await db.selectFrom('court_cases').selectAll().where('id', '=', id).executeTakeFirst(),
  );
  const seat = await seatOf(db, actor, row);
  const [evidence, verdicts, timeline, settlement, left] = await Promise.all([
    evidenceOf(db, id),
    db
      .selectFrom('court_verdicts')
      .selectAll()
      .where('case_id', '=', id)
      .orderBy('level')
      .execute(),
    db
      .selectFrom('court_events')
      .select(['body', 'created_at'])
      .where('case_id', '=', id)
      .orderBy('created_at')
      .orderBy('id')
      .execute(),
    db
      .selectFrom('court_settlements')
      .selectAll()
      .where('case_id', '=', id)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(1)
      .executeTakeFirst(),
    leftOf(db, row),
  ]);
  const ok = seat.side === 'plaintiff' ? row.plaintiff_ok : row.defendant_ok;
  const rival = refOf(row, other(seat.side));
  const open = isOpen(row);
  const offered = settlement?.status === 'open' && settlement.offered_by !== seat.side;
  const total = row.award_minor ?? 0n;
  return {
    ...card(row, seat, open && offered),
    paidMinor: (row.award_minor === null ? 0n : total - left).toString(),
    asks: CLAIMS[row.claim].asks,
    statement: row.statement,
    reply: row.reply,
    admitted: row.admitted,
    needs: [...CLAIMS[row.claim].needs],
    evidence: evidence.map((item) => ({
      id: item.id,
      side: item.side,
      kind: item.kind,
      title: item.title,
      detail: item.detail,
      at: item.happened_at.toISOString(),
    })),
    verdicts: verdicts.map((item) => ({
      level: item.level,
      courtName: item.level === 1 ? COURTS[row.court] : APPEAL_COURT,
      outcome: item.outcome,
      awardMinor: item.award_minor.toString(),
      reasons: item.reasons,
      penalty: item.penalty,
      at: item.created_at.toISOString(),
    })),
    appealNote: row.appeal_note,
    appealedBy: row.appealed_by,
    settlement:
      settlement === undefined
        ? null
        : {
            id: settlement.id,
            by: settlement.offered_by,
            amountMinor: settlement.amount_minor.toString(),
            note: settlement.note,
            status: settlement.status,
            at: settlement.created_at.toISOString(),
          },
    timeline: timeline.map((item) => ({ body: item.body, at: item.created_at.toISOString() })),
    closeReason: row.close_reason,
    payBy: row.pay_by?.toISOString() ?? null,
    can: {
      reply: seat.side === 'defendant' && row.status === 'reply',
      evidence: ['reply', 'hearing', 'appeal'].includes(row.status),
      settle: open && rival !== null && row.claim !== 'conduct',
      answerSettlement: open && offered,
      accept: row.status === 'judged' && !ok,
      appeal: row.status === 'judged' && !ok,
      pay: row.status === 'enforcing' && seat.side === 'defendant' && left > 0n,
      withdraw: seat.side === 'plaintiff' && (row.status === 'reply' || row.status === 'hearing'),
    },
  };
}

/* ---------- الرفع والرد ---------- */

interface NewCase {
  readonly worldId: string;
  readonly claim: ClaimKind;
  readonly subjectId: string;
  readonly title: string;
  readonly plaintiff: PartyRef | null;
  readonly plaintiffName: string;
  readonly defendant: Opening['defendant'];
  readonly currency: CaseRow['currency'];
  readonly askedMinor: bigint;
  readonly statement: string;
  readonly facts: CaseFacts;
  readonly evidence: Opening['evidence'];
  readonly createdBy: string | null;
}

async function insertCase(trx: Trx, deps: Deps, input: NewCase): Promise<CaseRow> {
  const now = deps.clock.now();
  const policy = await policyOf(trx, now);
  const automatic = input.defendant.kind === 'system';
  const row = (await trx
    .insertInto('court_cases')
    .values({
      id: newId(deps),
      world_id: input.worldId,
      reference: newReference(deps.random),
      court: CLAIMS[input.claim].court,
      claim: input.claim,
      subject_id: input.subjectId,
      title: input.title,
      plaintiff_kind: input.plaintiff?.kind ?? 'system',
      plaintiff_id: input.plaintiff?.id ?? null,
      plaintiff_name: input.plaintiffName,
      defendant_kind: input.defendant.kind,
      defendant_id: input.defendant.id,
      defendant_name: input.defendant.name,
      currency: input.currency,
      asked_minor: input.askedMinor,
      statement: input.statement,
      facts: json(input.facts),
      status: 'reply',
      next_at: later(
        now,
        automatic ? policy.systemReplyMinutes * MINUTE : policy.replyHours * HOUR,
      ),
      created_by: input.createdBy,
      created_at: now,
      updated_at: now,
    })
    .returningAll()
    .executeTakeFirstOrThrow()) as CaseRow;
  if (input.evidence.length > 0) {
    await trx
      .insertInto('court_evidence')
      .values(
        input.evidence.map((item) => ({
          id: newId(deps),
          world_id: input.worldId,
          case_id: row.id,
          side: 'court' as const,
          kind: item.kind,
          ref_id: item.refId,
          title: item.title,
          detail: item.detail,
          facts: json(item.facts ?? {}),
          happened_at: item.at,
          created_at: now,
        })),
      )
      .execute();
  }
  await say(trx, deps, row, `انرفعت الدعوى في ${COURTS[row.court]} برقم ${row.reference}`);
  await tell(
    trx,
    deps,
    row,
    'filed',
    {
      plaintiff: 'انسجلت قضيتك وتبلّغ الطرف الثاني',
      defendant: `عليك دعوى: ${CLAIMS[row.claim].name}. رد قبل المهلة`,
    },
    row.asked_minor > 0n ? row.asked_minor : undefined,
  );
  return row;
}

export async function fileCase(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: RouteParsed<'fileCase'>['body'],
): Promise<CaseDetailsDto> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'courts.file',
      key,
      request: input,
    },
    async (trx) => {
      await lockFor(trx, 'case', `${input.claim}:${input.subjectId}`);
      const { opening, party, policy } = await openingFor(
        trx,
        deps,
        actor,
        input.claim,
        input.subjectId,
        input.companyId,
      );
      const { defendant } = opening;
      if (defendant.id === actor.characterId || defendant.id === party.id) {
        throw new AppError('OWN_SIDE');
      }
      if (
        defendant.kind === 'company' &&
        defendant.id !== null &&
        (await managedCompanies(trx, actor)).includes(defendant.id)
      ) {
        throw new AppError('OWN_SIDE');
      }
      const { count } = await trx
        .selectFrom('court_cases')
        .select((eb) => eb.fn.countAll<bigint>().as('count'))
        .where('plaintiff_id', '=', party.id)
        .where('status', 'in', [...PENDING])
        .executeTakeFirstOrThrow();
      if (Number(count) >= policy.maxOpenCases) {
        throw new AppError('LIMIT_REACHED', { max: policy.maxOpenCases });
      }
      const row = await insertCase(trx, deps, {
        worldId: actor.worldId,
        claim: opening.claim,
        subjectId: opening.subjectId,
        title: opening.title,
        plaintiff: party,
        plaintiffName: await partyName(trx, party),
        defendant,
        currency: opening.currency,
        askedMinor: opening.askedMinor,
        statement: input.statement,
        facts: {},
        evidence: opening.evidence,
        createdBy: actor.characterId,
      });
      return { id: row.id };
    },
  );
  return courtCase(deps, actor, id);
}

/** النيابة ترفع دعوى جزائية من تحقيق منتهٍ أو مراجعة مشرف. مرة وحدة لكل ملف تحقيق. */
export async function prosecute(
  trx: Trx,
  deps: Deps,
  input: {
    readonly worldId: string;
    readonly characterId: string;
    readonly subjectId: string;
    readonly title: string;
    readonly statement: string;
    readonly valueMinor: bigint;
    readonly currency?: CaseRow['currency'];
    readonly findings: readonly string[];
  },
): Promise<string | null> {
  await lockFor(trx, 'case', `conduct:${input.subjectId}`);
  const known = await trx
    .selectFrom('court_cases')
    .select('id')
    .where('world_id', '=', input.worldId)
    .where('claim', '=', 'conduct')
    .where('subject_id', '=', input.subjectId)
    .executeTakeFirst();
  if (known !== undefined) return known.id;
  const now = deps.clock.now();
  const target = await trx
    .selectFrom('characters')
    .select(['display_name', 'status'])
    .where('id', '=', input.characterId)
    .executeTakeFirst();
  if (target === undefined || target.status !== 'active') return null;
  const { count } = await trx
    .selectFrom('court_cases')
    .select((eb) => eb.fn.countAll<bigint>().as('count'))
    .where('claim', '=', 'conduct')
    .where('defendant_id', '=', input.characterId)
    .where('status', '=', 'closed')
    .where('award_minor', '>', 0n)
    .where('closed_at', '>=', later(now, -90 * DAY))
    .executeTakeFirstOrThrow();
  const row = await insertCase(trx, deps, {
    worldId: input.worldId,
    claim: 'conduct',
    subjectId: input.subjectId,
    title: input.title,
    plaintiff: null,
    plaintiffName: PROSECUTION,
    defendant: { kind: 'character', id: input.characterId, name: target.display_name },
    currency: input.currency ?? 'SAR',
    askedMinor: input.valueMinor,
    statement: input.statement,
    facts: {
      valueMinor: input.valueMinor.toString(),
      priors: Number(count),
      findings: input.findings,
    },
    evidence: [
      {
        kind: 'investigation',
        refId: input.subjectId,
        title: 'ملف التحقيق',
        detail: input.findings.join('، '),
        at: now,
      },
    ],
    createdBy: null,
  });
  return row.id;
}

/** إجراء على القضية بمفتاح واحد وقفل واحد، ثم يعيد الملف كما صار. */
async function act(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  scope: string,
  id: string,
  request: unknown,
  need: 'manage' | 'money',
  work: (trx: Trx, row: CaseRow, seat: Seat, now: Date) => Promise<void>,
): Promise<CaseDetailsDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope,
      key,
      request: { id, request },
    },
    async (trx) => {
      const row = await lockCase(trx, id);
      const seat = await seatOf(trx, actor, row, need);
      await work(trx, row, seat, deps.clock.now());
      return {};
    },
  );
  return courtCase(deps, actor, id);
}

export const replyCase = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { admit: boolean; note: string },
) =>
  act(deps, actor, key, 'courts.reply', id, input, 'manage', async (trx, row, seat, now) => {
    if (seat.side !== 'defendant' || row.status !== 'reply') throw new AppError('STAGE_PASSED');
    const policy = await policyOf(trx, now);
    const next = await change(trx, id, now, {
      reply: input.note,
      admitted: input.admit,
      replied_at: now,
      status: 'hearing',
      next_at: later(now, policy.hearingMinutes * MINUTE),
    });
    await say(
      trx,
      deps,
      next,
      input.admit ? 'المدعى عليه أقر بالمطالبة' : 'وصل رد المدعى عليه وتحددت الجلسة',
    );
    if (input.admit) {
      await decide(trx, deps, next);
      return;
    }
    await tell(trx, deps, next, 'replied', { plaintiff: 'وصل رد الطرف الثاني وتحددت الجلسة' });
  });

export async function caseRecords(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<{ items: { kind: string; id: string; title: string; detail: string; at: string }[] }> {
  const { db } = deps;
  const row = found(
    await db.selectFrom('court_cases').selectAll().where('id', '=', id).executeTakeFirst(),
  );
  const seat = await seatOf(db, actor, row, 'manage');
  const [records, filed] = await Promise.all([
    recordsOf(db, row, seat.party, deps.clock.now()),
    evidenceOf(db, id),
  ]);
  const known = new Set(filed.map((item) => `${item.kind}:${item.ref_id}`));
  return {
    items: records
      .filter((item) => !known.has(`${item.kind}:${item.refId}`))
      .map((item) => ({
        kind: item.kind,
        id: item.refId,
        title: item.title,
        detail: item.detail,
        at: item.at.toISOString(),
      })),
  };
}

export const addEvidence = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { kind: string; refId: string },
) =>
  act(deps, actor, key, 'courts.evidence', id, input, 'manage', async (trx, row, seat, now) => {
    if (!['reply', 'hearing', 'appeal'].includes(row.status)) throw new AppError('STAGE_PASSED');
    const [record] = await recordsOf(trx, row, seat.party, now, input);
    if (record === undefined) throw new AppError('NOT_FOUND');
    const { count } = await trx
      .selectFrom('court_evidence')
      .select((eb) => eb.fn.countAll<bigint>().as('count'))
      .where('case_id', '=', id)
      .where('side', '=', seat.side)
      .executeTakeFirstOrThrow();
    if (Number(count) >= MAX_EVIDENCE) throw new AppError('LIMIT_REACHED', { max: MAX_EVIDENCE });
    const added = await trx
      .insertInto('court_evidence')
      .values({
        id: newId(deps),
        world_id: row.world_id,
        case_id: id,
        side: seat.side,
        kind: record.kind,
        ref_id: record.refId,
        title: record.title,
        detail: record.detail,
        facts: json(record.facts ?? {}),
        happened_at: record.at,
        created_at: now,
      })
      .onConflict((oc) => oc.columns(['case_id', 'kind', 'ref_id']).doNothing())
      .returning('id')
      .executeTakeFirst();
    if (added === undefined) return;
    await say(
      trx,
      deps,
      row,
      `${seat.side === 'plaintiff' ? 'المدعي' : 'المدعى عليه'} أضاف دليل: ${record.title}`,
    );
    await tell(trx, deps, row, `evidence:${added.id}`, {
      [other(seat.side)]: 'انضاف دليل جديد لقضيتك',
    });
  });

export async function withdrawCase(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
): Promise<void> {
  await act(
    deps,
    actor,
    key,
    'courts.withdraw',
    id,
    null,
    'manage',
    async (trx, row, seat, now) => {
      if (seat.side !== 'plaintiff' || !['reply', 'hearing'].includes(row.status)) {
        throw new AppError('STAGE_PASSED');
      }
      const next = await change(trx, id, now, {
        status: 'withdrawn',
        next_at: null,
        closed_at: now,
        close_reason: 'المدعي تنازل',
      });
      await expireOffers(trx, id, now);
      await say(trx, deps, next, 'المدعي تنازل عن الدعوى');
      await tell(trx, deps, next, 'withdrawn', { defendant: 'الطرف الثاني تنازل عن الدعوى' });
    },
  );
}

/* ---------- الصلح ---------- */

const expireOffers = (trx: Trx, id: string, now: Date) =>
  trx
    .updateTable('court_settlements')
    .set({ status: 'expired', answered_at: now })
    .where('case_id', '=', id)
    .where('status', '=', 'open')
    .execute();

export const offerSettlement = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { amountMinor: string; note: string },
) =>
  act(deps, actor, key, 'courts.offer', id, input, 'money', async (trx, row, seat, now) => {
    if (!isOpen(row) || refOf(row, other(seat.side)) === null || row.claim === 'conduct') {
      throw new AppError('STAGE_PASSED');
    }
    const amount = BigInt(input.amountMinor);
    const ceiling = row.asked_minor > (row.award_minor ?? 0n) ? row.asked_minor : row.award_minor!;
    if (amount > ceiling) throw new AppError('OUT_OF_RANGE', { maxMinor: ceiling.toString() });
    await expireOffers(trx, id, now);
    const offerId = newId(deps);
    await trx
      .insertInto('court_settlements')
      .values({
        id: offerId,
        world_id: row.world_id,
        case_id: id,
        offered_by: seat.side,
        amount_minor: amount,
        note: input.note,
        created_at: now,
      })
      .execute();
    await say(
      trx,
      deps,
      row,
      `${seat.side === 'plaintiff' ? 'المدعي' : 'المدعى عليه'} عرض صلح بمبلغ ${formatMinor(amount, row.currency)}`,
    );
    await tell(
      trx,
      deps,
      row,
      `offer:${offerId}`,
      { [other(seat.side)]: 'وصلك عرض صلح في قضيتك' },
      amount,
    );
  });

export const answerSettlement = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  settlementId: string,
  input: { accept: boolean; amountMinor: string },
) =>
  act(
    deps,
    actor,
    key,
    'courts.answer',
    id,
    { settlementId, ...input },
    'money',
    async (trx, row, seat, now) => {
      const offer = found(
        await trx
          .selectFrom('court_settlements')
          .selectAll()
          .where('id', '=', settlementId)
          .where('case_id', '=', id)
          .forUpdate()
          .executeTakeFirst(),
      );
      if (!isOpen(row) || offer.status !== 'open' || offer.offered_by === seat.side) {
        throw new AppError('STAGE_PASSED');
      }
      if (offer.amount_minor.toString() !== input.amountMinor) {
        throw new AppError('PRICE_CHANGED', { priceMinor: offer.amount_minor.toString() });
      }
      await trx
        .updateTable('court_settlements')
        .set({ status: input.accept ? 'accepted' : 'declined', answered_at: now })
        .where('id', '=', settlementId)
        .execute();
      if (!input.accept) {
        await say(trx, deps, row, 'عرض الصلح انرفض والقضية تكمل');
        await tell(trx, deps, row, `declined:${settlementId}`, {
          [offer.offered_by]: 'الطرف الثاني رفض عرض الصلح',
        });
        return;
      }
      try {
        await paySettlement(trx, deps, row, offer.amount_minor);
      } catch (error) {
        // العارض هو الدافع ورصيده نقص: من يوافق ما ذنبه.
        if (
          error instanceof AppError &&
          error.code === 'INSUFFICIENT_FUNDS' &&
          seat.side === 'plaintiff'
        ) {
          throw new AppError('OTHER_FUNDS');
        }
        throw error;
      }
      const next = await change(trx, id, now, {
        status: 'settled',
        next_at: null,
        closed_at: now,
        close_reason: `صلح بمبلغ ${formatMinor(offer.amount_minor, row.currency)}`,
      });
      await liftRestrictions(trx, id, now);
      await say(trx, deps, next, 'الطرفان وقّعوا الصلح وانصرف المبلغ');
      await tell(
        trx,
        deps,
        next,
        'settled',
        { plaintiff: 'تم الصلح ووصلك المبلغ', defendant: 'تم الصلح وانقفلت القضية' },
        offer.amount_minor,
      );
    },
  );

const companyRow = (trx: Trx, id: string): Promise<CompanyRow> =>
  trx
    .selectFrom('companies')
    .selectAll()
    .where('id', '=', id)
    .forUpdate()
    .executeTakeFirstOrThrow();

/** الصلح يدفع المبلغ المتفق عليه كاملاً، وما زاد من الأصل يتنازل عنه المدعي. */
async function paySettlement(
  trx: Trx,
  deps: Deps,
  row: CaseRow,
  amountMinor: bigint,
): Promise<void> {
  const from = defendantRef(row);
  const to = plaintiffRef(row);
  invariant(from !== null && to !== null, 'settlement needs two parties');
  let rest = amountMinor;
  if (from.kind === 'company') {
    const company = await companyRow(trx, from.id);
    const { availableMinor } = await accountOf(trx, row.world_id, from);
    if (availableMinor < amountMinor) throw new AppError('INSUFFICIENT_FUNDS');
    for (const claim of await companyDebts(trx, row)) {
      if (claim.status !== 'open') continue;
      const part = rest < claimLeft(claim) ? rest : claimLeft(claim);
      if (part > 0n) await payClaim(trx, deps, company, claim, part);
      rest -= part;
      await trx
        .updateTable('company_claims')
        .set({ status: 'written_off', closed_at: deps.clock.now() })
        .where('id', '=', claim.id)
        .where('status', '=', 'open')
        .execute();
    }
    if ((await openClaims(trx, company.id)).length === 0) await clearTrouble(trx, deps, company);
  }
  if (rest <= 0n) return;
  await settle(trx, deps, {
    worldId: row.world_id,
    kind: 'court_settlement',
    dedupeKey: `court-settlement:${row.id}`,
    currency: row.currency,
    from,
    to,
    amountMinor: rest,
    fromKind: 'settlement_out',
    toKind: 'settlement_in',
    subject: `صلح ${row.reference}`,
  });
}

/* ---------- الحكم ---------- */

/** يحكم الدرجة الحالية من الملف والسجلات، ويحفظ الأسباب كما هي. */
async function decide(trx: Trx, deps: Deps, row: CaseRow): Promise<void> {
  const now = deps.clock.now();
  const policy = await policyOf(trx, now);
  const level = row.status === 'appeal' ? 2 : 1;
  const evidence = await evidenceOf(trx, row.id);
  let judgement: Judgement;
  let penalty: Penalty | null = null;
  let principal = 0n;
  if (row.claim === 'conduct') {
    penalty = await conductOf(trx, row, policy, level, now);
    judgement = { outcome: 'granted', awardMinor: penalty.fineMinor, reasons: penalty.reasons };
  } else {
    judgement = await judgeCase(trx, row, evidence, policy, now);
    if (row.claim === 'wages' || row.claim === 'rent') {
      const claim = await trx
        .selectFrom('company_claims')
        .selectAll()
        .where('id', '=', row.subject_id)
        .executeTakeFirst();
      principal = claim?.status === 'open' ? claimLeft(claim) : 0n;
    } else if (row.admitted && judgement.awardMinor < row.asked_minor) {
      judgement = {
        outcome: 'granted',
        awardMinor: row.asked_minor,
        reasons: ['المدعى عليه أقر بالمطالبة كاملة'],
      };
    }
  }
  if (level === 2) judgement = await bounded(trx, row, judgement);
  const outcome =
    judgement.awardMinor === 0n
      ? ('refused' as const)
      : judgement.awardMinor >= row.asked_minor || row.claim === 'conduct'
        ? ('granted' as const)
        : ('partial' as const);
  await trx
    .insertInto('court_verdicts')
    .values({
      id: newId(deps),
      world_id: row.world_id,
      case_id: row.id,
      level,
      outcome,
      award_minor: judgement.awardMinor,
      reasons: json(judgement.reasons),
      penalty:
        penalty === null
          ? null
          : json({
              fineMinor: judgement.awardMinor.toString(),
              tradeBanDays: penalty.tradeBanDays,
              custodyHours: penalty.custodyHours,
            }),
      created_at: now,
    })
    .execute();
  const plaintiffOk = row.plaintiff_kind === 'system' || outcome === 'granted';
  const defendantOk = row.defendant_kind === 'system' || outcome === 'refused' || row.admitted;
  const final = level === 2 || (plaintiffOk && defendantOk);
  const next = await change(trx, row.id, now, {
    status: 'judged',
    award_minor: judgement.awardMinor,
    plaintiff_ok: plaintiffOk || level === 2,
    defendant_ok: defendantOk || level === 2,
    next_at: final ? now : later(now, policy.appealHours * HOUR),
    ...(principal > 0n ? { facts: json({ ...row.facts, valueMinor: principal.toString() }) } : {}),
  });
  const words = {
    granted: 'لصالح المدعي',
    partial: 'لصالح المدعي بجزء من طلبه',
    refused: 'برفض الدعوى',
  };
  await say(
    trx,
    deps,
    next,
    level === 1 ? `صدر الحكم ${words[outcome]}` : `محكمة الاستئناف حكمت ${words[outcome]}`,
  );
  await tell(
    trx,
    deps,
    next,
    `verdict:${level}`,
    {
      plaintiff: `صدر الحكم ${words[outcome]}`,
      defendant:
        row.claim === 'conduct'
          ? 'صدر الحكم بعقوبة مؤقتة. اقرأ الأسباب'
          : `صدر الحكم ${words[outcome]}`,
    },
    judgement.awardMinor > 0n ? judgement.awardMinor : undefined,
  );
  if (final) await finalize(trx, deps, next);
}

/** الاستئناف ما يضر من رفعه: المدعي ما ينقص له، والمدعى عليه ما يزيد عليه. */
async function bounded(trx: Trx, row: CaseRow, judgement: Judgement): Promise<Judgement> {
  const first = await trx
    .selectFrom('court_verdicts')
    .select(['award_minor', 'reasons'])
    .where('case_id', '=', row.id)
    .where('level', '=', 1)
    .executeTakeFirstOrThrow();
  const worse =
    row.appealed_by === 'plaintiff'
      ? judgement.awardMinor < first.award_minor
      : judgement.awardMinor > first.award_minor;
  if (!worse) return judgement;
  return {
    outcome: judgement.outcome,
    awardMinor: first.award_minor,
    reasons: [...first.reasons, 'الاستئناف ما يضر من رفعه، فبقي الحكم الأول'],
  };
}

/** العقوبة من ملف التحقيق. في الاستئناف تنضبط على قدرة اللاعب المالية. */
async function conductOf(
  trx: Trx,
  row: CaseRow,
  policy: JusticePolicy,
  level: number,
  now: Date,
): Promise<Penalty> {
  const base = conductPenalty({
    policy,
    currency: row.currency,
    valueMinor: BigInt(row.facts.valueMinor ?? '0'),
    priors: row.facts.priors ?? 0,
  });
  if (level === 1 || row.defendant_id === null) return base;
  const { netMinor } = await wealthOf(
    trx,
    { worldId: row.world_id, characterId: row.defendant_id },
    now,
  );
  const net = convertMinor(netMinor > 0n ? netMinor : 0n, 'SAR', row.currency, now);
  const cap =
    net / 10n > BigInt(policy.conductMinMinor) ? net / 10n : BigInt(policy.conductMinMinor);
  if (base.fineMinor <= cap) {
    return { ...base, reasons: [...base.reasons, 'العقوبة متناسبة مع المخالفة والقدرة'] };
  }
  return {
    ...base,
    fineMinor: cap,
    reasons: [
      ...base.reasons.slice(1),
      `الغرامة انخفضت لعُشر صافي أموالك: ${formatMinor(cap, row.currency)}`,
    ],
  };
}

export const acceptVerdict = (deps: Deps, actor: PlayerActor, key: string, id: string) =>
  act(deps, actor, key, 'courts.accept', id, null, 'manage', async (trx, row, seat, now) => {
    const ok = seat.side === 'plaintiff' ? row.plaintiff_ok : row.defendant_ok;
    if (row.status !== 'judged' || ok) throw new AppError('STAGE_PASSED');
    const next = await change(trx, id, now, { [`${seat.side}_ok`]: true });
    await say(
      trx,
      deps,
      next,
      `${seat.side === 'plaintiff' ? 'المدعي' : 'المدعى عليه'} رضي بالحكم`,
    );
    if (next.plaintiff_ok && next.defendant_ok) await finalize(trx, deps, next);
    else await tell(trx, deps, next, `accepted:${seat.side}`, {});
  });

export const appealVerdict = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  note: string,
) =>
  act(deps, actor, key, 'courts.appeal', id, note, 'manage', async (trx, row, seat, now) => {
    const ok = seat.side === 'plaintiff' ? row.plaintiff_ok : row.defendant_ok;
    if (row.status !== 'judged' || ok) throw new AppError('STAGE_PASSED');
    const policy = await policyOf(trx, now);
    const next = await change(trx, id, now, {
      status: 'appeal',
      appealed_by: seat.side,
      appeal_note: note,
      next_at: later(now, policy.appealHearingMinutes * MINUTE),
    });
    await say(
      trx,
      deps,
      next,
      `${seat.side === 'plaintiff' ? 'المدعي' : 'المدعى عليه'} استأنف الحكم`,
    );
    await tell(trx, deps, next, 'appealed', {
      [other(seat.side)]: 'الطرف الثاني استأنف الحكم. تقدر تضيف أدلة',
    });
  });

/* ---------- التنفيذ ---------- */

const liftRestrictions = (trx: Trx, caseId: string, now: Date) =>
  trx
    .updateTable('restrictions')
    .set({ lifted_at: now })
    .where('case_id', '=', caseId)
    .where('lifted_at', 'is', null)
    .where('ends_at', '>', now)
    .execute();

async function close(
  trx: Trx,
  deps: Deps,
  row: CaseRow,
  reason: string,
  text: Partial<Record<CaseSide, string>>,
  amountMinor?: bigint,
): Promise<void> {
  const now = deps.clock.now();
  const next = await change(trx, row.id, now, {
    status: 'closed',
    next_at: null,
    closed_at: now,
    close_reason: reason,
  });
  await expireOffers(trx, row.id, now);
  await say(trx, deps, next, reason);
  await tell(trx, deps, next, 'closed', text, amountMinor);
}

/** الحكم صار نهائي: ينقفل، أو ينفذ على النظام فوراً، أو تبدأ مهلة السداد. */
async function finalize(trx: Trx, deps: Deps, row: CaseRow): Promise<void> {
  const now = deps.clock.now();
  const award = row.award_minor ?? 0n;
  if (award === 0n) {
    await close(trx, deps, row, 'الحكم نهائي برفض الدعوى', {});
    return;
  }
  if (row.claim === 'conduct') {
    await applyPenalty(trx, deps, row, now);
    return;
  }
  if (row.defendant_kind === 'system') {
    const paid = await enforceOnSystem(trx, deps, row);
    const next = await change(trx, row.id, now, { paid_minor: paid });
    await close(trx, deps, next, 'تنفذ الحكم كامل', { plaintiff: 'تنفذ الحكم ووصلك حقك' }, paid);
    return;
  }
  const policy = await policyOf(trx, now);
  const payBy = later(now, policy.payHours * HOUR);
  const next = await change(trx, row.id, now, {
    status: 'enforcing',
    pay_by: payBy,
    next_at: payBy,
  });
  await say(trx, deps, next, `الحكم نهائي. قدام المدعى عليه ${policy.payHours} ساعة للسداد`);
  await tell(
    trx,
    deps,
    next,
    'enforcing',
    { defendant: 'الحكم نهائي. سدد قبل المهلة عشان ما يتنفذ من حسابك' },
    award,
  );
}

async function applyPenalty(trx: Trx, deps: Deps, row: CaseRow, now: Date): Promise<void> {
  const verdict = await trx
    .selectFrom('court_verdicts')
    .select('penalty')
    .where('case_id', '=', row.id)
    .orderBy('level', 'desc')
    .limit(1)
    .executeTakeFirstOrThrow();
  const { penalty } = verdict;
  invariant(penalty !== null && row.defendant_id !== null, 'conduct verdict without a penalty');
  const owner = { worldId: row.world_id, characterId: row.defendant_id };
  const fine = BigInt(penalty.fineMinor);
  await addFine(trx, deps, owner, {
    kind: 'verdict',
    subject: `حكم ${row.reference}: ${row.title}`,
    amountMinor: row.currency === 'SAR' ? fine : convertMinor(fine, row.currency, 'SAR', now),
    sourceKey: `case:${row.id}`,
  });
  const restrict = async (kind: 'trade' | 'custody', until: Date) => {
    await trx
      .insertInto('restrictions')
      .values({
        id: newId(deps),
        world_id: row.world_id,
        character_id: owner.characterId,
        kind,
        reason: `حكم القضية ${row.reference}: ${row.title}`,
        source_key: `case:${row.id}:${kind}`,
        starts_at: now,
        ends_at: until,
        created_at: now,
        case_id: row.id,
      })
      .onConflict((oc) => oc.columns(['world_id', 'source_key']).doNothing())
      .execute();
  };
  if (penalty.tradeBanDays > 0) await restrict('trade', later(now, penalty.tradeBanDays * DAY));
  if (penalty.custodyHours > 0) await restrict('custody', later(now, penalty.custodyHours * HOUR));
  await close(trx, deps, row, 'تنفذت العقوبة، وتنتهي بموعدها لحالها', {
    defendant: `بدأ تنفيذ الحكم: منع تداول ${penalty.tradeBanDays} أيام وغرامة تلقاها في الخدمات الحكومية`,
  });
}

/** ينشئ ذمة الزيادة المحكوم بها مرة وحدة، ويقيدها مصروفاً على الشركة. */
async function ensureDebts(trx: Trx, deps: Deps, row: CaseRow): Promise<void> {
  const debts = await companyDebts(trx, row);
  if (debts.some((claim) => claim.case_id === row.id) || row.defendant_id === null) return;
  const extra = (row.award_minor ?? 0n) - BigInt(row.facts.valueMinor ?? '0');
  if (extra <= 0n) return;
  const now = deps.clock.now();
  await addClaim(
    trx,
    deps,
    { id: row.defendant_id, world_id: row.world_id },
    {
      kind: 'verdict',
      subject: `حكم ${row.reference}: ${row.title}`,
      amountMinor: extra,
      creditor: plaintiffRef(row),
      dueAt: now,
      caseId: row.id,
    },
  );
  await book(
    trx,
    { worldId: row.world_id, companyId: row.defendant_id, branchId: null },
    now,
    'fines',
    -extra,
  );
}

/** يحصّل ما أمكن. الاختياري لازم يكفي الباقي كامل، والجبري يترك الحد المحمي. */
async function collect(
  trx: Trx,
  deps: Deps,
  row: CaseRow,
  policy: JusticePolicy,
  forced: boolean,
): Promise<{ row: CaseRow; leftMinor: bigint }> {
  const now = deps.clock.now();
  const from = defendantRef(row);
  const to = plaintiffRef(row);
  invariant(from !== null && to !== null, 'enforcement needs two parties');
  if (from.kind === 'company') {
    const company = await companyRow(trx, from.id);
    await ensureDebts(trx, deps, row);
    let { availableMinor: budget } = await accountOf(trx, row.world_id, from);
    const debts = (await companyDebts(trx, row)).filter((claim) => claim.status === 'open');
    const need = debts.reduce((sum, claim) => sum + claimLeft(claim), 0n);
    if (!forced && budget < need) throw new AppError('INSUFFICIENT_FUNDS');
    for (const claim of debts) {
      const part = budget < claimLeft(claim) ? budget : claimLeft(claim);
      if (part <= 0n) continue;
      await payClaim(trx, deps, company, claim, part);
      budget -= part;
    }
    if ((await openClaims(trx, company.id)).length === 0) await clearTrouble(trx, deps, company);
    const leftMinor = await leftOf(trx, row);
    const next = await change(trx, row.id, now, {
      paid_minor: (row.award_minor ?? 0n) > leftMinor ? (row.award_minor ?? 0n) - leftMinor : 0n,
    });
    return { row: next, leftMinor };
  }
  const left = await leftOf(trx, row);
  if (left <= 0n) return { row, leftMinor: 0n };
  const account = await accountOf(trx, row.world_id, from, row.currency);
  const floor = forced
    ? convertMinor(BigInt(policy.protectedMinor), 'SAR', account.currency, now)
    : 0n;
  const free = account.availableMinor > floor ? account.availableMinor - floor : 0n;
  // الحساب بعملة ثانية: ينحسب المتاح بصرف اليوم مع هامش الصرف.
  const reach =
    account.currency === row.currency
      ? free
      : convertMinor((free * 97n) / 100n, account.currency, row.currency, now);
  if (!forced && reach < left) throw new AppError('INSUFFICIENT_FUNDS');
  const amount = reach < left ? reach : left;
  if (amount <= 0n) return { row, leftMinor: left };
  await settle(trx, deps, {
    worldId: row.world_id,
    kind: 'verdict',
    dedupeKey: `verdict:${row.id}:${row.paid_minor}`,
    currency: row.currency,
    from,
    to,
    amountMinor: amount,
    fromKind: 'settlement_out',
    toKind: 'settlement_in',
    subject: `حكم ${row.reference}: ${row.title}`,
  });
  const next = await change(trx, row.id, now, { paid_minor: row.paid_minor + amount });
  return { row: next, leftMinor: left - amount };
}

async function closePaid(trx: Trx, deps: Deps, row: CaseRow): Promise<void> {
  await liftRestrictions(trx, row.id, deps.clock.now());
  await close(
    trx,
    deps,
    row,
    'تنفذ الحكم كامل',
    { plaintiff: 'تنفذ الحكم ووصلك حقك', defendant: 'سددت الحكم وانقفلت القضية' },
    row.award_minor ?? undefined,
  );
}

export const payVerdict = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  amountMinor: string,
) =>
  act(deps, actor, key, 'courts.pay', id, amountMinor, 'money', async (trx, row, seat, now) => {
    if (row.status !== 'enforcing' || seat.side !== 'defendant') throw new AppError('STAGE_PASSED');
    const left = await leftOf(trx, row);
    if (left.toString() !== amountMinor) {
      throw new AppError('PRICE_CHANGED', { priceMinor: left.toString() });
    }
    const paid = await collect(trx, deps, row, await policyOf(trx, now), false);
    await closePaid(trx, deps, paid.row);
  });

/** جولة تنفيذ: تحصيل، ثم أثر ائتماني، ثم منع سفر مؤقت بسبب ومدة، ثم إقفال بعد المهلة القصوى. */
async function enforce(trx: Trx, deps: Deps, row: CaseRow): Promise<void> {
  const now = deps.clock.now();
  const policy = await policyOf(trx, now);
  const result = await collect(trx, deps, row, policy, true);
  if (result.leftMinor <= 0n) {
    await closePaid(trx, deps, result.row);
    return;
  }
  const party = defendantRef(row);
  invariant(party !== null && row.pay_by !== null, 'enforcing case without a debtor');
  await recordCredit(trx, deps, row.world_id, party, {
    kind: 'verdict_unpaid',
    subject: `حكم ما انسدد: ${row.reference}`,
    sourceKey: `verdict-unpaid:${row.id}`,
    source: { kind: 'case', id: row.id },
    amountMinor: result.leftMinor,
    currency: row.currency,
  });
  const waited = now.getTime() - row.pay_by.getTime();
  if (waited >= policy.enforceDays * DAY) {
    await close(
      trx,
      deps,
      result.row,
      party.kind === 'company'
        ? 'الباقي ذمة مسجلة على الشركة'
        : 'ما لقينا رصيد يكفي بعد المهلة القصوى',
      { plaintiff: 'انتهت مهلة التنفيذ وما تحصّل باقي الحكم' },
      result.leftMinor,
    );
    return;
  }
  if (
    party.kind === 'character' &&
    waited >= policy.banAfterHours * HOUR &&
    result.leftMinor >= BigInt(policy.banFloorMinor)
  ) {
    const until = later(now, policy.banDays * DAY);
    const added = await trx
      .insertInto('restrictions')
      .values({
        id: newId(deps),
        world_id: row.world_id,
        character_id: party.id,
        kind: 'travel',
        reason: `حكم ما انسدد ${row.reference}. ينرفع فور السداد`,
        source_key: `case:${row.id}:travel`,
        starts_at: now,
        ends_at: until,
        created_at: now,
        case_id: row.id,
      })
      .onConflict((oc) => oc.columns(['world_id', 'source_key']).doNothing())
      .returning('id')
      .executeTakeFirst();
    if (added !== undefined) {
      await say(trx, deps, result.row, `منع سفر مؤقت ${policy.banDays} أيام لين ينسدد الحكم`);
      await tell(
        trx,
        deps,
        result.row,
        'travel-ban',
        { defendant: `منع سفر مؤقت ${policy.banDays} أيام. ينرفع فور ما تسدد الحكم` },
        result.leftMinor,
      );
    }
  }
  await change(trx, row.id, now, { next_at: later(now, policy.retryHours * HOUR) });
}

/* ---------- المهمة ---------- */

const BATCH = 20;

async function step(trx: Trx, deps: Deps, row: CaseRow): Promise<void> {
  const now = deps.clock.now();
  switch (row.status) {
    case 'reply': {
      const policy = await policyOf(trx, now);
      const automatic = row.defendant_kind === 'system';
      const next = await change(trx, row.id, now, {
        status: 'hearing',
        next_at: later(now, policy.hearingMinutes * MINUTE),
        ...(automatic ? { reply: 'سلّمنا السجل كاملاً ونترك الحكم للمحكمة', replied_at: now } : {}),
      });
      await say(
        trx,
        deps,
        next,
        automatic
          ? `${row.defendant_name} سلّم سجلاته وتحددت الجلسة`
          : 'انتهت مهلة الرد بدون رد، والحكم من السجلات',
      );
      await tell(trx, deps, next, 'hearing', { plaintiff: 'تحددت جلسة قضيتك' });
      return;
    }
    case 'hearing':
    case 'appeal':
      return decide(trx, deps, row);
    case 'judged':
      return finalize(trx, deps, row);
    case 'enforcing':
      return enforce(trx, deps, row);
    case 'closed':
    case 'settled':
    case 'withdrawn':
      await change(trx, row.id, now, { next_at: null });
  }
}

export async function courtRounds(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const rows = (await trx
    .selectFrom('court_cases')
    .selectAll()
    .where('next_at', '<=', now)
    .orderBy('next_at')
    .orderBy('id')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute()) as CaseRow[];
  for (const row of rows) {
    const done = await attempt(
      trx,
      async () => {
        await step(trx, deps, row);
        return true;
      },
      (error) => deps.log.error('court step failed', { case: row.id, error: String(error) }),
    );
    if (done === undefined) await change(trx, row.id, now, { next_at: later(now, 10 * MINUTE) });
  }
  return rows.length === BATCH;
}

/* ---------- نهاية أحد الأطراف ---------- */

const casesOf = (trx: Trx, party: PartyRef): Promise<CaseRow[]> =>
  trx
    .selectFrom('court_cases')
    .selectAll()
    .where((eb) =>
      eb.or([
        eb.and([eb('plaintiff_kind', '=', party.kind), eb('plaintiff_id', '=', party.id)]),
        eb.and([eb('defendant_kind', '=', party.kind), eb('defendant_id', '=', party.id)]),
      ]),
    )
    .where('status', 'in', [...OPEN])
    .orderBy('id')
    .forUpdate()
    .execute() as Promise<CaseRow[]>;

/** حذف الحساب: المحكوم به يتحصّل من الرصيد أول، والباقي ينقفل بسبب واضح. */
export async function releaseCases(trx: Trx, deps: Deps, party: PartyRef): Promise<void> {
  const policy = await policyOf(trx, deps.clock.now());
  for (const row of await casesOf(trx, party)) {
    if (row.status === 'enforcing' && row.defendant_id === party.id) {
      const result = await collect(trx, deps, row, { ...policy, protectedMinor: '0' }, true);
      if (result.leftMinor <= 0n) {
        await closePaid(trx, deps, result.row);
        continue;
      }
    }
    await close(
      trx,
      deps,
      row,
      row.defendant_id === party.id ? 'المدعى عليه ما عاد موجود' : 'المدعي ما عاد موجود',
      {
        [row.defendant_id === party.id ? 'plaintiff' : 'defendant']:
          'انقفلت القضية: الطرف الثاني ما عاد موجود',
      },
    );
  }
}

registerCompanyEnd({
  // ما تنقفل شركة باختيار ملاكها وعليها دعوى أو حكم.
  async settle(trx, _deps, company) {
    const pending = await trx
      .selectFrom('court_cases')
      .select('id')
      .where('defendant_kind', '=', 'company')
      .where('defendant_id', '=', company.id)
      .where('status', 'in', [...OPEN])
      .limit(1)
      .executeTakeFirst();
    if (pending !== undefined) throw new AppError('CASE_OPEN', { caseId: pending.id });
    for (const row of await casesOf(trx, firm(company.id))) {
      await close(trx, _deps, row, 'الشركة المدعية انقفلت', { defendant: 'انقفلت القضية' });
    }
  },
  async writeOff(trx, deps, company) {
    for (const row of await casesOf(trx, firm(company.id))) {
      await close(trx, deps, row, 'الشركة أفلست وتوزعت حقوقها حسب الأولوية', {
        plaintiff: 'انقفلت القضية: الشركة أفلست',
      });
    }
  },
  async merge(trx, deps, company, into) {
    const now = deps.clock.now();
    for (const row of await casesOf(trx, firm(company.id))) {
      const side: CaseSide = row.defendant_id === company.id ? 'defendant' : 'plaintiff';
      const next = await change(trx, row.id, now, {
        [`${side}_id`]: into.id,
        [`${side}_name`]: into.name,
      });
      await say(trx, deps, next, `${company.name} اندمجت في ${into.name}، والقضية تكمل عليها`);
      await emit(
        trx,
        deps,
        row.world_id,
        await eventsFor(trx, [{ party: firm(into.id), types: ['court'] }]),
      );
    }
    await sql`update company_claims set company_id = ${into.id}
      where company_id = ${company.id} and status = 'open' and case_id is not null`.execute(trx);
  },
});
