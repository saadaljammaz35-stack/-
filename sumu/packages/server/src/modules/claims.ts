/**
 * ذمم الشركات (القسم 15): سجل مطالبات منفصل، يُسدد بالأولوية، ولا يصل مال لمستحقه مرتين.
 *
 * الراتب الناقص ذمة للعامل. إذا مرت المهلة سددته الخزانة، فتُقفل ذمة العامل «منتقلة» وتُفتح مكانها
 * ذمة للخزانة بالمبلغ نفسه، والغرامة بند مستقل.
 */
import type { Selectable } from 'kysely';
import type { PartyKind } from '../db/economy-tables.ts';
import type { DB } from '../db/schema.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { newId, newReference } from '../util/ids.ts';
import type { CompanyRow } from './companies.ts';
import { notify } from './events.ts';
import { company as firm, type PartyRef, settle, type Side } from './party.ts';

export type ClaimRow = Selectable<DB['company_claims']>;

const PRIORITY = { wages: 1, verdict: 2, treasury: 3, fine: 4, rent: 5, overhead: 6 } as const;
const leftOf = (claim: Pick<ClaimRow, 'amount_minor' | 'paid_minor'>) =>
  claim.amount_minor - claim.paid_minor;
export const claimLeft = leftOf;

export const openClaims = (db: DbOrTrx, companyId: string): Promise<ClaimRow[]> =>
  db
    .selectFrom('company_claims')
    .selectAll()
    .where('company_id', '=', companyId)
    .where('status', '=', 'open')
    .orderBy('priority')
    .orderBy('created_at')
    .orderBy('id')
    .execute();

export async function addClaim(
  trx: Trx,
  deps: Deps,
  company: Pick<CompanyRow, 'id' | 'world_id'>,
  input: {
    readonly kind: ClaimRow['kind'];
    readonly subject: string;
    readonly amountMinor: bigint;
    readonly creditor: PartyRef | null;
    readonly dueAt: Date;
    readonly payrollId?: string | null;
    readonly payrollEntryId?: string | null;
    readonly caseId?: string;
  },
): Promise<string | null> {
  if (input.amountMinor <= 0n) return null;
  const now = deps.clock.now();
  const reference = newReference(deps.random);
  await trx
    .insertInto('company_claims')
    .values({
      id: newId(deps),
      world_id: company.world_id,
      company_id: company.id,
      reference,
      kind: input.kind,
      creditor_kind: input.creditor?.kind ?? null,
      creditor_id: input.creditor?.id ?? null,
      payroll_entry_id: input.payrollEntryId ?? null,
      payroll_id: input.payrollId ?? null,
      subject: input.subject,
      case_id: input.caseId ?? null,
      amount_minor: input.amountMinor,
      priority: PRIORITY[input.kind],
      due_at: input.dueAt,
      created_at: now,
    })
    .execute();
  await trx
    .updateTable('companies')
    .set((eb) => ({ trouble_since: eb.fn.coalesce('trouble_since', eb.val(now)) }))
    .where('id', '=', company.id)
    .execute();
  return reference;
}

const creditorOf = (claim: ClaimRow): PartyRef | null =>
  claim.creditor_kind === null || claim.creditor_id === null
    ? null
    : { kind: claim.creditor_kind as PartyKind, id: claim.creditor_id };

