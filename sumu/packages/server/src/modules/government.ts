/**
 * الخدمات الحكومية (القسم 24): الشروط تظهر قبل الطلب، والطلب يمشي مسودة ← مراجعة ← قرار بسبب،
 * والاعتراض مرة واحدة. لا تُطلب أي أوراق حقيقية، وكل الأرقام افتراضية.
 */
import type {
  CivicServiceDto,
  FineDto,
  OfficialDocumentDto,
  RequirementDto,
  ServiceRequestDto,
} from '@sumu/contracts';
import {
  CIVIC_SERVICE_IDS,
  CIVIC_SERVICES,
  type CivicServiceDef,
  type CivicServiceId,
  type ConditionId,
  type DocumentKind,
  SUPPORT,
  VISA_FUNDS_MINOR,
} from '@sumu/economy';
import { type Selectable, sql } from 'kysely';
import { attempt, lockFor } from '../db/lock.ts';
import type { DB } from '../db/schema.ts';
import { json, transact } from '../db/tx.ts';
import type { FineEvidence } from '../db/world-tables.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId, newReference, randomDigits } from '../util/ids.ts';
import { recordCredit } from './credit-log.ts';
import { emit, notify } from './events.ts';
import { wealthOf } from './finance.ts';
import { once } from './idempotency.ts';
import { character } from './party.ts';
import type { PlayerActor } from './players.ts';
import { type Owner, pay, receive } from './wallet.ts';
import { activeRestriction } from './whereabouts.ts';

type RequestRow = Selectable<DB['service_requests']>;
type DocumentRow = Selectable<DB['official_documents']>;
type FineRow = Selectable<DB['fines']>;
const DAY = 86_400_000;
const DISPUTE_MINUTES = 5;
const FINE_DAYS = 14;

const DOCUMENT_NAMES: Readonly<Record<DocumentKind, string>> = {
  passport: 'جواز السفر',
  visa: 'تأشيرة',
  residency: 'إقامة',
  driving: 'رخصة القيادة',
  flying: 'رخصة تشغيل جوي',
};
const COUNTRY_NAMES = { SA: 'السعودية', AE: 'الإمارات', GB: 'المملكة المتحدة' } as const;

export function documentDto(row: DocumentRow, now: Date): OfficialDocumentDto {
  const country = COUNTRY_NAMES[row.country];
  return {
    id: row.id,
    kind: row.kind,
    name:
      row.kind === 'visa' || row.kind === 'residency'
        ? `${DOCUMENT_NAMES[row.kind]} ${country}`
        : DOCUMENT_NAMES[row.kind],
    country,
    number: row.number,
    issuedAt: row.issued_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
    valid: row.status === 'valid' && row.expires_at > now,
  };
}

export const validDocument = (
  db: DbOrTrx,
  characterId: string,
  kind: DocumentKind,
  country: 'SA' | 'AE' | 'GB',
  at: Date,
): Promise<DocumentRow | undefined> =>
  db
    .selectFrom('official_documents')
    .selectAll()
    .where('character_id', '=', characterId)
    .where('kind', '=', kind)
    .where('country', '=', country)
    .where('status', '=', 'valid')
    .where('expires_at', '>', at)
    .executeTakeFirst();

/* ---------- الشروط ---------- */

const CONDITION_LABELS: Readonly<Record<ConditionId, string>> = {
  passport: 'جواز سفر ساري',
  no_fines: 'ما عليك مخالفات مفتوحة',
  no_ban: 'ما عليك منع سفر',
  funds: 'رصيد ٣٬٠٠٠ ر.س على الأقل',
  low_wealth: 'مجموع أموالك أقل من ٢٬٠٠٠ ر.س',
  low_income: 'دخلك آخر أسبوع أقل من ١٬٠٠٠ ر.س',
  no_recent_gift: 'ما حوّلت لأحد مبلغ كبير آخر أسبوع',
  support_gap: 'مر أسبوع على آخر دعم',
};

