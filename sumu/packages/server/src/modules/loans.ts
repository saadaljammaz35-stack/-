/**
 * التمويل (القسم 11): حاسبة، ثم نسخة عقد موقعة، ثم أقساط يومية بعد الراتب.
 *
 * أصل التمويل يخرج من حساب الإقراض ويرجع له، والربح للبنك. تمويل الأصل يدفعه البنك للبائع مباشرة
 * والأصل ينتقل للعميل مرهوناً. التأخير له غرامة واحدة لكل قسط تروح للخزانة وليس للبنك.
 */
import { createHash } from 'node:crypto';
import type {
  EntryKind,
  FinancingDto,
  LoanDetailsDto,
  LoanDto,
  LoanProductDto,
  LoanQuoteDto,
} from '@sumu/contracts';
import {
  CITIES,
  type CityId,
  cityOfVehicle,
  type CreditGrade,
  type CurrencyCode,
  dayNumber,
  formatMinor,
  instantSaleMinor,
  LOAN_PRODUCT_IDS,
  LOAN_PRODUCTS,
  type LoanPolicy,
  type LoanProductId,
  loanProfitMinor,
  loanSchedule,
  nextDailyOccurrence,
  payoffOf,
  RIYADH,
  toRiyals,
  vehicleInstantMinor,
  vehicleModel,
} from '@sumu/economy';
import { type Selectable, sql } from 'kysely';
import type { LoanAsset } from '../db/banking-tables.ts';
import { attempt, lockFor } from '../db/lock.ts';
import type { DB } from '../db/schema.ts';
import { json, transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId, newReference } from '../util/ids.ts';
import { bankFunds } from './bank-funds.ts';
import {
  bankById,
  bankCost,
  bankLine,
  type BankRow,
  requireActivity,
  termsAt,
  termsValue,
} from './bank-terms.ts';
import { booksOf, recentDays } from './books.ts';
import { registerCompanyEnd } from './company-end.ts';
import { GRADE_NAME, partyFor, type Standing, standingOf } from './credit.ts';
import { recordCredit } from './credit-log.ts';
import { emit, notify } from './events.ts';
import { registerWealthSource, tally } from './finance.ts';
import { once } from './idempotency.ts';
import { post, type PostingInput, systemAccountId } from './ledger.ts';
import {
  accountOf,
  audienceOf,
  company as firm,
  eventsFor,
  type PartyRef,
  settle,
} from './party.ts';
import type { PlayerActor } from './players.ts';
import {
  acquireProperty,
  lockProperty,
  log as logProperty,
  propertyPrice,
  returnToMarket,
} from './property.ts';
import { factsOf, type PropertyRow } from './property-value.ts';
import { setting } from './settings.ts';
import { vehicleValue } from './vehicle-value.ts';
import { acquireVehicle, dealerPrice, lockVehicle, transferVehicle } from './vehicles.ts';
import { legOf, legPostings, receive } from './wallet.ts';

export type LoanRow = Selectable<DB['loans']>;
type InstalmentRow = Selectable<DB['loan_instalments']>;
type QuoteRow = Selectable<DB['loan_quotes']>;

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** بعد الرواتب بخمس دقائق، فالراتب يوصل قبل القسط. */
export const LOAN_TIME = '21:05';
const DISPUTE_MINUTES = 10;
export const OPEN_LOANS = ['active', 'late', 'disputed', 'defaulted'] as const;

const borrowerOf = (row: Pick<LoanRow, 'borrower_kind' | 'borrower_id'>): PartyRef => ({
  kind: row.borrower_kind,
  id: row.borrower_id,
});
const link = (id: string) => ({ type: 'module' as const, id: 'installments' as const, ref: id });
const firstDue = (signed: Date): Date =>
  nextDailyOccurrence(new Date(signed.getTime() + 20 * HOUR), LOAN_TIME, RIYADH);
const dueOf = (first: Date, no: number) => new Date(first.getTime() + (no - 1) * DAY);

/* ---------- القدرة ---------- */

const INCOME: readonly EntryKind[] = [
  'salary',
  'work_bonus',
  'freelance_income',
  'rent_income',
  'dividend',
  'company_payout',
  'vehicle_income',
  'ad_income',
];
const WINDOW = 7;

/** متوسط دخل اليوم في آخر أسبوع بالريال. الشخص من كشفه، والشركة من صافي دفاترها. */
export async function dailyIncome(
  db: DbOrTrx,
  party: PartyRef,
  since: Date,
  now: Date,
): Promise<bigint> {
  const days = BigInt(Math.min(WINDOW, Math.max(1, dayNumber(since, now, RIYADH))));
  if (party.kind === 'company') {
    const [row, books] = await Promise.all([
      db
        .selectFrom('companies')
        .select('currency')
        .where('id', '=', party.id)
        .executeTakeFirstOrThrow(),
      booksOf(db, party.id, recentDays(now, WINDOW)),
    ]);
    // مصاريف التأسيس لمرة وحدة ما تنحسب من ربح التشغيل.
    const net = books
      .filter((item) => item.line !== 'setup')
      .reduce((sum, item) => sum + item.amount_minor, 0n);
    return net <= 0n ? 0n : toRiyals(net / days, row.currency, now);
  }
  const rows = await db
    .selectFrom('ledger_postings as p')
    .innerJoin('bank_accounts as a', 'a.ledger_account_id', 'p.account_id')
    .select(['p.currency'])
    .select((eb) => eb.fn.sum<bigint>('p.amount_minor').as('total'))
    .where('a.character_id', '=', party.id)
    .where('p.entry_kind', 'in', [...INCOME])
    .where('p.amount_minor', '>', 0n)
    .where('p.posted_at', '>=', new Date(now.getTime() - WINDOW * DAY))
    .groupBy('p.currency')
    .execute();
  return rows.reduce((sum, row) => sum + toRiyals(BigInt(row.total), row.currency, now), 0n) / days;
}

/** أقساط اليوم القائمة بالريال. */
async function dailyDues(db: DbOrTrx, party: PartyRef, now: Date): Promise<bigint> {
  const rows = await db
    .selectFrom('loans')
    .select(['currency', 'principal_minor', 'profit_minor', 'waived_minor', 'days'])
    .where('borrower_kind', '=', party.kind)
    .where('borrower_id', '=', party.id)
    .where('status', 'in', [...OPEN_LOANS])
    .execute();
  return rows.reduce(
    (sum, row) =>
      sum +
      toRiyals(
        (row.principal_minor + row.profit_minor - row.waived_minor) / BigInt(row.days),
        row.currency,
        now,
      ),
    0n,
  );
}

/** النقد المتاح بالريال: حسابات اللاعب الجارية، أو خزينة الشركة. */
async function cashOf(db: DbOrTrx, worldId: string, party: PartyRef, now: Date): Promise<bigint> {
  if (party.kind === 'company') {
    const own = await accountOf(db, worldId, party);
    return toRiyals(own.availableMinor, own.currency, now);
  }
  const rows = await db
    .selectFrom('bank_accounts as a')
    .innerJoin('ledger_accounts as l', 'l.id', 'a.ledger_account_id')
    .select(['l.currency', 'l.balance_minor', 'l.held_minor'])
    .where('a.character_id', '=', party.id)
    .where('a.type', '=', 'current')
    .where('a.status', '=', 'open')
    .execute();
  return rows.reduce(
    (sum, row) => sum + toRiyals(row.balance_minor - row.held_minor, row.currency, now),
    0n,
  );
}

interface Means {
  readonly standing: Standing;
  readonly policy: LoanPolicy;
  readonly incomeMinor: bigint;
  readonly duesMinor: bigint;
  readonly cashMinor: bigint;
}

async function meansOf(db: DbOrTrx, worldId: string, party: PartyRef, now: Date): Promise<Means> {
  const since =
    party.kind === 'character'
      ? db.selectFrom('characters').select('created_at').where('id', '=', party.id)
      : db.selectFrom('companies').select('created_at').where('id', '=', party.id);
  const { created_at: born } = await since.executeTakeFirstOrThrow();
  const [standing, { value: policy }, incomeMinor, duesMinor, cashMinor] = await Promise.all([
    standingOf(db, worldId, party, now),
    setting(db, 'loans.policy', now),
    dailyIncome(db, party, born, now),
    dailyDues(db, party, now),
    cashOf(db, worldId, party, now),
  ]);
  return { standing, policy, incomeMinor, duesMinor, cashMinor };
}

const roomOf = (means: Means): bigint => {
  const room = (means.incomeMinor * BigInt(means.policy.burdenBps)) / 10_000n - means.duesMinor;
  return room > 0n ? room : 0n;
};

/** سقف المبلغ بالريال حسب الدرجة. تمويل الأصل سقفه من سعر الأصل نفسه. */
function ceilingOf(product: LoanProductId, means: Means): bigint | null {
  const grade: CreditGrade = means.standing.grade;
  if (product === 'personal') return means.incomeMinor * BigInt(means.policy.incomeDays[grade]);
  if (product !== 'project') return null;
  const net = means.standing.netMinor > 0n ? means.standing.netMinor : 0n;
  const most = (net * BigInt(means.policy.equityBps[grade])) / 10_000n - means.standing.debtMinor;
  return most > 0n ? most : 0n;
}

