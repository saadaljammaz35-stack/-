/**
 * إقفال يوم الشركة 21:00 (القسم 15): المبيعات أولاً، ثم الرواتب، ثم المصاريف، ثم سداد الذمم.
 *
 * عند العجز يتوزع المتاح على كل العاملين بنسبة مستحقاتهم بقاعدة أكبر باقٍ، والناقص ذمة مستقلة.
 * بعد المهلة تسدده الخزانة وتصير الشركة مدينة لها بالمبلغ نفسه، والغرامة بند منفصل. استمرار
 * التعثر ينقلها لإعادة هيكلة ثم إفلاس قضائي بتصفية أصولها حسب الأولوية.
 */
import {
  allocateByWeights,
  equipmentUpkeepMinor,
  instantSaleMinor,
  lastDailyOccurrence,
  localMinor,
  managerWage,
  nextDailyOccurrence,
  PERISHABLE,
  periodEndingAt,
  proratedMinor,
  SECTORS,
  SPOILAGE_PCT,
  splitPayroll,
  type WagesPolicy,
} from '@sumu/economy';
import { attempt, lockFor } from '../db/lock.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, invariant } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { book, dayKey } from './books.ts';
import { catchUp } from './branches.ts';
import { endContract } from './careers.ts';
import { addClaim, claimLeft, openClaims, payClaims, payWageClaim } from './claims.ts';
import {
  type BranchRow,
  type CompanyRow,
  distribute,
  isLive,
  LIVE,
  requireLive,
  shareholders,
  tellCompany,
} from './companies.ts';
import { companyMerged, companyStep } from './company-end.ts';
import { recordCredit } from './credit-log.ts';
import { emit, notify } from './events.ts';
import { addExperience } from './experience.ts';
import { withdraw } from './listings.ts';
import { headline } from './news.ts';
import { accountOf, audienceOf, company as firm, type PartyRef, settle } from './party.ts';
import {
  graceEnd,
  payClock,
  payPeriod,
  type PayClock,
  periodDue,
  type PeriodDue,
} from './payroll.ts';
import { factsOf, type PropertyRow } from './property-value.ts';
import { setting } from './settings.ts';
import { costOf } from './stock.ts';
import { cancelIncoming } from './supply.ts';
import { applyAccepted } from './work-record.ts';
import { sellGoods } from './wholesale.ts';

/* ---------- مستحقات فترة ---------- */

interface Overhead {
  readonly branch: BranchRow;
  readonly line: 'rent' | 'utilities' | 'maintenance';
  readonly amountMinor: bigint;
  readonly landlord: PartyRef | null;
}

interface Crew {
  readonly branch: BranchRow;
  readonly amountMinor: bigint;
}

const liveBranches = (db: DbOrTrx, companyId: string): Promise<BranchRow[]> =>
  db
    .selectFrom('branches')
    .selectAll()
    .where('company_id', '=', companyId)
    .where('status', '<>', 'closed')
    .orderBy('id')
    .execute();

/** رواتب فريق النظام والمديرين في فرع عن الجزء المشتغل من الفترة. */
export const crewWage = (company: Pick<CompanyRow, 'sector'>, branch: BranchRow): bigint => {
  const sector = SECTORS[company.sector];
  return (
    localMinor(sector.wage, branch.city_id) * BigInt(branch.staff) +
    (branch.has_manager ? localMinor(managerWage(sector), branch.city_id) : 0n)
  );
};

const DAY_MS = 86_400_000;
const since = (from: Date, start: Date, end: Date): number =>
  Math.max(0, end.getTime() - Math.max(from.getTime(), start.getTime()));

/** أجر فريق النظام المتراكم من آخر صرف إلى لحظة محددة. */
const accruedCrew = (
  company: Pick<CompanyRow, 'sector'>,
  branch: BranchRow,
  start: Date,
  end: Date,
): bigint =>
  branch.status === 'paused'
    ? 0n
    : proratedMinor(crewWage(company, branch), since(branch.crew_since, start, end), DAY_MS);

async function overheadsOf(
  db: DbOrTrx,
  company: CompanyRow,
  branches: readonly BranchRow[],
  start: Date,
  end: Date,
): Promise<Overhead[]> {
  const sector = SECTORS[company.sector];
  const list: Overhead[] = [];
  for (const branch of branches) {
    const worked = since(branch.created_at, start, end);
    if (worked <= 0) continue;
    const add = (line: Overhead['line'], full: bigint, landlord: PartyRef | null = null) => {
      const amountMinor = proratedMinor(full, worked, DAY_MS);
      if (amountMinor > 0n) list.push({ branch, line, amountMinor, landlord });
    };
    if (branch.lease_id !== null) {
      const lease = await db
        .selectFrom('leases')
        .select(['landlord_kind', 'landlord_id', 'rent_minor'])
        .where('id', '=', branch.lease_id)
        .where('status', '=', 'active')
        .executeTakeFirst();
      if (lease !== undefined) {
        add('rent', lease.rent_minor, { kind: lease.landlord_kind, id: lease.landlord_id });
      }
    } else if (branch.property_id === null) add('rent', branch.rent_minor);
    // المقفل مؤقتاً يدفع إيجاره وصيانته بلا مرافق.
    if (branch.status !== 'paused') {
      add('utilities', localMinor(sector.utilities * branch.level, branch.city_id));
    }
    add('maintenance', equipmentUpkeepMinor(branch.equipment_minor));
  }
  return list;
}

export interface Dues {
  readonly totalMinor: bigint;
  readonly wagesMinor: bigint;
  readonly at: Date;
}

