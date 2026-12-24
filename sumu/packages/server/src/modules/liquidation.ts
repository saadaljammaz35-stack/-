/**
 * تصفية البنوك وضمان الودائع (القسم 12).
 *
 * القرار يثبّت الصرف ويفتح مطالبة واحدة لكل مودع. الصرف مودعاً مودعاً في معاملات مستقلة: وديعته كلها
 * تدخل ناتج التصفية، والضامن يدفع له المضمون، والباقي بنسبة الناتج. التمويلات القائمة يشتريها بنك سمو
 * بقيمتها وتستمر بشروطها. ما يبقى بعد المودعين والضامن للمؤسس.
 */
import type { DepositClaimDto } from '@sumu/contracts';
import {
  CURRENCIES,
  type CurrencyCode,
  estateRatioPpm,
  fxRatePpm,
  insuredPart,
  toRiyals,
} from '@sumu/economy';
import type { Selectable } from 'kysely';
import type { DB } from '../db/schema.ts';
import { json } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { invariant } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { createBankAccount, sumuBankId } from './accounts.ts';
import { type BankRow, ownCash } from './bank-terms.ts';
import { emit, notify } from './events.ts';
import { post, type PostingInput, systemAccountId } from './ledger.ts';
import { headline } from './news.ts';
import type { PlayerActor } from './players.ts';
import { setting } from './settings.ts';
import type { Owner } from './wallet.ts';

type LiquidationRow = Selectable<DB['bank_liquidations']>;
type ClaimRow = Selectable<DB['deposit_claims']>;
type Rates = Readonly<Record<CurrencyCode, string>>;

/** قيمة شراء التمويلات القائمة حسب حالها. */
const PORTFOLIO_BPS = {
  active: 10_000n,
  disputed: 9_000n,
  late: 6_000n,
  defaulted: 2_000n,
} as const;

const riyalsAt = (rates: Rates, amount: bigint, currency: CurrencyCode): bigint =>
  currency === 'SAR' ? amount : (amount * BigInt(rates[currency])) / 1_000_000n;

/** أرصدة كل مودع: حساباته كلها وودائعه النشطة في البنك، مجموعة بسعر القرار. */
async function depositors(db: DbOrTrx, bankId: string, rates: Rates): Promise<Map<string, bigint>> {
  const [accounts, terms] = await Promise.all([
    db
      .selectFrom('bank_accounts as a')
      .innerJoin('ledger_accounts as l', 'l.id', 'a.ledger_account_id')
      .select(['a.character_id', 'l.currency', 'l.balance_minor'])
      .where('a.bank_id', '=', bankId)
      .where('a.status', '<>', 'closed')
      .execute(),
    db
      .selectFrom('term_deposits')
      .select(['character_id', 'principal_minor'])
      .where('bank_id', '=', bankId)
      .where('status', '=', 'active')
      .execute(),
  ]);
  const totals = new Map<string, bigint>();
  const add = (id: string, amount: bigint) => totals.set(id, (totals.get(id) ?? 0n) + amount);
  for (const row of accounts) {
    add(row.character_id, riyalsAt(rates, row.balance_minor, row.currency));
  }
  for (const row of terms) add(row.character_id, row.principal_minor);
  return totals;
}

