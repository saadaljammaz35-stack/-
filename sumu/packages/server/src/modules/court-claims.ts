/**
 * موضوعات الدعاوى: من أي سجل تبدأ، ومن الخصم، وكيف يُحكم فيها من الوقائع (القسم 24).
 * كل موضوع يقرأ جداوله الأصلية وقت الحكم، فالسداد أو التغيير بعد الرفع يدخل في الحساب.
 */
import {
  basisPoints,
  type ClaimKind,
  type CurrencyCode,
  formatMinor,
  goodOf,
  type Judgement,
  judgeBuildingDelay,
  judgeDebt,
  judgeDoubleTransfer,
  judgeFine,
  judgeHiddenAccident,
  judgeLateFee,
  judgeShipment,
  type JusticePolicy,
} from '@sumu/economy';
import { type Selectable, sql } from 'kysely';
import type { CasePartyKind } from '../db/justice-tables.ts';
import type { DB } from '../db/schema.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { found, invariant } from '../errors.ts';
import { answerDelay, delayDue, projectForCourt } from './construction.ts';
import { cancelFine } from './government.ts';
import { instalmentFacts, returnLateFees } from './loans.ts';
import { type PartyRef, settle } from './party.ts';

export type CaseRow = Selectable<DB['court_cases']>;
export type EvidenceRow = Selectable<DB['court_evidence']>;
type Facts = Record<string, string | number | boolean | null>;

export interface EvidenceInput {
  readonly kind: string;
  readonly refId: string;
  readonly title: string;
  readonly detail: string;
  readonly at: Date;
  readonly facts?: Facts;
}
export interface Opening {
  readonly claim: ClaimKind;
  readonly subjectId: string;
  readonly title: string;
  readonly defendant: {
    readonly kind: CasePartyKind;
    readonly id: string | null;
    readonly name: string;
  };
  readonly currency: CurrencyCode;
  readonly askedMinor: bigint;
  readonly at: Date;
  readonly evidence: readonly EvidenceInput[];
}

interface Search {
  readonly db: DbOrTrx;
  readonly worldId: string;
  readonly party: PartyRef;
  readonly now: Date;
  readonly policy: JusticePolicy;
  /** سجل بعينه، أو كل ما يصلح للدعوى حين لا يُحدد. */
  readonly subjectId?: string;
}

const DAY = 86_400_000;
const FILE_DAYS = 14;
const ago = (now: Date, days: number) => new Date(now.getTime() - days * DAY);
const system = (name: string) => ({ kind: 'system' as const, id: null, name });

/* ---------- الراتب والإيجار ---------- */

async function debts(kind: 'wages' | 'rent', input: Search): Promise<Opening[]> {
  const { db, worldId, party, policy, subjectId } = input;
  let query = db
    .selectFrom('company_claims as q')
    .innerJoin('companies as c', 'c.id', 'q.company_id')
    .select([
      'q.id',
      'q.subject',
      'q.amount_minor',
      'q.paid_minor',
      'q.created_at',
      'c.id as company_id',
      'c.name',
      'c.currency',
    ])
    .where('q.world_id', '=', worldId)
    .where('q.kind', '=', kind)
    .where('q.status', '=', 'open')
    .where('q.creditor_kind', '=', party.kind)
    .where('q.creditor_id', '=', party.id);
  if (subjectId !== undefined) query = query.where('q.id', '=', subjectId);
  const rows = await query.orderBy('q.created_at').limit(20).execute();
  return rows.map((row) => {
    const left = row.amount_minor - row.paid_minor;
    return {
      claim: kind,
      subjectId: row.id,
      title: row.subject,
      defendant: { kind: 'company', id: row.company_id, name: row.name },
      currency: row.currency,
      askedMinor: left + basisPoints(left, BigInt(policy.lateBps)),
      at: row.created_at,
      evidence: [
        {
          kind: 'claim',
          refId: row.id,
          title: kind === 'wages' ? 'كشف المستحقات' : 'مطالبة الإيجار',
          detail: `المستحق ${formatMinor(row.amount_minor, row.currency)} والمدفوع ${formatMinor(row.paid_minor, row.currency)}`,
          at: row.created_at,
        },
      ],
    };
  });
}