/** حالة كشف الراتب بعد أي سداد: من الشركة أو من الخزانة. */
async function touchPayslip(
  trx: Trx,
  entryId: string,
  part: { paid?: bigint; covered?: bigint },
): Promise<void> {
  const entry = await trx
    .selectFrom('payroll_entries')
    .select(['due_minor', 'paid_minor', 'covered_minor'])
    .where('id', '=', entryId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  const paid = entry.paid_minor + (part.paid ?? 0n);
  const covered = entry.covered_minor + (part.covered ?? 0n);
  const whole = paid + covered === entry.due_minor;
  await trx
    .updateTable('payroll_entries')
    .set({
      paid_minor: paid,
      covered_minor: covered,
      status: !whole ? 'partial' : covered > 0n ? 'covered' : 'paid',
    })
    .where('id', '=', entryId)
    .execute();
}

async function touchPayroll(
  trx: Trx,
  payrollId: string,
  part: { late?: bigint; covered?: bigint },
): Promise<void> {
  const row = await trx
    .selectFrom('company_payrolls')
    .selectAll()
    .where('id', '=', payrollId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  const late = row.late_minor + (part.late ?? 0n);
  const covered = row.covered_minor + (part.covered ?? 0n);
  const whole = row.paid_minor + late + covered === row.due_minor;
  await trx
    .updateTable('company_payrolls')
    .set({
      late_minor: late,
      covered_minor: covered,
      status: !whole ? 'partial' : covered > 0n ? 'covered' : 'settled',
    })
    .where('id', '=', payrollId)
    .execute();
}

/** يسدد جزءاً من ذمة راتب لصاحبها، من الشركة أو من الخزانة. */
export async function payWageClaim(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  claim: ClaimRow,
  amountMinor: bigint,
  payer: 'company' | 'treasury',
): Promise<void> {
  const creditor = creditorOf(claim);
  const covering = payer === 'treasury';
  const moved = await settle(trx, deps, {
    worldId: company.world_id,
    kind: covering ? 'wage_cover' : 'late_wages',
    dedupeKey: `claim:${claim.id}:${claim.paid_minor}:${payer}`,
    currency: company.currency,
    from: covering ? { system: 'treasury' } : firm(company.id),
    to: creditor ?? { system: 'market' },
    amountMinor,
    fromKind: 'wages',
    toKind: 'salary',
    subject: claim.subject,
    toSubject: covering ? `${company.name}: تغطية الخزانة` : company.name,
  });
  if (claim.payroll_entry_id !== null) {
    await touchPayslip(
      trx,
      claim.payroll_entry_id,
      covering ? { covered: amountMinor } : { paid: amountMinor },
    );
  }
  if (claim.payroll_id !== null) {
    await touchPayroll(
      trx,
      claim.payroll_id,
      covering ? { covered: amountMinor } : { late: amountMinor },
    );
  }
  if (creditor?.kind === 'character') {
    await notify(trx, deps, {
      worldId: company.world_id,
      characterId: creditor.id,
      eventKey: `claim:${claim.id}:${claim.paid_minor}`,
      kind: 'salary',
      subject: covering ? `${company.name} (سددتها الخزانة)` : `${company.name} (متأخر)`,
      amountMinor,
      currency: company.currency,
      link: { type: 'entry', id: moved.toEntry.id },
    });
  }
}

/** يسدد من ذمة بعينها. القيد مفتاحه المدفوع منها، فإعادة المحاولة لا تسدد مرتين. */
export async function payClaim(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  claim: ClaimRow,
  amount: bigint,
): Promise<void> {
  if (claim.kind === 'wages') {
    await payWageClaim(trx, deps, company, claim, amount, 'company');
  } else {
    const to: Side =
      claim.kind === 'treasury' || claim.kind === 'fine'
        ? { system: 'treasury' }
        : (creditorOf(claim) ?? { system: 'market' });
    await settle(trx, deps, {
      worldId: company.world_id,
      kind: 'claim_payment',
      dedupeKey: `claim:${claim.id}:${claim.paid_minor}:company`,
      currency: company.currency,
      from: firm(company.id),
      to,
      amountMinor: amount,
      fromKind:
        claim.kind === 'fine' ? 'fine' : claim.kind === 'rent' ? 'rent_paid' : 'settlement_out',
      toKind: claim.kind === 'rent' ? 'rent_income' : 'settlement_in',
      subject: claim.subject,
    });
  }
  await trx
    .updateTable('company_claims')
    .set({
      paid_minor: claim.paid_minor + amount,
      ...(amount === leftOf(claim) ? { status: 'paid' as const, closed_at: deps.clock.now() } : {}),
    })
    .where('id', '=', claim.id)
    .execute();
}

/**
 * يسدد الذمم من خزينة الشركة حسب الأولوية في حدود المبلغ. يعيد المسدد ومن وصلهم مال.
 * القيد لكل ذمة مفتاحه المتبقي منها، فإعادة المحاولة لا تسدد مرتين.
 */
export async function payClaims(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  budgetMinor: bigint,
): Promise<{ paidMinor: bigint; leftMinor: bigint; people: string[] }> {
  const claims = await trx
    .selectFrom('company_claims')
    .selectAll()
    .where('company_id', '=', company.id)
    .where('status', '=', 'open')
    .orderBy('priority')
    .orderBy('created_at')
    .orderBy('id')
    .forUpdate()
    .execute();
  let budget = budgetMinor;
  let left = 0n;
  const people = new Set<string>();
  for (const claim of claims) {
    const due = leftOf(claim);
    const amount = budget < due ? budget : due;
    if (amount <= 0n) {
      left += due;
      continue;
    }
    const creditor = creditorOf(claim);
    await payClaim(trx, deps, company, claim, amount);
    if (creditor?.kind === 'character') people.add(creditor.id);
    budget -= amount;
    left += due - amount;
  }
  if (left === 0n) await clearTrouble(trx, deps, company);
  return { paidMinor: budgetMinor - budget, leftMinor: left, people: [...people] };
}

/** رفع القيود تلقائياً عند سداد آخر ذمة. */
export async function clearTrouble(trx: Trx, deps: Deps, company: CompanyRow): Promise<void> {
  await trx
    .updateTable('companies')
    .set({
      trouble_since: null,
      ...(company.status === 'restructuring' ? { status: 'active' as const } : {}),
      updated_at: deps.clock.now(),
    })
    .where('id', '=', company.id)
    .where('status', 'in', ['active', 'restructuring'])
    .execute();
}