/** ما سيُطلب من الشركة عند موعد 21:00 القادم. */
export async function nextDues(db: DbOrTrx, deps: Deps, company: CompanyRow): Promise<Dues> {
  const now = deps.clock.now();
  const clock = await payClock(db, now);
  const at = nextDailyOccurrence(now, clock.at, clock.zone);
  const { startsAt } = periodEndingAt(at, clock.at, clock.zone);
  const [branches, contracts] = await Promise.all([
    liveBranches(db, company.id),
    db
      .selectFrom('employment_contracts')
      .selectAll()
      .where('company_id', '=', company.id)
      .where('status', '=', 'active')
      .execute(),
  ]);
  let wages = 0n;
  for (const contract of contracts) {
    wages += (await periodDue(db, contract, clock, at)).dueMinor;
  }
  for (const branch of branches) wages += accruedCrew(company, branch, startsAt, at);
  const overheads = await overheadsOf(db, company, branches, startsAt, at);
  return {
    wagesMinor: wages,
    totalMinor: overheads.reduce((sum, item) => sum + item.amountMinor, wages),
    at,
  };
}

/* ---------- إقفال اليوم ---------- */

/** يقفل فترة واحدة تنتهي عند `cutoff`. الشركة مقفلة من المستدعي. */
async function closeDay(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  clock: PayClock,
  cutoff: Date,
): Promise<string[]> {
  const period = periodEndingAt(cutoff, clock.at, clock.zone);
  const { value: policy } = await setting(trx, 'wages.policy', deps.clock.now());
  await catchUp(trx, deps, company, cutoff);
  const branches = await liveBranches(trx, company.id);
  const contracts = await trx
    .selectFrom('employment_contracts')
    .selectAll()
    .where('company_id', '=', company.id)
    .where('status', '=', 'active')
    .where('paid_through', '<', cutoff)
    .orderBy('id')
    .forUpdate()
    .execute();

  const people: { contract: (typeof contracts)[number]; due: PeriodDue }[] = [];
  for (const contract of contracts) {
    people.push({ contract, due: await periodDue(trx, contract, clock, cutoff) });
  }
  const crews: Crew[] = branches
    .map((branch) => ({
      branch,
      amountMinor: accruedCrew(company, branch, period.startsAt, cutoff),
    }))
    .filter((crew) => crew.amountMinor > 0n);

  const dues = [
    ...people.map((item) => item.due.dueMinor),
    ...crews.map((crew) => crew.amountMinor),
  ];
  const dueMinor = dues.reduce((sum, due) => sum + due, 0n);
  const treasury = await accountOf(trx, company.world_id, firm(company.id));
  const split = splitPayroll(treasury.availableMinor, dues);
  const paidMinor = split.paid.reduce((sum, amount) => sum + amount, 0n);
  const touched: string[] = [];
  if (dueMinor > 0n) {
    const payrollId = newId(deps);
    await trx
      .insertInto('company_payrolls')
      .values({
        id: payrollId,
        world_id: company.world_id,
        company_id: company.id,
        period_key: period.key,
        due_minor: dueMinor,
        paid_minor: paidMinor,
        status: paidMinor === dueMinor ? 'paid' : 'partial',
        created_at: deps.clock.now(),
      })
      .execute();
    await recordCredit(trx, deps, company.world_id, firm(company.id), {
      kind: paidMinor === dueMinor ? 'payroll_met' : 'payroll_short',
      subject: paidMinor === dueMinor ? 'رواتب اليوم كاملة' : 'رواتب اليوم نقصت',
      sourceKey: `payroll:${payrollId}`,
      source: { kind: 'payroll', id: payrollId },
      amountMinor: dueMinor - paidMinor,
      currency: company.currency,
    });
    for (const [index, { contract, due }] of people.entries()) {
      await payPeriod(trx, deps, contract, due, due.key, {
        payMinor: split.paid[index] ?? 0n,
        payrollId,
      });
      await trx
        .updateTable('employment_contracts')
        .set({
          paid_through: cutoff,
          paid_days: contract.paid_days + (due.fullDay ? 1 : 0),
        })
        .where('id', '=', contract.id)
        .execute();
      await applyAccepted(trx, contract.id, cutoff);
      // نقطة خبرة في المجال عن كل يوم، مثل جهات النظام.
      await addExperience(
        trx,
        { worldId: company.world_id, characterId: contract.character_id },
        contract.field,
        1,
      );
      touched.push(contract.character_id);
    }
    for (const [index, crew] of crews.entries()) {
      const slot = people.length + index;
      const pay = split.paid[slot] ?? 0n;
      const unit = { worldId: company.world_id, companyId: company.id, branchId: crew.branch.id };
      if (pay > 0n) {
        await settle(trx, deps, {
          worldId: company.world_id,
          kind: 'wages',
          dedupeKey: `wages:${crew.branch.id}:${period.key}`,
          currency: company.currency,
          from: firm(company.id),
          to: { system: 'market' },
          amountMinor: pay,
          fromKind: 'wages',
          toKind: 'wages',
          subject: `فريق ${crew.branch.name}`,
          occurredAt: cutoff,
        });
      }
      await book(trx, unit, cutoff, 'wages', -crew.amountMinor);
      await addClaim(trx, deps, company, {
        kind: 'wages',
        subject: `رواتب فريق ${crew.branch.name}`,
        amountMinor: split.shortfall[slot] ?? 0n,
        creditor: null,
        dueAt: await graceEnd(trx, deps.clock.now()),
        payrollId,
      });
    }
  }

  await trx
    .updateTable('branches')
    .set({ crew_since: cutoff })
    .where('company_id', '=', company.id)
    .where('crew_since', '<', cutoff)
    .execute();
  await payOverheads(trx, deps, company, branches, period.startsAt, cutoff, period.key);
  await spoil(trx, deps, company, branches, cutoff);
  await driftReputation(trx, deps, company, branches, cutoff);

  // نصف ما بقي بعد مصاريف اليوم يروح للذمم السابقة، والرواتب المتأخرة تاخذ كل اللازم.
  const open = await openClaims(trx, company.id);
  if (open.length > 0) {
    const { availableMinor } = await accountOf(trx, company.world_id, firm(company.id));
    const wagesLeft = open
      .filter((claim) => claim.kind === 'wages')
      .reduce((sum, claim) => sum + claimLeft(claim), 0n);
    const rest = availableMinor - wagesLeft;
    const budget = rest <= 0n ? availableMinor : wagesLeft + rest / 2n;
    if (budget > 0n) {
      const { people: paid } = await payClaims(trx, deps, company, budget);
      touched.push(...paid);
    }
  }
  if (dueMinor > paidMinor) {
    await tellTrouble(trx, deps, company, `short:${period.key}`, dueMinor - paidMinor, policy);
  }
  await trx
    .updateTable('companies')
    .set({ settled_through: cutoff, updated_at: deps.clock.now() })
    .where('id', '=', company.id)
    .execute();
  return touched;
}

