/**
 * السجل الائتماني (القسم 11). سجل إضافة فقط لكل شخص وشركة، والدرجة تُحسب منه بنسخة قواعد مركزية.
 * الاعتراض يُحكم من السجلات نفسها، والحدث الملغى يبقى ظاهراً «ملغى» بدون أثر.
 */
import type { CreditDto, CreditEventDto } from '@sumu/contracts';
import {
  CREDIT_MAX,
  CREDIT_MIN,
  creditStanding,
  type CreditEventKind,
  type CreditGrade,
  type CreditPolicy,
  type CreditStanding,
  debtRatioBps,
  toRiyals,
} from '@sumu/economy';
import type { Selectable } from 'kysely';
import { transact } from '../db/tx.ts';
import type { DB } from '../db/schema.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { access, equityOf } from './companies.ts';
import { recordCredit } from './credit-log.ts';
import { emit } from './events.ts';
import { wealthOf } from './finance.ts';
import { character, company as firm, eventsFor, type PartyRef } from './party.ts';
import type { PlayerActor } from './players.ts';
import { setting } from './settings.ts';

export const GRADE_NAME: Readonly<Record<CreditGrade, string>> = {
  new: 'سجل جديد',
  troubled: 'متعثر',
  weak: 'ضعيف',
  fair: 'مقبول',
  good: 'جيد',
  very_good: 'جيد جداً',
  excellent: 'ممتاز',
};

type EventRow = Selectable<DB['credit_events']>;

/* ---------- القراءة ---------- */

/** أصل التمويلات القائمة بالريال، وعدد المتأخر والمتعثر منها. */
export async function debtOf(db: DbOrTrx, party: PartyRef, now: Date) {
  const rows = await db
    .selectFrom('loans')
    .select(['currency', 'status', 'principal_minor', 'paid_principal'])
    .where('borrower_kind', '=', party.kind)
    .where('borrower_id', '=', party.id)
    .where('status', 'not in', ['closed', 'written_off'])
    .execute();
  return {
    debtMinor: rows.reduce(
      (sum, row) => sum + toRiyals(row.principal_minor - row.paid_principal, row.currency, now),
      0n,
    ),
    open: rows.length,
    late: rows.filter((row) => row.status === 'late').length,
    defaulted: rows.filter((row) => row.status === 'defaulted').length,
  };
}

async function sizeOf(
  db: DbOrTrx,
  worldId: string,
  party: PartyRef,
  now: Date,
): Promise<{ netMinor: bigint; since: Date; name: string }> {
  if (party.kind === 'character') {
    const [person, wealth] = await Promise.all([
      db
        .selectFrom('characters')
        .select(['created_at', 'display_name'])
        .where('id', '=', party.id)
        .executeTakeFirstOrThrow(),
      wealthOf(db, { worldId, characterId: party.id }, now),
    ]);
    return { netMinor: wealth.netMinor, since: person.created_at, name: person.display_name };
  }
  const row = await db
    .selectFrom('companies')
    .selectAll()
    .where('id', '=', party.id)
    .executeTakeFirstOrThrow();
  const { net } = await equityOf(db, row, now, 0);
  return { netMinor: toRiyals(net, row.currency, now), since: row.created_at, name: row.name };
}

export interface Standing extends CreditStanding {
  readonly name: string;
  readonly debtMinor: bigint;
  readonly netMinor: bigint;
  readonly open: number;
  readonly late: number;
  readonly policy: CreditPolicy;
}

export async function standingOf(
  db: DbOrTrx,
  worldId: string,
  party: PartyRef,
  now: Date,
): Promise<Standing> {
  const [{ value: policy }, events, debt, size] = await Promise.all([
    setting(db, 'credit.policy', now),
    db
      .selectFrom('credit_events')
      .select(['kind', 'points', 'created_at as at'])
      .where('party_kind', '=', party.kind)
      .where('party_id', '=', party.id)
      .where('voided_at', 'is', null)
      .execute(),
    debtOf(db, party, now),
    sizeOf(db, worldId, party, now),
  ]);
  const standing = creditStanding(
    {
      events,
      since: size.since,
      debtMinor: debt.debtMinor,
      netMinor: size.netMinor,
      late: debt.late,
      defaulted: debt.defaulted,
    },
    policy,
    now,
  );
  return { ...standing, ...debt, netMinor: size.netMinor, name: size.name, policy };
}

const APPEALABLE: ReadonlySet<CreditEventKind> = new Set([
  'instalment_late',
  'fine_overdue',
  'payroll_short',
  'loan_default',
  'verdict_unpaid',
]);

