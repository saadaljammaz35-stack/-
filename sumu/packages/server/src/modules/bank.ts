import type {
  BankAccountDto,
  EntryKind,
  StatementEntryDetailsDto,
  StatementEntryDto,
} from '@sumu/contracts';
import type { DbOrTrx, Deps } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import type { PlayerActor } from './players.ts';

function accountsQuery(db: DbOrTrx, characterId: string) {
  return db
    .selectFrom('bank_accounts as a')
    .innerJoin('ledger_accounts as l', 'l.id', 'a.ledger_account_id')
    .innerJoin('banks as b', 'b.id', 'a.bank_id')
    .select([
      'a.id',
      'a.name',
      'a.type',
      'a.account_no',
      'a.is_primary',
      'a.status',
      'a.opened_at',
      'b.code as bank_code',
      'b.name_ar as bank_name',
      'l.currency',
      'l.balance_minor',
      'l.held_minor',
    ])
    .where('a.character_id', '=', characterId);
}

type AccountRow = Awaited<ReturnType<ReturnType<typeof accountsQuery>['execute']>>[number];

function accountDto(row: AccountRow): BankAccountDto {
  return {
    id: row.id,
    bank: { code: row.bank_code, name: row.bank_name },
    name: row.name,
    type: row.type,
    accountNo: row.account_no,
    last4: row.account_no.slice(-4),
    currency: row.currency,
    ledgerMinor: row.balance_minor.toString(),
    heldMinor: row.held_minor.toString(),
    availableMinor: (row.balance_minor - row.held_minor).toString(),
    primary: row.is_primary,
    status: row.status,
    openedAt: row.opened_at.toISOString(),
  };
}

export async function listAccounts(db: DbOrTrx, characterId: string): Promise<BankAccountDto[]> {
  const rows = await accountsQuery(db, characterId)
    .orderBy('a.is_primary', 'desc')
    .orderBy('a.opened_at')
    .execute();
  return rows.map(accountDto);
}

export async function primaryAccount(db: DbOrTrx, actor: PlayerActor): Promise<BankAccountDto> {
  return accountDto(
    await accountsQuery(db, actor.characterId)
      .where('a.is_primary', '=', true)
      .executeTakeFirstOrThrow(),
  );
}

/** اسم الطرف الآخر من شخصيته الحالية، فيختفي عند حذف حسابه دون لمس الدفتر. */
export const DELETED_PLAYER = 'لاعب سابق';

function entriesQuery(db: DbOrTrx, characterId: string) {
  return db
    .selectFrom('ledger_postings as p')
    .innerJoin('ledger_transactions as t', 't.id', 'p.transaction_id')
    .innerJoin('bank_accounts as a', 'a.ledger_account_id', 'p.account_id')
    .leftJoin('characters as c', 'c.id', 'p.counterparty_id')
    .leftJoin('transfers as x', 'x.transaction_id', 't.id')
    .select([
      'p.id',
      'p.entry_kind',
      'p.subject',
      'p.amount_minor',
      'p.currency',
      'p.balance_after_minor',
      'a.id as bank_account_id',
      't.reference',
      't.occurred_at',
      't.posted_at',
      'c.display_name as counterparty_name',
      'c.public_no as counterparty_no',
      'c.status as counterparty_status',
      'x.id as transfer_id',
    ])
    .where('a.character_id', '=', characterId);
}

type EntryRow = Awaited<ReturnType<ReturnType<typeof entriesQuery>['execute']>>[number];

function entryDto(row: EntryRow): StatementEntryDto {
  return {
    id: row.id.toString(),
    kind: row.entry_kind as EntryKind,
    subject:
      row.counterparty_status === 'deleted'
        ? DELETED_PLAYER
        : (row.counterparty_name ?? row.subject),
    amountMinor: row.amount_minor.toString(),
    currency: row.currency,
    balanceAfterMinor: row.balance_after_minor.toString(),
    accountId: row.bank_account_id,
    reference: row.reference,
    transferId: row.transfer_id,
    occurredAt: row.occurred_at.toISOString(),
    postedAt: row.posted_at.toISOString(),
  };
}

export interface StatementFilter {
  readonly accountId?: string | undefined;
  readonly direction?: 'in' | 'out' | undefined;
  readonly kind?: EntryKind | undefined;
  readonly cursor?: string | undefined;
  readonly limit: number;
}

export function parseCursor(cursor: string | undefined): bigint | null {
  if (cursor === undefined) return null;
  if (!/^\d{1,19}$/.test(cursor)) throw new AppError('VALIDATION', { field: 'cursor' });
  return BigInt(cursor);
}

/** الأحدث أولاً بترتيب اعتماد القيود. المؤشر رقم آخر قيد، فلا يتكرر صف عند وصول جديد. */
export async function statement(
  deps: Deps,
  actor: PlayerActor,
  filter: StatementFilter,
): Promise<{ items: StatementEntryDto[]; nextCursor: string | null }> {
  let query = entriesQuery(deps.db, actor.characterId);
  const before = parseCursor(filter.cursor);
  if (before !== null) query = query.where('p.id', '<', before);
  if (filter.accountId !== undefined) query = query.where('a.id', '=', filter.accountId);
  if (filter.kind !== undefined) query = query.where('p.entry_kind', '=', filter.kind);
  if (filter.direction !== undefined)
    query = query.where('p.amount_minor', filter.direction === 'in' ? '>' : '<', 0n);
  const rows = await query
    .orderBy('p.id', 'desc')
    .limit(filter.limit + 1)
    .execute();
  const items = rows.slice(0, filter.limit).map(entryDto);
  return { items, nextCursor: rows.length > filter.limit ? (items.at(-1)?.id ?? null) : null };
}

export async function entryDetails(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<StatementEntryDetailsDto> {
  // شرط الملكية داخل الاستعلام: حركة لا تخصك تعود «غير موجودة» بلا أي تفصيل.
  const row = found(
    await entriesQuery(deps.db, actor.characterId)
      .innerJoin('banks as b', 'b.id', 'a.bank_id')
      .leftJoin('ledger_transactions as original', 'original.id', 't.reversal_of')
      .leftJoin('ledger_transactions as undone', 'undone.reversal_of', 't.id')
      .select([
        'a.name as account_name',
        'a.account_no',
        'b.name_ar as bank_name',
        'original.reference as reversal_of_reference',
        'undone.reference as reversed_by_reference',
      ])
      .where('p.id', '=', BigInt(id))
      .executeTakeFirst(),
  );
  return {
    ...entryDto(row),
    account: { name: row.account_name, last4: row.account_no.slice(-4), bankName: row.bank_name },
    counterparty:
      row.counterparty_no !== null &&
      row.counterparty_name !== null &&
      row.counterparty_status === 'active'
        ? { displayName: row.counterparty_name, publicNo: row.counterparty_no }
        : null,
    reversalOfReference: row.reversal_of_reference,
    reversedByReference: row.reversed_by_reference,
  };
}