/** يُفحص عند العرض وعند التقديم وعند القرار، والأخير هو الحكم. */
async function checksOf(
  db: DbOrTrx,
  owner: Owner,
  service: CivicServiceDef,
  now: Date,
): Promise<RequirementDto[]> {
  const weekAgo = new Date(now.getTime() - 7 * DAY);
  const flow = async (kinds: readonly string[], sign: 1 | -1) => {
    const row = await db
      .selectFrom('ledger_postings as p')
      .innerJoin('bank_accounts as a', 'a.ledger_account_id', 'p.account_id')
      .select((eb) => eb.fn.sum<bigint | null>('p.amount_minor').as('total'))
      .where('a.character_id', '=', owner.characterId)
      .where('p.entry_kind', 'in', kinds as never)
      .where('p.posted_at', '>', weekAgo)
      .where('p.amount_minor', sign === 1 ? '>' : '<', 0n)
      .executeTakeFirst();
    return BigInt(row?.total ?? 0n) * BigInt(sign);
  };
  const met: Readonly<Record<ConditionId, () => Promise<boolean>>> = {
    passport: async () =>
      (await validDocument(db, owner.characterId, 'passport', 'SA', now)) !== undefined,
    no_fines: async () =>
      (await db
        .selectFrom('fines')
        .select('id')
        .where('character_id', '=', owner.characterId)
        .where('status', '=', 'open')
        .limit(1)
        .executeTakeFirst()) === undefined,
    no_ban: async () =>
      (await activeRestriction(db, owner.characterId, 'travel', now)) === undefined,
    funds: async () => (await wealthOf(db, owner, now)).cashMinor >= VISA_FUNDS_MINOR,
    low_wealth: async () => (await wealthOf(db, owner, now)).netMinor < SUPPORT.wealthMinor,
    low_income: async () =>
      (await flow(['salary', 'freelance_income', 'work_bonus', 'rent_income', 'dividend'], 1)) <
      SUPPORT.weekIncomeMinor,
    // النقل بين حساباته ما يصنع فقراً، والتحويل لغيره يُحسب.
    no_recent_gift: async () => (await flow(['transfer_out'], -1)) <= SUPPORT.giftMinor,
    support_gap: async () =>
      (await db
        .selectFrom('service_requests')
        .select('id')
        .where('character_id', '=', owner.characterId)
        .where('service', '=', 'support')
        .where('status', '=', 'accepted')
        .where('decided_at', '>', new Date(now.getTime() - SUPPORT.gapDays * DAY))
        .limit(1)
        .executeTakeFirst()) === undefined,
  };
  return Promise.all(
    service.needs.map(async (id) => ({ id, label: CONDITION_LABELS[id], met: await met[id]() })),
  );
}

const eligible = (checks: readonly RequirementDto[]) => checks.every((check) => check.met);

/* ---------- العرض ---------- */