async function judgeDebtCase(db: DbOrTrx, row: CaseRow, policy: JusticePolicy): Promise<Judgement> {
  const claim = await db
    .selectFrom('company_claims')
    .selectAll()
    .where('id', '=', row.subject_id)
    .executeTakeFirst();
  const open = claim?.status === 'open';
  return judgeDebt({
    policy,
    currency: row.currency,
    dueMinor: claim?.amount_minor ?? 0n,
    leftMinor: open ? claim.amount_minor - claim.paid_minor : 0n,
    what: row.claim === 'wages' ? 'راتب' : 'إيجار',
  });
}

/* ---------- الشحنة ---------- */

async function shipments({
  db,
  worldId,
  party,
  now,
  policy,
  subjectId,
}: Search): Promise<Opening[]> {
  let query = db
    .selectFrom('shipments')
    .selectAll()
    .where('world_id', '=', worldId)
    .where('source', 'in', ['international', 'local'])
    .where('status', 'in', ['arrived', 'received'])
    .where('arrived_at', '>=', ago(now, FILE_DAYS))
    .where((eb) => eb.or([eb('delay_minutes', '>', 0), eb('damaged', '>', 0)]))
    .where(party.kind === 'company' ? 'buyer_company' : 'buyer_character', '=', party.id);
  if (subjectId !== undefined) query = query.where('id', '=', subjectId);
  const rows = await query.orderBy('arrived_at', 'desc').limit(20).execute();
  return rows.flatMap((row) => {
    const damage =
      row.damaged > 0 && !row.insured
        ? (row.goods_minor * BigInt(row.damaged)) / BigInt(row.quantity)
        : 0n;
    const delay = row.delay_minutes > policy.shipmentToleranceMinutes ? row.shipping_minor : 0n;
    const asked = damage + delay;
    if (asked <= 0n) return [];
    return [
      {
        claim: 'shipment' as const,
        subjectId: row.id,
        title: `شحنة ${goodOf(row.good_id)?.name ?? row.good_id} ${row.reference}`,
        defendant: system(row.seller_name),
        currency: row.currency,
        askedMinor: asked,
        at: row.arrived_at ?? row.created_at,
        evidence: [
          {
            kind: 'shipment',
            refId: row.id,
            title: `سجل الشحنة ${row.reference}`,
            detail: `تأخير ${row.delay_minutes} دقيقة، تالف ${row.damaged} من ${row.quantity}، ${row.insured ? 'مؤمّنة' : 'بدون تأمين'}`,
            at: row.arrived_at ?? row.created_at,
          },
        ],
      },
    ];
  });
}

async function judgeShipmentCase(
  db: DbOrTrx,
  row: CaseRow,
  policy: JusticePolicy,
): Promise<Judgement> {
  const item = found(
    await db
      .selectFrom('shipments')
      .selectAll()
      .where('id', '=', row.subject_id)
      .executeTakeFirst(),
  );
  return judgeShipment({
    policy,
    currency: item.currency,
    quantity: item.quantity,
    damaged: item.damaged,
    delayMinutes: item.delay_minutes,
    insured: item.insured,
    goodsMinor: item.goods_minor,
    shippingMinor: item.shipping_minor,
  });
}

/* ---------- الحادث المخفي ---------- */

const OWNER_CHANGES = ['bought', 'sold', 'auctioned'] as const;
const saleOf = (db: DbOrTrx, id: string) =>
  db
    .selectFrom('trades as t')
    .innerJoin('listings as l', 'l.id', 't.listing_id')
    .select([
      't.id',
      't.created_at',
      't.total_minor',
      't.buyer_kind',
      't.buyer_id',
      'l.asset_id',
      'l.title',
      'l.detail',
      'l.currency',
      'l.seller_kind',
      'l.seller_id',
      'l.seller_name',
    ])
    .where('t.id', '=', id)
    .where('l.asset_kind', '=', 'vehicle')
    .executeTakeFirst();

