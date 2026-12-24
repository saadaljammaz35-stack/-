/** سيولة البنك (القسم 12): مال البنك نفسه منفصل عن أرصدة مودعيه، وحدود الإقراض من إعداد البنك المركزي. */
import { type CurrencyCode, toRiyals } from '@sumu/economy';
import type { DbOrTrx } from '../deps.ts';
import { type BankRow, ownCash } from './bank-terms.ts';
import { setting } from './settings.ts';

export interface BankFunds {
  readonly ownMinor: bigint;
  /** أرصدة اللاعبين وودائعهم في البنك بالريال. ليست من مال البنك. */
  readonly depositsMinor: bigint;
  readonly accounts: number;
  readonly lentMinor: bigint;
  readonly badMinor: bigint;
  readonly reserveMinor: bigint;
  readonly limitMinor: bigint;
  /** ما بقي من قدرته على التمويل، أو null لبنك النظام. */
  readonly lendingLeftMinor: bigint | null;
  readonly singleMinor: bigint | null;
}

export async function bankFunds(db: DbOrTrx, bank: BankRow, now: Date): Promise<BankFunds> {
  const [{ value: policy }, ownMinor, balances, terms, loans] = await Promise.all([
    setting(db, 'bank.policy', now),
    ownCash(db, bank),
    db
      .selectFrom('bank_accounts as a')
      .innerJoin('ledger_accounts as l', 'l.id', 'a.ledger_account_id')
      .select('l.currency')
      .select((eb) => [
        eb.fn.sum<bigint>('l.balance_minor').as('total'),
        eb.fn.countAll<bigint>().as('count'),
      ])
      .where('a.bank_id', '=', bank.id)
      .where('a.status', '<>', 'closed')
      .groupBy('l.currency')
      .execute(),
    db
      .selectFrom('term_deposits')
      .select((eb) => eb.fn.sum<bigint | null>('principal_minor').as('total'))
      .where('bank_id', '=', bank.id)
      .where('status', '=', 'active')
      .executeTakeFirstOrThrow(),
    db
      .selectFrom('loans')
      .select(['currency', 'status'])
      .select((eb) =>
        eb.fn.sum<bigint>(eb('principal_minor', '-', eb.ref('paid_principal'))).as('left'),
      )
      .where('bank_id', '=', bank.id)
      .where('status', 'not in', ['closed', 'written_off'])
      .groupBy(['currency', 'status'])
      .execute(),
  ]);
  const riyals = (value: bigint | string, currency: CurrencyCode) =>
    toRiyals(BigInt(value), currency, now);
  const depositsMinor =
    balances.reduce((sum, row) => sum + riyals(row.total, row.currency), 0n) +
    BigInt(terms.total ?? 0n);
  const lentMinor = loans.reduce((sum, row) => sum + riyals(row.left, row.currency), 0n);
  const badMinor = loans
    .filter((row) => row.status === 'late' || row.status === 'defaulted')
    .reduce((sum, row) => sum + riyals(row.left, row.currency), 0n);
  const reserveMinor = (depositsMinor * BigInt(policy.reserveBps)) / 10_000n;
  const limitMinor =
    ((ownMinor + depositsMinor - reserveMinor) * BigInt(policy.lendingBps)) / 10_000n;
  const left = limitMinor - lentMinor;
  const system = bank.kind === 'system';
  return {
    ownMinor,
    depositsMinor,
    accounts: balances.reduce((sum, row) => sum + Number(row.count), 0),
    lentMinor,
    badMinor,
    reserveMinor,
    limitMinor,
    lendingLeftMinor: system ? null : left > 0n ? left : 0n,
    singleMinor: system ? null : (ownMinor * BigInt(policy.singleBps)) / 10_000n,
  };
}