function requestDto(row: RequestRow): ServiceRequestDto {
  return {
    id: row.id,
    reference: row.reference,
    service: row.service,
    name: CIVIC_SERVICES[row.service].name,
    status: row.status,
    feeMinor: row.fee_minor.toString(),
    checks: row.checks.map((check) => ({ ...check })),
    reason: row.reason,
    canAppeal: row.status === 'rejected' && row.appeals === 0,
    appealed: row.appeals > 0,
    submittedAt: row.submitted_at?.toISOString() ?? null,
    dueAt: row.status === 'review' ? (row.due_at?.toISOString() ?? null) : null,
    decidedAt: row.decided_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

export const fineDto = (row: FineRow, now: Date): FineDto => ({
  id: row.id,
  reference: row.reference,
  kind: row.kind,
  subject: row.subject,
  amountMinor: row.amount_minor.toString(),
  status: row.status,
  decision: row.decision,
  canDispute: row.status === 'open' && row.dispute_note === null && row.due_at > now,
  dueAt: row.due_at.toISOString(),
  createdAt: row.created_at.toISOString(),
  closedAt: row.closed_at?.toISOString() ?? null,
});

export async function government(deps: Deps, actor: PlayerActor) {
  const { db } = deps;
  const now = deps.clock.now();
  const [requests, documents, fines, restrictions] = await Promise.all([
    db
      .selectFrom('service_requests')
      .selectAll()
      .where('character_id', '=', actor.characterId)
      .orderBy('created_at', 'desc')
      .limit(40)
      .execute(),
    db
      .selectFrom('official_documents')
      .selectAll()
      .where('character_id', '=', actor.characterId)
      .where('status', '=', 'valid')
      .orderBy('created_at', 'desc')
      .execute(),
    db
      .selectFrom('fines')
      .selectAll()
      .where('character_id', '=', actor.characterId)
      .orderBy('created_at', 'desc')
      .limit(60)
      .execute(),
    db
      .selectFrom('restrictions')
      .selectAll()
      .where('character_id', '=', actor.characterId)
      .where('lifted_at', 'is', null)
      .where('ends_at', '>', now)
      .execute(),
  ]);
  const services: CivicServiceDto[] = [];
  for (const id of CIVIC_SERVICE_IDS) {
    const service = CIVIC_SERVICES[id];
    const checks = await checksOf(db, actor, service, now);
    const open = requests.find(
      (row) => row.service === id && (row.status === 'draft' || row.status === 'review'),
    );
    const document = documents.find(
      (row) => row.kind === service.document && row.country === service.country,
    );
    services.push({
      id,
      name: service.name,
      about: service.about,
      feeMinor: service.feeMinor.toString(),
      minutes: service.minutes,
      validDays: service.validDays,
      amountMinor: id === 'support' ? SUPPORT.amountMinor.toString() : null,
      document: document === undefined ? null : documentDto(document, now),
      checks,
      eligible: eligible(checks),
      open: open === undefined ? null : requestDto(open),
    });
  }
  return {
    services,
    requests: requests.map(requestDto),
    documents: documents.map((row) => documentDto(row, now)),
    fines: fines.map((row) => fineDto(row, now)),
    restrictions: restrictions.map((row) => ({
      id: row.id,
      kind: row.kind,
      reason: row.reason,
      startsAt: row.starts_at.toISOString(),
      endsAt: row.ends_at.toISOString(),
      caseId: row.case_id,
    })),
  };
}

/* ---------- الطلبات ---------- */

const reload = async (db: DbOrTrx, actor: PlayerActor, id: string) =>
  requestDto(
    found(
      await db
        .selectFrom('service_requests')
        .selectAll()
        .where('id', '=', id)
        .where('character_id', '=', actor.characterId)
        .executeTakeFirst(),
    ),
  );

/** يسدد الرسوم ويدخل الطلب للمراجعة. الشروط الناقصة ترفض التقديم قبل أي خصم. */
async function submit(trx: Trx, deps: Deps, actor: PlayerActor, row: RequestRow): Promise<void> {
  const now = deps.clock.now();
  const service = CIVIC_SERVICES[row.service];
  const checks = await checksOf(trx, actor, service, now);
  if (!eligible(checks)) {
    throw new AppError('NOT_ELIGIBLE', {
      missing: checks.filter((check) => !check.met).map((check) => check.label),
    });
  }
  const paid =
    service.feeMinor === 0n
      ? null
      : await pay(trx, deps, {
          owner: actor,
          amountMinor: service.feeMinor,
          kind: 'service_fee',
          entryKind: 'government_fee',
          subject: service.name,
          dedupeKey: `service:${row.id}`,
          currency: 'SAR',
          to: { system: 'treasury' },
        });
  await trx
    .updateTable('service_requests')
    .set({
      status: 'review',
      fee_minor: service.feeMinor,
      checks: json(checks),
      transaction_id: paid?.transactionId ?? null,
      submitted_at: now,
      due_at: new Date(now.getTime() + service.minutes * 60_000),
      updated_at: now,
    })
    .where('id', '=', row.id)
    .execute();
}

export async function requestService(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: { service: CivicServiceId; submit: boolean },
): Promise<ServiceRequestDto> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'government.request',
      key,
      request: input,
    },
    async (trx) => {
      await lockFor(trx, 'government', actor.characterId);
      const now = deps.clock.now();
      const open = await trx
        .selectFrom('service_requests')
        .selectAll()
        .where('character_id', '=', actor.characterId)
        .where('service', '=', input.service)
        .where('status', 'in', ['draft', 'review'])
        .executeTakeFirst();
      if (open !== undefined && (open.status === 'review' || !input.submit)) {
        throw new AppError('APPLIED_BEFORE', { id: open.id });
      }
      const row =
        open ??
        (await trx
          .insertInto('service_requests')
          .values({
            id: newId(deps),
            world_id: actor.worldId,
            reference: newReference(deps.random),
            character_id: actor.characterId,
            service: input.service,
            status: 'draft',
            checks: json(await checksOf(trx, actor, CIVIC_SERVICES[input.service], now)),
            created_at: now,
            updated_at: now,
          })
          .returningAll()
          .executeTakeFirstOrThrow());
      if (input.submit) await submit(trx, deps, actor, row);
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['government', 'balance'] },
      ]);
      return { id: row.id };
    },
  );
  return reload(deps.db, actor, id);
}