const eventDto = (row: EventRow): CreditEventDto => ({
  id: row.id,
  kind: row.kind,
  subject: row.subject,
  points: row.points,
  amountMinor: row.amount_minor?.toString() ?? null,
  currency: row.currency,
  at: row.created_at.toISOString(),
  voided: row.voided_at !== null,
  canAppeal: APPEALABLE.has(row.kind) && !row.appealed && row.voided_at === null,
  appealing: row.appeal_due !== null,
  reply: row.appeal_reply,
});

function tipsFor(standing: Standing): string[] {
  const tips: string[] = [];
  if (standing.late > 0) tips.push('سدد المتأخر الحين، كل يوم تأخير يبعدك عن الممتاز');
  if (standing.grade === 'troubled') tips.push('أقفل التمويل المتعثر، وأثره ينقص يوم بعد يوم');
  if (standing.grade === 'new') tips.push('خذ تمويل صغير وسدده بوقته، هذا أول سطر في سجلك');
  if (debtRatioBps(standing.debtMinor, standing.netMinor) > 5_000) {
    tips.push('التزاماتك فوق نص ما تملك. سدد جزء منها قبل أي تمويل جديد');
  }
  if (standing.late === 0 && standing.paidInstalments < standing.policy.excellent.paidInstalments) {
    tips.push('كل قسط بوقته يرفع درجتك، وخل راتبك يغطي قسط اليوم');
  }
  if (tips.length === 0) tips.push('سجلك مرتب، استمر على السداد بوقته');
  return tips;
}

/** الشخص لنفسه، أو الشركة لمن له صلاحية عليها. */
export async function partyFor(
  db: DbOrTrx,
  actor: PlayerActor,
  companyId: string | undefined,
  need: 'view' | 'money' = 'view',
): Promise<PartyRef> {
  if (companyId === undefined) return character(actor.characterId);
  const { company } = await access(db, actor, companyId, need);
  return firm(company.id);
}

export async function credit(
  deps: Deps,
  actor: PlayerActor,
  companyId?: string,
): Promise<CreditDto> {
  const now = deps.clock.now();
  const party = await partyFor(deps.db, actor, companyId);
  const [standing, rows] = await Promise.all([
    standingOf(deps.db, actor.worldId, party, now),
    deps.db
      .selectFrom('credit_events')
      .selectAll()
      .where('party_kind', '=', party.kind)
      .where('party_id', '=', party.id)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(40)
      .execute(),
  ]);
  const { excellent, grades } = standing.policy;
  const goal = (label: string, have: number, need: number) => ({
    label,
    have,
    need,
    met: have >= need,
  });
  const clean =
    standing.lastTroubleAt === null
      ? excellent.cleanDays
      : Math.floor((now.getTime() - standing.lastTroubleAt.getTime()) / 86_400_000);
  return {
    holder: standing.name,
    companyId: companyId ?? null,
    grade: standing.grade,
    score: standing.score,
    min: CREDIT_MIN,
    max: CREDIT_MAX,
    policyVersion: standing.policy.version,
    factors: [...standing.factors],
    debtMinor: standing.debtMinor.toString(),
    debtBps: debtRatioBps(standing.debtMinor, standing.netMinor),
    goals: [
      goal('الدرجة', standing.score, grades.excellent),
      goal('تمويلات أقفلتها', standing.closedLoans, excellent.closedLoans),
      goal('أقساط بوقتها', standing.paidInstalments, excellent.paidInstalments),
      goal('أيام بدون تأخير', Math.min(clean, excellent.cleanDays), excellent.cleanDays),
    ],
    tips: tipsFor(standing),
    events: rows.map(eventDto),
  };
}

/* ---------- الاعتراض ---------- */

const APPEAL_MINUTES = 5;

export async function appealCredit(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  note: string,
): Promise<CreditEventDto> {
  return transact(deps, async (trx) => {
    const row = found(
      await trx
        .selectFrom('credit_events')
        .selectAll()
        .where('id', '=', id)
        .where('world_id', '=', actor.worldId)
        .forUpdate()
        .executeTakeFirst(),
    );
    if (row.party_kind === 'character') {
      if (row.party_id !== actor.characterId) throw new AppError('NOT_FOUND');
    } else await access(trx, actor, row.party_id, 'money');
    if (!eventDto(row).canAppeal) throw new AppError('STAGE_PASSED');
    const next = await trx
      .updateTable('credit_events')
      .set({
        appealed: true,
        appeal_note: note,
        appeal_due: new Date(deps.clock.now().getTime() + APPEAL_MINUTES * 60_000),
      })
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirstOrThrow();
    return eventDto(next);
  });
}