async function payOverheads(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  branches: readonly BranchRow[],
  start: Date,
  cutoff: Date,
  key: string,
): Promise<void> {
  const list = await overheadsOf(trx, company, branches, start, cutoff);
  const targets = new Map<string, { landlord: PartyRef | null; items: Overhead[] }>();
  for (const item of list) {
    const target = item.landlord === null ? 'market' : `${item.landlord.id}:${item.branch.id}`;
    const group = targets.get(target) ?? { landlord: item.landlord, items: [] };
    group.items.push(item);
    targets.set(target, group);
    await book(
      trx,
      { worldId: company.world_id, companyId: company.id, branchId: item.branch.id },
      cutoff,
      item.line,
      -item.amountMinor,
    );
  }
  for (const [target, { landlord, items }] of targets) {
    const total = items.reduce((sum, item) => sum + item.amountMinor, 0n);
    const { availableMinor } = await accountOf(trx, company.world_id, firm(company.id));
    const pay = availableMinor < total ? (availableMinor > 0n ? availableMinor : 0n) : total;
    const subject =
      landlord === null ? 'إيجارات ومرافق وصيانة' : `إيجار ${items[0]?.branch.name ?? ''}`;
    if (pay > 0n) {
      const moved = await settle(trx, deps, {
        worldId: company.world_id,
        kind: landlord === null ? 'overheads' : 'rent',
        dedupeKey: `overhead:${company.id}:${target}:${key}`,
        currency: company.currency,
        from: firm(company.id),
        to: landlord ?? { system: 'market' },
        amountMinor: pay,
        fromKind: landlord === null ? 'operating_cost' : 'rent_paid',
        toKind: landlord === null ? 'operating_cost' : 'rent_income',
        subject,
        toSubject: company.name,
        occurredAt: cutoff,
      });
      if (landlord?.kind === 'character') {
        await notify(trx, deps, {
          worldId: company.world_id,
          characterId: landlord.id,
          eventKey: `rent:${target}:${key}`,
          kind: 'rent_in',
          subject: company.name,
          amountMinor: pay,
          currency: company.currency,
          link: { type: 'entry', id: moved.toEntry.id },
        });
        await emit(trx, deps, company.world_id, [
          { characterId: landlord.id, types: ['balance', 'property', 'notification'] },
        ]);
      }
    }
    await addClaim(trx, deps, company, {
      kind: landlord === null ? 'overhead' : 'rent',
      subject,
      amountMinor: total - pay,
      creditor: landlord,
      dueAt: await graceEnd(trx, deps.clock.now()),
    });
  }
}

/** يصرف أجر فريق النظام إلى الآن قبل تغييره أو إقفال الفرع، فما يضيع يوم ولا ينحسب مرتين. */
export async function settleCrew(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  branch: BranchRow,
): Promise<void> {
  const now = deps.clock.now();
  const due = accruedCrew(company, branch, company.settled_through, now);
  await trx.updateTable('branches').set({ crew_since: now }).where('id', '=', branch.id).execute();
  if (due === 0n) return;
  const { availableMinor } = await accountOf(trx, company.world_id, firm(company.id));
  const pay = availableMinor < due ? (availableMinor > 0n ? availableMinor : 0n) : due;
  if (pay > 0n) {
    await settle(trx, deps, {
      worldId: company.world_id,
      kind: 'wages',
      dedupeKey: `wages:${branch.id}:${now.toISOString()}`,
      currency: company.currency,
      from: firm(company.id),
      to: { system: 'market' },
      amountMinor: pay,
      fromKind: 'wages',
      toKind: 'wages',
      subject: `فريق ${branch.name}`,
    });
  }
  await book(
    trx,
    { worldId: company.world_id, companyId: company.id, branchId: branch.id },
    now,
    'wages',
    -due,
  );
  await addClaim(trx, deps, company, {
    kind: 'wages',
    subject: `رواتب فريق ${branch.name}`,
    amountMinor: due - pay,
    creditor: null,
    dueAt: await graceEnd(trx, now),
  });
}

