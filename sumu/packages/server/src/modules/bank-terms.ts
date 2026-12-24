/** أسعار البنوك السارية، وأين يروح دخل كل بنك. وحدة خفيفة تستعملها الحوالات والبطاقات والودائع والتمويل. */
import {
  type BankTermsValue,
  convertMinor,
  type CurrencyCode,
  type DepositProduct,
} from '@sumu/economy';
import type { Selectable } from 'kysely';
import type { BankActivity } from '../db/banking-tables.ts';
import type { DB } from '../db/schema.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found, invariant } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { type PostingInput, systemAccountId } from './ledger.ts';

export type BankRow = Selectable<DB['banks']>;
export type TermsRow = Selectable<DB['bank_terms']>;

export const bankById = async (db: DbOrTrx, worldId: string, id: string): Promise<BankRow> =>
  found(
    await db
      .selectFrom('banks')
      .selectAll()
      .where('world_id', '=', worldId)
      .where('id', '=', id)
      .executeTakeFirst(),
  );

/** الإصدار الساري الآن. كل بنك يبدأ بإصدار أول وقت افتتاحه. */
export const termsAt = (db: DbOrTrx, bankId: string, now: Date): Promise<TermsRow> =>
  db
    .selectFrom('bank_terms')
    .selectAll()
    .where('bank_id', '=', bankId)
    .where('effective_from', '<=', now)
    .orderBy('version', 'desc')
    .limit(1)
    .executeTakeFirstOrThrow();

export const termsValue = (row: TermsRow): BankTermsValue => ({
  transferFlatMinor: row.transfer_flat_minor,
  transferBps: row.transfer_bps,
  cardFeeBps: row.card_fee_bps,
  depositExtraBps: row.deposit_extra_bps,
  loanMarginPpm: row.loan_margin_ppm,
});

export const activeRestrictions = (db: DbOrTrx, bankId: string) =>
  db
    .selectFrom('bank_restrictions')
    .selectAll()
    .where('bank_id', '=', bankId)
    .where('lifted_at', 'is', null)
    .orderBy('created_at')
    .execute();

/** يرفض النشاط الموقوف بقرار البنك المركزي، ويترك بقية خدمات البنك تعمل. */
export async function requireActivity(
  db: DbOrTrx,
  bank: Pick<BankRow, 'id' | 'status'>,
  activity: BankActivity,
): Promise<void> {
  if (bank.status === 'closed') throw new AppError('BANK_UNAVAILABLE');
  const stopped = await activeRestrictions(db, bank.id);
  if (stopped.some((row) => row.activity === activity)) throw new AppError('BANK_UNAVAILABLE');
}

/** ربح المنتج في هذا البنك: المرجعي وفوقه زيادة البنك بحسب مدته. */
export const depositBps = (product: DepositProduct, extraBps: number): number =>
  product.profitBps + Math.round((extraBps * product.days) / 30);

/**
 * سطور دخل البنك أو تكلفته. بنك النظام يقيد في حساب الرسوم، والبنك الخاص في ماله هو بالريال،
 * والعملة الثانية تمر بالتسوية بصرف اليوم.
 */