/* ---------- الشاشة ---------- */

const lenders = (db: DbOrTrx, worldId: string): Promise<BankRow[]> =>
  db
    .selectFrom('banks as b')
    .selectAll('b')
    .where('b.world_id', '=', worldId)
    .where('b.status', '<>', 'closed')
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom('bank_restrictions as r')
            .select('r.id')
            .whereRef('r.bank_id', '=', 'b.id')
            .where('r.activity', '=', 'lending')
            .where('r.lifted_at', 'is', null),
        ),
      ),
    )
    .orderBy('b.created_at')
    .limit(40)
    .execute();

function blockOf(means: Means, product: LoanProductId): string | null {
  const { grade, late, open } = means.standing;
  if (grade === 'troubled') return 'عليك تمويل متعثر. أقفله أول';
  if (late > 0) return 'سدد أقساطك المتأخرة أول';
  if (grade === 'weak') return 'سجلك ضعيف الحين، وأثر التأخير ينقص مع الأيام';
  if (open >= means.policy.maxOpen) return `عندك ${String(open)} تمويلات قائمة وهذا الحد`;
  if (product === 'personal' && means.incomeMinor === 0n) return 'تحتاج دخل ثابت: وظيفة أو عمل حر';
  if (product === 'project' && means.incomeMinor === 0n)
    return 'الشركة تحتاج أرباح تشغيل هذا الأسبوع';
  return null;
}

export async function financing(
  deps: Deps,
  actor: PlayerActor,
  companyId?: string,
): Promise<FinancingDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const party = await partyFor(db, actor, companyId);
  const [means, banks, rows, owned] = await Promise.all([
    meansOf(db, actor.worldId, party, now),
    lenders(db, actor.worldId),
    loanRows(db)
      .where('l.borrower_kind', '=', party.kind)
      .where('l.borrower_id', '=', party.id)
      .orderBy('l.signed_at', 'desc')
      .limit(40)
      .execute(),
    db
      .selectFrom('company_shares as s')
      .innerJoin('companies as c', 'c.id', 's.company_id')
      .select(['c.id', 'c.name'])
      .where('s.holder_kind', '=', 'character')
      .where('s.holder_id', '=', actor.characterId)
      .where('c.status', 'in', ['active', 'restructuring'])
      .orderBy('c.created_at')
      .execute(),
  ]);
  const terms = new Map(
    await Promise.all(
      banks.map(async (bank) => {
        const [value, funds] = await Promise.all([
          termsAt(db, bank.id, now),
          bankFunds(db, bank, now),
        ]);
        return [bank.id, { margin: value.loan_margin_ppm, left: funds.lendingLeftMinor }] as const;
      }),
    ),
  );
  const currency = 'SAR' as const;
  const products = LOAN_PRODUCT_IDS.filter((id) => LOAN_PRODUCTS[id].borrower === party.kind).map(
    (id): LoanProductDto => {
      const item = LOAN_PRODUCTS[id];
      return {
        id,
        name: item.name,
        about: item.about,
        days: [...item.days],
        minMinor: means.policy.minMinor,
        maxMinor: ceilingOf(id, means)?.toString() ?? null,
        assetBps: means.policy.assetBps[means.standing.grade],
        currency,
        lenders: banks
          .map((bank) => ({
            bankId: bank.id,
            bank: bank.name_ar,
            dailyPpm: item.dailyPpm + (terms.get(bank.id)?.margin ?? 0),
            capacityMinor: terms.get(bank.id)?.left?.toString() ?? null,
          }))
          .toSorted((a, b) => a.dailyPpm - b.dailyPpm),
        blocked: blockOf(means, id),
      };
    },
  );
  const dtos = await loanDtos(db, rows);
  return {
    grade: means.standing.grade,
    score: means.standing.score,
    dailyIncomeMinor: means.incomeMinor.toString(),
    dailyDuesMinor: means.duesMinor.toString(),
    roomMinor: roomOf(means).toString(),
    currency,
    products,
    loans: dtos.filter((loan) => loan.status !== 'closed' && loan.status !== 'written_off'),
    closed: dtos.filter((loan) => loan.status === 'closed' || loan.status === 'written_off'),
    companies: owned,
  };
}

/* ---------- الحاسبة والعقد ---------- */

export interface QuoteInput {
  readonly product: LoanProductId;
  readonly bankId: string;
  readonly days: number;
  readonly amountMinor: string;
  readonly companyId?: string | undefined;
  readonly asset?: LoanAsset | undefined;
}

interface Offer {
  readonly bank: BankRow;
  readonly party: PartyRef;
  readonly title: string;
  readonly currency: CurrencyCode;
  /** قيمة الأصل قبل الرسوم، وسعره بالرسوم. */
  readonly valueMinor: bigint | null;
  readonly totalPriceMinor: bigint | null;
  readonly downMinor: bigint;
  readonly principalMinor: bigint;
  readonly profitMinor: bigint;
  readonly ratePpm: number;
  readonly checks: LoanQuoteDto['checks'];
  readonly version: string;
}

async function offerOf(
  db: DbOrTrx,
  deps: Deps,
  actor: PlayerActor,
  input: QuoteInput,
): Promise<Offer> {
  const now = deps.clock.now();
  const product = LOAN_PRODUCTS[input.product];
  if (!product.days.includes(input.days)) throw new AppError('VALIDATION', { field: 'days' });
  if ((product.borrower === 'company') !== (input.companyId !== undefined)) {
    throw new AppError('VALIDATION', { field: 'companyId' });
  }
  const party = await partyFor(db, actor, input.companyId, 'money');
  const bank = await bankById(db, actor.worldId, input.bankId);
  await requireActivity(db, bank, 'lending');
  const [means, terms, funds] = await Promise.all([
    meansOf(db, actor.worldId, party, now),
    termsAt(db, bank.id, now),
    bankFunds(db, bank, now),
  ]);
  const { grade } = means.standing;
  const amount = BigInt(input.amountMinor);
  let title = product.name;
  let currency: CurrencyCode = 'SAR';
  let valueMinor: bigint | null = null;
  let totalPriceMinor: bigint | null = null;
  if (input.product === 'property') {
    if (input.asset?.kind !== 'property') throw new AppError('VALIDATION', { field: 'asset' });
    const row = found(
      await db
        .selectFrom('properties')
        .selectAll()
        .where('world_id', '=', actor.worldId)
        .where('id', '=', input.asset.id)
        .executeTakeFirst(),
    );
    if (row.owner_kind !== 'system' || row.locked_by !== null) throw new AppError('SOLD_OUT');
    const price = await propertyPrice(db, row, now);
    ({ title, currency } = row);
    [valueMinor, totalPriceMinor] = [price.value, price.total];
  } else if (input.product === 'vehicle') {
    if (input.asset?.kind !== 'vehicle') throw new AppError('VALIDATION', { field: 'asset' });
    const item = found(vehicleModel(input.asset.model));
    if (item.kind === 'plane') throw new AppError('NOT_ELIGIBLE');
    const price = await dealerPrice(db, actor.worldId, actor.characterId, item, now);
    if (!price.available) throw new AppError('SOLD_OUT');
    title = item.name;
    currency = price.currency;
    [valueMinor, totalPriceMinor] = [price.value, price.total];
  } else if (input.product === 'project') {
    ({ currency } = await accountOf(db, actor.worldId, party));
  }
  const principalMinor = valueMinor === null ? amount : valueMinor - amount;
  const downMinor = valueMinor === null ? 0n : amount;
  const riyals = (value: bigint) => toRiyals(value, currency, now);
  if (principalMinor <= 0n || riyals(principalMinor) < BigInt(means.policy.minMinor)) {
    throw new AppError('AMOUNT_TOO_SMALL', { minMinor: means.policy.minMinor });
  }
  const ratePpm = product.dailyPpm + termsValue(terms).loanMarginPpm;
  const profitMinor = loanProfitMinor(principalMinor, ratePpm, input.days);
  const instalment = (principalMinor + profitMinor) / BigInt(input.days);
  const ceiling = ceilingOf(input.product, means);
  const upfront = valueMinor === null ? 0n : downMinor + (totalPriceMinor ?? 0n) - valueMinor;
  const cashAfter = means.cashMinor - riyals(upfront);
  // نص الكاش الباقي بعد الدفعة يساند الدخل على مدة التمويل.
  const support = cashAfter > 0n ? cashAfter / 2n / BigInt(input.days) : 0n;
  const checks = [
    {
      id: 'record',
      label: `سجلك «${GRADE_NAME[grade]}» وما عليك متأخرات`,
      met: grade !== 'troubled' && grade !== 'weak' && means.standing.late === 0,
    },
    {
      id: 'open',
      label: `تمويلاتك القائمة أقل من ${String(means.policy.maxOpen)}`,
      met: means.standing.open < means.policy.maxOpen,
    },
    valueMinor === null
      ? {
          id: 'limit',
          label: 'المبلغ ضمن حدك الحالي',
          met: ceiling === null || riyals(principalMinor) <= ceiling,
        }
      : {
          id: 'down',
          label: `الدفعة الأولى ${String(100 - means.policy.assetBps[grade] / 100)}% أو أكثر`,
          met: principalMinor * 10_000n <= valueMinor * BigInt(means.policy.assetBps[grade]),
        },
    {
      id: 'burden',
      label: 'دخلك يغطي القسط اليومي',
      met: riyals(instalment) <= roomOf(means) + support,
    },
    ...(upfront > 0n
      ? [{ id: 'cash', label: 'رصيدك يغطي الدفعة والرسوم', met: cashAfter >= 0n }]
      : []),
    {
      id: 'capacity',
      label: 'سيولة البنك تغطي التمويل',
      met:
        funds.lendingLeftMinor === null ||
        (riyals(principalMinor) <= funds.lendingLeftMinor &&
          riyals(principalMinor) <= (funds.singleMinor ?? 0n)),
    },
  ];
  const facts = [
    bank.id,
    party.kind,
    party.id,
    input.product,
    currency,
    valueMinor ?? '',
    downMinor,
    principalMinor,
    profitMinor,
    input.days,
    ratePpm,
    assetKey(input.asset),
  ];
  const version = `عقد-1-${createHash('sha256').update(facts.join('|')).digest('hex').slice(0, 12)}`;
  return {
    bank,
    party,
    title,
    currency,
    valueMinor,
    totalPriceMinor,
    downMinor,
    principalMinor,
    profitMinor,
    ratePpm,
    checks,
    version,
  };
}