/** قرار التصفية: يوقف البنك، ويثبّت الصرف، ويفتح المطالبات. الصرف يكمّله العامل. */
export async function decideLiquidation(
  trx: Trx,
  deps: Deps,
  bank: BankRow,
  input: { readonly kind: LiquidationRow['kind']; readonly reason: string },
): Promise<string> {
  invariant(
    bank.kind !== 'system' && bank.ledger_account_id !== null,
    'the system bank stays open',
  );
  const now = deps.clock.now();
  await trx
    .updateTable('banks')
    .set({ status: 'closed', closed_at: now })
    .where('id', '=', bank.id)
    .execute();
  await trx
    .updateTable('bank_accounts')
    .set({ status: 'frozen' })
    .where('bank_id', '=', bank.id)
    .where('status', '=', 'open')
    .execute();
  await headline(trx, deps, {
    worldId: bank.world_id,
    topic: 'bank',
    title: input.kind === 'voluntary' ? `${bank.name_ar} يقفل بطلب مؤسسه` : `تصفية ${bank.name_ar}`,
    body:
      input.kind === 'voluntary'
        ? 'العملاء يستلمون ودائعهم كاملة قبل ما ينقفل.'
        : 'العملاء يستلمون المؤمّن من ودائعهم، والباقي من بيع أصول البنك.',
    link: { type: 'module', id: 'main_bank', ref: `bank:${bank.id}` },
    sourceKey: `bank:${bank.id}:closed`,
    at: now,
  });
  const shortfall = await sellPortfolio(trx, deps, bank);

  const rates = Object.fromEntries(
    Object.values(CURRENCIES).map((item) => [item.code, fxRatePpm(item.code, now).toString()]),
  ) as Rates;
  const { value: coverage } = await setting(trx, 'bank.deposit_coverage_minor', now);
  const totals = await depositors(trx, bank.id, rates);
  const deposits = [...totals.values()].reduce((sum, total) => sum + total, 0n);
  const own = await ownCash(trx, bank);
  const estate = own + deposits - (shortfall < own + deposits ? shortfall : own + deposits);
  const voluntary = input.kind === 'voluntary';
  const parts = [...totals].map(([characterId, total]) => ({
    characterId,
    total,
    ...(voluntary ? { insuredMinor: 0n, claimMinor: total } : insuredPart(total, BigInt(coverage))),
  }));
  const id = newId(deps);
  await trx
    .insertInto('bank_liquidations')
    .values({
      id,
      world_id: bank.world_id,
      bank_id: bank.id,
      kind: input.kind,
      reason: input.reason,
      rates: json(rates),
      deposits_minor: deposits,
      insured_minor: parts.reduce((sum, part) => sum + part.insuredMinor, 0n),
      estate_minor: estate,
      shortfall_minor: own + deposits - estate,
      payout_ppm: estateRatioPpm(estate, deposits),
      decided_at: now,
    })
    .execute();
  if (parts.length > 0) {
    await trx
      .insertInto('deposit_claims')
      .values(
        parts.map((part) => ({
          id: newId(deps),
          world_id: bank.world_id,
          liquidation_id: id,
          character_id: part.characterId,
          total_minor: part.total,
          insured_minor: part.insuredMinor,
          claim_minor: part.claimMinor,
          created_at: now,
        })),
      )
      .execute();
  }
  await emit(
    trx,
    deps,
    bank.world_id,
    [...totals.keys()].map((characterId) => ({ characterId, types: ['banking', 'balance'] })),
  );
  return id;
}

/** بنك سمو يشتري التمويلات القائمة بقيمتها. النقص على مال البنك المقفل، ويعيد ما فاق ماله. */
async function sellPortfolio(trx: Trx, deps: Deps, bank: BankRow): Promise<bigint> {
  const now = deps.clock.now();
  const loans = await trx
    .selectFrom('loans')
    .select(['id', 'currency', 'status', 'principal_minor', 'paid_principal'])
    .where('bank_id', '=', bank.id)
    .where('status', 'not in', ['closed', 'written_off'])
    .forUpdate()
    .execute();
  if (loans.length === 0) return 0n;
  let loss = 0n;
  for (const loan of loans) {
    const left = toRiyals(loan.principal_minor - loan.paid_principal, loan.currency, now);
    const bps = PORTFOLIO_BPS[loan.status as keyof typeof PORTFOLIO_BPS];
    loss += left - (left * bps) / 10_000n;
  }
  const own = await ownCash(trx, bank);
  const shortfall = loss > own ? loss - own : 0n;
  loss -= shortfall;
  if (loss > 0n) {
    await post(trx, deps, {
      worldId: bank.world_id,
      kind: 'portfolio_sale',
      dedupeKey: `portfolio:${bank.id}`,
      currency: 'SAR',
      occurredAt: now,
      postings: [
        { accountId: bank.ledger_account_id ?? '', amountMinor: -loss, entryKind: 'system' },
        {
          accountId: await systemAccountId(trx, bank.world_id, 'lending', 'SAR'),
          amountMinor: loss,
          entryKind: 'system',
        },
      ],
    });
  }
  await trx
    .updateTable('loans')
    .set({ bank_id: await sumuBankId(trx, bank.world_id), updated_at: now })
    .where(
      'id',
      'in',
      loans.map((loan) => loan.id),
    )
    .execute();
  return shortfall;
}