export async function bankLine(
  trx: Trx,
  deps: Deps,
  bank: Pick<BankRow, 'world_id' | 'kind' | 'ledger_account_id'>,
  currency: CurrencyCode,
  signedMinor: bigint,
): Promise<PostingInput[]> {
  if (signedMinor === 0n) return [];
  const worldId = bank.world_id;
  if (bank.kind === 'system') {
    return [
      {
        // خسارة بنك النظام على الخزانة، ودخله في حساب الرسوم.
        accountId: await systemAccountId(
          trx,
          worldId,
          signedMinor > 0n ? 'fees' : 'treasury',
          currency,
        ),
        currency,
        amountMinor: signedMinor,
        entryKind: 'system',
      },
    ];
  }
  invariant(bank.ledger_account_id !== null, 'a private bank keeps its own money');
  if (currency === 'SAR') {
    return [
      {
        accountId: bank.ledger_account_id,
        currency,
        amountMinor: signedMinor,
        entryKind: 'system',
      },
    ];
  }
  const size = signedMinor < 0n ? -signedMinor : signedMinor;
  const riyals = convertMinor(size, currency, 'SAR', deps.clock.now(), 0) || 1n;
  const own = signedMinor < 0n ? -riyals : riyals;
  return [
    {
      accountId: await systemAccountId(trx, worldId, 'clearing', currency),
      currency,
      amountMinor: signedMinor,
      entryKind: 'system',
    },
    {
      accountId: await systemAccountId(trx, worldId, 'clearing', 'SAR'),
      currency: 'SAR',
      amountMinor: -own,
      entryKind: 'system',
    },
    {
      accountId: bank.ledger_account_id,
      currency: 'SAR',
      amountMinor: own,
      entryKind: 'system',
    },
  ];
}

/**
 * خسارة أو ربح مستحق للعميل على البنك. يدفعها من ماله بقدر ما عنده، والباقي على الضامن،
 * فما يتعطل حق عميل ولا قيد بسبب بنك ضعيف. الضعف نفسه تعالجه الرقابة.
 */
export async function bankCost(
  trx: Trx,
  deps: Deps,
  bank: BankRow,
  currency: CurrencyCode,
  costMinor: bigint,
): Promise<PostingInput[]> {
  if (costMinor <= 0n) return [];
  if (bank.kind === 'system') return bankLine(trx, deps, bank, currency, -costMinor);
  const own = await ownCash(trx, bank);
  const need =
    currency === 'SAR' ? costMinor : convertMinor(costMinor, currency, 'SAR', deps.clock.now(), 0);
  if (own >= need) return bankLine(trx, deps, bank, currency, -costMinor);
  const mine = need === 0n || own <= 0n ? 0n : (costMinor * own) / (need + 1n);
  return [
    ...(await bankLine(trx, deps, bank, currency, -mine)),
    {
      accountId: await systemAccountId(trx, bank.world_id, 'insurance', currency),
      currency,
      amountMinor: mine - costMinor,
      entryKind: 'system',
    },
  ];
}

/** مال البنك الحين. بنك النظام ما له حد. */
export async function ownCash(db: DbOrTrx, bank: BankRow): Promise<bigint> {
  if (bank.ledger_account_id === null) return 0n;
  const row = await db
    .selectFrom('ledger_accounts')
    .select(['balance_minor', 'held_minor'])
    .where('id', '=', bank.ledger_account_id)
    .executeTakeFirstOrThrow();
  return row.balance_minor - row.held_minor;
}

/** إصدار جديد من أسعار البنك بموعد سريانه. الإصدار المكتوب ما يتغير. */
export async function writeTerms(
  trx: Trx,
  deps: Deps,
  target: { readonly id: string; readonly world_id: string },
  version: number,
  input: {
    readonly transferFlatMinor: bigint;
    readonly transferBps: number;
    readonly cardFeeBps: number;
    readonly depositExtraBps: number;
    readonly loanMarginPpm: number;
    readonly by: string | null;
    readonly from: Date;
  },
): Promise<void> {
  await trx
    .insertInto('bank_terms')
    .values({
      id: newId(deps),
      world_id: target.world_id,
      bank_id: target.id,
      version,
      transfer_flat_minor: input.transferFlatMinor,
      transfer_bps: input.transferBps,
      card_fee_bps: input.cardFeeBps,
      deposit_extra_bps: input.depositExtraBps,
      loan_margin_ppm: input.loanMarginPpm,
      changed_by: input.by,
      effective_from: input.from,
      created_at: deps.clock.now(),
    })
    .onConflict((oc) => oc.columns(['bank_id', 'version']).doNothing())
    .execute();
}