function clausesOf(offer: Offer, days: number, policy: LoanPolicy): string[] {
  const money = (value: bigint) =>
    `${formatMinor(value, offer.currency)} ${symbolOf(offer.currency)}`;
  const total = offer.principalMinor + offer.profitMinor;
  return [
    `${offer.bank.name_ar} يموّل ${money(offer.principalMinor)} بربح ثابت ${money(offer.profitMinor)}، والإجمالي ${money(total)}.`,
    `السداد على ${String(days)} قسط، كل يوم الساعة ${LOAN_TIME} بتوقيت الرياض من حسابك.`,
    ...(offer.valueMinor === null
      ? []
      : [
          `البنك يدفع للبائع مباشرة، والأصل يصير باسمك مرهوناً: تستعمله وتؤجره، وما ينباع إلا بعد السداد.`,
        ]),
    `السداد المبكر يسقط ربح الأيام الباقية، ويبقى ربح ${String(policy.earlyDays)} يوم بس.`,
    `القسط اللي يتأخر ${String(policy.graceHours)} ساعة عليه غرامة ${String(policy.lateFeeBps / 100)}% مرة وحدة، وتروح للخزانة وليس للبنك.`,
    offer.valueMinor === null
      ? `بعد ${String(policy.defaultDays)} أيام تأخير يصير التمويل متعثراً ويحل باقيه، ويبقى لك دايم مبلغ يومك.`
      : `بعد ${String(policy.defaultDays)} أيام تأخير يُباع الأصل المرهون ويرجع لك الزايد عن الدين.`,
  ];
}

/** مفتاح ثابت للأصل، ما يتأثر بترتيب الحقول بعد تخزينها. */
const assetKey = (asset: LoanAsset | undefined): string =>
  asset === undefined
    ? ''
    : asset.kind === 'property'
      ? `property:${asset.id}`
      : `vehicle:${asset.model}:${asset.colour}`;

const symbolOf = (currency: CurrencyCode) =>
  currency === 'SAR' ? 'ر.س' : currency === 'AED' ? 'د.إ' : '£';

export async function quoteLoan(
  deps: Deps,
  actor: PlayerActor,
  input: QuoteInput,
): Promise<LoanQuoteDto> {
  const now = deps.clock.now();
  const offer = await offerOf(deps.db, deps, actor, input);
  const { value: policy } = await setting(deps.db, 'loans.policy', now);
  const id = newId(deps);
  const expiresAt = new Date(now.getTime() + policy.quoteMinutes * 60_000);
  await deps.db
    .insertInto('loan_quotes')
    .values({
      id,
      world_id: actor.worldId,
      character_id: actor.characterId,
      bank_id: offer.bank.id,
      borrower_kind: offer.party.kind,
      borrower_id: offer.party.id,
      product: input.product,
      currency: offer.currency,
      price_minor: offer.totalPriceMinor,
      down_minor: offer.downMinor,
      principal_minor: offer.principalMinor,
      profit_minor: offer.profitMinor,
      days: input.days,
      rate_ppm: offer.ratePpm,
      asset: json(input.asset ?? null),
      version: offer.version,
      expires_at: expiresAt,
      created_at: now,
    })
    .execute();
  const total = offer.principalMinor + offer.profitMinor;
  const first = firstDue(now);
  return {
    id,
    bank: offer.bank.name_ar,
    product: input.product,
    title: offer.title,
    currency: offer.currency,
    priceMinor: offer.totalPriceMinor?.toString() ?? null,
    downMinor: offer.downMinor.toString(),
    principalMinor: offer.principalMinor.toString(),
    profitMinor: offer.profitMinor.toString(),
    totalMinor: total.toString(),
    instalmentMinor: (total / BigInt(input.days)).toString(),
    days: input.days,
    firstDueAt: first.toISOString(),
    lastDueAt: dueOf(first, input.days).toISOString(),
    checks: offer.checks,
    eligible: offer.checks.every((check) => check.met),
    version: offer.version,
    clauses: clausesOf(offer, input.days, policy),
    expiresAt: expiresAt.toISOString(),
  };
}

const inputOf = (row: QuoteRow): QuoteInput => ({
  product: row.product,
  bankId: row.bank_id,
  days: row.days,
  amountMinor: (row.price_minor === null ? row.principal_minor : row.down_minor).toString(),
  companyId: row.borrower_kind === 'company' ? row.borrower_id : undefined,
  asset: (row.asset as LoanAsset | null) ?? undefined,
});

export async function signLoan(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  quoteId: string,
  version: string,
): Promise<LoanDetailsDto> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'loans.sign',
      key,
      request: { quoteId, version },
    },
    async (trx) => {
      const now = deps.clock.now();
      const quote = found(
        await trx
          .selectFrom('loan_quotes')
          .selectAll()
          .where('id', '=', quoteId)
          .where('character_id', '=', actor.characterId)
          .forUpdate()
          .executeTakeFirst(),
      );
      if (quote.status !== 'open') throw new AppError('QUOTE_USED');
      if (quote.expires_at <= now) throw new AppError('QUOTE_EXPIRED');
      // قرارات العميل والبنك تصطفّ، فما يوقع تمويلين فوق حده ولا يتجاوز البنك سيولته.
      await lockFor(trx, 'loans', quote.borrower_id);
      await lockFor(trx, 'bank', quote.bank_id);
      const offer = await offerOf(trx, deps, actor, inputOf(quote));
      // الموافقة على نسخة بعينها. أي تغير في السعر أو الربح يحتاج نسخة وموافقة جديدة.
      if (version !== quote.version || offer.version !== quote.version) {
        throw new AppError('QUOTE_CHANGED');
      }
      const missing = offer.checks.filter((check) => !check.met);
      if (missing.length > 0) {
        throw new AppError('NOT_ELIGIBLE', { missing: missing.map((check) => check.label) });
      }
      await trx
        .updateTable('loan_quotes')
        .set({ status: 'signed' })
        .where('id', '=', quoteId)
        .execute();
      const loanId = await openLoan(trx, deps, actor, quote, offer);
      return { id: loanId };
    },
  );
  return loanDetails(deps, actor, id);
}

async function openLoan(
  trx: Trx,
  deps: Deps,
  actor: PlayerActor,
  quote: QuoteRow,
  offer: Offer,
): Promise<string> {
  const now = deps.clock.now();
  const id = newId(deps);
  const first = firstDue(now);
  const { party, currency, principalMinor, profitMinor } = offer;
  await trx
    .insertInto('loans')
    .values({
      id,
      world_id: actor.worldId,
      reference: newReference(deps.random),
      bank_id: offer.bank.id,
      borrower_kind: party.kind,
      borrower_id: party.id,
      signed_by: actor.characterId,
      product: quote.product,
      title: offer.title,
      currency,
      principal_minor: principalMinor,
      profit_minor: profitMinor,
      down_minor: offer.downMinor,
      rate_ppm: offer.ratePpm,
      days: quote.days,
      contract_version: offer.version,
      next_try_at: first,
      signed_at: now,
      updated_at: now,
    })
    .execute();
  await trx
    .insertInto('loan_instalments')
    .values(
      loanSchedule(principalMinor, profitMinor, quote.days).map((item) => ({
        world_id: actor.worldId,
        loan_id: id,
        no: item.no,
        due_at: dueOf(first, item.no),
        principal_minor: item.principalMinor,
        profit_minor: item.profitMinor,
      })),
    )
    .execute();

  const asset = quote.asset as LoanAsset | null;
  let transactionId: string;
  if (asset === null) {
    transactionId = await disburse(trx, deps, actor, id, offer);
  } else {
    const paid = await post(trx, deps, {
      worldId: actor.worldId,
      kind: 'loan_purchase',
      dedupeKey: `loan:${id}`,
      currency,
      occurredAt: now,
      metadata: { loan: id, title: offer.title },
      postings: [
        {
          accountId: await systemAccountId(trx, actor.worldId, 'lending', currency),
          amountMinor: -principalMinor,
          entryKind: 'system',
        },
        {
          accountId: await systemAccountId(trx, actor.worldId, 'market', currency),
          amountMinor: principalMinor,
          entryKind: 'system',
        },
      ],
    });
    ({ transactionId } = paid);
    const financed = { loanId: id, amountMinor: principalMinor };
    const total = found(offer.totalPriceMinor ?? undefined).toString();
    const collateralId =
      asset.kind === 'property'
        ? (
            await acquireProperty(trx, deps, actor, {
              id: asset.id,
              buyer: party,
              priceMinor: total,
              key: id,
              financed,
            })
          ).id
        : await acquireVehicle(trx, deps, actor, {
            item: found(vehicleModel(asset.model)),
            colour: asset.colour,
            buyer: party,
            totalMinor: total,
            key: id,
            financed,
          });
    await trx
      .updateTable('loans')
      .set({ collateral_kind: asset.kind, collateral_id: collateralId })
      .where('id', '=', id)
      .execute();
  }
  await trx
    .updateTable('loans')
    .set({ transaction_id: transactionId })
    .where('id', '=', id)
    .execute();
  await touch(trx, deps, actor.worldId, party);
  return id;
}

