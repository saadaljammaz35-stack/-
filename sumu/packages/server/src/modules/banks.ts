/**
 * البنوك الخاصة وبنوك اللاعبين (القسم 12).
 *
 * التأسيس بشرطين: رأس المال والائتمان الممتاز، ويتحققان من جديد لحظة التأكيد. رأس المال يصير مال
 * البنك بحصة مؤسسه وليس رسماً. أرصدة المودعين تبقى بأسمائهم ولا تدخل في مال البنك. عملاء السوق
 * نموذج محاكاة معلن، والرقابة تقيس وتقيّد نشاطاً بعينه بقرار قابل للمراجعة.
 */
import type {
  BankDayDto,
  BankDeskDto,
  BankDto,
  BankFoundingDto,
  BankTermsDto,
  PlayerCardDto,
} from '@sumu/contracts';
import {
  bankBranchMinor,
  BANK_BRANCH_DAILY_MINOR,
  bankDay,
  type BankPolicy,
  BASE_RATE,
  CITIES,
  CITY_IDS,
  type CityId,
  dayIndex,
  insuredPart,
  isCityId,
  RIYADH,
  lastDailyOccurrence,
  TELLER_DAILY_MINOR,
  tellersNeeded,
  toRiyals,
  type BankCardId,
} from '@sumu/economy';
import type { BankActivity } from '../db/banking-tables.ts';
import { lockFor } from '../db/lock.ts';
import { json, transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { isReservedName } from '../util/text.ts';
import { bankCardBounds, bankCardDto, bankCards, writeBankCard } from './bank-cards.ts';
import { type BankFunds, bankFunds } from './bank-funds.ts';
import {
  activeRestrictions,
  bankById,
  type BankRow,
  depositBps,
  ownCash,
  type TermsRow,
  termsAt,
  termsValue,
  writeTerms,
} from './bank-terms.ts';
import { dayKey } from './books.ts';
import { GRADE_NAME, standingOf } from './credit.ts';
import { emit, notify } from './events.ts';
import { registerWealthSource, tally } from './finance.ts';
import { once } from './idempotency.ts';
import { openLedgerAccount, post, type PostingInput, systemAccountId } from './ledger.ts';
import { decideLiquidation } from './liquidation.ts';
import { headline } from './news.ts';
import { character } from './party.ts';
import { characterByPublicNo, cardColumns, playerCard, type PlayerActor } from './players.ts';
import { setting } from './settings.ts';
import { pay, receive, wallet } from './wallet.ts';

const DAY = 86_400_000;
const MAX_MANAGERS = 5;
const START_TELLERS = 10;
const COVERAGE = 'bank.deposit_coverage_minor';

/* ---------- العرض ---------- */

const termsDto = (row: TermsRow): BankTermsDto => ({
  version: row.version,
  transferFlatMinor: row.transfer_flat_minor.toString(),
  transferBps: row.transfer_bps,
  cardFeeBps: row.card_fee_bps,
  depositExtraBps: row.deposit_extra_bps,
  loanMarginPpm: row.loan_margin_ppm,
  effectiveFrom: row.effective_from.toISOString(),
});

const cityName = (id: string): string => (isCityId(id) ? CITIES[id].name : id);

async function bankDtos(
  db: DbOrTrx,
  actor: PlayerActor,
  rows: readonly BankRow[],
  now: Date,
): Promise<BankDto[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const [branches, founders, managers, restrictions, mine, held, products, coverage, terms] =
    await Promise.all([
      db
        .selectFrom('bank_branches')
        .select(['bank_id', 'city_id'])
        .where('bank_id', 'in', ids)
        .orderBy('opened_at')
        .execute(),
      db
        .selectFrom('banks as b')
        .innerJoin('characters as c', 'c.id', 'b.owner_id')
        .select(['b.id', 'c.display_name'])
        .where('b.id', 'in', ids)
        .execute(),
      db
        .selectFrom('bank_managers')
        .select('bank_id')
        .where('bank_id', 'in', ids)
        .where('character_id', '=', actor.characterId)
        .execute(),
      db
        .selectFrom('bank_restrictions')
        .select(['bank_id', 'activity'])
        .where('bank_id', 'in', ids)
        .where('lifted_at', 'is', null)
        .execute(),
      db
        .selectFrom('bank_accounts as a')
        .innerJoin('ledger_accounts as l', 'l.id', 'a.ledger_account_id')
        .select(['a.bank_id', 'l.currency', 'l.balance_minor'])
        .where('a.character_id', '=', actor.characterId)
        .where('a.status', '<>', 'closed')
        .where('a.bank_id', 'in', ids)
        .execute(),
      db
        .selectFrom('term_deposits')
        .select(['bank_id', 'principal_minor'])
        .where('character_id', '=', actor.characterId)
        .where('status', '=', 'active')
        .where('bank_id', 'in', ids)
        .execute(),
      setting(db, 'deposits.products', now),
      setting(db, COVERAGE, now),
      Promise.all(ids.map((id) => termsAt(db, id, now))),
    ]);
  const cards = await bankCards(db, terms, now);
  return rows.map((row, index): BankDto => {
    const own = terms[index];
    invariant(own !== undefined, 'bank without terms');
    const accounts = mine.filter((item) => item.bank_id === row.id);
    const total =
      accounts.reduce((sum, item) => sum + toRiyals(item.balance_minor, item.currency, now), 0n) +
      held
        .filter((item) => item.bank_id === row.id)
        .reduce((sum, item) => sum + item.principal_minor, 0n);
    return {
      id: row.id,
      name: row.name_ar,
      kind: row.kind,
      status: row.status,
      colour: row.colour as BankDto['colour'],
      emblem: row.emblem as BankDto['emblem'],
      slogan: row.slogan,
      reputation: row.kind === 'player' ? Math.round(row.reputation_ppm / 10_000) : null,
      branches: branches
        .filter((item) => item.bank_id === row.id)
        .map((item) => cityName(item.city_id)),
      founder: founders.find((item) => item.id === row.id)?.display_name ?? null,
      foundedAt: row.created_at.toISOString(),
      terms: termsDto(own),
      deposits: Object.entries(products.value).map(([id, product]) => ({
        id: id as BankDto['deposits'][number]['id'],
        name: product.name,
        days: product.days,
        profitBps: depositBps(product, own.deposit_extra_bps),
      })),
      cards: (cards.get(row.id) ?? []).map(bankCardDto),
      restricted: restrictions
        .filter((item) => item.bank_id === row.id)
        .map((item) => item.activity),
      myAccounts: accounts.length,
      myTotalMinor: total.toString(),
      myInsuredMinor: insuredPart(total, BigInt(coverage.value)).insuredMinor.toString(),
      managed:
        row.owner_id === actor.characterId || managers.some((item) => item.bank_id === row.id),
    };
  });
}

export async function banks(deps: Deps, actor: PlayerActor) {
  const { db } = deps;
  const now = deps.clock.now();
  const [rows, coverage, conditions] = await Promise.all([
    db
      .selectFrom('banks')
      .selectAll()
      .where('world_id', '=', actor.worldId)
      .where('status', '<>', 'closed')
      .orderBy((eb) => eb.case('kind').when('system').then(0).when('private').then(1).else(2).end())
      .orderBy('reputation_ppm', 'desc')
      .orderBy('created_at')
      .limit(60)
      .execute(),
    setting(db, COVERAGE, now),
    founding(db, actor, now),
  ]);
  return {
    coverageMinor: coverage.value,
    items: await bankDtos(db, actor, rows, now),
    founding: conditions,
  };
}

export async function bank(deps: Deps, actor: PlayerActor, id: string): Promise<BankDto> {
  const now = deps.clock.now();
  const row = await bankById(deps.db, actor.worldId, id);
  return found((await bankDtos(deps.db, actor, [row], now))[0]);
}

/* ---------- التأسيس ---------- */

/** شرطا التأسيس كما هما الآن: رأس المال في حساب واحد بالريال، والسجل ممتاز. */
async function founding(
  db: DbOrTrx,
  actor: PlayerActor,
  now: Date,
  accountId?: string,
): Promise<BankFoundingDto> {
  const [capital, grade, standing, own, mine] = await Promise.all([
    setting(db, 'bank.founding_capital_minor', now),
    setting(db, 'bank.founding_credit', now),
    standingOf(db, actor.worldId, character(actor.characterId), now),
    richest(db, actor, accountId),
    db
      .selectFrom('banks')
      .select('id')
      .where('owner_id', '=', actor.characterId)
      .where('status', '<>', 'closed')
      .executeTakeFirst(),
  ]);
  const capitalMet = own.availableMinor >= BigInt(capital.value);
  const creditMet = standing.grade === grade.value;
  return {
    capitalMinor: capital.value,
    haveMinor: own.availableMinor.toString(),
    capitalMet,
    grade: GRADE_NAME[standing.grade],
    creditMet,
    bankId: mine?.id ?? null,
    canFound: capitalMet && creditMet && mine === undefined,
  };
}

/** الحساب المحدد، أو أكبر حساب ريال عند اللاعب. */
async function richest(db: DbOrTrx, actor: PlayerActor, accountId?: string) {
  if (accountId !== undefined) return wallet(db, actor, { accountId });
  const row = await db
    .selectFrom('bank_accounts as a')
    .innerJoin('ledger_accounts as l', 'l.id', 'a.ledger_account_id')
    .select('a.id')
    .where('a.character_id', '=', actor.characterId)
    .where('a.type', '=', 'current')
    .where('a.status', '=', 'open')
    .where('l.currency', '=', 'SAR')
    .orderBy((eb) => eb('l.balance_minor', '-', eb.ref('l.held_minor')), 'desc')
    .limit(1)
    .executeTakeFirst();
  return wallet(db, actor, row === undefined ? {} : { accountId: row.id });
}

const nameKey = (name: string) => name.replace(/\s+/g, ' ').trim();

export async function foundBank(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: {
    name: string;
    slogan: string;
    colour: string;
    emblem: string;
    accountId?: string | undefined;
  },
): Promise<BankDto> {
  const name = nameKey(input.name);
  if (isReservedName(name)) throw new AppError('NAME_NOT_ALLOWED');
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'banks.found',
      key,
      request: input,
    },
    async (trx) => {
      const now = deps.clock.now();
      await lockFor(trx, 'banks', actor.worldId);
      const conditions = await founding(trx, actor, now, input.accountId);
      if (conditions.bankId !== null) throw new AppError('LIMIT_REACHED', { max: 1 });
      if (!conditions.creditMet) throw new AppError('NOT_ELIGIBLE', { grade: conditions.grade });
      if (!conditions.capitalMet) {
        throw new AppError('INSUFFICIENT_FUNDS', {
          availableMinor: conditions.haveMinor,
          neededMinor: conditions.capitalMinor,
        });
      }
      const taken = await trx
        .selectFrom('banks')
        .select('id')
        .where('world_id', '=', actor.worldId)
        .where('name_ar', '=', name)
        .where('status', '<>', 'closed')
        .executeTakeFirst();
      if (taken !== undefined) throw new AppError('NAME_TAKEN');
      const own = await richest(trx, actor, input.accountId);
      const capital = BigInt(conditions.capitalMinor);
      const bankId = newId(deps);
      const ledgerId = await openLedgerAccount(trx, deps, actor.worldId, 'bank', 'SAR');
      await trx
        .insertInto('banks')
        .values({
          id: bankId,
          world_id: actor.worldId,
          code: `p-${bankId}`,
          name_ar: name,
          kind: 'player',
          status: 'open',
          owner_id: actor.characterId,
          ledger_account_id: ledgerId,
          capital_minor: capital,
          colour: input.colour,
          emblem: input.emblem,
          slogan: input.slogan,
          reputation_ppm: 550_000,
          tellers: START_TELLERS,
          settled_through: lastDailyOccurrence(now, '00:00', RIYADH),
          created_at: now,
        })
        .execute();
      await writeTerms(trx, deps, { id: bankId, world_id: actor.worldId }, 1, {
        transferFlatMinor: 0n,
        transferBps: 0,
        cardFeeBps: 10_000,
        depositExtraBps: 0,
        loanMarginPpm: 300,
        by: actor.characterId,
        from: now,
      });
      await trx
        .insertInto('bank_branches')
        .values({
          id: newId(deps),
          world_id: actor.worldId,
          bank_id: bankId,
          city_id: 'riyadh',
          cost_minor: 0n,
          opened_at: now,
        })
        .execute();
      await pay(trx, deps, {
        owner: actor,
        accountId: own.id,
        currency: 'SAR',
        amountMinor: capital,
        kind: 'bank_capital',
        entryKind: 'company_capital',
        subject: `رأس مال ${name}`,
        dedupeKey: `bank-capital:${bankId}`,
        to: { ledgerId, entryKind: 'system' },
      });
      await notify(trx, deps, {
        ...actor,
        eventKey: `bank-opened:${bankId}`,
        kind: 'bank_opened',
        subject: name,
        amountMinor: capital,
        currency: 'SAR',
        link: { type: 'module', id: 'main_bank', ref: `bank:${bankId}` },
      });
      await headline(trx, deps, {
        worldId: actor.worldId,
        topic: 'bank',
        title: `افتتح ${name}`,
        body: 'بنك جديد بترخيص البنك المركزي، وودائعه مؤمّنة للحد المعلن.',
        link: { type: 'module', id: 'main_bank', ref: `bank:${bankId}` },
        sourceKey: `bank:${bankId}:open`,
      });
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['banking', 'balance', 'notification'] },
      ]);
      return { id: bankId };
    },
  );
  return bank(deps, actor, id);
}