/** السلع الطازجة تتلف بنسبة يومية، وتكلفة التالف خسارة على الفرع. */
async function spoil(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  branches: readonly BranchRow[],
  cutoff: Date,
): Promise<void> {
  if (branches.length === 0) return;
  const rows = await trx
    .selectFrom('stock_items')
    .selectAll()
    .where('company_id', '=', company.id)
    .where('good_id', 'in', [...PERISHABLE])
    .where('quantity', '>', 0)
    .orderBy('id')
    .forUpdate()
    .execute();
  for (const row of rows) {
    const units = Math.min(
      row.quantity - row.reserved,
      Math.floor((row.quantity * SPOILAGE_PCT) / 100),
    );
    if (units <= 0) continue;
    const cost = costOf(row, units);
    await trx
      .updateTable('stock_items')
      .set({
        quantity: row.quantity - units,
        cost_minor: row.cost_minor - cost,
        updated_at: deps.clock.now(),
      })
      .where('id', '=', row.id)
      .execute();
    await book(
      trx,
      { worldId: company.world_id, companyId: company.id, branchId: row.branch_id },
      cutoff,
      'spoilage',
      -cost,
    );
  }
}

/** السمعة تتحرك بخدمة الزبائن: تلبية الطلب ترفعها، والنواقص والتعثر تنزلها. */
async function driftReputation(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  branches: readonly BranchRow[],
  cutoff: Date,
): Promise<void> {
  const today = dayKey(cutoff);
  let total = 0;
  let counted = 0;
  for (const branch of branches) {
    if (branch.status !== 'open') continue;
    const sales = await trx
      .selectFrom('branch_sales')
      .select((eb) => [
        eb.fn.coalesce(eb.fn.sum<bigint>('units'), eb.lit(0)).as('units'),
        eb.fn.coalesce(eb.fn.sum<bigint>('missed'), eb.lit(0)).as('missed'),
      ])
      .where('branch_id', '=', branch.id)
      .where('day_key', '=', today)
      .executeTakeFirstOrThrow();
    const [units, missed] = [Number(sales.units), Number(sales.missed)];
    const served = units + missed === 0 ? 0.8 : units / (units + missed);
    const step =
      (served >= 0.95 ? 2 : served >= 0.8 ? 1 : served >= 0.5 ? 0 : -2) +
      (company.trouble_since === null ? 0 : -2);
    const reputation = Math.max(5, Math.min(100, branch.reputation + step));
    total += reputation;
    counted += 1;
    if (reputation === branch.reputation) continue;
    await trx
      .updateTable('branches')
      .set({ reputation, updated_at: deps.clock.now() })
      .where('id', '=', branch.id)
      .execute();
  }
  if (counted === 0) return;
  await trx
    .updateTable('companies')
    .set({ reputation: Math.round(total / counted) })
    .where('id', '=', company.id)
    .execute();
}

async function tellTrouble(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  key: string,
  amountMinor: bigint,
  policy: WagesPolicy,
): Promise<void> {
  for (const characterId of await audienceOf(trx, company.id)) {
    await notify(trx, deps, {
      worldId: company.world_id,
      characterId,
      eventKey: `trouble:${company.id}:${key}`,
      kind: 'company_trouble',
      subject: `${company.name}: مهلتك ${policy.graceHours} ساعات`,
      amountMinor,
      currency: company.currency,
      link: { type: 'module', id: 'company_hub', ref: company.id },
    });
  }
}

const lockCompany = (trx: Trx, id: string): Promise<CompanyRow> =>
  trx
    .selectFrom('companies')
    .selectAll()
    .where('id', '=', id)
    .forUpdate()
    .executeTakeFirstOrThrow();

const BATCH = 10;

/** يقفل كل يوم فات لكل شركة. فشل شركة واحدة ما يوقف البقية. */
export async function companyDays(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const clock = await payClock(trx, now);
  const last = lastDailyOccurrence(now, clock.at, clock.zone);
  const rows = await trx
    .selectFrom('companies')
    .select('id')
    .where('status', 'in', LIVE)
    .where('settled_through', '<', last)
    .orderBy('settled_through')
    .orderBy('id')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  let failed = 0;
  for (const { id } of rows) {
    await attempt(
      trx,
      async () => {
        await lockFor(trx, 'company', id);
        const touched = new Set<string>();
        for (;;) {
          const company = await lockCompany(trx, id);
          if (!isLive(company) || company.settled_through >= last) break;
          const cutoff = nextDailyOccurrence(company.settled_through, clock.at, clock.zone);
          for (const characterId of await closeDay(trx, deps, company, clock, cutoff)) {
            touched.add(characterId);
          }
        }
        const company = await lockCompany(trx, id);
        await tellCompany(
          trx,
          deps,
          company.world_id,
          id,
          [...touched].map((characterId) => ({
            characterId,
            types: ['balance', 'notification', 'career'] as const,
          })),
        );
      },
      (error) => {
        failed += 1;
        deps.log.error('company.day_failed', {
          company: id,
          message: error instanceof Error ? error.message : 'unknown error',
        });
      },
    );
  }
  return rows.length === BATCH && failed < BATCH;
}

/* ---------- تدخل الخزانة والتصعيد ---------- */