async function disburse(
  trx: Trx,
  deps: Deps,
  actor: PlayerActor,
  loanId: string,
  offer: Offer,
): Promise<string> {
  const subject = `${offer.title}: ${offer.bank.name_ar}`;
  if (offer.party.kind === 'character') {
    const moved = await receive(trx, deps, {
      owner: actor,
      currency: offer.currency,
      amountMinor: offer.principalMinor,
      kind: 'loan',
      entryKind: 'loan_in',
      subject,
      dedupeKey: `loan:${loanId}`,
      from: { system: 'lending' },
    });
    return moved.transactionId;
  }
  const moved = await settle(trx, deps, {
    worldId: actor.worldId,
    kind: 'loan',
    dedupeKey: `loan:${loanId}`,
    currency: offer.currency,
    from: { system: 'lending' },
    to: offer.party,
    amountMinor: offer.principalMinor,
    fromKind: 'loan_in',
    toKind: 'loan_in',
    subject,
  });
  return moved.transactionId;
}

const touch = async (trx: Trx, deps: Deps, worldId: string, party: PartyRef) =>
  emit(
    trx,
    deps,
    worldId,
    await eventsFor(trx, [{ party, types: ['banking', 'balance', 'company'] }]),
  );

/* ---------- العرض ---------- */

const loanRows = (db: DbOrTrx) =>
  db
    .selectFrom('loans as l')
    .innerJoin('banks as b', 'b.id', 'l.bank_id')
    .selectAll('l')
    .select('b.name_ar as bank_name');
type LoanView = LoanRow & { bank_name: string };

const paidOf = (row: LoanRow) => row.paid_principal + row.paid_profit;
const totalOf = (row: LoanRow) => row.principal_minor + row.profit_minor - row.waived_minor;

async function loanDtos(db: DbOrTrx, rows: readonly LoanView[]): Promise<LoanDto[]> {
  if (rows.length === 0) return [];
  const parts = await db
    .selectFrom('loan_instalments')
    .select('loan_id')
    .select((eb) => [
      eb.fn.count<bigint>('no').filterWhere('status', '=', 'paid').as('paid'),
      eb.fn.min('due_at').filterWhere('status', 'in', ['due', 'late']).as('next'),
    ])
    .where(
      'loan_id',
      'in',
      rows.map((row) => row.id),
    )
    .groupBy('loan_id')
    .execute();
  const by = new Map(parts.map((part) => [part.loan_id, part]));
  return rows.map((row) => {
    const part = by.get(row.id);
    return {
      id: row.id,
      reference: row.reference,
      bankId: row.bank_id,
      bank: row.bank_name,
      product: row.product,
      title: row.title,
      companyId: row.borrower_kind === 'company' ? row.borrower_id : null,
      currency: row.currency,
      principalMinor: row.principal_minor.toString(),
      profitMinor: row.profit_minor.toString(),
      totalMinor: totalOf(row).toString(),
      paidMinor: paidOf(row).toString(),
      leftMinor: (row.status === 'closed' || row.status === 'written_off'
        ? 0n
        : totalOf(row) - paidOf(row)
      ).toString(),
      instalmentMinor: ((row.principal_minor + row.profit_minor) / BigInt(row.days)).toString(),
      days: row.days,
      daysPaid: Number(part?.paid ?? 0n),
      nextDueAt: (part?.next as Date | null | undefined)?.toISOString() ?? null,
      status: row.status,
      signedAt: row.signed_at.toISOString(),
      closedAt: row.closed_at?.toISOString() ?? null,
    };
  });
}

/** التمويل لصاحبه، أو لمن يدير مال الشركة المقترضة. */
async function mine(
  db: DbOrTrx,
  actor: PlayerActor,
  id: string,
  need: 'view' | 'money' = 'view',
): Promise<LoanView> {
  const row = found(
    await loanRows(db)
      .where('l.world_id', '=', actor.worldId)
      .where('l.id', '=', id)
      .executeTakeFirst(),
  );
  if (row.borrower_kind === 'character') {
    if (row.borrower_id !== actor.characterId) throw new AppError('NOT_FOUND');
  } else await partyFor(db, actor, row.borrower_id, need);
  return row;
}

const instalmentsOf = (db: DbOrTrx, loanId: string): Promise<InstalmentRow[]> =>
  db
    .selectFrom('loan_instalments')
    .selectAll()
    .where('loan_id', '=', loanId)
    .orderBy('no')
    .execute();

const openRows = (rows: readonly InstalmentRow[]) =>
  rows.filter((row) => row.status === 'due' || row.status === 'late');
const partsLeft = (row: InstalmentRow) => {
  const principal =
    row.principal_minor -
    (row.paid_minor < row.principal_minor ? row.paid_minor : row.principal_minor);
  return {
    principal,
    profit: row.principal_minor + row.profit_minor - row.paid_minor - principal,
    fee: row.late_fee_minor - row.late_fee_paid,
  };
};

function payoffNow(rows: readonly InstalmentRow[], policy: LoanPolicy, now: Date) {
  const open = openRows(rows);
  const result = payoffOf(
    open.map((row) => {
      const left = partsLeft(row);
      return {
        principalMinor: left.principal,
        profitMinor: left.profit,
        due: row.due_at <= now,
      };
    }),
    policy.earlyDays,
  );
  const fees = open.reduce((sum, row) => sum + partsLeft(row).fee, 0n);
  return { ...result, fees, totalMinor: result.principalMinor + result.profitMinor + fees };
}

export async function loanDetails(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<LoanDetailsDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const row = await mine(db, actor, id);
  const [[core], rows, { value: policy }] = await Promise.all([
    loanDtos(db, [row]),
    instalmentsOf(db, id),
    setting(db, 'loans.policy', now),
  ]);
  invariant(core !== undefined, 'loan lost its summary');
  const open = !['closed', 'written_off'].includes(row.status);
  const payoff = payoffNow(rows, policy, now);
  const overdue = openRows(rows).filter((item) => item.due_at <= now);
  const lateDays = row.late_since === null ? 0 : (now.getTime() - row.late_since.getTime()) / DAY;
  return {
    ...core,
    downMinor: row.down_minor.toString(),
    ratePpm: row.rate_ppm,
    contractVersion: row.contract_version,
    collateral:
      row.collateral_kind === null || row.collateral_id === null
        ? null
        : { kind: row.collateral_kind, id: row.collateral_id, title: row.title },
    overdueMinor: overdue
      .reduce((sum, item) => {
        const left = partsLeft(item);
        return sum + left.principal + left.profit;
      }, 0n)
      .toString(),
    lateFeeMinor: payoff.fees.toString(),
    lateSince: row.late_since?.toISOString() ?? null,
    defaultsAt:
      row.status === 'late' && row.late_since !== null
        ? new Date(row.late_since.getTime() + policy.defaultDays * DAY).toISOString()
        : null,
    payoffMinor: (open ? payoff.totalMinor : 0n).toString(),
    waivedMinor: (open && row.status !== 'defaulted'
      ? payoff.waivedMinor
      : row.waived_minor
    ).toString(),
    reschedule:
      (row.status === 'active' || row.status === 'late') &&
      row.reschedules === 0 &&
      lateDays < policy.defaultDays
        ? { days: [...LOAN_PRODUCTS[row.product].days], extraDailyPpm: row.rate_ppm }
        : null,
    canDispute: row.status === 'late' && row.disputes === 0,
    dispute:
      row.dispute_note === null
        ? null
        : {
            note: row.dispute_note,
            dueAt: row.dispute_due?.toISOString() ?? null,
            reply: row.dispute_reply,
          },
    instalments: rows.map((item) => ({
      no: item.no,
      dueAt: item.due_at.toISOString(),
      amountMinor: (item.principal_minor + item.profit_minor).toString(),
      paidMinor: item.paid_minor.toString(),
      lateFeeMinor: item.late_fee_minor.toString(),
      status: item.status,
    })),
  };
}

/* ---------- السداد ---------- */

interface Part {
  readonly row: InstalmentRow;
  readonly principal: bigint;
  readonly profit: bigint;
  readonly fee: bigint;
  readonly whole: boolean;
}