/** حوادث المركبة قبل البيع، ومتى صارت بيد البائع. */
async function accidentsBefore(db: DbOrTrx, vehicleId: string, soldAt: Date) {
  const [rows, owned] = await Promise.all([
    db
      .selectFrom('vehicle_history')
      .select(['id', 'detail', 'created_at'])
      .where('vehicle_id', '=', vehicleId)
      .where('kind', '=', 'accident')
      .where('created_at', '<', soldAt)
      .orderBy('created_at', 'desc')
      .execute(),
    db
      .selectFrom('vehicle_history')
      .select('created_at')
      .where('vehicle_id', '=', vehicleId)
      .where('kind', 'in', [...OWNER_CHANGES])
      .where('created_at', '<', soldAt)
      .orderBy('created_at', 'desc')
      .limit(1)
      .executeTakeFirst(),
  ]);
  return { rows, ownedAt: owned?.created_at ?? null };
}
const damageIn = (detail: string | null) => Number(/(\d+)%/.exec(detail ?? '')?.[1] ?? 0);
const inspectedBefore = async (db: DbOrTrx, vehicleId: string, characterId: string, at: Date) =>
  (await db
    .selectFrom('vehicle_history')
    .select('id')
    .where('vehicle_id', '=', vehicleId)
    .where('event_key', '=', `inspect:${characterId}`)
    .where('created_at', '<', at)
    .executeTakeFirst()) !== undefined;

async function hiddenAccidents({ db, worldId, party, now, subjectId }: Search): Promise<Opening[]> {
  let query = db
    .selectFrom('trades as t')
    .innerJoin('listings as l', 'l.id', 't.listing_id')
    .select('t.id')
    .where('t.world_id', '=', worldId)
    .where('l.asset_kind', '=', 'vehicle')
    .where('t.buyer_kind', '=', party.kind)
    .where('t.buyer_id', '=', party.id)
    .where('t.created_at', '>=', ago(now, FILE_DAYS));
  if (subjectId !== undefined) query = query.where('t.id', '=', subjectId);
  const openings: Opening[] = [];
  for (const { id } of await query.orderBy('t.created_at', 'desc').limit(10).execute()) {
    const sale = await saleOf(db, id);
    if (sale === undefined) continue;
    const { rows } = await accidentsBefore(db, sale.asset_id, sale.created_at);
    if (subjectId === undefined && rows.length === 0) continue;
    openings.push({
      claim: 'hidden_accident',
      subjectId: id,
      title: `شراء ${sale.title}`,
      defendant: { kind: sale.seller_kind, id: sale.seller_id, name: sale.seller_name },
      currency: sale.currency,
      askedMinor: (sale.total_minor * 40n) / 100n,
      at: sale.created_at,
      evidence: [
        {
          kind: 'trade',
          refId: id,
          title: `عقد بيع ${sale.title}`,
          detail:
            sale.detail === ''
              ? `الثمن ${formatMinor(sale.total_minor, sale.currency)}، والإعلان بدون وصف`
              : `الثمن ${formatMinor(sale.total_minor, sale.currency)}، ووصف الإعلان: ${sale.detail.slice(0, 160)}`,
          at: sale.created_at,
        },
      ],
    });
  }
  return openings;
}

async function judgeAccidentCase(
  db: DbOrTrx,
  row: CaseRow,
  evidence: readonly EvidenceRow[],
): Promise<Judgement> {
  const sale = found(await saleOf(db, row.subject_id));
  const { rows, ownedAt } = await accidentsBefore(db, sale.asset_id, sale.created_at);
  const filed = new Set(
    evidence.filter((item) => item.kind === 'vehicle_history').map((item) => item.ref_id),
  );
  const proven = rows.filter((item) => filed.has(item.id));
  const known = proven.filter((item) => ownedAt === null || item.created_at >= ownedAt);
  return judgeHiddenAccident({
    currency: row.currency,
    priceMinor: sale.total_minor,
    accidents: (known.length > 0 ? known : proven).map((item) => ({
      damagePct: damageIn(item.detail),
    })),
    disclosed:
      /حادث|صدم|ضرر|مصدوم/.test(sale.detail) ||
      (sale.buyer_kind === 'character' &&
        (await inspectedBefore(db, sale.asset_id, sale.buyer_id, sale.created_at))),
    sellerKnew: known.length > 0,
  });
}