/* ---------- الإدارة ---------- */

/** بنك يديره اللاعب. من لا يديره يشوفه «غير موجود» في مسارات الإدارة. */
async function managedBank(
  db: DbOrTrx,
  actor: PlayerActor,
  id: string,
  need: 'manage' | 'own' = 'manage',
): Promise<BankRow> {
  const row = await bankById(db, actor.worldId, id);
  if (row.owner_id === actor.characterId) return row;
  const manager = await db
    .selectFrom('bank_managers')
    .select('bank_id')
    .where('bank_id', '=', id)
    .where('character_id', '=', actor.characterId)
    .executeTakeFirst();
  if (manager === undefined) throw new AppError('NOT_FOUND');
  if (need === 'own') throw new AppError('FORBIDDEN');
  return row;
}

const lockedBank = async (
  trx: Trx,
  actor: PlayerActor,
  id: string,
  need: 'manage' | 'own' = 'manage',
): Promise<BankRow> => {
  await lockFor(trx, 'bank', id);
  const row = await managedBank(trx, actor, id, need);
  if (row.status === 'closed') throw new AppError('BANK_UNAVAILABLE');
  return row;
};

const dayDto = (row: {
  day_key: string;
  customers: number;
  loan_income: bigint;
  fee_income: bigint;
  deposit_cost: bigint;
  loan_losses: bigint;
  running_cost: bigint;
  player_income: bigint;
  net_minor: bigint;
}): BankDayDto => ({
  day: row.day_key,
  customers: row.customers,
  loanIncomeMinor: row.loan_income.toString(),
  feeIncomeMinor: row.fee_income.toString(),
  depositCostMinor: row.deposit_cost.toString(),
  lossesMinor: row.loan_losses.toString(),
  runningMinor: row.running_cost.toString(),
  playersMinor: row.player_income.toString(),
  netMinor: (row.net_minor + row.player_income).toString(),
});