const lockRequest = async (trx: Trx, actor: PlayerActor, id: string) =>
  found(
    await trx
      .selectFrom('service_requests')
      .selectAll()
      .where('id', '=', id)
      .where('character_id', '=', actor.characterId)
      .forUpdate()
      .executeTakeFirst(),
  );

export async function submitRequest(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
): Promise<ServiceRequestDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'government.submit',
      key,
      request: id,
    },
    async (trx) => {
      const row = await lockRequest(trx, actor, id);
      if (row.status !== 'draft') throw new AppError('STAGE_PASSED');
      await submit(trx, deps, actor, row);
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['government', 'balance'] },
      ]);
      return {};
    },
  );
  return reload(deps.db, actor, id);
}

const refundFee = async (trx: Trx, deps: Deps, owner: Owner, row: RequestRow) => {
  if (row.fee_minor === 0n || row.status === 'draft') return;
  await receive(trx, deps, {
    owner,
    amountMinor: row.fee_minor,
    kind: 'service_refund',
    entryKind: 'refund',
    subject: `رسوم ${CIVIC_SERVICES[row.service].name}`,
    dedupeKey: `service-refund:${row.id}`,
    currency: 'SAR',
    from: { system: 'treasury' },
  });
};

export async function cancelRequest(deps: Deps, actor: PlayerActor, id: string): Promise<void> {
  await transact(deps, async (trx) => {
    const row = await lockRequest(trx, actor, id);
    if (row.status !== 'draft' && row.status !== 'review') throw new AppError('STAGE_PASSED');
    if (row.appeals === 0) await refundFee(trx, deps, actor, row);
    const now = deps.clock.now();
    await trx
      .updateTable('service_requests')
      .set({ status: 'cancelled', reason: 'سحبته بنفسك', decided_at: now, updated_at: now })
      .where('id', '=', id)
      .execute();
    await emit(trx, deps, actor.worldId, [
      { characterId: actor.characterId, types: ['government', 'balance'] },
    ]);
  });
}