const BATCH = 25;

/** يصرف مطالبات المودعين دفعات، ثم يقفل كل تصفية بنصيب الضامن والمؤسس. */
export async function payLiquidations(trx: Trx, deps: Deps): Promise<boolean> {
  const rows = await trx
    .selectFrom('bank_liquidations')
    .selectAll()
    .where('status', '=', 'paying')
    .orderBy('decided_at')
    .limit(5)
    .forUpdate()
    .skipLocked()
    .execute();
  let moved = false;
  for (const open of rows) if (await payBatch(trx, deps, open)) moved = true;
  return moved;
}

/** دفعة من تصفية وحدة. مودع عليه حجز شغّال ينتظر بدون ما يوقف غيره. */
async function payBatch(trx: Trx, deps: Deps, open: LiquidationRow): Promise<boolean> {
  const bank = await trx
    .selectFrom('banks')
    .selectAll()
    .where('id', '=', open.bank_id)
    .executeTakeFirstOrThrow();
  const claims = await trx
    .selectFrom('deposit_claims')
    .selectAll()
    .where('liquidation_id', '=', open.id)
    .where('status', '=', 'open')
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom('bank_accounts as a')
            .innerJoin('ledger_accounts as l', 'l.id', 'a.ledger_account_id')
            .select('a.id')
            .whereRef('a.character_id', '=', 'deposit_claims.character_id')
            .where('a.bank_id', '=', bank.id)
            .where('a.status', '<>', 'closed')
            .where('l.held_minor', '>', 0n),
        ),
      ),
    )
    .orderBy('id')
    .limit(BATCH)
    .forUpdate()
    .execute();
  for (const claim of claims) await payClaim(trx, deps, open, bank, claim);
  if (claims.length > 0) return true;
  const waiting = await trx
    .selectFrom('deposit_claims')
    .select('id')
    .where('liquidation_id', '=', open.id)
    .where('status', '=', 'open')
    .limit(1)
    .executeTakeFirst();
  if (waiting !== undefined) return false;
  await closeLiquidation(trx, deps, open, bank);
  return true;
}

/** حساب المودع البديل: حساب ريال مفتوح في بنك ثاني، أو حساب جديد في بنك سمو. */
async function replacement(
  trx: Trx,
  deps: Deps,
  owner: Owner,
  bankId: string,
): Promise<{ id: string; ledgerId: string }> {
  const other = await trx
    .selectFrom('bank_accounts as a')
    .innerJoin('ledger_accounts as l', 'l.id', 'a.ledger_account_id')
    .innerJoin('banks as b', 'b.id', 'a.bank_id')
    .select(['a.id', 'l.id as ledger_id'])
    .where('a.character_id', '=', owner.characterId)
    .where('a.bank_id', '<>', bankId)
    .where('b.status', '<>', 'closed')
    .where('a.type', '=', 'current')
    .where('a.status', '=', 'open')
    .where('l.currency', '=', 'SAR')
    .orderBy('a.is_primary', 'desc')
    .orderBy('a.opened_at')
    .limit(1)
    .executeTakeFirst();
  if (other !== undefined) return { id: other.id, ledgerId: other.ledger_id };
  return createBankAccount(trx, deps, owner, {
    bankId: await sumuBankId(trx, owner.worldId),
    currency: 'SAR',
    name: 'حسابي البديل',
    type: 'current',
  });
}