/** يغطي رواتب مرت مهلتها، مرة واحدة لكل ذمة، ثم يقيد دين الخزانة والغرامة. */
async function coverWages(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  policy: WagesPolicy,
): Promise<string[]> {
  const now = deps.clock.now();
  const claims = await trx
    .selectFrom('company_claims')
    .selectAll()
    .where('company_id', '=', company.id)
    .where('status', '=', 'open')
    .where('kind', '=', 'wages')
    .where('due_at', '<=', now)
    .orderBy('created_at')
    .orderBy('id')
    .forUpdate()
    .execute();
  if (claims.length === 0) return [];
  const left = claims.map(claimLeft);
  const total = left.reduce((sum, amount) => sum + amount, 0n);
  const wanted = (total * BigInt(policy.coverBps)) / 10_000n;
  const cap = BigInt(policy.coverCapMinor);
  const cover = wanted < cap ? wanted : cap;
  if (cover <= 0n) return [];
  const parts = cover === total ? left : allocateByWeights(cover, left);
  const people = new Set<string>();
  for (const [index, claim] of claims.entries()) {
    const part = parts[index] ?? 0n;
    if (part === 0n) continue;
    await payWageClaim(trx, deps, company, claim, part, 'treasury');
    if (claim.creditor_kind === 'character' && claim.creditor_id !== null) {
      people.add(claim.creditor_id);
    }
    await trx
      .updateTable('company_claims')
      .set(
        part === left[index]
          ? { status: 'moved', closed_at: now }
          : { paid_minor: claim.paid_minor + part },
      )
      .where('id', '=', claim.id)
      .execute();
  }
  await addClaim(trx, deps, company, {
    kind: 'treasury',
    subject: 'رواتب سددتها الخزانة',
    amountMinor: cover,
    creditor: null,
    dueAt: now,
  });
  const fine = (cover * BigInt(policy.fineBps)) / 10_000n;
  await addClaim(trx, deps, company, {
    kind: 'fine',
    subject: 'غرامة تأخير الرواتب',
    amountMinor: fine,
    creditor: null,
    dueAt: now,
  });
  await book(
    trx,
    { worldId: company.world_id, companyId: company.id, branchId: null },
    now,
    'fines',
    -fine,
  );
  await tellTrouble(trx, deps, company, `cover:${now.toISOString()}`, cover, policy);
  return [...people];
}

export async function troubledCompanies(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const { value: policy } = await setting(trx, 'wages.policy', now);
  const day = 86_400_000;
  const rows = await trx
    .selectFrom('companies as c')
    .select('c.id')
    .where('c.status', 'in', LIVE)
    .where('c.trouble_since', 'is not', null)
    .where((eb) =>
      eb.or([
        eb.exists(
          eb
            .selectFrom('company_claims as x')
            .select('x.id')
            .whereRef('x.company_id', '=', 'c.id')
            .where('x.status', '=', 'open')
            .where('x.kind', '=', 'wages')
            .where('x.due_at', '<=', now),
        ),
        eb.and([
          eb('c.status', '=', 'active'),
          eb('c.trouble_since', '<=', new Date(now.getTime() - policy.restructureDays * day)),
        ]),
        eb('c.trouble_since', '<=', new Date(now.getTime() - policy.bankruptcyDays * day)),
      ]),
    )
    .orderBy('c.trouble_since')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const { id } of rows) {
    await lockFor(trx, 'company', id);
    let company = await lockCompany(trx, id);
    const people = await coverWages(trx, deps, company, policy);
    const since = company.trouble_since?.getTime() ?? now.getTime();
    if (now.getTime() - since >= policy.bankruptcyDays * day) {
      people.push(...(await bankrupt(trx, deps, company)));
    } else if (
      company.status === 'active' &&
      now.getTime() - since >= policy.restructureDays * day
    ) {
      await trx
        .updateTable('companies')
        .set({ status: 'restructuring', updated_at: now })
        .where('id', '=', id)
        .execute();
      await tellTrouble(trx, deps, company, `restructure:${since}`, 0n, policy);
    }
    company = await lockCompany(trx, id);
    await tellCompany(
      trx,
      deps,
      company.world_id,
      id,
      people.map((characterId) => ({
        characterId,
        types: ['balance', 'notification', 'career'] as const,
      })),
    );
  }
  return rows.length === BATCH;
}

/** سداد يدوي من الخزينة. السداد يرفع القيود تلقائياً عند آخر ذمة. */
export async function repayClaims(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
): Promise<{ paidMinor: bigint; leftMinor: bigint }> {
  requireLive(company);
  const { availableMinor } = await accountOf(trx, company.world_id, firm(company.id));
  if (availableMinor <= 0n) throw new AppError('INSUFFICIENT_FUNDS', { availableMinor: '0' });
  const result = await payClaims(trx, deps, company, availableMinor);
  await tellCompany(
    trx,
    deps,
    company.world_id,
    company.id,
    result.people.map((characterId) => ({
      characterId,
      types: ['balance', 'notification'] as const,
    })),
  );
  return { paidMinor: result.paidMinor, leftMinor: result.leftMinor };
}

/* ---------- الإقفال والتصفية ---------- */