/** أقل مال يبقى في البنك: رأس مال التأسيس، وفوقه احتياطي ودائع اللاعبين. */
async function requiredOf(db: DbOrTrx, row: BankRow, now: Date): Promise<bigint> {
  if (row.kind !== 'player') return row.capital_minor;
  const { value } = await setting(db, 'bank.founding_capital_minor', now);
  return BigInt(value);
}

export async function bankDesk(deps: Deps, actor: PlayerActor, id: string): Promise<BankDeskDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const row = await managedBank(db, actor, id);
  const [core, funds, { value: policy }, days, next, branches, managers, restrictions, required] =
    await Promise.all([
      bankDtos(db, actor, [row], now),
      bankFunds(db, row, now),
      setting(db, 'bank.policy', now),
      db
        .selectFrom('bank_days')
        .selectAll()
        .where('bank_id', '=', id)
        .orderBy('day_key', 'desc')
        .limit(14)
        .execute(),
      db
        .selectFrom('bank_terms')
        .selectAll()
        .where('bank_id', '=', id)
        .where('effective_from', '>', now)
        .orderBy('version', 'desc')
        .limit(1)
        .executeTakeFirst(),
      db
        .selectFrom('bank_branches')
        .selectAll()
        .where('bank_id', '=', id)
        .orderBy('opened_at')
        .execute(),
      managersOf(db, id),
      activeRestrictions(db, id),
      requiredOf(db, row, now),
    ]);
  const latest = days[0];
  const spare = funds.ownMinor - required;
  const running =
    TELLER_DAILY_MINOR * BigInt(row.tellers) + BANK_BRANCH_DAILY_MINOR * BigInt(branches.length);
  return {
    bank: found(core[0]),
    owner: row.owner_id === actor.characterId,
    ownMinor: funds.ownMinor.toString(),
    capitalMinor: row.capital_minor.toString(),
    requiredMinor: required.toString(),
    withdrawableMinor: (spare > 0n && row.status === 'open' ? spare : 0n).toString(),
    playerDepositsMinor: funds.depositsMinor.toString(),
    playerAccounts: funds.accounts,
    reserveMinor: funds.reserveMinor.toString(),
    lentMinor: funds.lentMinor.toString(),
    lendingLeftMinor: (funds.lendingLeftMinor ?? 0n).toString(),
    badLoansMinor: funds.badMinor.toString(),
    weekNetMinor: days
      .slice(0, 7)
      .reduce((sum, day) => sum + day.net_minor + day.player_income, 0n)
      .toString(),
    tellers: row.tellers,
    tellersNeeded: tellersNeeded(latest?.customers ?? 5_000),
    dailyCostMinor: running.toString(),
    days: days.toReversed().map(dayDto),
    nextTerms: next === undefined ? null : termsDto(next),
    ranges: policy.range,
    cardBounds: await bankCardBounds(db, now),
    branches: branches.map((item) => ({
      city: item.city_id,
      name: cityName(item.city_id),
      openedAt: item.opened_at.toISOString(),
    })),
    branchOffers:
      branches.length >= policy.maxBranches
        ? []
        : CITY_IDS.filter((city) => !branches.some((item) => item.city_id === city)).map(
            (city) => ({
              city,
              name: CITIES[city].name,
              priceMinor: branchPrice(branches.length, city).toString(),
            }),
          ),
    managers,
    restrictions: restrictions.map((item) => ({
      id: item.id,
      activity: item.activity,
      reason: item.reason,
      since: item.created_at.toISOString(),
      reviewing: item.review_due !== null,
      reply: item.review_reply,
    })),
    troubleSince: row.trouble_since?.toISOString() ?? null,
    closesAt:
      row.trouble_since === null
        ? null
        : new Date(row.trouble_since.getTime() + policy.graceDays * DAY).toISOString(),
  };
}