/** مطالبة مودع واحد: يجمع حساباته وودائعه، ويصرف المضمون ونصيبه من التصفية لحسابه البديل. */
async function payClaim(
  trx: Trx,
  deps: Deps,
  liquidation: LiquidationRow,
  bank: BankRow,
  claim: ClaimRow,
): Promise<void> {
  const now = deps.clock.now();
  const owner = { worldId: bank.world_id, characterId: claim.character_id };
  const rates = liquidation.rates as Rates;
  const accounts = await trx
    .selectFrom('bank_accounts as a')
    .innerJoin('ledger_accounts as l', 'l.id', 'a.ledger_account_id')
    .select(['a.id', 'a.is_primary', 'l.id as ledger_id', 'l.currency', 'l.balance_minor'])
    .where('a.character_id', '=', claim.character_id)
    .where('a.bank_id', '=', bank.id)
    .where('a.status', '<>', 'closed')
    .orderBy('a.id')
    .execute();
  const deposits = await trx
    .selectFrom('term_deposits')
    .selectAll()
    .where('character_id', '=', claim.character_id)
    .where('bank_id', '=', bank.id)
    .where('status', '=', 'active')
    .orderBy('id')
    .forUpdate()
    .execute();
  invariant(bank.ledger_account_id !== null, 'the bank lost its account');
  const estateId = bank.ledger_account_id;
  const system = (kind: 'clearing' | 'deposits' | 'insurance', currency: CurrencyCode) =>
    systemAccountId(trx, bank.world_id, kind, currency);
  const postings: PostingInput[] = [];
  let total = 0n;
  for (const account of accounts) {
    if (account.balance_minor <= 0n) continue;
    const riyals = riyalsAt(rates, account.balance_minor, account.currency);
    postings.push({
      accountId: account.ledger_id,
      currency: account.currency,
      amountMinor: -account.balance_minor,
      entryKind: 'settlement_out',
      subject: `تصفية ${bank.name_ar}`,
    });
    if (account.currency !== 'SAR') {
      postings.push({
        accountId: await system('clearing', account.currency),
        currency: account.currency,
        amountMinor: account.balance_minor,
        entryKind: 'system',
      });
      if (riyals > 0n) {
        postings.push({
          accountId: await system('clearing', 'SAR'),
          currency: 'SAR',
          amountMinor: -riyals,
          entryKind: 'system',
        });
      }
    }
    if (riyals > 0n) {
      postings.push({
        accountId: estateId,
        currency: 'SAR',
        amountMinor: riyals,
        entryKind: 'system',
      });
    }
    total += riyals;
  }
  for (const deposit of deposits) {
    postings.push(
      {
        accountId: await system('deposits', 'SAR'),
        currency: 'SAR',
        amountMinor: -deposit.principal_minor,
        entryKind: 'system',
      },
      {
        accountId: estateId,
        currency: 'SAR',
        amountMinor: deposit.principal_minor,
        entryKind: 'system',
      },
    );
    total += deposit.principal_minor;
  }
  const { value: coverage } = await setting(trx, 'bank.deposit_coverage_minor', now);
  // الأرصدة ثابتة من وقت القرار، وتنقص فقط لو انفك حجز سابق لصالح غيره.
  const { insuredMinor, claimMinor } =
    liquidation.kind === 'voluntary'
      ? { insuredMinor: 0n, claimMinor: total }
      : insuredPart(total, BigInt(coverage));
  const fromEstate = (claimMinor * BigInt(liquidation.payout_ppm)) / 1_000_000n;
  let transactionId: string | null = null;
  const target = await replacement(trx, deps, owner, bank.id);
  if (total > 0n) {
    if (insuredMinor > 0n) {
      postings.push(
        {
          accountId: await system('insurance', 'SAR'),
          currency: 'SAR',
          amountMinor: -insuredMinor,
          entryKind: 'system',
        },
        {
          accountId: target.ledgerId,
          currency: 'SAR',
          amountMinor: insuredMinor,
          entryKind: 'insurance_payout',
          subject: `ضمان ودائع ${bank.name_ar}`,
        },
      );
    }
    if (fromEstate > 0n) {
      postings.push(
        {
          accountId: estateId,
          currency: 'SAR',
          amountMinor: -fromEstate,
          entryKind: 'system',
        },
        {
          accountId: target.ledgerId,
          currency: 'SAR',
          amountMinor: fromEstate,
          entryKind: 'settlement_in',
          subject: `تصفية ${bank.name_ar}`,
        },
      );
    }
    const posted = await post(trx, deps, {
      worldId: bank.world_id,
      kind: 'deposit_insurance',
      dedupeKey: `liquidation:${liquidation.id}:${claim.character_id}`,
      currency: 'SAR',
      occurredAt: now,
      metadata: { bank: bank.name_ar, totalMinor: total.toString() },
      postings,
    });
    ({ transactionId } = posted);
  }
  await moveIdentity(trx, deps, accounts, target.id);
  if (deposits.length > 0) {
    await trx
      .updateTable('term_deposits')
      .set({ status: 'insured', closed_at: now, close_transaction_id: transactionId })
      .where(
        'id',
        'in',
        deposits.map((deposit) => deposit.id),
      )
      .execute();
  }
  await trx
    .updateTable('deposit_claims')
    .set({
      total_minor: total,
      insured_minor: insuredMinor,
      claim_minor: claimMinor,
      paid_minor: fromEstate,
      status: 'paid',
      transaction_id: transactionId,
      paid_at: now,
    })
    .where('id', '=', claim.id)
    .execute();
  if (total > 0n) {
    await notify(trx, deps, {
      ...owner,
      eventKey: `insured:${claim.id}`,
      kind: 'insured',
      subject: bank.name_ar,
      amountMinor: insuredMinor + fromEstate,
      currency: 'SAR',
      link: { type: 'module', id: 'main_bank', ref: 'claims' },
    });
  }
  await emit(trx, deps, bank.world_id, [
    {
      characterId: claim.character_id,
      types: ['balance', 'banking', 'cards', 'savings', 'notification'],
    },
  ]);
}