export async function appealRequest(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  note: string,
): Promise<ServiceRequestDto> {
  await transact(deps, async (trx) => {
    const row = await lockRequest(trx, actor, id);
    if (row.status !== 'rejected' || row.appeals > 0) throw new AppError('STAGE_PASSED');
    await lockFor(trx, 'government', actor.characterId);
    const now = deps.clock.now();
    const other = await trx
      .selectFrom('service_requests')
      .select('id')
      .where('character_id', '=', actor.characterId)
      .where('service', '=', row.service)
      .where('status', 'in', ['draft', 'review'])
      .executeTakeFirst();
    if (other !== undefined) throw new AppError('APPLIED_BEFORE', { id: other.id });
    await trx
      .updateTable('service_requests')
      .set({
        status: 'review',
        appeals: 1,
        appeal_note: note,
        due_at: new Date(now.getTime() + CIVIC_SERVICES[row.service].minutes * 60_000),
        decided_at: null,
        updated_at: now,
      })
      .where('id', '=', id)
      .execute();
    await emit(trx, deps, actor.worldId, [
      { characterId: actor.characterId, types: ['government'] },
    ]);
  });
  return reload(deps.db, actor, id);
}

/** يصدر الوثيقة. التجديد قبل الانتهاء يمدد من نهاية الحالية. */
export async function issueDocument(
  trx: Trx,
  deps: Deps,
  owner: Owner,
  input: { kind: DocumentKind; country: 'SA' | 'AE' | 'GB'; days: number },
): Promise<string> {
  const now = deps.clock.now();
  const current = await trx
    .updateTable('official_documents')
    .set({ status: 'replaced' })
    .where('character_id', '=', owner.characterId)
    .where('kind', '=', input.kind)
    .where('country', '=', input.country)
    .where('status', '=', 'valid')
    .returning('expires_at')
    .executeTakeFirst();
  const from =
    current !== undefined && current.expires_at > now
      ? current.expires_at.getTime()
      : now.getTime();
  const id = newId(deps);
  await trx
    .insertInto('official_documents')
    .values({
      id,
      world_id: owner.worldId,
      character_id: owner.characterId,
      kind: input.kind,
      country: input.country,
      // صيغة ما تشبه أي وثيقة حقيقية.
      number: `SUMU-${input.kind.slice(0, 2).toUpperCase()}${randomDigits(deps.random, 7)}`,
      issued_at: now,
      expires_at: new Date(from + input.days * DAY),
      created_at: now,
    })
    .execute();
  return id;
}

async function decide(trx: Trx, deps: Deps, row: RequestRow): Promise<void> {
  const now = deps.clock.now();
  const owner = { worldId: row.world_id, characterId: row.character_id };
  const service = CIVIC_SERVICES[row.service];
  const checks = await checksOf(trx, owner, service, now);
  const missing = checks.filter((check) => !check.met);
  const accepted = missing.length === 0;
  let documentId: string | null = null;
  let link: string | undefined;
  if (accepted && service.document !== null && service.validDays !== null) {
    documentId = await issueDocument(trx, deps, owner, {
      kind: service.document,
      country: service.country,
      days: service.validDays,
    });
    link = 'documents';
  }
  if (accepted && row.service === 'support') {
    await receive(trx, deps, {
      owner,
      amountMinor: SUPPORT.amountMinor,
      kind: 'government_support',
      entryKind: 'support_payment',
      subject: service.name,
      dedupeKey: `support:${row.id}`,
      currency: 'SAR',
      from: { system: 'treasury' },
    });
  }
  // الرفض الأول يرجع الرسوم، والاعتراض بدون رسوم جديدة.
  if (!accepted && row.appeals === 0) await refundFee(trx, deps, owner, row);
  await trx
    .updateTable('service_requests')
    .set({
      status: accepted ? 'accepted' : 'rejected',
      checks: json(checks),
      reason: accepted
        ? 'كل الشروط مكتملة وقت القرار'
        : `شرط ناقص وقت القرار: ${missing.map((check) => check.label).join('، ')}`,
      document_id: documentId,
      decided_at: now,
      updated_at: now,
    })
    .where('id', '=', row.id)
    .execute();
  await notify(trx, deps, {
    ...owner,
    eventKey: `service:${row.id}:${row.appeals}`,
    kind: accepted ? 'service_done' : 'service_refused',
    subject: service.name,
    ...(accepted && row.service === 'support'
      ? { amountMinor: SUPPORT.amountMinor, currency: 'SAR' as const }
      : {}),
    link: {
      type: 'module',
      id: link === undefined ? 'government' : 'documents',
      ref: row.id,
    },
  });
  await emit(trx, deps, row.world_id, [
    { characterId: row.character_id, types: ['government', 'balance', 'notification'] },
  ]);
}