const managersOf = async (db: DbOrTrx, id: string): Promise<PlayerCardDto[]> => {
  const rows = await db
    .selectFrom('bank_managers as m')
    .innerJoin('characters as c', 'c.id', 'm.character_id')
    .innerJoin('cities', 'cities.id', 'c.city_id')
    .select(cardColumns)
    .where('m.bank_id', '=', id)
    .orderBy('m.created_at')
    .execute();
  return rows.map(playerCard);
};

/** البنك يفتح بالريال، وتكلفة المدينة تراعي مستوى أسعارها. */
const branchPrice = (existing: number, city: CityId): bigint => {
  const level = CITIES[city].priceLevel * (CITIES[city].currency === 'SAR' ? 1 : 1.4);
  invariant(BASE_RATE.SAR === 1, 'the riyal is the base currency');
  return bankBranchMinor(existing - 1, level);
};

const tellBank = async (trx: Trx, deps: Deps, row: BankRow): Promise<void> => {
  const managers = await trx
    .selectFrom('bank_managers')
    .select('character_id')
    .where('bank_id', '=', row.id)
    .execute();
  await emit(
    trx,
    deps,
    row.world_id,
    [
      ...(row.owner_id === null ? [] : [row.owner_id]),
      ...managers.map((item) => item.character_id),
    ].map((characterId) => ({ characterId, types: ['banking', 'balance', 'notification'] })),
  );
};

export async function editBank(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  input: {
    slogan?: string | undefined;
    colour?: string | undefined;
    emblem?: string | undefined;
    tellers?: number | undefined;
  },
): Promise<BankDeskDto> {
  await transact(deps, async (trx) => {
    const row = await lockedBank(trx, actor, id);
    const changes = Object.fromEntries(
      Object.entries(input).filter(([, value]) => value !== undefined),
    );
    if (Object.keys(changes).length > 0) {
      await trx.updateTable('banks').set(changes).where('id', '=', id).execute();
    }
    await tellBank(trx, deps, row);
  });
  return bankDesk(deps, actor, id);
}

/** شروط فئة من بطاقات البنك. اللي عنده بطاقة تبقى على شروطها وقت إصدارها. */
export async function editBankCard(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  product: BankCardId,
  input: {
    name: string;
    cashbackBps: number;
    maxDailyMinor: string;
    minWealthMinor: string;
    offered: boolean;
  },
): Promise<BankDeskDto> {
  await transact(deps, async (trx) => {
    const row = await lockedBank(trx, actor, id);
    await writeBankCard(
      trx,
      deps,
      row,
      product,
      {
        name: input.name,
        cashbackBps: input.cashbackBps,
        maxDailyMinor: BigInt(input.maxDailyMinor),
        minWealthMinor: BigInt(input.minWealthMinor),
        offered: input.offered,
      },
      actor,
    );
    await tellBank(trx, deps, row);
  });
  return bankDesk(deps, actor, id);
}

