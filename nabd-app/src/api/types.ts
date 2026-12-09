import type { CurrencyCode, Minor } from '@/lib/money';

/**
 * The contract between the app and the NABD API (nabd-api). Amounts are integer minor units
 * (halalas); timestamps are ISO-8601 strings in UTC.
 */

export interface User {
  id: string;
  phone: string;
  /** Null until the customer completes onboarding, which also opens their account. */
  fullName: string | null;
  tier: 'basic' | 'verified';
}

export interface ProfileInput {
  fullName: string;
  acceptTerms: true;
}

export interface Account {
  id: string;
  /** NABD account number: 12 digits, Luhn check digit. */
  number: string;
  /** Assigned by the partner bank; null until one is connected. */
  iban: string | null;
  currency: CurrencyCode;
  balanceMinor: Minor;
  availableMinor: Minor;
  dailyTransferLimitMinor: Minor;
  dailyTransferRemainingMinor: Minor;
  status: 'active' | 'frozen' | 'closed';
}

export type TxDirection = 'credit' | 'debit';
export type TxCategory = 'transfer' | 'card' | 'topup' | 'salary' | 'bill' | 'refund' | 'fee';
export type TxStatus = 'completed' | 'pending' | 'failed' | 'reversed';

export interface Transaction {
  id: string;
  accountId: string;
  direction: TxDirection;
  amountMinor: Minor;
  currency: CurrencyCode;
  category: TxCategory;
  status: TxStatus;
  /** Counterparty name. Empty when there is none: show the category instead. */
  title: string;
  counterpartyIban?: string;
  note?: string;
  reference: string;
  transferId?: string | null;
  createdAt: string;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface TransactionQuery {
  accountId: string;
  cursor?: string | null;
  limit?: number;
  direction?: TxDirection;
}

export interface Beneficiary {
  id: string;
  name: string;
  iban: string;
  createdAt: string;
}

export interface NewBeneficiary {
  name: string;
  iban: string;
}

export type TransferPurpose = 'family' | 'rent' | 'bills' | 'gift' | 'savings' | 'other';

export interface TransferQuoteRequest {
  accountId: string;
  beneficiaryId: string;
  amountMinor: Minor;
}

export interface TransferQuote {
  amountMinor: Minor;
  feeMinor: Minor;
  totalMinor: Minor;
  currency: CurrencyCode;
}

export interface TransferRequest extends TransferQuoteRequest {
  purpose: TransferPurpose;
  note?: string;
  /** Generated once per transfer attempt: retries with the same key never move money twice. */
  idempotencyKey: string;
}

export interface Transfer {
  id: string;
  /** pending: money has left the account and awaits the payout partner. failed: refunded in full. */
  status: 'completed' | 'pending' | 'failed';
  amountMinor: Minor;
  feeMinor: Minor;
  currency: CurrencyCode;
  beneficiary: Beneficiary;
  purpose: TransferPurpose;
  note?: string;
  reference: string;
  transactionId: string;
  createdAt: string;
}

export interface CardSettings {
  onlinePayments: boolean;
  contactless: boolean;
  international: boolean;
}

export interface Card {
  id: string;
  kind: 'virtual' | 'physical';
  network: 'mada' | 'visa';
  last4: string;
  holderName: string;
  expiryMonth: number;
  expiryYear: number;
  status: 'active' | 'frozen';
  settings: CardSettings;
  limits: {
    dailyMinor: Minor;
    monthlyMinor: Minor;
    spentTodayMinor: Minor;
    spentMonthMinor: Minor;
  };
}

/** Full card data. Fetched on demand, never cached, never logged. */
export interface CardSecrets {
  pan: string;
  cvv: string;
  expiry: string;
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  /** Epoch milliseconds. */
  expiresAt: number;
}

export interface OtpChallenge {
  challengeId: string;
  phone: string;
  expiresAt: string;
  /** Seconds before another code may be requested. */
  resendAfter: number;
}

export interface NabdApi {
  auth: {
    requestOtp(phone: string): Promise<OtpChallenge>;
    verifyOtp(challengeId: string, code: string): Promise<{ tokens: Tokens; user: User }>;
    refresh(refreshToken: string): Promise<Tokens>;
    logout(): Promise<void>;
  };
  me: {
    get(): Promise<User>;
    /** Saves the name and consent, and opens the SAR account the first time. */
    completeProfile(input: ProfileInput): Promise<User>;
  };
  accounts: {
    list(): Promise<Account[]>;
  };
  transactions: {
    list(query: TransactionQuery): Promise<Page<Transaction>>;
    get(id: string): Promise<Transaction>;
  };
  beneficiaries: {
    list(): Promise<Beneficiary[]>;
    create(input: NewBeneficiary): Promise<Beneficiary>;
    remove(id: string): Promise<void>;
  };
  transfers: {
    quote(input: TransferQuoteRequest): Promise<TransferQuote>;
    create(input: TransferRequest): Promise<Transfer>;
    get(id: string): Promise<Transfer>;
  };
  cards: {
    list(): Promise<Card[]>;
    setStatus(id: string, status: Card['status']): Promise<Card>;
    updateSettings(id: string, settings: Partial<CardSettings>): Promise<Card>;
    revealSecrets(id: string): Promise<CardSecrets>;
  };
}