/** البطاقات وصفة الحساب الأساسي تنتقل للحساب البديل، والقديم يتقفل. */
async function moveIdentity(
  trx: Trx,
  deps: Deps,
  accounts: readonly { id: string; is_primary: boolean }[],
  targetId: string,
): Promise<void> {
  if (accounts.length === 0) return;
  const ids = accounts.map((account) => account.id);
  await trx
    .updateTable('bank_accounts')
    .set({ status: 'closed', closed_at: deps.clock.now(), is_primary: false })
    .where('id', 'in', ids)
    .execute();
  if (accounts.some((account) => account.is_primary)) {
    await trx
      .updateTable('bank_accounts')
      .set({ is_primary: true })
      .where('id', '=', targetId)
      .execute();
  }
  await trx
    .updateTable('cards')
    .set({ bank_account_id: targetId, updated_at: deps.clock.now() })
    .where('bank_account_id', 'in', ids)
    .where('status', '<>', 'cancelled')
    .execute();
}

/** الضامن يسترد ما دفعه من الناتج، وما زاد للمؤسس أو الخزانة. */
async function closeLiquidation(
  trx: Trx,
  deps: Deps,
  liquidation: LiquidationRow,
  bank: BankRow,
): Promise<void> {
  const now = deps.clock.now();
  const claims = await trx
    .selectFrom('deposit_claims')
    .select((eb) => eb.fn.sum<bigint | null>('insured_minor').as('insured'))
    .where('liquidation_id', '=', liquidation.id)
    .executeTakeFirstOrThrow();
  const min = (a: bigint, b: bigint) => (a < b ? a : b);
  const left = await ownCash(trx, bank);
  // النقص المثبت وقت القرار يرجع لحساب الإقراض، ثم الضامن بنسبته، والباقي للمؤسس.
  const debt = min(left, liquidation.shortfall_minor);
  const insured = (BigInt(claims.insured ?? 0n) * BigInt(liquidation.payout_ppm)) / 1_000_000n;
  const back = min(left - debt, insured);
  const rest = left - debt - back;
  const postings: PostingInput[] = [];
  if (left > 0n) {
    postings.push({
      accountId: bank.ledger_account_id ?? '',
      amountMinor: -left,
      entryKind: 'system',
    });
  }
  if (debt > 0n) {
    postings.push({
      accountId: await systemAccountId(trx, bank.world_id, 'lending', 'SAR'),
      amountMinor: debt,
      entryKind: 'system',
    });
  }
  if (back > 0n) {
    postings.push({
      accountId: await systemAccountId(trx, bank.world_id, 'insurance', 'SAR'),
      amountMinor: back,
      entryKind: 'system',
    });
  }
  if (rest > 0n) {
    if (bank.owner_id === null) {
      postings.push({
        accountId: await systemAccountId(trx, bank.world_id, 'treasury', 'SAR'),
        amountMinor: rest,
        entryKind: 'system',
      });
    } else {
      const target = await replacement(
        trx,
        deps,
        { worldId: bank.world_id, characterId: bank.owner_id },
        bank.id,
      );
      postings.push({
        accountId: target.ledgerId,
        amountMinor: rest,
        entryKind: 'company_payout',
        subject: `باقي مال ${bank.name_ar}`,
      });
    }
  }
  if (postings.length > 0) {
    await post(trx, deps, {
      worldId: bank.world_id,
      kind: 'liquidation_close',
      dedupeKey: `liquidation-close:${liquidation.id}`,
      currency: 'SAR',
      occurredAt: now,
      postings,
    });
  }
  await trx
    .updateTable('bank_liquidations')
    .set({ status: 'closed', closed_at: now })
    .where('id', '=', liquidation.id)
    .execute();
  if (bank.owner_id !== null) {
    await notify(trx, deps, {
      worldId: bank.world_id,
      characterId: bank.owner_id,
      eventKey: `bank-closed:${bank.id}`,
      kind: 'insured',
      subject: `اكتملت تصفية ${bank.name_ar}`,
      ...(rest > 0n ? { amountMinor: rest, currency: 'SAR' as const } : {}),
      link: { type: 'module', id: 'main_bank' },
    });
    await emit(trx, deps, bank.world_id, [
      { characterId: bank.owner_id, types: ['balance', 'banking', 'notification'] },
    ]);
  }
}

export async function depositClaims(
  deps: Deps,
  actor: PlayerActor,
): Promise<{ items: DepositClaimDto[] }> {
  const rows = await deps.db
    .selectFrom('deposit_claims as c')
    .innerJoin('bank_liquidations as l', 'l.id', 'c.liquidation_id')
    .innerJoin('banks as b', 'b.id', 'l.bank_id')
    .selectAll('c')
    .select(['b.name_ar', 'l.reason', 'l.decided_at'])
    .where('c.character_id', '=', actor.characterId)
    .orderBy('c.created_at', 'desc')
    .limit(30)
    .execute();
  return {
    items: rows.map((row) => ({
      id: row.id,
      bank: row.name_ar,
      reason: row.reason,
      totalMinor: row.total_minor.toString(),
      insuredMinor: row.insured_minor.toString(),
      claimMinor: row.claim_minor.toString(),
      paidMinor: row.paid_minor.toString(),
      status: row.status,
      decidedAt: row.decided_at.toISOString(),
      paidAt: row.paid_at?.toISOString() ?? null,
    })),
  };
}