/** إصدار أسعار جديد: داخل نطاق البنك المركزي، ويسري بعد مهلة الإعلان. */
export async function priceBank(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: {
    transferFlatMinor: string;
    transferBps: number;
    cardFeeBps: number;
    depositExtraBps: number;
    loanMarginPpm: number;
  },
): Promise<BankDeskDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'banks.terms',
      key,
      request: { id, ...input },
    },
    async (trx) => {
      const now = deps.clock.now();
      const row = await lockedBank(trx, actor, id);
      const { value: policy } = await setting(trx, 'bank.policy', now);
      for (const field of Object.keys(policy.range) as (keyof BankPolicy['range'])[]) {
        const value = Number(input[field]);
        const { min, max } = policy.range[field];
        if (value < min || value > max) throw new AppError('VALIDATION', { field });
      }
      const last = await trx
        .selectFrom('bank_terms')
        .select((eb) => eb.fn.max('version').as('version'))
        .where('bank_id', '=', id)
        .executeTakeFirstOrThrow();
      await writeTerms(trx, deps, row, (last.version ?? 0) + 1, {
        ...input,
        transferFlatMinor: BigInt(input.transferFlatMinor),
        by: actor.characterId,
        from: new Date(now.getTime() + policy.noticeHours * 3_600_000),
      });
      await tellBank(trx, deps, row);
      return {};
    },
  );
  return bankDesk(deps, actor, id);
}

export async function openBankBranch(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { city: string; priceMinor: string },
): Promise<BankDeskDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'banks.branch',
      key,
      request: { id, ...input },
    },
    async (trx) => {
      const now = deps.clock.now();
      const row = await lockedBank(trx, actor, id, 'own');
      if (!isCityId(input.city)) throw new AppError('NOT_FOUND');
      const { value: policy } = await setting(trx, 'bank.policy', now);
      const branches = await trx
        .selectFrom('bank_branches')
        .select('city_id')
        .where('bank_id', '=', id)
        .execute();
      if (
        branches.length >= policy.maxBranches ||
        branches.some((item) => item.city_id === input.city)
      ) {
        throw new AppError('LIMIT_REACHED', { max: policy.maxBranches });
      }
      const price = branchPrice(branches.length, input.city);
      if (price.toString() !== input.priceMinor) {
        throw new AppError('PRICE_CHANGED', { priceMinor: price.toString() });
      }
      // الفرع من مال البنك نفسه، وما يجوز ينزّله تحت الحد النظامي.
      const own = await ownCash(trx, row);
      if (own - price < (await requiredOf(trx, row, now)) / 2n) {
        throw new AppError('INSUFFICIENT_FUNDS', {
          availableMinor: own.toString(),
          neededMinor: price.toString(),
        });
      }
      await bankMove(trx, deps, row, -price, 'market', `bank-branch:${id}:${input.city}`);
      await trx
        .insertInto('bank_branches')
        .values({
          id: newId(deps),
          world_id: row.world_id,
          bank_id: id,
          city_id: input.city,
          cost_minor: price,
          opened_at: now,
        })
        .execute();
      await tellBank(trx, deps, row);
      return {};
    },
  );
  return bankDesk(deps, actor, id);
}

/** حركة بين مال البنك وحساب نظام. */
async function bankMove(
  trx: Trx,
  deps: Deps,
  row: BankRow,
  signedMinor: bigint,
  other: 'market' | 'treasury',
  dedupeKey: string,
  occurredAt?: Date,
): Promise<string> {
  invariant(row.ledger_account_id !== null, 'the bank has no money of its own');
  const postings: PostingInput[] = [
    { accountId: row.ledger_account_id, amountMinor: signedMinor, entryKind: 'system' },
    {
      accountId: await systemAccountId(trx, row.world_id, other, 'SAR'),
      amountMinor: -signedMinor,
      entryKind: 'system',
    },
  ];
  const posted = await post(trx, deps, {
    worldId: row.world_id,
    kind: 'bank_operations',
    dedupeKey,
    currency: 'SAR',
    occurredAt: occurredAt ?? deps.clock.now(),
    metadata: { bank: row.id },
    postings,
  });
  return posted.transactionId;
}

export async function moveBankCapital(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: { direction: 'in' | 'out'; amountMinor: string },
): Promise<BankDeskDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'banks.capital',
      key,
      request: { id, ...input },
    },
    async (trx) => {
      const now = deps.clock.now();
      const row = await lockedBank(trx, actor, id, 'own');
      invariant(row.ledger_account_id !== null, 'the bank has no money of its own');
      const amount = BigInt(input.amountMinor);
      const movement = {
        owner: actor,
        currency: 'SAR' as const,
        amountMinor: amount,
        dedupeKey: `bank-capital:${id}:${key}`,
      };
      if (input.direction === 'in') {
        const own = await richest(trx, actor);
        await pay(trx, deps, {
          ...movement,
          accountId: own.id,
          kind: 'bank_capital',
          entryKind: 'company_capital',
          subject: `زيادة مال ${row.name_ar}`,
          to: { ledgerId: row.ledger_account_id, entryKind: 'system' },
        });
        await trx
          .updateTable('banks')
          .set({ capital_minor: row.capital_minor + amount })
          .where('id', '=', id)
          .execute();
      } else {
        const spare = (await ownCash(trx, row)) - (await requiredOf(trx, row, now));
        if (row.status !== 'open' || amount > spare) {
          throw new AppError('LIMIT_REACHED', {
            withdrawableMinor: (spare > 0n && row.status === 'open' ? spare : 0n).toString(),
          });
        }
        await receive(trx, deps, {
          ...movement,
          kind: 'bank_profit',
          entryKind: 'dividend',
          subject: `أرباح ${row.name_ar}`,
          from: { ledgerId: row.ledger_account_id, entryKind: 'system' },
        });
      }
      await tellBank(trx, deps, row);
      return {};
    },
  );
  return bankDesk(deps, actor, id);
}