/* ---------- الحوالة المكررة ---------- */

const transferText = (amount: bigint, currency: CurrencyCode, name: string) =>
  `${formatMinor(amount, currency)} إلى ${name}`;

async function doubleTransfers({
  db,
  worldId,
  party,
  now,
  policy,
  subjectId,
}: Search): Promise<Opening[]> {
  if (party.kind !== 'character') return [];
  let query = db
    .selectFrom('transfers as t')
    .innerJoin('characters as r', 'r.id', 't.receiver_id')
    .select([
      't.id',
      't.reference',
      't.amount_minor',
      't.currency',
      't.posted_at',
      't.receiver_id',
      'r.display_name',
    ])
    .where('t.world_id', '=', worldId)
    .where('t.sender_id', '=', party.id)
    .where('t.status', '=', 'posted')
    .where('t.posted_at', '>=', ago(now, 7));
  query =
    subjectId === undefined
      ? query.where(({ exists, selectFrom }) =>
          exists(
            selectFrom('transfers as p')
              .select('p.id')
              .whereRef('p.sender_id', '=', 't.sender_id')
              .whereRef('p.receiver_id', '=', 't.receiver_id')
              .whereRef('p.amount_minor', '=', 't.amount_minor')
              .where('p.status', '=', 'posted')
              .whereRef('p.posted_at', '<', 't.posted_at')
              .where(
                sql<boolean>`p.posted_at >= t.posted_at - make_interval(mins => ${policy.repeatMinutes})`,
              ),
          ),
        )
      : query.where('t.id', '=', subjectId);
  const rows = await query.orderBy('t.posted_at', 'desc').limit(10).execute();
  return rows.map((row) => {
    const at = row.posted_at ?? now;
    return {
      claim: 'double_transfer',
      subjectId: row.id,
      title: `حوالة ${row.reference}`,
      defendant: { kind: 'character', id: row.receiver_id, name: row.display_name },
      currency: row.currency,
      askedMinor: row.amount_minor,
      at,
      evidence: [
        {
          kind: 'transfer',
          refId: row.id,
          title: `الحوالة ${row.reference}`,
          detail: transferText(row.amount_minor, row.currency, row.display_name),
          at,
        },
      ],
    };
  });
}

async function judgeTransferCase(
  db: DbOrTrx,
  row: CaseRow,
  evidence: readonly EvidenceRow[],
  policy: JusticePolicy,
): Promise<Judgement> {
  const subject = found(
    await db
      .selectFrom('transfers')
      .selectAll()
      .where('id', '=', row.subject_id)
      .executeTakeFirst(),
  );
  const filed = evidence
    .filter((item) => item.kind === 'transfer' && item.ref_id !== subject.id)
    .map((item) => item.ref_id);
  const others =
    filed.length === 0
      ? []
      : await db
          .selectFrom('transfers')
          .select('posted_at')
          .where('id', 'in', filed)
          .where('sender_id', '=', subject.sender_id)
          .where('receiver_id', '=', subject.receiver_id)
          .where('amount_minor', '=', subject.amount_minor)
          .where('status', '=', 'posted')
          .execute();
  const base = subject.posted_at?.getTime() ?? 0;
  const gaps = others.map((item) =>
    Math.round(Math.abs(base - (item.posted_at?.getTime() ?? 0)) / 60_000),
  );
  return judgeDoubleTransfer({
    policy,
    currency: row.currency,
    amountMinor: subject.amount_minor,
    gapMinutes: gaps.length === 0 ? null : Math.min(...gaps),
    deals: evidence.filter((item) => item.kind === 'trade' && item.side === 'defendant').length,
  });
}

/* ---------- غرامة التأخير ---------- */