/** قيمة بيع فرع: تجهيزاته بنصفها ومخزونه بالجملة. */
export async function dropBranch(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  branch: BranchRow,
): Promise<{ entryId: string | null; balanceMinor: bigint | null }> {
  const now = deps.clock.now();
  const { value: policy } = await setting(trx, 'company.policy', now);
  await settleCrew(trx, deps, company, branch);
  await payOverheads(
    trx,
    deps,
    company,
    [branch],
    company.settled_through,
    now,
    `close:${branch.id}`,
  );
  await cancelIncoming(trx, deps, company.id, branch.id);
  await trx
    .updateTable('production_runs')
    .set({ status: 'done', good_units: 0, waste_units: 0 })
    .where('branch_id', '=', branch.id)
    .where('status', '=', 'running')
    .execute();
  let last: { entryId: string; balanceMinor: bigint } | null = null;
  const stock = await trx
    .selectFrom('stock_items')
    .selectAll()
    .where('branch_id', '=', branch.id)
    .where('quantity', '>', 0)
    .orderBy('id')
    .forUpdate()
    .execute();
  for (const row of stock) {
    if (row.reserved > 0) throw new AppError('ASSET_BUSY');
    const { moved } = await sellGoods(
      trx,
      deps,
      company,
      branch,
      row,
      row.quantity,
      `close:${row.id}`,
    );
    last = { entryId: moved.toEntry.id, balanceMinor: moved.toEntry.balanceMinor };
  }
  const value = (branch.equipment_minor * BigInt(policy.equipmentResaleBps)) / 10_000n;
  if (value > 0n) {
    const moved = await settle(trx, deps, {
      worldId: company.world_id,
      kind: 'equipment_sale',
      dedupeKey: `equipment:${branch.id}`,
      currency: company.currency,
      from: { system: 'market' },
      to: firm(company.id),
      amountMinor: value,
      fromKind: 'inventory_sale',
      toKind: 'inventory_sale',
      subject: `تجهيزات ${branch.name}`,
    });
    last = { entryId: moved.toEntry.id, balanceMinor: moved.toEntry.balanceMinor };
  }
  await book(
    trx,
    { worldId: company.world_id, companyId: company.id, branchId: branch.id },
    now,
    'setup',
    // التجهيز أصل عند الشراء، وخسارته الفرق بين تكلفته وقيمة بيعه.
    value - branch.equipment_minor,
  );
  await freePremises(trx, deps, branch, now);
  await trx
    .updateTable('job_openings')
    .set({ status: 'closed', updated_at: now })
    .where('branch_id', '=', branch.id)
    .execute();
  await trx
    .deleteFrom('company_roles')
    .where('company_id', '=', company.id)
    .where('branch_id', '=', branch.id)
    .execute();
  await trx
    .updateTable('branches')
    .set({ status: 'closed', closed_at: now, equipment_minor: 0n, staff: 0, updated_at: now })
    .where('id', '=', branch.id)
    .execute();
  return { entryId: last?.entryId ?? null, balanceMinor: last?.balanceMinor ?? null };
}

/** يفك ارتباط الفرع بمكانه: العقار المملوك يرجع فاضي، وعقد الإيجار ينتهي. */
async function freePremises(trx: Trx, deps: Deps, branch: BranchRow, now: Date): Promise<void> {
  if (branch.property_id !== null) {
    await trx
      .updateTable('properties')
      .set({ use: 'idle', updated_at: now })
      .where('id', '=', branch.property_id)
      .where('use', '=', 'branch')
      .execute();
  }
  if (branch.lease_id === null) return;
  const lease = await trx
    .updateTable('leases')
    .set({ status: 'ended', ends_at: now, ended_reason: 'إقفال الفرع' })
    .where('id', '=', branch.lease_id)
    .where('status', '=', 'active')
    .returning(['property_id', 'landlord_kind', 'landlord_id'])
    .executeTakeFirst();
  if (lease === undefined) return;
  await trx
    .updateTable('properties')
    .set({ use: 'idle', updated_at: now })
    .where('id', '=', lease.property_id)
    .execute();
  if (lease.landlord_kind === 'character') {
    await emit(trx, deps, branch.world_id, [
      { characterId: lease.landlord_id, types: ['property'] },
    ]);
  }
}

/** يحوّل كل أصول الشركة إلى نقد وينهي عقودها. */
async function liquidate(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  reason: string,
): Promise<string[]> {
  const now = deps.clock.now();
  await trx
    .updateTable('job_openings')
    .set({ status: 'closed', updated_at: now })
    .where('company_id', '=', company.id)
    .execute();
  const contracts = await trx
    .selectFrom('employment_contracts')
    .selectAll()
    .where('company_id', '=', company.id)
    .where('status', '=', 'active')
    .orderBy('id')
    .forUpdate()
    .execute();
  for (const contract of contracts) await endContract(trx, deps, contract, reason);
  for (const branch of await liveBranches(trx, company.id)) {
    await dropBranch(trx, deps, company, branch);
  }
  const properties = await trx
    .selectFrom('properties')
    .selectAll()
    .where('owner_kind', '=', 'company')
    .where('owner_id', '=', company.id)
    .orderBy('id')
    .forUpdate()
    .execute();
  for (const row of properties) {
    if (row.locked_by !== null) throw new AppError('ASSET_BUSY');
    const value = instantSaleMinor(factsOf(row as PropertyRow, now), now);
    await settle(trx, deps, {
      worldId: company.world_id,
      kind: 'property_sale',
      dedupeKey: `property-sale:${row.id}:${now.toISOString()}`,
      currency: company.currency,
      from: { system: 'market' },
      to: firm(company.id),
      amountMinor: value,
      fromKind: 'property_sale',
      toKind: 'property_sale',
      subject: row.title,
    });
    await trx
      .updateTable('leases')
      .set({ status: 'ended', ends_at: now, ended_reason: reason })
      .where('property_id', '=', row.id)
      .where('status', '=', 'active')
      .execute();
    await trx
      .updateTable('properties')
      .set({
        owner_kind: 'system',
        owner_id: null,
        use: 'idle',
        rent_ask_minor: null,
        tenant_due_at: null,
        pledged_to: null,
        updated_at: now,
      })
      .where('id', '=', row.id)
      .execute();
  }
  await companyStep('sell', trx, deps, company);
  return contracts.map((contract) => contract.character_id);
}