export async function setBankManager(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  publicNo: string,
  on: boolean,
): Promise<BankDeskDto> {
  await transact(deps, async (trx) => {
    const row = await lockedBank(trx, actor, id, 'own');
    const target = found(await characterByPublicNo(trx, actor.worldId, publicNo));
    if (target.id === actor.characterId) throw new AppError('VALIDATION', { field: 'publicNo' });
    if (on) {
      const count = (await managersOf(trx, id)).length;
      if (count >= MAX_MANAGERS) throw new AppError('LIMIT_REACHED', { max: MAX_MANAGERS });
      await trx
        .insertInto('bank_managers')
        .values({
          world_id: row.world_id,
          bank_id: id,
          character_id: target.id,
          created_at: deps.clock.now(),
        })
        .onConflict((oc) => oc.columns(['bank_id', 'character_id']).doNothing())
        .execute();
    } else {
      await trx
        .deleteFrom('bank_managers')
        .where('bank_id', '=', id)
        .where('character_id', '=', target.id)
        .execute();
    }
    await tellBank(trx, deps, row);
    await emit(trx, deps, row.world_id, [{ characterId: target.id, types: ['banking'] }]);
  });
  return bankDesk(deps, actor, id);
}

export async function closeBank(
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
      scope: 'banks.close',
      key,
      request: { id },
    },
    async (trx) => {
      const row = await lockedBank(trx, actor, id, 'own');
      if (row.trouble_since !== null) throw new AppError('NOT_ELIGIBLE');
      await decideLiquidation(trx, deps, row, { kind: 'voluntary', reason: 'إقفال من المالك' });
      await tellBank(trx, deps, row);
      return {};
    },
  );
}

/* ---------- الرقابة ---------- */

interface Finding {
  readonly activity: BankActivity;
  readonly reason: string;
  readonly measures: Record<string, string>;
}

/** يقيس البنك على حدود البنك المركزي، ويعيد كل نشاط تجاوز حده وسببه بالأرقام. */
function inspect(
  row: BankRow,
  funds: BankFunds,
  required: bigint,
  policy: BankPolicy,
): { findings: Finding[]; critical: boolean } {
  const findings: Finding[] = [];
  const measures = {
    ownMinor: funds.ownMinor.toString(),
    requiredMinor: required.toString(),
    lentMinor: funds.lentMinor.toString(),
    limitMinor: funds.limitMinor.toString(),
    badMinor: funds.badMinor.toString(),
  };
  const below = (bps: number) => funds.ownMinor * 10_000n < required * BigInt(bps);
  const critical = row.kind === 'player' && below(policy.criticalBps);
  if (below(policy.healthyBps)) {
    findings.push({
      activity: 'lending',
      reason: `مال البنك نزل تحت ${String(policy.healthyBps / 100)}% من الحد النظامي`,
      measures,
    });
  } else if (funds.lentMinor > funds.limitMinor) {
    findings.push({
      activity: 'lending',
      reason: 'التمويل القائم تجاوز حد السيولة',
      measures,
    });
  } else if (funds.badMinor * 10n > funds.lentMinor * 3n && funds.badMinor > 0n) {
    findings.push({
      activity: 'lending',
      reason: 'المتأخر والمتعثر فوق 30% من التمويل القائم',
      measures,
    });
  }
  if (critical) {
    const reason = `مال البنك نزل تحت ${String(policy.criticalBps / 100)}% من الحد النظامي`;
    findings.push({ activity: 'accounts', reason, measures });
    findings.push({ activity: 'deposits', reason, measures });
  }
  return { findings, critical };
}