/** يوزع مبلغاً على الأقساط بالترتيب: الأصل ثم الربح ثم غرامته. */
function split(rows: readonly InstalmentRow[], budget: bigint): Part[] {
  let left = budget;
  const take = (need: bigint) => {
    const part = left < need ? left : need;
    left -= part;
    return part;
  };
  const parts: Part[] = [];
  for (const row of rows) {
    if (left <= 0n) break;
    const need = partsLeft(row);
    const principal = take(need.principal);
    const profit = take(need.profit);
    const fee = take(need.fee);
    parts.push({
      row,
      principal,
      profit,
      fee,
      whole: principal === need.principal && profit === need.profit && fee === need.fee,
    });
  }
  return parts;
}

const sizeOf = (parts: readonly Part[]) =>
  parts.reduce((sum, part) => sum + part.principal + part.profit + part.fee, 0n);
const needOf = (rows: readonly InstalmentRow[]) =>
  rows.reduce((sum, row) => {
    const left = partsLeft(row);
    return sum + left.principal + left.profit + left.fee;
  }, 0n);

const lockLoan = async (trx: Trx, id: string): Promise<LoanRow> =>
  found(
    await trx.selectFrom('loans').selectAll().where('id', '=', id).forUpdate().executeTakeFirst(),
  );

/** سطور المقترض: من حسابه بعملة التمويل، أو من الأساسي بصرف اليوم. */
async function borrowerLines(
  trx: Trx,
  deps: Deps,
  loan: LoanRow,
  signedMinor: bigint,
  entryKind: EntryKind,
  subject: string,
): Promise<PostingInput[]> {
  const party = borrowerOf(loan);
  if (party.kind === 'company') {
    const own = await accountOf(trx, loan.world_id, party, loan.currency);
    return [{ accountId: own.ledgerId, amountMinor: signedMinor, entryKind, subject }];
  }
  const leg = await legOf(
    trx,
    deps,
    { worldId: loan.world_id, characterId: party.id },
    {
      side: signedMinor < 0n ? 'pay' : 'receive',
      needMinor: signedMinor < 0n ? -signedMinor : signedMinor,
      currency: loan.currency,
    },
  );
  return legPostings(trx, loan.world_id, leg, signedMinor, { entryKind, subject });
}

/** أين يروح كل جزء: الأصل للإقراض، والربح للبنك، والغرامة للخزانة. */
async function lenderLines(
  trx: Trx,
  deps: Deps,
  loan: LoanRow,
  parts: readonly Part[],
): Promise<PostingInput[]> {
  const sum = (of: (part: Part) => bigint) => parts.reduce((total, part) => total + of(part), 0n);
  const [principal, profit, fee] = [
    sum((part) => part.principal),
    sum((part) => part.profit),
    sum((part) => part.fee),
  ];
  const bank = await bankById(trx, loan.world_id, loan.bank_id);
  const line = async (
    kind: 'lending' | 'treasury',
    amountMinor: bigint,
  ): Promise<PostingInput[]> =>
    amountMinor === 0n
      ? []
      : [
          {
            accountId: await systemAccountId(trx, loan.world_id, kind, loan.currency),
            amountMinor,
            entryKind: 'system',
          },
        ];
  return [
    ...(await line('lending', principal)),
    ...(await line('treasury', fee)),
    ...(await bankLine(trx, deps, bank, loan.currency, profit)),
  ];
}

/** يقيد السداد ويحدّث الأقساط والسجل. المال تحرك في المستدعي أو هنا بنفس المعاملة. */
async function settleParts(
  trx: Trx,
  deps: Deps,
  loan: LoanRow,
  parts: readonly Part[],
): Promise<LoanRow> {
  const now = deps.clock.now();
  const party = borrowerOf(loan);
  for (const part of parts) {
    await trx
      .updateTable('loan_instalments')
      .set({
        paid_minor: part.row.paid_minor + part.principal + part.profit,
        late_fee_paid: part.row.late_fee_paid + part.fee,
        ...(part.whole ? { status: 'paid' as const, paid_at: now } : {}),
      })
      .where('loan_id', '=', loan.id)
      .where('no', '=', part.row.no)
      .execute();
    if (part.whole && part.row.status === 'due' && loan.status === 'active') {
      await recordCredit(trx, deps, loan.world_id, party, {
        kind: 'instalment_paid',
        subject: `قسط ${String(part.row.no)}: ${loan.title}`,
        sourceKey: `loan-paid:${loan.id}:${String(part.row.no)}`,
        source: { kind: 'loan', id: loan.id },
        amountMinor: part.principal + part.profit,
        currency: loan.currency,
      });
    }
  }
  const rest = await trx
    .selectFrom('loan_instalments')
    .selectAll()
    .where('loan_id', '=', loan.id)
    .where('status', 'in', ['due', 'late'])
    .orderBy('no')
    .execute();
  const overdue = rest.some((row) => row.status === 'late');
  const next = rest[0];
  const updated = await trx
    .updateTable('loans')
    .set({
      paid_principal: loan.paid_principal + parts.reduce((sum, part) => sum + part.principal, 0n),
      paid_profit: loan.paid_profit + parts.reduce((sum, part) => sum + part.profit, 0n),
      updated_at: now,
      ...(loan.status === 'late' && !overdue
        ? { status: 'active' as const, late_since: null }
        : {}),
      ...(loan.status !== 'disputed' && loan.status !== 'defaulted'
        ? { next_try_at: overdue ? loan.next_try_at : (next?.due_at ?? null) }
        : {}),
    })
    .where('id', '=', loan.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  if (next === undefined) await closeLoan(trx, deps, updated);
  return updated;
}

/** إقفال التمويل: ينفك الرهن، وتنزل نقطة في السجل، ويوصل إشعار واحد. */
async function closeLoan(trx: Trx, deps: Deps, loan: LoanRow): Promise<void> {
  const now = deps.clock.now();
  await trx
    .updateTable('loans')
    .set({ status: 'closed', closed_at: now, next_try_at: null, late_since: null, updated_at: now })
    .where('id', '=', loan.id)
    .execute();
  await releasePledge(trx, loan);
  if (loan.status !== 'defaulted') {
    await recordCredit(trx, deps, loan.world_id, borrowerOf(loan), {
      kind: 'loan_closed',
      subject: `أقفلت ${loan.title}`,
      sourceKey: `loan-closed:${loan.id}`,
      source: { kind: 'loan', id: loan.id },
      amountMinor: loan.principal_minor,
      currency: loan.currency,
    });
  }
  await tellBorrower(trx, deps, loan, 'loan_closed', `closed:${loan.id}`, loan.title);
}

async function releasePledge(trx: Trx, loan: LoanRow): Promise<void> {
  if (loan.collateral_id === null) return;
  await trx
    .updateTable(loan.collateral_kind === 'property' ? 'properties' : 'vehicles')
    .set({ pledged_to: null })
    .where('pledged_to', '=', loan.id)
    .execute();
}

async function tellBorrower(
  trx: Trx,
  deps: Deps,
  loan: LoanRow,
  kind: 'loan_due' | 'loan_late' | 'loan_closed',
  key: string,
  subject: string,
  amountMinor?: bigint,
): Promise<void> {
  const party = borrowerOf(loan);
  const people = party.kind === 'character' ? [party.id] : await audienceOf(trx, party.id);
  for (const characterId of people) {
    await notify(trx, deps, {
      worldId: loan.world_id,
      characterId,
      eventKey: `loan:${key}`,
      kind,
      subject,
      ...(amountMinor === undefined ? {} : { amountMinor, currency: loan.currency }),
      link: link(loan.id),
    });
  }
}

async function collect(
  trx: Trx,
  deps: Deps,
  loan: LoanRow,
  parts: readonly Part[],
  key: string,
  subject: string,
): Promise<LoanRow> {
  const amount = sizeOf(parts);
  if (amount === 0n) return loan;
  await post(trx, deps, {
    worldId: loan.world_id,
    kind: 'loan_payment',
    dedupeKey: `loan-pay:${loan.id}:${key}`,
    currency: loan.currency,
    occurredAt: deps.clock.now(),
    metadata: { loan: loan.id },
    postings: [
      ...(await borrowerLines(trx, deps, loan, -amount, 'loan_payment', subject)),
      ...(await lenderLines(trx, deps, loan, parts)),
    ],
  });
  return settleParts(trx, deps, loan, parts);
}

const act = async (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  scope: string,
  request: unknown,
  work: (trx: Trx, loan: LoanRow, rows: InstalmentRow[]) => Promise<void>,
): Promise<LoanDetailsDto> => {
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
      await mine(trx, actor, id, 'money');
      const loan = await lockLoan(trx, id);
      if (!OPEN_LOANS.some((status) => status === loan.status)) throw new AppError('STAGE_PASSED');
      await work(trx, loan, openRows(await instalmentsOf(trx, id)));
      await touch(trx, deps, actor.worldId, borrowerOf(loan));
      return {};
    },
  );
  return loanDetails(deps, actor, id);
};

export const payLoan = (deps: Deps, actor: PlayerActor, key: string, id: string, count: number) =>
  act(deps, actor, key, id, 'loans.pay', { count }, async (trx, loan, rows) => {
    const chosen = rows.slice(0, count);
    if (chosen.length === 0) throw new AppError('STAGE_PASSED');
    await collect(trx, deps, loan, split(chosen, needOf(chosen)), key, `سداد: ${loan.title}`);
  });