async function retireShares(trx: Trx, deps: Deps, company: CompanyRow): Promise<void> {
  const held = await trx
    .selectFrom('company_shares')
    .select(['company_id'])
    .where('holder_kind', '=', 'company')
    .where('holder_id', '=', company.id)
    .execute();
  if (held.length > 0) throw new AppError('ASSET_BUSY');
  await trx.deleteFrom('company_roles').where('company_id', '=', company.id).execute();
  await trx
    .updateTable('company_proposals')
    .set({ status: 'cancelled', decided_at: deps.clock.now() })
    .where('company_id', '=', company.id)
    .where('status', '=', 'open')
    .where('hold_id', 'is', null)
    .execute();
  await trx
    .updateTable('recipe_licences')
    .set({ status: 'ended', updated_at: deps.clock.now() })
    .where((eb) => eb.or([eb('owner_id', '=', company.id), eb('licensee_id', '=', company.id)]))
    .where('status', '<>', 'ended')
    .execute();
}

/** إقفال اختياري بقرار الملاك: كل الذمم تنسد كاملة أول، والباقي للملاك. */
export async function closeCompany(trx: Trx, deps: Deps, company: CompanyRow): Promise<void> {
  requireLive(company);
  const listed = await trx
    .selectFrom('listings')
    .select('id')
    .where('seller_kind', '=', 'company')
    .where('seller_id', '=', company.id)
    .where('status', '=', 'open')
    .limit(1)
    .executeTakeFirst();
  if (listed !== undefined) throw new AppError('ASSET_BUSY');
  await catchUp(trx, deps, company, deps.clock.now());
  await companyStep('stop', trx, deps, company);
  await liquidate(trx, deps, company, 'إقفال الشركة');
  await companyStep('settle', trx, deps, company);
  const { availableMinor } = await accountOf(trx, company.world_id, firm(company.id));
  const { leftMinor } = await payClaims(trx, deps, company, availableMinor);
  if (leftMinor > 0n) throw new AppError('COMPANY_BLOCKED', { leftMinor: leftMinor.toString() });
  await retireShares(trx, deps, company);
  const rest = await accountOf(trx, company.world_id, firm(company.id));
  await distribute(
    trx,
    deps,
    company,
    rest.availableMinor,
    'company_payout',
    `close:${company.id}`,
  );
  await trx
    .updateTable('companies')
    .set({ status: 'closed', closed_at: deps.clock.now(), updated_at: deps.clock.now() })
    .where('id', '=', company.id)
    .execute();
}

/** إفلاس قضائي: تصفية بالأولوية، والعامل يستلم حقه كاملاً ولو نقصت الأصول. */
async function bankrupt(trx: Trx, deps: Deps, company: CompanyRow): Promise<string[]> {
  const now = deps.clock.now();
  await withdrawListings(trx, deps, company);
  await companyStep('stop', trx, deps, company);
  await companyStep('seize', trx, deps, company);
  const people = await liquidate(trx, deps, company, 'إفلاس الشركة');
  const { availableMinor } = await accountOf(trx, company.world_id, firm(company.id));
  if (availableMinor > 0n) {
    const paid = await payClaims(trx, deps, company, availableMinor);
    people.push(...paid.people);
  }
  const rest = await openClaims(trx, company.id);
  for (const claim of rest) {
    if (claim.kind === 'wages') {
      await payWageClaim(trx, deps, company, claim, claimLeft(claim), 'treasury');
      if (claim.creditor_id !== null) people.push(claim.creditor_id);
    }
    await trx
      .updateTable('company_claims')
      .set({ status: claim.kind === 'wages' ? 'moved' : 'written_off', closed_at: now })
      .where('id', '=', claim.id)
      .execute();
  }
  await companyStep('writeOff', trx, deps, company);
  // حصصها في شركات ثانية تروح لملاكها بالنسبة، لأن الدائنين أخذوا كل النقد.
  const held = await trx
    .selectFrom('company_shares')
    .selectAll()
    .where('holder_kind', '=', 'company')
    .where('holder_id', '=', company.id)
    .execute();
  const owners = (await shareholders(trx, company.id)).filter(
    (holder) => holder.holder_kind === 'character',
  );
  for (const row of held) {
    if (owners.length === 0) break;
    const parts = allocateByWeights(
      row.shares,
      owners.map((owner) => owner.shares),
    );
    await trx
      .deleteFrom('company_shares')
      .where('company_id', '=', row.company_id)
      .where('holder_kind', '=', 'company')
      .where('holder_id', '=', company.id)
      .execute();
    for (const [index, owner] of owners.entries()) {
      const part = parts[index] ?? 0n;
      if (part === 0n) continue;
      await trx
        .insertInto('company_shares')
        .values({
          world_id: row.world_id,
          company_id: row.company_id,
          holder_kind: 'character',
          holder_id: owner.holder_id,
          shares: part,
          updated_at: now,
        })
        .onConflict((oc) =>
          oc.columns(['company_id', 'holder_kind', 'holder_id']).doUpdateSet((eb) => ({
            shares: eb('company_shares.shares', '+', part),
            updated_at: now,
          })),
        )
        .execute();
    }
  }
  await retireShares(trx, deps, company);
  const final = await accountOf(trx, company.world_id, firm(company.id));
  await distribute(
    trx,
    deps,
    company,
    final.availableMinor,
    'company_payout',
    `bankrupt:${company.id}`,
  );
  await trx
    .updateTable('companies')
    .set({ status: 'bankrupt', closed_at: now, updated_at: now })
    .where('id', '=', company.id)
    .execute();
  await headline(trx, deps, {
    worldId: company.world_id,
    topic: 'company',
    cityId: company.city_id,
    title: `أفلست شركة ${company.name}`,
    body: 'انباعت أصولها، وحقوق العمال انصرفت قبل الدائنين والملاك.',
    link: { type: 'module', id: 'community', ref: `company:${company.id}` },
    sourceKey: `company:${company.id}:bankrupt`,
    at: now,
  });
  for (const characterId of await audienceOf(trx, company.id)) {
    await notify(trx, deps, {
      worldId: company.world_id,
      characterId,
      eventKey: `bankrupt:${company.id}`,
      kind: 'company_trouble',
      subject: `أُعلن إفلاس ${company.name}`,
      link: { type: 'module', id: 'company_hub', ref: company.id },
    });
  }
  return people;
}