async function supervise(trx: Trx, deps: Deps, row: BankRow): Promise<void> {
  const now = deps.clock.now();
  const [{ value: policy }, funds, required, active] = await Promise.all([
    setting(trx, 'bank.policy', now),
    bankFunds(trx, row, now),
    requiredOf(trx, row, now),
    activeRestrictions(trx, row.id),
  ]);
  const { findings, critical } = inspect(row, funds, required, policy);
  let changed = false;
  for (const restriction of active) {
    const still = findings.find((item) => item.activity === restriction.activity);
    const reviewed = restriction.review_due !== null && restriction.review_due <= now;
    if (still === undefined && (restriction.by_rule || reviewed)) {
      await trx
        .updateTable('bank_restrictions')
        .set({
          lifted_at: now,
          review_due: null,
          review_reply: 'المؤشرات رجعت ضمن الحدود، وانرفع التقييد',
        })
        .where('id', '=', restriction.id)
        .execute();
      changed = true;
    } else if (reviewed) {
      await trx
        .updateTable('bank_restrictions')
        .set({
          review_due: null,
          review_reply: `السبب باقي: ${still?.reason ?? restriction.reason}`,
        })
        .where('id', '=', restriction.id)
        .execute();
      changed = true;
    }
  }
  for (const finding of findings) {
    if (active.some((item) => item.activity === finding.activity)) continue;
    await trx
      .insertInto('bank_restrictions')
      .values({
        id: newId(deps),
        world_id: row.world_id,
        bank_id: row.id,
        activity: finding.activity,
        reason: finding.reason,
        measures: json(finding.measures),
        created_at: now,
      })
      .execute();
    changed = true;
    if (row.owner_id !== null) {
      await notify(trx, deps, {
        worldId: row.world_id,
        characterId: row.owner_id,
        eventKey: `bank-restricted:${row.id}:${finding.activity}:${now.toISOString()}`,
        kind: 'system',
        subject: `البنك المركزي قيّد ${row.name_ar}: ${finding.reason}`,
        link: { type: 'module', id: 'main_bank', ref: `bank:${row.id}` },
      });
    }
  }
  const left = await activeRestrictions(trx, row.id);
  const status = left.length > 0 ? ('restricted' as const) : ('open' as const);
  const trouble = critical ? (row.trouble_since ?? now) : null;
  if (status !== row.status || trouble?.getTime() !== row.trouble_since?.getTime()) {
    await trx
      .updateTable('banks')
      .set({ status, trouble_since: trouble })
      .where('id', '=', row.id)
      .execute();
    changed = true;
  }
  if (trouble !== null && now.getTime() - trouble.getTime() >= policy.graceDays * DAY) {
    await decideLiquidation(trx, deps, row, {
      kind: 'insolvent',
      reason: 'مال البنك بقي تحت الحد الأدنى بعد المهلة',
    });
    changed = true;
  }
  if (changed) await tellBank(trx, deps, row);
}

export async function reviewBankRestriction(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  restrictionId: string,
  note: string,
): Promise<BankDeskDto> {
  await transact(deps, async (trx) => {
    const row = await lockedBank(trx, actor, id);
    const { value: policy } = await setting(trx, 'bank.policy', deps.clock.now());
    const changed = await trx
      .updateTable('bank_restrictions')
      .set({
        review_note: note,
        review_reply: null,
        review_due: new Date(deps.clock.now().getTime() + policy.reviewMinutes * 60_000),
      })
      .where('id', '=', restrictionId)
      .where('bank_id', '=', id)
      .where('lifted_at', 'is', null)
      .where('review_due', 'is', null)
      .executeTakeFirst();
    if (changed.numUpdatedRows === 0n) throw new AppError('STAGE_PASSED');
    await tellBank(trx, deps, row);
  });
  return bankDesk(deps, actor, id);
}

/* ---------- يوم البنك ---------- */

const PLAYER_KINDS = [
  'transfer',
  'loan_payment',
  'loan_write_off',
  'foreclosure',
  'card_fee',
  'deposit_profit',
  'deposit_close',
] as const;
const ROUND = 5;

/** يقفل كل يوم مضى لبنوك اللاعبين مرة واحدة، ثم يراجعها على الحدود. */
export async function bankRounds(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const midnight = lastDailyOccurrence(now, '00:00', RIYADH);
  const rows = await trx
    .selectFrom('banks')
    .selectAll()
    .where('kind', '=', 'player')
    .where('status', '<>', 'closed')
    .where((eb) => eb.or([eb('settled_through', 'is', null), eb('settled_through', '<', midnight)]))
    .orderBy('settled_through')
    .limit(ROUND)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of rows) {
    await closeDay(trx, deps, row, midnight);
    const fresh = await bankById(trx, row.world_id, row.id);
    await supervise(trx, deps, fresh);
  }
  return rows.length === ROUND;
}

/** المراجعات اللي حان وقتها، والبنوك المتعثرة لين تتعدل أو تنتهي مهلتها. */
export async function bankWatch(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const rows = await trx
    .selectFrom('banks as b')
    .selectAll('b')
    .where('b.status', '<>', 'closed')
    .where('b.kind', '<>', 'system')
    .where((eb) =>
      eb.or([
        eb('b.trouble_since', 'is not', null),
        eb('b.status', '=', 'restricted'),
        eb.exists(
          eb
            .selectFrom('bank_restrictions as r')
            .select('r.id')
            .whereRef('r.bank_id', '=', 'b.id')
            .where('r.lifted_at', 'is', null)
            .where('r.review_due', '<=', now),
        ),
      ]),
    )
    .orderBy('b.id')
    .limit(50)
    .forUpdate('b')
    .skipLocked()
    .execute();
  for (const row of rows) await supervise(trx, deps, row);
  return false;
}