async function lateFees({ db, worldId, party, now, subjectId }: Search): Promise<Opening[]> {
  let query = db
    .selectFrom('loans as l')
    .innerJoin('banks as b', 'b.id', 'l.bank_id')
    .select(['l.id', 'l.title', 'l.reference', 'l.currency', 'l.updated_at', 'b.name_ar'])
    .where('l.world_id', '=', worldId)
    .where('l.borrower_kind', '=', party.kind)
    .where('l.borrower_id', '=', party.id)
    .where((eb) => eb.or([eb('l.closed_at', 'is', null), eb('l.closed_at', '>=', ago(now, 30))]))
    .where(({ exists, selectFrom }) =>
      exists(
        selectFrom('loan_instalments as i')
          .select('i.no')
          .whereRef('i.loan_id', '=', 'l.id')
          .where('i.late_fee_minor', '>', 0n),
      ),
    );
  if (subjectId !== undefined) query = query.where('l.id', '=', subjectId);
  const openings: Opening[] = [];
  for (const row of await query.limit(10).execute()) {
    const facts = await instalmentFacts(db, row.id);
    const fee = facts.reduce((sum, item) => sum + item.feeMinor, 0n);
    if (fee <= 0n) continue;
    openings.push({
      claim: 'late_fee',
      subjectId: row.id,
      title: `${row.title} ${row.reference}`,
      defendant: system(row.name_ar),
      currency: row.currency,
      askedMinor: fee,
      at: row.updated_at,
      evidence: [
        {
          kind: 'loan',
          refId: row.id,
          title: 'كشف الأقساط ورصيدك وقت الموعد',
          detail: `غرامات التأخير ${formatMinor(fee, row.currency)}`,
          at: row.updated_at,
        },
      ],
    });
  }
  return openings;
}

async function judgeFeeCase(db: DbOrTrx, row: CaseRow): Promise<Judgement> {
  const facts = await instalmentFacts(db, row.subject_id);
  const [first] = facts;
  if (first === undefined)
    return { outcome: 'refused', awardMinor: 0n, reasons: ['ما بقي على التمويل غرامة تأخير'] };
  // القسط الذي كفاه الرصيد وقته غرامته ترجع، وغيره بمحلها.
  const wronged = facts.filter((item) => item.hadMinor >= item.needMinor);
  const pick = wronged[0] ?? first;
  return judgeLateFee({
    currency: row.currency,
    feeMinor: (wronged.length > 0 ? wronged : [pick]).reduce(
      (sum, item) => sum + item.feeMinor,
      0n,
    ),
    needMinor: pick.needMinor,
    hadMinor: pick.hadMinor,
  });
}

/* ---------- تأخير المقاول ---------- */

async function buildingDelays({ db, worldId, party, now, subjectId }: Search): Promise<Opening[]> {
  let query = db
    .selectFrom('construction_projects as p')
    .select(['p.id', 'p.reference', 'p.currency', 'p.closed_at'])
    .where('p.world_id', '=', worldId)
    .where('p.owner_kind', '=', party.kind)
    .where('p.owner_id', '=', party.id)
    .where('p.status', '=', 'done')
    .where('p.closed_at', '>=', ago(now, FILE_DAYS))
    .where(({ exists, selectFrom }) =>
      exists(
        selectFrom('construction_stages as s')
          .select('s.stage')
          .whereRef('s.project_id', '=', 'p.id')
          .where('s.delay_fault', 'is not', null)
          .where('s.objection_result', 'is', null),
      ),
    );
  if (subjectId !== undefined) query = query.where('p.id', '=', subjectId);
  const openings: Opening[] = [];
  for (const row of await query.limit(10).execute()) {
    const project = await projectForCourt(db, row.id);
    const late = project.stages.filter(
      (stage) => stage.delay_fault !== null && stage.objection_result === null,
    );
    let asked = 0n;
    for (const stage of late) asked += await delayDue(db, stage, now);
    const at = row.closed_at ?? now;
    openings.push({
      claim: 'building_delay',
      subjectId: row.id,
      title: `مشروع ${row.reference}`,
      defendant: system(project.contractor),
      currency: row.currency,
      askedMinor: asked,
      at,
      evidence: [
        {
          kind: 'project',
          refId: row.id,
          title: 'سجل الموقع والعقد الموقّع',
          detail: late
            .map((stage) => `${stage.delay_reason ?? ''} (${stage.delay_minutes} دقيقة)`)
            .join('، '),
          at,
        },
      ],
    });
  }
  return openings;
}