/* ---------- المخالفات ---------- */

export async function addFine(
  trx: Trx,
  deps: Deps,
  owner: Owner,
  input: {
    kind: string;
    subject: string;
    amountMinor: bigint;
    sourceKey: string;
    evidence?: FineEvidence;
  },
): Promise<void> {
  const now = deps.clock.now();
  const row = await trx
    .insertInto('fines')
    .values({
      id: newId(deps),
      world_id: owner.worldId,
      reference: newReference(deps.random),
      character_id: owner.characterId,
      kind: input.kind,
      subject: input.subject,
      source_key: input.sourceKey,
      amount_minor: input.amountMinor,
      evidence: json(input.evidence ?? {}),
      due_at: new Date(now.getTime() + FINE_DAYS * DAY),
      created_at: now,
    })
    .onConflict((oc) => oc.columns(['world_id', 'source_key']).doNothing())
    .returning('id')
    .executeTakeFirst();
  if (row === undefined) return;
  await notify(trx, deps, {
    ...owner,
    eventKey: `fine:${row.id}`,
    kind: 'fine',
    subject: input.subject,
    amountMinor: input.amountMinor,
    currency: 'SAR',
    link: { type: 'module', id: 'government', ref: 'fines' },
  });
}

const lockFine = async (trx: Trx, actor: PlayerActor, id: string) =>
  found(
    await trx
      .selectFrom('fines')
      .selectAll()
      .where('id', '=', id)
      .where('character_id', '=', actor.characterId)
      .forUpdate()
      .executeTakeFirst(),
  );

export async function payFine(deps: Deps, actor: PlayerActor, key: string, id: string) {
  return once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'government.fine',
      key,
      request: id,
    },
    async (trx) => {
      const row = await lockFine(trx, actor, id);
      if (row.status !== 'open') throw new AppError('STAGE_PASSED');
      const paid = await pay(trx, deps, {
        owner: actor,
        amountMinor: row.amount_minor,
        kind: 'fine',
        entryKind: 'fine',
        subject: row.subject,
        dedupeKey: `fine:${id}`,
        currency: 'SAR',
        to: { system: 'treasury' },
      });
      await trx
        .updateTable('fines')
        .set({ status: 'paid', transaction_id: paid.transactionId, closed_at: deps.clock.now() })
        .where('id', '=', id)
        .execute();
      if (row.due_at >= deps.clock.now()) {
        await recordCredit(trx, deps, actor.worldId, character(actor.characterId), {
          kind: 'fine_paid',
          subject: row.subject,
          sourceKey: `fine-paid:${id}`,
          source: { kind: 'fine', id },
          amountMinor: row.amount_minor,
          currency: 'SAR',
        });
      }
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['government', 'balance', 'banking'] },
      ]);
      return { entryId: paid.entryId, balanceMinor: paid.balanceMinor.toString() };
    },
  );
}

export async function disputeFine(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  note: string,
): Promise<void> {
  await transact(deps, async (trx) => {
    const row = await lockFine(trx, actor, id);
    if (row.status !== 'open' || row.dispute_note !== null) throw new AppError('STAGE_PASSED');
    const now = deps.clock.now();
    await trx
      .updateTable('fines')
      .set({
        status: 'disputed',
        dispute_note: note,
        dispute_due_at: new Date(now.getTime() + DISPUTE_MINUTES * 60_000),
      })
      .where('id', '=', id)
      .execute();
    await emit(trx, deps, actor.worldId, [
      { characterId: actor.characterId, types: ['government'] },
    ]);
  });
}