async function closeDay(trx: Trx, deps: Deps, row: BankRow, midnight: Date): Promise<void> {
  const from = row.settled_through ?? new Date(midnight.getTime() - DAY);
  let current = row;
  for (let start = from; start < midnight; start = new Date(start.getTime() + DAY)) {
    const end = new Date(start.getTime() + DAY);
    const last = new Date(end.getTime() - 1);
    const [terms, own, branches, players] = await Promise.all([
      termsAt(trx, row.id, last),
      ownCash(trx, current),
      trx
        .selectFrom('bank_branches')
        .select('id')
        .where('bank_id', '=', row.id)
        .where('opened_at', '<', end)
        .execute(),
      trx
        .selectFrom('ledger_postings as p')
        .innerJoin('ledger_transactions as t', 't.id', 'p.transaction_id')
        .select((eb) => eb.fn.sum<bigint | null>('p.amount_minor').as('total'))
        .where('p.account_id', '=', row.ledger_account_id ?? '')
        .where('t.kind', 'in', [...PLAYER_KINDS])
        .where('p.posted_at', '>=', start)
        .where('p.posted_at', '<', end)
        .executeTakeFirstOrThrow(),
    ]);
    const day = bankDay(
      {
        ownMinor: own,
        branches: branches.length,
        tellers: current.tellers,
        reputationPpm: current.reputation_ppm,
        terms: termsValue(terms),
      },
      dayIndex(last),
      row.id,
    );
    // خسارة اليوم ما تتجاوز مال البنك. الباقي تعالجه الرقابة، وما يصير دين مخفي.
    const net = day.netMinor < 0n && -day.netMinor > own ? -own : day.netMinor;
    const key = dayKey(last);
    const transactionId =
      net === 0n
        ? null
        : await bankMove(trx, deps, current, net, 'market', `bank-day:${row.id}:${key}`, last);
    await trx
      .insertInto('bank_days')
      .values({
        world_id: row.world_id,
        bank_id: row.id,
        day_key: key,
        customers: day.customers,
        retail_deposits: day.retailDeposits,
        retail_loans: day.retailLoans,
        loan_income: day.loanIncome,
        fee_income: day.feeIncome,
        deposit_cost: day.depositCost,
        loan_losses: day.loanLosses,
        running_cost: day.runningCost,
        player_income: BigInt(players.total ?? 0n),
        net_minor: net,
        transaction_id: transactionId,
        created_at: deps.clock.now(),
      })
      .execute();
    current = await trx
      .updateTable('banks')
      .set({ reputation_ppm: day.reputationPpm, settled_through: end })
      .where('id', '=', row.id)
      .returningAll()
      .executeTakeFirstOrThrow();
  }
  await tellBank(trx, deps, row);
}

/* ---------- قرار إداري ---------- */

/** أمر من البنك المركزي (لوحة الإدارة): تقييد نشاط، أو رفعه، أو تصفية. بنك سمو ما يُصفّى. */
export async function orderBank(
  trx: Trx,
  deps: Deps,
  worldId: string,
  id: string,
  order:
    | {
        readonly action: 'restrict' | 'lift';
        readonly activity: BankActivity;
        readonly reason: string;
      }
    | { readonly action: 'liquidate'; readonly reason: string },
): Promise<void> {
  await lockFor(trx, 'bank', id);
  const row = await bankById(trx, worldId, id);
  if (row.kind === 'system' || row.status === 'closed') throw new AppError('BANK_UNAVAILABLE');
  const now = deps.clock.now();
  if (order.action === 'liquidate') {
    await decideLiquidation(trx, deps, row, { kind: 'order', reason: order.reason });
  } else if (order.action === 'restrict') {
    await trx
      .insertInto('bank_restrictions')
      .values({
        id: newId(deps),
        world_id: worldId,
        bank_id: id,
        activity: order.activity,
        reason: order.reason,
        measures: json({}),
        by_rule: false,
        created_at: now,
      })
      .onConflict((oc) =>
        oc.columns(['bank_id', 'activity']).where('lifted_at', 'is', null).doNothing(),
      )
      .execute();
    await trx.updateTable('banks').set({ status: 'restricted' }).where('id', '=', id).execute();
    await headline(trx, deps, {
      worldId,
      topic: 'bank',
      title: `البنك المركزي قيّد نشاطاً في ${row.name_ar}`,
      body: order.reason,
      link: { type: 'module', id: 'main_bank', ref: `bank:${id}` },
      sourceKey: `bank:${id}:restrict:${now.toISOString()}`,
    });
  } else {
    await trx
      .updateTable('bank_restrictions')
      .set({ lifted_at: now, review_due: null, review_reply: order.reason })
      .where('bank_id', '=', id)
      .where('activity', '=', order.activity)
      .where('lifted_at', 'is', null)
      .execute();
    const left = await activeRestrictions(trx, id);
    if (left.length === 0) {
      await trx.updateTable('banks').set({ status: 'open' }).where('id', '=', id).execute();
    }
  }
  await tellBank(trx, deps, row);
}

/** حساب المؤسس يُحذف: بنكه يتصفى بالكامل، والباقي يرجع لحسابه قبل إقفاله. */
export async function releaseBanks(trx: Trx, deps: Deps, characterId: string): Promise<void> {
  await trx.deleteFrom('bank_managers').where('character_id', '=', characterId).execute();
  const row = await trx
    .selectFrom('banks')
    .selectAll()
    .where('owner_id', '=', characterId)
    .where('status', '<>', 'closed')
    .forUpdate()
    .executeTakeFirst();
  if (row === undefined) return;
  await decideLiquidation(trx, deps, row, { kind: 'voluntary', reason: 'إقفال حساب المؤسس' });
}

/** حصة المؤسس: مال بنكه هو. أرصدة المودعين ما تنحسب من ثروته. */
registerWealthSource(async (db, owners) => {
  const rows = await db
    .selectFrom('banks as b')
    .innerJoin('ledger_accounts as l', 'l.id', 'b.ledger_account_id')
    .select(['b.owner_id', 'l.balance_minor'])
    .where('b.owner_id', 'in', owners)
    .where('b.status', '<>', 'closed')
    .execute();
  return {
    kind: 'bank',
    assets: tally(
      rows,
      (row) => row.owner_id ?? '',
      (row) => row.balance_minor,
    ),
  };
});