/** يسحب عروض الشركة من سوق اللاعبين ويرجع المحجوز لها. */
async function withdrawListings(trx: Trx, deps: Deps, company: CompanyRow): Promise<void> {
  const rows = await trx
    .selectFrom('listings')
    .selectAll()
    .where('seller_kind', '=', 'company')
    .where('seller_id', '=', company.id)
    .where('status', '=', 'open')
    .forUpdate()
    .execute();
  for (const row of rows) await withdraw(trx, deps, row);
}

/** اندماج شركة مملوكة بالكامل في مالكتها: كل ما لها وعليها ينتقل كما هو. */
export async function mergeCompany(
  trx: Trx,
  deps: Deps,
  company: CompanyRow,
  into: CompanyRow,
): Promise<void> {
  requireLive(company);
  requireLive(into);
  if (into.currency !== company.currency) throw new AppError('CURRENCY_MISMATCH');
  const holders = await shareholders(trx, company.id);
  if (holders.length !== 1 || holders[0]?.holder_id !== into.id) throw new AppError('NOT_ELIGIBLE');
  if (company.form !== 'holding' && into.form !== 'holding' && into.sector !== company.sector) {
    throw new AppError('NOT_SUITABLE');
  }
  const branches = await liveBranches(trx, company.id);
  if (branches.length > 0 && into.sector !== company.sector) throw new AppError('NOT_SUITABLE');
  await lockFor(trx, 'company', into.id);
  await catchUp(trx, deps, company, deps.clock.now());
  await withdrawListings(trx, deps, company);
  const now = deps.clock.now();
  const cash = await accountOf(trx, company.world_id, firm(company.id));
  const ledger = await trx
    .selectFrom('ledger_accounts')
    .select(['balance_minor', 'held_minor'])
    .where('id', '=', cash.ledgerId)
    .executeTakeFirstOrThrow();
  // حجوزات طلبات التوريد مربوطة بحساب الشركة القديم، فلازم توصل أو تنلغي قبل الاندماج.
  if (ledger.held_minor > 0n) throw new AppError('ASSET_BUSY');
  await trx
    .updateTable('companies')
    .set({ status: 'merged', merged_into: into.id, closed_at: now, updated_at: now })
    .where('id', '=', company.id)
    .execute();
  if (ledger.balance_minor > 0n) {
    await settle(trx, deps, {
      worldId: company.world_id,
      kind: 'merger',
      dedupeKey: `merger:${company.id}`,
      currency: company.currency,
      from: firm(company.id),
      to: firm(into.id),
      amountMinor: ledger.balance_minor,
      fromKind: 'company_payout',
      toKind: 'company_capital',
      subject: company.name,
    });
  }
  const move = { company_id: into.id };
  await trx.updateTable('branches').set(move).where('company_id', '=', company.id).execute();
  await trx.updateTable('stock_items').set(move).where('company_id', '=', company.id).execute();
  await trx.updateTable('production_runs').set(move).where('company_id', '=', company.id).execute();
  await trx.updateTable('company_claims').set(move).where('company_id', '=', company.id).execute();
  await trx
    .updateTable('employment_contracts')
    .set({ ...move, employer_name: into.name })
    .where('company_id', '=', company.id)
    .where('status', '=', 'active')
    .execute();
  await trx
    .updateTable('job_openings')
    .set({ ...move, employer_name: into.name })
    .where('company_id', '=', company.id)
    .execute();
  await trx
    .updateTable('properties')
    .set({ owner_id: into.id })
    .where('owner_kind', '=', 'company')
    .where('owner_id', '=', company.id)
    .execute();
  await trx
    .updateTable('leases')
    .set({ landlord_id: into.id })
    .where('landlord_kind', '=', 'company')
    .where('landlord_id', '=', company.id)
    .execute();
  await trx
    .updateTable('leases')
    .set({ tenant_id: into.id, tenant_name: into.name })
    .where('tenant_kind', '=', 'company')
    .where('tenant_id', '=', company.id)
    .execute();
  await trx
    .updateTable('shipments')
    .set({ buyer_company: into.id })
    .where('buyer_company', '=', company.id)
    .execute();
  const research = await trx
    .selectFrom('company_research')
    .selectAll()
    .where('company_id', '=', company.id)
    .execute();
  for (const row of research) {
    await trx
      .insertInto('company_research')
      .values({ ...row, company_id: into.id })
      .onConflict((oc) =>
        oc.columns(['company_id', 'recipe']).doUpdateSet((eb) => ({
          level: eb.fn<number>('greatest', ['company_research.level', eb.val(row.level)]),
          updated_at: now,
        })),
      )
      .execute();
  }
  await companyMerged(trx, deps, company, into);
  await trx.deleteFrom('company_roles').where('company_id', '=', company.id).execute();
  await trx.deleteFrom('company_shares').where('company_id', '=', company.id).execute();
  invariant(company.id !== into.id, 'a company cannot merge into itself');
}