export const settleLoan = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  payoffMinor: string,
) =>
  act(deps, actor, key, id, 'loans.settle', { payoffMinor }, async (trx, loan, rows) => {
    const { value: policy } = await setting(trx, 'loans.policy', deps.clock.now());
    const payoff = payoffNow(rows, policy, deps.clock.now());
    if (payoff.totalMinor.toString() !== payoffMinor) {
      throw new AppError('PRICE_CHANGED', { payoffMinor: payoff.totalMinor.toString() });
    }
    await payOff(trx, deps, loan, rows, key);
  });

/** يسقط ربح الأيام البعيدة ثم يسدد كل الباقي دفعة وحدة. */
async function payOff(
  trx: Trx,
  deps: Deps,
  loan: LoanRow,
  rows: readonly InstalmentRow[],
  key: string,
): Promise<void> {
  const now = deps.clock.now();
  const { value: policy } = await setting(trx, 'loans.policy', now);
  const lightened = await waiveProfit(trx, loan, rows, now, policy.earlyDays);
  await collect(
    trx,
    deps,
    lightened.loan,
    split(lightened.rows, needOf(lightened.rows)),
    `all:${key}`,
    `إقفال: ${loan.title}`,
  );
}

/** يسقط ربح الأقساط اللي ما حلت بعد أول `keepDays` منها، ويسجله على التمويل فيبقى مجموع العقد مفهوماً. */
async function waiveProfit(
  trx: Trx,
  loan: LoanRow,
  rows: readonly InstalmentRow[],
  now: Date,
  keepDays: number,
): Promise<{ loan: LoanRow; rows: InstalmentRow[] }> {
  let ahead = 0;
  let waived = 0n;
  const next: InstalmentRow[] = [];
  for (const row of rows) {
    const early = row.due_at > now;
    if (early) ahead += 1;
    const { profit } = partsLeft(row);
    if (profit === 0n || !early || ahead <= keepDays) {
      next.push(row);
      continue;
    }
    waived += profit;
    const lighter = { ...row, profit_minor: row.profit_minor - profit };
    next.push(lighter);
    await trx
      .updateTable('loan_instalments')
      .set({ profit_minor: lighter.profit_minor })
      .where('loan_id', '=', loan.id)
      .where('no', '=', row.no)
      .execute();
  }
  if (waived === 0n) return { loan, rows: next };
  const updated = await trx
    .updateTable('loans')
    .set({ waived_minor: loan.waived_minor + waived })
    .where('id', '=', loan.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  return { loan: updated, rows: next };
}

export const rescheduleLoan = (
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  days: number,
) =>
  act(deps, actor, key, id, 'loans.reschedule', { days }, async (trx, loan, rows) => {
    const now = deps.clock.now();
    if (loan.reschedules > 0 || !['active', 'late'].includes(loan.status)) {
      throw new AppError('NOT_ELIGIBLE');
    }
    if (!LOAN_PRODUCTS[loan.product].days.includes(days)) {
      throw new AppError('VALIDATION', { field: 'days' });
    }
    const left = rows.map(partsLeft);
    const principal = left.reduce((sum, part) => sum + part.principal, 0n);
    const fees = left.reduce((sum, part) => sum + part.fee, 0n);
    // ربح ما حل يبقى، وربح المدة الجديدة يحل محل ربح الأيام اللي ما جت.
    const earned = rows
      .filter((row) => row.due_at <= now)
      .reduce((sum, row) => sum + partsLeft(row).profit, 0n);
    const fresh = loanProfitMinor(principal, loan.rate_ppm, days);
    const paidRows = await trx
      .selectFrom('loan_instalments')
      .select((eb) => eb.fn.max('no').as('last'))
      .where('loan_id', '=', id)
      .where('status', '=', 'paid')
      .executeTakeFirstOrThrow();
    const last = paidRows.last ?? 0;
    // قسط انسدد جزء منه يبقى بما انسدد فيه.
    const partial = rows.filter((row) => row.paid_minor > 0n || row.late_fee_paid > 0n);
    for (const row of partial) {
      await trx
        .updateTable('loan_instalments')
        .set({
          principal_minor:
            row.paid_minor < row.principal_minor ? row.paid_minor : row.principal_minor,
          profit_minor:
            row.paid_minor > row.principal_minor ? row.paid_minor - row.principal_minor : 0n,
          late_fee_minor: row.late_fee_paid,
          status: 'paid',
          paid_at: now,
        })
        .where('loan_id', '=', id)
        .where('no', '=', row.no)
        .execute();
    }
    await trx
      .deleteFrom('loan_instalments')
      .where('loan_id', '=', id)
      .where('status', 'in', ['due', 'late'])
      .execute();
    const base = Math.max(last, ...partial.map((row) => row.no));
    const first = firstDue(now);
    await trx
      .insertInto('loan_instalments')
      .values(
        loanSchedule(principal, earned + fresh, days).map((item, index) => ({
          world_id: loan.world_id,
          loan_id: id,
          no: base + item.no,
          due_at: dueOf(first, item.no),
          principal_minor: item.principalMinor,
          profit_minor: item.profitMinor,
          ...(index === 0 ? { late_fee_minor: fees } : {}),
        })),
      )
      .execute();
    await trx
      .updateTable('loans')
      .set({
        profit_minor: loan.paid_profit + loan.waived_minor + earned + fresh,
        days: base + days,
        status: 'active',
        late_since: null,
        reschedules: 1,
        next_try_at: first,
        contract_version: `${loan.contract_version}-م`,
        updated_at: now,
      })
      .where('id', '=', id)
      .execute();
  });

export async function disputeLoan(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  note: string,
): Promise<LoanDetailsDto> {
  await transact(deps, async (trx) => {
    await mine(trx, actor, id, 'money');
    const loan = await lockLoan(trx, id);
    if (loan.status !== 'late' || loan.disputes > 0) throw new AppError('STAGE_PASSED');
    const due = new Date(deps.clock.now().getTime() + DISPUTE_MINUTES * 60_000);
    await trx
      .updateTable('loans')
      .set({
        status: 'disputed',
        disputes: 1,
        dispute_note: note,
        dispute_due: due,
        next_try_at: due,
      })
      .where('id', '=', id)
      .execute();
    await touch(trx, deps, actor.worldId, borrowerOf(loan));
  });
  return loanDetails(deps, actor, id);
}

/* ---------- التحصيل اليومي ---------- */

const BATCH = 20;

/** أقساط حلت: تنخصم لو كفى الرصيد، وإلا تتأخر بمهلة ثم غرامة وحدة ثم تعثر معلن. */
export async function collectLoans(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const rows = await trx
    .selectFrom('loans')
    .selectAll()
    .where('next_try_at', '<=', now)
    .orderBy('next_try_at')
    .orderBy('id')
    .limit(BATCH)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const loan of rows) {
    const done = await attempt(
      trx,
      async () => {
        await collectOne(trx, deps, loan);
        return true;
      },
      (error) => deps.log.error('loan collection failed', { loan: loan.id, error: String(error) }),
    );
    if (done === undefined) {
      await trx
        .updateTable('loans')
        .set({ next_try_at: new Date(now.getTime() + HOUR) })
        .where('id', '=', loan.id)
        .execute();
    }
    await touch(trx, deps, loan.world_id, borrowerOf(loan));
  }
  return rows.length === BATCH;
}

/** المتاح للسداد بعملة التمويل. الحساب المجمد أو المقفل ما ينخصم منه. */
async function payable(trx: Trx, deps: Deps, loan: LoanRow, needMinor: bigint): Promise<bigint> {
  const party = borrowerOf(loan);
  try {
    if (party.kind === 'company') {
      return (await accountOf(trx, loan.world_id, party, loan.currency)).availableMinor;
    }
    const leg = await legOf(
      trx,
      deps,
      { worldId: loan.world_id, characterId: party.id },
      { side: 'pay', needMinor, currency: loan.currency },
    );
    if (leg.exchange === null) return leg.wallet.availableMinor;
    const cost = -leg.own(-needMinor);
    return cost <= leg.wallet.availableMinor
      ? needMinor
      : (leg.wallet.availableMinor * needMinor) / (cost + 1n);
  } catch (error) {
    if (error instanceof AppError) return 0n;
    throw error;
  }
}