async function judgeDelayCase(db: DbOrTrx, row: CaseRow, now: Date): Promise<Judgement> {
  const { stages } = await projectForCourt(db, row.subject_id);
  const late = stages.filter(
    (stage) => stage.delay_fault !== null && stage.objection_result === null,
  );
  const guilty = late.filter((stage) => stage.delay_fault === 'contractor');
  const pick = guilty[0] ?? late[0];
  if (pick === undefined)
    return { outcome: 'refused', awardMinor: 0n, reasons: ['كل تأخيرات المشروع انبتّ فيها من قبل'] };
  let deduction = 0n;
  for (const stage of guilty) deduction += await delayDue(db, stage, now);
  return judgeBuildingDelay({
    currency: row.currency,
    fault: pick.delay_fault ?? 'weather',
    reason: pick.delay_reason ?? '',
    minutes: (guilty.length > 0 ? guilty : [pick]).reduce(
      (sum, stage) => sum + stage.delay_minutes,
      0,
    ),
    deductionMinor: deduction,
  });
}

/* ---------- المخالفة ---------- */

async function fineReviews({ db, worldId, party, subjectId }: Search): Promise<Opening[]> {
  if (party.kind !== 'character') return [];
  let query = db
    .selectFrom('fines')
    .selectAll()
    .where('world_id', '=', worldId)
    .where('character_id', '=', party.id)
    .where('status', '=', 'open')
    .where('dispute_note', 'is not', null)
    .where('dispute_due_at', 'is', null);
  if (subjectId !== undefined) query = query.where('id', '=', subjectId);
  const rows = await query.orderBy('created_at', 'desc').limit(10).execute();
  return rows.map((row) => ({
    claim: 'fine_review',
    subjectId: row.id,
    title: row.subject,
    defendant: system('المرور'),
    currency: 'SAR',
    askedMinor: row.amount_minor,
    at: row.created_at,
    evidence: [
      {
        kind: 'fine',
        refId: row.id,
        title: `سجل الجهاز للمخالفة ${row.reference}`,
        detail: row.decision ?? row.subject,
        at: row.created_at,
      },
    ],
  }));
}

async function judgeFineCase(db: DbOrTrx, row: CaseRow, policy: JusticePolicy): Promise<Judgement> {
  const fine = found(
    await db.selectFrom('fines').selectAll().where('id', '=', row.subject_id).executeTakeFirst(),
  );
  return judgeFine({
    policy,
    amountMinor: fine.amount_minor,
    speed: fine.evidence.speed ?? null,
    limit: fine.evidence.limit ?? null,
    cameraChecked: fine.evidence.cameraChecked !== false,
  });
}

/* ---------- الواجهة ---------- */

const FINDERS: Readonly<Record<ClaimKind, (input: Search) => Promise<Opening[]>>> = {
  wages: (input) => debts('wages', input),
  rent: (input) => debts('rent', input),
  shipment: shipments,
  hidden_accident: hiddenAccidents,
  double_transfer: doubleTransfers,
  late_fee: lateFees,
  building_delay: buildingDelays,
  fine_review: fineReviews,
  // الدعوى الجزائية ترفعها النيابة من تحقيق، مو من لاعب.
  conduct: () => Promise.resolve([]),
};

/** ما يقدر الطرف يرفع عليه دعوى الحين، أو سجل بعينه إن حُدد. */
export async function findOpenings(
  input: Search & { readonly claim?: ClaimKind },
): Promise<Opening[]> {
  if (input.claim !== undefined) return FINDERS[input.claim](input);
  const all: Opening[] = [];
  for (const find of Object.values(FINDERS)) all.push(...(await find(input)));
  return all.sort((a, b) => b.at.getTime() - a.at.getTime());
}