/** الاعتراض يُحكم من سجل الجهاز: كاميرا ما انفحصت بموعدها تلغي المخالفة. */
async function judgeFine(trx: Trx, deps: Deps, row: FineRow): Promise<void> {
  const now = deps.clock.now();
  const cancelled = row.evidence.cameraChecked === false;
  await trx
    .updateTable('fines')
    .set({
      status: cancelled ? 'cancelled' : 'open',
      decision: cancelled
        ? 'انلغت: الكاميرا ما انفحصت بموعدها، فقراءتها ما تُعتمد'
        : `ثابتة: الكاميرا مفحوصة وسجلت ${row.evidence.speed ?? '—'} في طريق حده ${row.evidence.limit ?? '—'}`,
      closed_at: cancelled ? now : null,
      dispute_due_at: null,
    })
    .where('id', '=', row.id)
    .execute();
  await notify(trx, deps, {
    worldId: row.world_id,
    characterId: row.character_id,
    eventKey: `fine-dispute:${row.id}`,
    kind: 'case_update',
    subject: cancelled ? 'اعتراضك انقبل والمخالفة انلغت' : 'اعتراضك انرفض والمخالفة باقية',
    link: { type: 'module', id: 'government', ref: 'fines' },
  });
  await emit(trx, deps, row.world_id, [
    { characterId: row.character_id, types: ['government', 'notification'] },
  ]);
}

/** حكم بإلغاء مخالفة. إن كانت مدفوعة يرجع مبلغها مرة وحدة. */
export async function cancelFine(
  trx: Trx,
  deps: Deps,
  id: string,
  decision: string,
): Promise<void> {
  const row = await trx
    .selectFrom('fines')
    .selectAll()
    .where('id', '=', id)
    .forUpdate()
    .executeTakeFirstOrThrow();
  if (row.status === 'cancelled') return;
  await trx
    .updateTable('fines')
    .set({ status: 'cancelled', decision, dispute_due_at: null, closed_at: deps.clock.now() })
    .where('id', '=', id)
    .execute();
  if (row.status !== 'paid') return;
  await receive(trx, deps, {
    owner: { worldId: row.world_id, characterId: row.character_id },
    amountMinor: row.amount_minor,
    kind: 'fine_refund',
    entryKind: 'refund',
    subject: row.subject,
    dedupeKey: `fine-refund:${id}`,
    currency: 'SAR',
    from: { system: 'treasury' },
  });
}

/** مهمة: قرارات الطلبات والاعتراضات التي حان وقتها. */
export async function decideRequests(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const batch = 25;
  const due = await trx
    .selectFrom('service_requests')
    .selectAll()
    .where('status', '=', 'review')
    .where('due_at', '<=', now)
    .orderBy('due_at')
    .limit(batch)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of due) {
    await attempt(
      trx,
      () => decide(trx, deps, row),
      (error) => {
        throw error;
      },
    );
  }
  const disputes = await trx
    .selectFrom('fines')
    .selectAll()
    .where('status', '=', 'disputed')
    .where('dispute_due_at', '<=', now)
    .orderBy('dispute_due_at')
    .limit(batch)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of disputes) await judgeFine(trx, deps, row);
  return due.length === batch || disputes.length === batch;
}

/** عدد المخالفات المفتوحة المتأخرة عن مهلتها، يقرأها السجل الائتماني. */
export const overdueFines = async (db: DbOrTrx, characterId: string, now: Date) =>
  Number(
    (
      await db
        .selectFrom('fines')
        .select(sql<string>`count(*)`.as('count'))
        .where('character_id', '=', characterId)
        .where('status', '=', 'open')
        .where('due_at', '<', now)
        .executeTakeFirstOrThrow()
    ).count,
  );