async function collectOne(trx: Trx, deps: Deps, input: LoanRow): Promise<void> {
  const now = deps.clock.now();
  let loan = input;
  if (loan.status === 'disputed') loan = await decideDispute(trx, deps, loan);
  const { value: policy } = await setting(trx, 'loans.policy', now);
  const rows = openRows(await instalmentsOf(trx, loan.id));
  const due = rows.filter((row) => row.due_at <= now);
  if (due.length === 0) {
    await trx
      .updateTable('loans')
      .set({ next_try_at: rows[0]?.due_at ?? null })
      .where('id', '=', loan.id)
      .execute();
    return;
  }
  const need = needOf(due);
  const have = await payable(trx, deps, loan, need);
  const stamp = now.toISOString();
  if (loan.status === 'defaulted') {
    // المتعثر يسدد من الزايد عن مبلغ يومه، فيقدر يرجع يشتغل ويبني نفسه.
    const floor = loan.borrower_kind === 'character' ? BigInt(policy.protectedMinor) : 0n;
    const spare = have - floor;
    if (spare > 0n) {
      const parts = split(due, spare < need ? spare : need);
      loan = await collect(trx, deps, loan, parts, stamp, `متعثر: ${loan.title}`);
      if (sizeOf(parts) === need) return;
    }
    const since = loan.late_since ?? now;
    if (now.getTime() - since.getTime() >= policy.writeOffDays * DAY) {
      await writeOff(trx, deps, loan);
      return;
    }
    await trx
      .updateTable('loans')
      .set({ next_try_at: new Date(now.getTime() + 12 * HOUR) })
      .where('id', '=', loan.id)
      .execute();
    return;
  }
  // كل قسط وحده بالترتيب: اللي يكفيه الرصيد ينسد، والباقي يتأخر.
  let left = have;
  const ready: InstalmentRow[] = [];
  for (const row of due) {
    const cost = needOf([row]);
    if (cost > left) break;
    left -= cost;
    ready.push(row);
  }
  if (ready.length > 0) {
    loan = await collect(trx, deps, loan, split(ready, needOf(ready)), stamp, `قسط: ${loan.title}`);
  }
  const missing = due.slice(ready.length);
  if (missing.length === 0) return;
  await markLate(trx, deps, loan, missing, policy);
  const since = loan.late_since ?? missing[0]?.due_at ?? now;
  if (now.getTime() - since.getTime() >= policy.defaultDays * DAY) {
    await declareDefault(trx, deps, { ...loan, late_since: since });
  }
}

async function markLate(
  trx: Trx,
  deps: Deps,
  loan: LoanRow,
  missing: readonly InstalmentRow[],
  policy: LoanPolicy,
): Promise<void> {
  const now = deps.clock.now();
  for (const row of missing) {
    const size = row.principal_minor + row.profit_minor;
    const grown = now.getTime() - row.due_at.getTime() >= policy.graceHours * HOUR;
    const fee = (size * BigInt(policy.lateFeeBps)) / 10_000n || 1n;
    if (row.status === 'late' && !(grown && row.late_fee_minor === 0n)) continue;
    await trx
      .updateTable('loan_instalments')
      .set({
        status: 'late',
        ...(grown && row.late_fee_minor === 0n ? { late_fee_minor: fee } : {}),
      })
      .where('loan_id', '=', loan.id)
      .where('no', '=', row.no)
      .execute();
    if (row.status === 'late') continue;
    await recordCredit(trx, deps, loan.world_id, borrowerOf(loan), {
      kind: 'instalment_late',
      subject: `تأخر قسط ${String(row.no)}: ${loan.title}`,
      sourceKey: `loan-late:${loan.id}:${String(row.no)}`,
      source: { kind: 'loan', id: loan.id },
      amountMinor: size,
      currency: loan.currency,
    });
    await tellBorrower(
      trx,
      deps,
      loan,
      'loan_late',
      `late:${loan.id}:${String(row.no)}`,
      loan.title,
      size,
    );
  }
  await trx
    .updateTable('loans')
    .set({
      status: 'late',
      late_since: loan.late_since ?? missing[0]?.due_at ?? now,
      next_try_at: new Date(now.getTime() + HOUR),
      updated_at: now,
    })
    .where('id', '=', loan.id)
    .execute();
}