/** حكم أي موضوع من ملفه وسجلاته. الجزائي له عقوبته في `courts.ts`. */
export async function judgeCase(
  db: DbOrTrx,
  row: CaseRow,
  evidence: readonly EvidenceRow[],
  policy: JusticePolicy,
  now: Date,
): Promise<Judgement> {
  switch (row.claim) {
    case 'wages':
    case 'rent':
      return judgeDebtCase(db, row, policy);
    case 'shipment':
      return judgeShipmentCase(db, row, policy);
    case 'hidden_accident':
      return judgeAccidentCase(db, row, evidence);
    case 'double_transfer':
      return judgeTransferCase(db, row, evidence, policy);
    case 'late_fee':
      return judgeFeeCase(db, row);
    case 'building_delay':
      return judgeDelayCase(db, row, now);
    case 'fine_review':
      return judgeFineCase(db, row, policy);
    case 'conduct':
      return { outcome: 'refused', awardMinor: 0n, reasons: [] };
  }
}

/** تنفيذ الحكم على جهة نظام بنفس اللحظة. يعيد ما وصل المدعي أو سقط عنه. */
export async function enforceOnSystem(trx: Trx, deps: Deps, row: CaseRow): Promise<bigint> {
  const now = deps.clock.now();
  const awardMinor = row.award_minor ?? 0n;
  const plaintiff = plaintiffRef(row);
  invariant(plaintiff !== null, 'system verdict needs a plaintiff');
  if (row.claim === 'late_fee') {
    return returnLateFees(trx, deps, row.subject_id, row.reference);
  }
  if (row.claim === 'fine_review') {
    await cancelFine(trx, deps, row.subject_id, `انلغت بحكم القضية ${row.reference}`);
    return awardMinor;
  }
  if (row.claim === 'building_delay') {
    const { project, stages } = await projectForCourt(trx, row.subject_id);
    let total = 0n;
    let current = project;
    for (const stage of stages) {
      if (stage.delay_fault !== 'contractor' || stage.objection_result !== null) continue;
      const back = await answerDelay(trx, deps, current, stage, `حكم القضية ${row.reference}`, now);
      current = { ...current, paid_minor: current.paid_minor - back };
      total += back;
    }
    return total;
  }
  await settle(trx, deps, {
    worldId: row.world_id,
    kind: 'verdict',
    dedupeKey: `verdict:${row.id}:0`,
    currency: row.currency,
    from: { system: 'market' },
    to: plaintiff,
    amountMinor: awardMinor,
    fromKind: 'settlement_out',
    toKind: 'settlement_in',
    subject: `حكم ${row.reference}: ${row.title}`,
  });
  return awardMinor;
}

export const plaintiffRef = (row: CaseRow): PartyRef | null =>
  row.plaintiff_kind === 'system' || row.plaintiff_id === null
    ? null
    : { kind: row.plaintiff_kind, id: row.plaintiff_id };
export const defendantRef = (row: CaseRow): PartyRef | null =>
  row.defendant_kind === 'system' || row.defendant_id === null
    ? null
    : { kind: row.defendant_kind, id: row.defendant_id };

/* ---------- الأدلة ---------- */

/**
 * سجلات الطرف التي تنفع في القضية. نفس الاستعلام يعرضها ويتحقق منها عند الإضافة،
 * فما يدخل الملف سجل ما له حق فيه، ولا يعرف الطرف وجود سجل غيره.
 */