/** يراجع الحدث من مصدره: هل ألغي أصله، أو انسد خلال يوم من موعده؟ */
async function review(trx: Trx, row: EventRow): Promise<{ voided: boolean; reply: string }> {
  const keep = (reply: string) => ({ voided: false, reply });
  const drop = (reply: string) => ({ voided: true, reply });
  if (row.source_id === null) return keep('السجل مطابق للي عندنا');
  switch (row.kind) {
    case 'fine_overdue': {
      const fine = await trx
        .selectFrom('fines')
        .select('status')
        .where('id', '=', row.source_id)
        .executeTakeFirst();
      return fine?.status === 'cancelled'
        ? drop('المخالفة انلغت، فشلنا أثرها من سجلك')
        : keep('المخالفة ثابتة ومر موعد سدادها');
    }
    case 'instalment_late': {
      const no = Number(row.source_key.split(':').at(-1));
      const part = await trx
        .selectFrom('loan_instalments')
        .select(['status', 'paid_at', 'due_at'])
        .where('loan_id', '=', row.source_id)
        .where('no', '=', no)
        .executeTakeFirst();
      const quick =
        part?.status === 'paid' &&
        part.paid_at !== null &&
        part.paid_at.getTime() - part.due_at.getTime() <= 24 * 3_600_000;
      if (!quick) return keep('القسط ما انسد خلال يوم من موعده');
      // سماح واحد كل شهر لمن سدد خلال يوم.
      const before = await trx
        .selectFrom('credit_events')
        .select('id')
        .where('party_kind', '=', row.party_kind)
        .where('party_id', '=', row.party_id)
        .where('kind', '=', 'instalment_late')
        .where('voided_at', '>', new Date(row.created_at.getTime() - 30 * 86_400_000))
        .executeTakeFirst();
      return before === undefined
        ? drop('سددته خلال يوم من موعده، وشلنا أثره هذي المرة')
        : keep('استعملت السماح خلال آخر شهر');
    }
    case 'payroll_short': {
      const left = await trx
        .selectFrom('company_claims')
        .select('id')
        .where('payroll_id', '=', row.source_id)
        .where((eb) => eb.or([eb('status', '=', 'open'), eb('status', '=', 'moved')]))
        .executeTakeFirst();
      return left === undefined
        ? drop('الشركة سددت كل حقوق العمال من هالصرفية بنفسها')
        : keep('باقي من حقوق العمال ما سددتها الشركة بنفسها');
    }
    default:
      return keep('الحدث مطابق للسجلات');
  }
}

const BATCH = 50;

/** قرارات الاعتراض، والمخالفات اللي مر موعدها وما انسدت. */
export async function watchCredit(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const appeals = await trx
    .selectFrom('credit_events')
    .selectAll()
    .where('appeal_due', '<=', now)
    .orderBy('appeal_due')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of appeals) {
    const { voided, reply } = await review(trx, row);
    await trx
      .updateTable('credit_events')
      .set({ appeal_due: null, appeal_reply: reply, ...(voided ? { voided_at: now } : {}) })
      .where('id', '=', row.id)
      .execute();
    await emit(
      trx,
      deps,
      row.world_id,
      await eventsFor(trx, [
        { party: { kind: row.party_kind, id: row.party_id }, types: ['banking'] },
      ]),
    );
  }
  const overdue = await trx
    .selectFrom('fines as f')
    .select(['f.id', 'f.world_id', 'f.character_id', 'f.subject', 'f.amount_minor'])
    .where('f.status', '=', 'open')
    .where('f.due_at', '<', now)
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom('credit_events as e')
            .select('e.id')
            .where('e.kind', '=', 'fine_overdue')
            .whereRef('e.source_id', '=', 'f.id'),
        ),
      ),
    )
    .limit(BATCH)
    .execute();
  for (const fine of overdue) {
    await recordCredit(trx, deps, fine.world_id, character(fine.character_id), {
      kind: 'fine_overdue',
      subject: fine.subject,
      sourceKey: `fine-overdue:${fine.id}`,
      source: { kind: 'fine', id: fine.id },
      amountMinor: fine.amount_minor,
      currency: 'SAR',
    });
  }
  return appeals.length === BATCH || overdue.length === BATCH;
}