/** التعثر: يسقط ربح الأيام الباقية ويحل الأصل كله، والمرهون يُباع والزايد لصاحبه. */
async function declareDefault(trx: Trx, deps: Deps, input: LoanRow): Promise<void> {
  const now = deps.clock.now();
  const { loan, rows } = await waiveProfit(
    trx,
    input,
    openRows(await instalmentsOf(trx, input.id)),
    now,
    0,
  );
  await trx
    .updateTable('loan_instalments')
    .set({ status: 'late', due_at: sql<Date>`least(due_at, ${now})` })
    .where('loan_id', '=', loan.id)
    .where('status', '=', 'due')
    .execute();
  const troubled = await trx
    .updateTable('loans')
    .set({
      status: 'defaulted',
      late_since: input.late_since,
      next_try_at: new Date(now.getTime() + 12 * HOUR),
      updated_at: now,
    })
    .where('id', '=', loan.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  await recordCredit(trx, deps, loan.world_id, borrowerOf(loan), {
    kind: 'loan_default',
    subject: `تعثر ${loan.title}`,
    sourceKey: `loan-default:${loan.id}`,
    source: { kind: 'loan', id: loan.id },
    amountMinor: needOf(rows),
    currency: loan.currency,
  });
  await tellBorrower(
    trx,
    deps,
    loan,
    'loan_late',
    `default:${loan.id}`,
    `${loan.title}: صار متعثر`,
    needOf(rows),
  );
  if (troubled.collateral_id !== null) await foreclose(trx, deps, troubled);
}

/** يبيع المرهون بسعر النظام الفوري، ويسدد منه، ويرجع الزايد لصاحبه. */
async function foreclose(trx: Trx, deps: Deps, loan: LoanRow): Promise<void> {
  invariant(loan.collateral_id !== null, 'nothing to foreclose');
  const now = deps.clock.now();
  let price: bigint;
  let currency: CurrencyCode;
  if (loan.collateral_kind === 'property') {
    const row: PropertyRow = await lockProperty(trx, loan.collateral_id);
    price = instantSaleMinor(factsOf(row, now), now);
    ({ currency } = row);
    await returnToMarket(trx, deps, row, 'بيع المرهون');
    await logProperty(trx, deps, row, 'sold', price);
  } else {
    const row = await lockVehicle(trx, loan.collateral_id);
    price = vehicleInstantMinor(vehicleValue(row, now));
    ({ currency } = CITIES[cityOfVehicle(row.city_id) satisfies CityId]);
    await transferVehicle(trx, deps, row, null, price);
  }
  // المركبة المنقولة لبلد ثاني تنباع بعملته، فنحولها لعملة التمويل بصرف اليوم.
  if (currency !== loan.currency) {
    const riyals = toRiyals(price, currency, now);
    price =
      loan.currency === 'SAR'
        ? riyals
        : (riyals * 1_000_000n) / toRiyals(1_000_000n, loan.currency, now);
  }
  const rows = openRows(await instalmentsOf(trx, loan.id));
  const need = needOf(rows);
  const parts = split(rows, price < need ? price : need);
  const surplus = price - sizeOf(parts);
  await post(trx, deps, {
    worldId: loan.world_id,
    kind: 'foreclosure',
    dedupeKey: `foreclose:${loan.id}`,
    currency: loan.currency,
    occurredAt: now,
    metadata: { loan: loan.id, priceMinor: price.toString() },
    postings: [
      {
        accountId: await systemAccountId(trx, loan.world_id, 'market', loan.currency),
        amountMinor: -price,
        entryKind: 'system',
      },
      ...(await lenderLines(trx, deps, loan, parts)),
      ...(surplus > 0n
        ? await borrowerLines(
            trx,
            deps,
            loan,
            surplus,
            loan.collateral_kind === 'property' ? 'property_sale' : 'vehicle_sale',
            `الباقي من بيع ${loan.title}`,
          )
        : []),
    ],
  });
  await trx
    .updateTable('loans')
    .set({ collateral_kind: null, collateral_id: null })
    .where('id', '=', loan.id)
    .execute();
  await settleParts(trx, deps, { ...loan, collateral_kind: null, collateral_id: null }, parts);
}

/** شطب الباقي بعد المهلة: خسارة على البنك المموّل، وأثرها يبقى في السجل. */
async function writeOff(trx: Trx, deps: Deps, loan: LoanRow): Promise<void> {
  const now = deps.clock.now();
  const left = loan.principal_minor - loan.paid_principal;
  if (left > 0n) {
    const bank = await bankById(trx, loan.world_id, loan.bank_id);
    await post(trx, deps, {
      worldId: loan.world_id,
      kind: 'loan_write_off',
      dedupeKey: `loan-write-off:${loan.id}`,
      currency: loan.currency,
      occurredAt: now,
      metadata: { loan: loan.id },
      postings: [
        {
          accountId: await systemAccountId(trx, loan.world_id, 'lending', loan.currency),
          amountMinor: left,
          entryKind: 'system',
        },
        ...(await bankCost(trx, deps, bank, loan.currency, left)),
      ],
    });
  }
  await trx
    .updateTable('loan_instalments')
    .set({ status: 'waived' })
    .where('loan_id', '=', loan.id)
    .where('status', 'in', ['due', 'late'])
    .execute();
  await trx
    .updateTable('loans')
    .set({ status: 'written_off', next_try_at: null, closed_at: now, updated_at: now })
    .where('id', '=', loan.id)
    .execute();
  await recordCredit(trx, deps, loan.world_id, borrowerOf(loan), {
    kind: 'loan_written_off',
    subject: `انشطب باقي ${loan.title}`,
    sourceKey: `loan-written-off:${loan.id}`,
    source: { kind: 'loan', id: loan.id },
    amountMinor: left,
    currency: loan.currency,
  });
}

/** يحكم من الدفتر: هل كان الرصيد يكفي وقت الاستحقاق والنظام ما خصم؟ */
async function decideDispute(trx: Trx, deps: Deps, loan: LoanRow): Promise<LoanRow> {
  const now = deps.clock.now();
  const late = openRows(await instalmentsOf(trx, loan.id)).filter((row) => row.status === 'late');
  const [row] = late;
  let accepted = false;
  let reply = 'ما لقينا قسط متأخر على هذا التمويل';
  if (row !== undefined) {
    const need = row.principal_minor + row.profit_minor;
    const had = await balanceAt(trx, loan, row.due_at);
    accepted = had >= need;
    reply = accepted
      ? 'رصيدك كان يكفي وقت الموعد. شلنا الغرامة وأثر التأخير'
      : `رصيدك وقت الموعد كان ${formatMinor(had, loan.currency)} والقسط ${formatMinor(need, loan.currency)}، فالتأخير ثابت`;
    if (accepted) {
      await trx
        .updateTable('loan_instalments')
        .set((eb) => ({ status: 'due', late_fee_minor: eb.ref('late_fee_paid') }))
        .where('loan_id', '=', loan.id)
        .where('status', '=', 'late')
        .execute();
      await trx
        .updateTable('credit_events')
        .set({ voided_at: now, appealed: true, appeal_reply: reply })
        .where('kind', '=', 'instalment_late')
        .where('source_id', '=', loan.id)
        .where('voided_at', 'is', null)
        .execute();
    }
  }
  return trx
    .updateTable('loans')
    .set({
      status: accepted || row === undefined ? 'active' : 'late',
      dispute_due: null,
      dispute_reply: reply,
      ...(accepted ? { late_since: null } : {}),
      next_try_at: now,
      updated_at: now,
    })
    .where('id', '=', loan.id)
    .returningAll()
    .executeTakeFirstOrThrow();
}

/** الأقساط التي عليها غرامة، والرصيد وقت موعد كل قسط. تقرأها المحكمة المالية. */
export async function instalmentFacts(
  db: DbOrTrx,
  loanId: string,
): Promise<{ no: number; feeMinor: bigint; needMinor: bigint; hadMinor: bigint }[]> {
  const loan = await db
    .selectFrom('loans')
    .selectAll()
    .where('id', '=', loanId)
    .executeTakeFirstOrThrow();
  const rows = await db
    .selectFrom('loan_instalments')
    .selectAll()
    .where('loan_id', '=', loanId)
    .where('late_fee_minor', '>', 0n)
    .orderBy('no')
    .execute();
  const facts = [];
  for (const row of rows) {
    facts.push({
      no: row.no,
      feeMinor: row.late_fee_minor,
      needMinor: row.principal_minor + row.profit_minor,
      hadMinor: await balanceAt(db, loan, row.due_at),
    });
  }
  return facts;
}

/** حكم برد الغرامات اللي مالها حق: المدفوع يرجع من الخزانة، وغير المدفوع يسقط. */
export async function returnLateFees(
  trx: Trx,
  deps: Deps,
  loanId: string,
  reference: string,
): Promise<bigint> {
  const now = deps.clock.now();
  const loan = await lockLoan(trx, loanId);
  const wronged = (await instalmentFacts(trx, loanId)).filter(
    (item) => item.hadMinor >= item.needMinor,
  );
  if (wronged.length === 0) return 0n;
  const numbers = wronged.map((item) => item.no);
  const rows = await trx
    .selectFrom('loan_instalments')
    .select(['no', 'late_fee_paid'])
    .where('loan_id', '=', loanId)
    .where('no', 'in', numbers)
    .forUpdate()
    .execute();
  const paid = rows.reduce((sum, row) => sum + row.late_fee_paid, 0n);
  await trx
    .updateTable('loan_instalments')
    .set({ late_fee_minor: 0n, late_fee_paid: 0n })
    .where('loan_id', '=', loanId)
    .where('no', 'in', numbers)
    .execute();
  // اللي ما انسدد منها تبدأ مهلته من الحين، فما ترجع نفس الغرامة بالجولة الجاية.
  await trx
    .updateTable('loan_instalments')
    .set({ status: 'due', due_at: now })
    .where('loan_id', '=', loanId)
    .where('no', 'in', numbers)
    .where('status', '=', 'late')
    .execute();
  if (paid > 0n) {
    await settle(trx, deps, {
      worldId: loan.world_id,
      kind: 'late_fee_return',
      dedupeKey: `late-fee-return:${loanId}:${reference}`,
      currency: loan.currency,
      from: { system: 'treasury' },
      to: borrowerOf(loan),
      amountMinor: paid,
      fromKind: 'refund',
      toKind: 'refund',
      subject: `رد غرامة ${loan.title}`,
    });
  }
  await trx
    .updateTable('credit_events')
    .set({ voided_at: now, appealed: true, appeal_reply: `انشال أثره بحكم القضية ${reference}` })
    .where('kind', '=', 'instalment_late')
    .where('source_id', '=', loanId)
    .where('voided_at', 'is', null)
    .execute();
  return wronged.reduce((sum, item) => sum + item.feeMinor, 0n);
}

/** رصيد حساب السداد لحظة معينة من قيود الدفتر. */
async function balanceAt(db: DbOrTrx, loan: LoanRow, at: Date): Promise<bigint> {
  const account =
    loan.borrower_kind === 'company'
      ? await db
          .selectFrom('companies')
          .select('ledger_account_id as id')
          .where('id', '=', loan.borrower_id)
          .executeTakeFirst()
      : await db
          .selectFrom('bank_accounts')
          .select('ledger_account_id as id')
          .where('character_id', '=', loan.borrower_id)
          .where('is_primary', '=', true)
          .executeTakeFirst();
  if (account === undefined) return 0n;
  const row = await db
    .selectFrom('ledger_postings')
    .select('balance_after_minor')
    .where('account_id', '=', account.id)
    .where('posted_at', '<=', at)
    .orderBy('id', 'desc')
    .limit(1)
    .executeTakeFirst();
  return row?.balance_after_minor ?? 0n;
}

/* ---------- نهاية المقترض ---------- */

const openFor = (trx: Trx, party: PartyRef): Promise<LoanRow[]> =>
  trx
    .selectFrom('loans')
    .selectAll()
    .where('borrower_kind', '=', party.kind)
    .where('borrower_id', '=', party.id)
    .where('status', 'in', [...OPEN_LOANS])
    .orderBy('signed_at')
    .orderBy('id')
    .forUpdate()
    .execute();

/** إفلاس أو حذف حساب: كل تمويل يحل، والمرهون يُباع له أولاً والزايد لصاحبه. */
export async function seizeLoans(trx: Trx, deps: Deps, party: PartyRef): Promise<void> {
  const now = deps.clock.now();
  for (const loan of await openFor(trx, party)) {
    if (loan.status === 'defaulted') continue;
    await declareDefault(trx, deps, { ...loan, late_since: loan.late_since ?? now });
  }
}

/** يسدد من المتاح ما يقدر عليه، ويشطب الباقي خسارة على البنك المموّل. */
export async function finishLoans(trx: Trx, deps: Deps, party: PartyRef): Promise<void> {
  for (const row of await openFor(trx, party)) {
    let loan = row;
    const rows = openRows(await instalmentsOf(trx, loan.id));
    const need = needOf(rows);
    const have = await payable(trx, deps, loan, need);
    if (have > 0n) {
      const parts = split(rows, have < need ? have : need);
      loan = await collect(trx, deps, loan, parts, 'wind-up', `إقفال: ${loan.title}`);
      if (sizeOf(parts) === need) continue;
    }
    await writeOff(trx, deps, loan);
  }
}

registerCompanyEnd({
  seize: (trx, deps, company) => seizeLoans(trx, deps, firm(company.id)),
  writeOff: (trx, deps, company) => finishLoans(trx, deps, firm(company.id)),
  // الإقفال الاختياري يحتاج كل تمويلات الشركة مسددة كاملة من خزينتها.
  async settle(trx, deps, company) {
    for (const loan of await openFor(trx, firm(company.id))) {
      const rows = openRows(await instalmentsOf(trx, loan.id));
      const { value: policy } = await setting(trx, 'loans.policy', deps.clock.now());
      const { totalMinor } = payoffNow(rows, policy, deps.clock.now());
      const { availableMinor } = await accountOf(trx, company.world_id, firm(company.id));
      if (availableMinor < totalMinor) {
        throw new AppError('COMPANY_BLOCKED', {
          leftMinor: (totalMinor - availableMinor).toString(),
        });
      }
      await payOff(trx, deps, loan, rows, 'close');
    }
  },
  async merge(trx, _deps, company, into) {
    await trx
      .updateTable('loans')
      .set({ borrower_id: into.id })
      .where('borrower_kind', '=', 'company')
      .where('borrower_id', '=', company.id)
      .where('status', 'in', [...OPEN_LOANS])
      .execute();
  },
});

registerWealthSource(async (db, owners, now) => {
  const rows = await db
    .selectFrom('loans')
    .select(['borrower_id', 'currency', 'principal_minor', 'paid_principal'])
    .where('borrower_kind', '=', 'character')
    .where('borrower_id', 'in', owners)
    .where('status', 'in', [...OPEN_LOANS])
    .execute();
  return {
    kind: 'loans',
    liabilities: tally(
      rows,
      (row) => row.borrower_id,
      (row) => toRiyals(row.principal_minor - row.paid_principal, row.currency, now),
    ),
  };
});