export async function recordsOf(
  db: DbOrTrx,
  row: CaseRow,
  party: PartyRef,
  now: Date,
  only?: { readonly kind: string; readonly refId: string },
): Promise<EvidenceInput[]> {
  const items: EvidenceInput[] = [];
  const wants = (kind: string) => only === undefined || only.kind === kind;
  const rival = party.id === row.plaintiff_id ? defendantRef(row) : plaintiffRef(row);

  if (wants('transfer') && party.kind === 'character' && rival?.kind === 'character') {
    let query = db
      .selectFrom('transfers as t')
      .innerJoin('characters as r', 'r.id', 't.receiver_id')
      .select([
        't.id',
        't.reference',
        't.amount_minor',
        't.currency',
        't.posted_at',
        'r.display_name',
      ])
      .where('t.status', '=', 'posted')
      .where('t.posted_at', '>=', ago(now, 30))
      .where((eb) =>
        eb.or([
          eb.and([eb('t.sender_id', '=', party.id), eb('t.receiver_id', '=', rival.id)]),
          eb.and([eb('t.sender_id', '=', rival.id), eb('t.receiver_id', '=', party.id)]),
        ]),
      );
    if (only !== undefined) query = query.where('t.id', '=', only.refId);
    for (const item of await query.orderBy('t.posted_at', 'desc').limit(15).execute()) {
      items.push({
        kind: 'transfer',
        refId: item.id,
        title: `الحوالة ${item.reference}`,
        detail: transferText(item.amount_minor, item.currency, item.display_name),
        at: item.posted_at ?? now,
      });
    }
  }

  if (wants('trade') && rival !== null) {
    let query = db
      .selectFrom('trades as t')
      .innerJoin('listings as l', 'l.id', 't.listing_id')
      .select(['t.id', 't.created_at', 't.total_minor', 'l.title', 'l.currency'])
      .where('t.created_at', '>=', ago(now, 30))
      .where((eb) =>
        eb.or([
          eb.and([eb('t.buyer_id', '=', party.id), eb('l.seller_id', '=', rival.id)]),
          eb.and([eb('t.buyer_id', '=', rival.id), eb('l.seller_id', '=', party.id)]),
        ]),
      );
    if (only !== undefined) query = query.where('t.id', '=', only.refId);
    for (const item of await query.orderBy('t.created_at', 'desc').limit(15).execute()) {
      items.push({
        kind: 'trade',
        refId: item.id,
        title: `صفقة ${item.title}`,
        detail: formatMinor(item.total_minor, item.currency),
        at: item.created_at,
      });
    }
  }

  if (wants('vehicle_history') && row.claim === 'hidden_accident') {
    const sale = await saleOf(db, row.subject_id);
    if (sale !== undefined) {
      let query = db
        .selectFrom('vehicle_history')
        .select(['id', 'kind', 'detail', 'created_at'])
        .where('vehicle_id', '=', sale.asset_id)
        .where('kind', 'in', ['accident', 'repaired', 'inspected']);
      if (only !== undefined) query = query.where('id', '=', only.refId);
      for (const item of await query.orderBy('created_at', 'desc').limit(15).execute()) {
        items.push({
          kind: 'vehicle_history',
          refId: item.id,
          title: { accident: 'سجل حادث', repaired: 'سجل إصلاح', inspected: 'تقرير فحص' }[
            item.kind as 'accident' | 'repaired' | 'inspected'
          ],
          detail: item.detail ?? '—',
          at: item.created_at,
        });
      }
    }
  }

  if (wants('entry')) {
    const accounts =
      party.kind === 'character'
        ? db
            .selectFrom('bank_accounts')
            .select('ledger_account_id as id')
            .where('character_id', '=', party.id)
        : db.selectFrom('companies').select('ledger_account_id as id').where('id', '=', party.id);
    const ids = (await accounts.execute()).flatMap((item) => (item.id === null ? [] : [item.id]));
    if (ids.length > 0) {
      let query = db
        .selectFrom('ledger_postings')
        .select(['transaction_id', 'amount_minor', 'currency', 'subject', 'posted_at'])
        .where('account_id', 'in', ids)
        .where('posted_at', '>=', ago(now, 30));
      if (only !== undefined) query = query.where('transaction_id', '=', only.refId);
      for (const item of await query.orderBy('id', 'desc').limit(12).execute()) {
        if (items.some((known) => known.kind === 'entry' && known.refId === item.transaction_id)) {
          continue;
        }
        items.push({
          kind: 'entry',
          refId: item.transaction_id,
          title: item.subject ?? 'حركة من الكشف',
          detail: formatMinor(item.amount_minor, item.currency),
          at: item.posted_at,
        });
      }
    }
  }
  return items;
}
