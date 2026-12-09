import { toInt, toIso } from './lib/db.js';

/** Row → wire shapes. The wire format is the app's contract (nabd-app/src/api/types.ts). */

export interface UserRow {
  [key: string]: unknown;
  id: string;
  phone: string;
  full_name: string | null;
  tier: string;
  status: string;
}

export function toUser(row: UserRow) {
  return { id: row.id, phone: row.phone, fullName: row.full_name, tier: row.tier };
}

export interface AccountRow {
  [key: string]: unknown;
  id: string;
  account_number: string;
  iban: string | null;
  currency: string;
  balance: unknown;
  daily_transfer_limit: unknown;
  spent_today: unknown;
  status: string;
}

export function toAccount(row: AccountRow) {
  const balance = toInt(row.balance);
  const limit = toInt(row.daily_transfer_limit);
  return {
    id: row.id,
    number: row.account_number,
    iban: row.iban,
    currency: row.currency,
    balanceMinor: balance,
    // Outgoing transfers leave the balance as soon as they are accepted, so nothing is on hold.
    availableMinor: balance,
    dailyTransferLimitMinor: limit,
    dailyTransferRemainingMinor: Math.max(0, limit - toInt(row.spent_today)),
    status: row.status,
  };
}

export interface EntryRow {
  [key: string]: unknown;
  id: string;
  seq: unknown;
  account_id: string;
  side: 'debit' | 'credit';
  amount: unknown;
  created_at: unknown;
  kind: string;
  reference: string;
  memo: string | null;
  transfer_id: string | null;
  transfer_status: string | null;
  beneficiary_name: string | null;
  beneficiary_iban: string | null;
  note: string | null;
}

export const ENTRY_SELECT = `
  select e.id, e.seq, e.account_id, e.side, e.amount, e.created_at,
         j.kind, j.reference, j.memo,
         t.id as transfer_id, t.status as transfer_status, t.beneficiary_name, t.beneficiary_iban, t.note
    from nabd.ledger_entries e
    join nabd.journals j on j.id = e.journal_id
    join nabd.ledger_accounts a on a.id = e.account_id
    left join nabd.transfers t on j.subject_type = 'transfer' and t.id = j.subject_id`;

function category(row: EntryRow) {
  switch (row.kind) {
    case 'deposit':
      return 'topup';
    case 'transfer_out':
      return 'transfer';
    case 'transfer_reversal':
      return 'refund';
    default:
      return row.side === 'credit' ? 'refund' : 'fee';
  }
}

function status(row: EntryRow) {
  if (row.kind !== 'transfer_out') return 'completed';
  if (row.transfer_status === 'pending') return 'pending';
  if (row.transfer_status === 'failed') return 'reversed';
  return 'completed';
}

export function toTransaction(row: EntryRow) {
  return {
    id: row.id,
    accountId: row.account_id,
    direction: row.side, // customer accounts are credit-normal: a credit is money in
    amountMinor: toInt(row.amount),
    currency: 'SAR',
    category: category(row),
    status: status(row),
    // Counterparty name when there is one; otherwise empty and the app shows the category.
    title: row.beneficiary_name ?? (row.kind === 'deposit' ? (row.memo ?? '') : ''),
    ...(row.beneficiary_iban ? { counterpartyIban: row.beneficiary_iban } : {}),
    ...(row.note ? { note: row.note } : {}),
    reference: row.reference,
    transferId: row.transfer_id,
    createdAt: toIso(row.created_at),
  };
}

export interface BeneficiaryRow {
  [key: string]: unknown;
  id: string;
  name: string;
  iban: string;
  created_at: unknown;
}

export function toBeneficiary(row: BeneficiaryRow) {
  return { id: row.id, name: row.name, iban: row.iban, createdAt: toIso(row.created_at) };
}

export interface TransferRow {
  [key: string]: unknown;
  id: string;
  status: string;
  amount: unknown;
  fee: unknown;
  currency: string;
  beneficiary_id: string;
  beneficiary_name: string;
  beneficiary_iban: string;
  purpose: string;
  note: string | null;
  reference: string;
  transaction_id: string;
  created_at: unknown;
  beneficiary_created_at: unknown;
}

export const TRANSFER_SELECT = `
  select t.id, t.status, t.amount, t.fee, t.currency, t.beneficiary_id, t.beneficiary_name, t.beneficiary_iban,
         t.purpose, t.note, t.reference, t.created_at, b.created_at as beneficiary_created_at,
         (select e.id from nabd.ledger_entries e where e.journal_id = t.journal_id and e.account_id = t.account_id) as transaction_id
    from nabd.transfers t
    join nabd.beneficiaries b on b.id = t.beneficiary_id`;

export function toTransfer(row: TransferRow) {
  return {
    id: row.id,
    status: row.status,
    amountMinor: toInt(row.amount),
    feeMinor: toInt(row.fee),
    currency: row.currency,
    beneficiary: {
      id: row.beneficiary_id,
      name: row.beneficiary_name,
      iban: row.beneficiary_iban,
      createdAt: toIso(row.beneficiary_created_at),
    },
    purpose: row.purpose,
    ...(row.note ? { note: row.note } : {}),
    reference: row.reference,
    transactionId: row.transaction_id,
    createdAt: toIso(row.created_at),
  };
}
