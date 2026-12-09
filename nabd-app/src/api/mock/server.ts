import { validateSaudiIban } from '@/lib/iban';
import type { Minor } from '@/lib/money';
import { normalizeSaudiMobile } from '@/lib/phone';

import { ApiError } from '../errors';
import type {
  Account,
  Beneficiary,
  Card,
  CardSecrets,
  NabdApi,
  OtpChallenge,
  Tokens,
  Transaction,
  Transfer,
  TransferRequest,
} from '../types';
import {
  DEMO_ACCOUNT_ID,
  DEMO_OTP,
  demoAccountIban,
  demoBeneficiaries,
  demoCards,
  demoTransactions,
  demoUser,
  demoPan,
  mulberry32,
  reference,
} from './fixtures';

export interface MockOptions {
  /** Simulated network latency range in ms. Use [0, 0] in tests. */
  latency?: [number, number];
  now?: () => Date;
  seed?: number;
  /** Balance the demo account shows at start-up. */
  balanceMinor?: Minor;
}

const OTP_TTL_MS = 5 * 60_000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_SECONDS = 30;
const OTP_MAX_REQUESTS = 5;
const OTP_REQUEST_WINDOW_MS = 10 * 60_000;
const ACCESS_TTL_MS = 15 * 60_000;
const DAILY_TRANSFER_LIMIT: Minor = 2_000_000;
const MAX_NAME_LENGTH = 70;

interface Challenge {
  id: string;
  phone: string;
  expiresAt: number;
  attempts: number;
}

/**
 * An in-memory NABD backend that runs inside the app. It enforces the same rules the
 * real API must: balances derived from transactions, idempotent transfers, daily limits,
 * OTP expiry and attempt caps. State resets when the app restarts.
 */
export function createMockApi(options: MockOptions = {}): NabdApi {
  const [minLatency, maxLatency] = options.latency ?? [250, 650];
  const now = options.now ?? (() => new Date());
  const random = mulberry32((options.seed ?? 7) + 1);

  const openingBalance: Minor = options.balanceMinor ?? 1_248_075;
  const transactions: Transaction[] = demoTransactions(now(), options.seed);
  const beneficiaries: Beneficiary[] = demoBeneficiaries(now());
  const cards: Card[] = demoCards();
  const challenges = new Map<string, Challenge>();
  const otpRequests: number[] = [];
  const transfersByKey = new Map<string, Transfer>();
  let counter = 0;

  // Calibrate the opening balance so the demo shows the same figure on every launch.
  const seededNet = netOf(transactions, 'completed');
  const ledgerOpening = openingBalance - seededNet;

  const nextId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${(counter++).toString(36)}`;

  function delay<T>(produce: () => T): Promise<T> {
    const ms = minLatency + Math.random() * (maxLatency - minLatency);
    return new Promise((resolve, reject) => {
      const run = () => {
        try {
          // Return copies: callers must never mutate server state by accident.
          resolve(structuredCloneSafe(produce()));
        } catch (error) {
          reject(error);
        }
      };
      if (ms <= 0) queueMicrotask(run);
      else setTimeout(run, ms);
    });
  }

  function account(): Account {
    const balance = ledgerOpening + netOf(transactions, 'completed');
    const pendingDebits = transactions
      .filter((t) => t.status === 'pending' && t.direction === 'debit')
      .reduce((sum, t) => sum + t.amountMinor, 0);
    return {
      id: DEMO_ACCOUNT_ID,
      name: 'current',
      iban: demoAccountIban,
      currency: 'SAR',
      balanceMinor: balance,
      availableMinor: balance - pendingDebits,
      dailyTransferLimitMinor: DAILY_TRANSFER_LIMIT,
    };
  }

  function findCard(id: string): Card {
    const card = cards.find((c) => c.id === id);
    if (!card) throw new ApiError('NOT_FOUND', 404);
    return card;
  }

  function findBeneficiary(id: string): Beneficiary {
    const beneficiary = beneficiaries.find((b) => b.id === id);
    if (!beneficiary) throw new ApiError('NOT_FOUND', 404);
    return beneficiary;
  }

  function assertAmount(amount: Minor) {
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new ApiError('VALIDATION', 422);
  }

  function issueTokens(): Tokens {
    return {
      accessToken: `mock_at_${nextId('t')}`,
      refreshToken: `mock_rt_${nextId('t')}`,
      expiresAt: now().getTime() + ACCESS_TTL_MS,
    };
  }

  function transferredToday(): Minor {
    const today = now().toDateString();
    return transactions
      .filter(
        (t) =>
          t.direction === 'debit' &&
          t.category === 'transfer' &&
          t.status !== 'failed' &&
          new Date(t.createdAt).toDateString() === today,
      )
      .reduce((sum, t) => sum + t.amountMinor, 0);
  }

  return {
    mode: 'mock',
    auth: {
      requestOtp: (phoneInput) =>
        delay((): OtpChallenge => {
          const phone = normalizeSaudiMobile(phoneInput);
          if (!phone) throw new ApiError('VALIDATION', 422);
          const t = now().getTime();
          while (otpRequests.length && otpRequests[0]! < t - OTP_REQUEST_WINDOW_MS) otpRequests.shift();
          if (otpRequests.length >= OTP_MAX_REQUESTS) throw new ApiError('RATE_LIMITED', 429);
          otpRequests.push(t);
          const challenge: Challenge = { id: nextId('otp'), phone, expiresAt: t + OTP_TTL_MS, attempts: 0 };
          challenges.set(challenge.id, challenge);
          return {
            challengeId: challenge.id,
            phone,
            expiresAt: new Date(challenge.expiresAt).toISOString(),
            resendAfter: OTP_RESEND_SECONDS,
            demoCode: DEMO_OTP,
          };
        }),
      verifyOtp: (challengeId, code) =>
        delay(() => {
          const challenge = challenges.get(challengeId);
          if (!challenge) throw new ApiError('OTP_EXPIRED', 400);
          if (now().getTime() > challenge.expiresAt) {
            challenges.delete(challengeId);
            throw new ApiError('OTP_EXPIRED', 400);
          }
          if (challenge.attempts >= OTP_MAX_ATTEMPTS) throw new ApiError('OTP_LOCKED', 429);
          challenge.attempts += 1;
          if (code !== DEMO_OTP) {
            if (challenge.attempts >= OTP_MAX_ATTEMPTS) throw new ApiError('OTP_LOCKED', 429);
            throw new ApiError('INVALID_OTP', 400, undefined, {
              remaining: OTP_MAX_ATTEMPTS - challenge.attempts,
            });
          }
          challenges.delete(challengeId); // single use
          return { tokens: issueTokens(), user: { ...demoUser, phone: challenge.phone } };
        }),
      refresh: () => delay(issueTokens),
      logout: () => delay(() => undefined),
    },
    me: () => delay(() => demoUser),
    accounts: {
      list: () => delay(() => [account()]),
    },
    transactions: {
      list: ({ accountId, cursor, limit = 20, direction }) =>
        delay(() => {
          if (accountId !== DEMO_ACCOUNT_ID) throw new ApiError('NOT_FOUND', 404);
          const filtered = direction ? transactions.filter((t) => t.direction === direction) : transactions;
          const start = cursor ? Number(cursor) : 0;
          if (!Number.isInteger(start) || start < 0) throw new ApiError('VALIDATION', 422);
          const size = Math.min(Math.max(limit, 1), 50);
          const items = filtered.slice(start, start + size);
          const next = start + size < filtered.length ? String(start + size) : null;
          return { items, nextCursor: next };
        }),
      get: (id) =>
        delay(() => {
          const tx = transactions.find((t) => t.id === id);
          if (!tx) throw new ApiError('NOT_FOUND', 404);
          return tx;
        }),
    },
    beneficiaries: {
      list: () =>
        delay(() => [...beneficiaries].sort((a, b) => a.name.localeCompare(b.name, 'ar'))),
      create: (input) =>
        delay(() => {
          const name = input.name.trim().replace(/\s+/g, ' ');
          const iban = validateSaudiIban(input.iban);
          if (!name || name.length > MAX_NAME_LENGTH || !iban.ok) throw new ApiError('VALIDATION', 422);
          if (iban.iban === demoAccountIban) throw new ApiError('VALIDATION', 422);
          if (beneficiaries.some((b) => b.iban === iban.iban)) {
            throw new ApiError('DUPLICATE_BENEFICIARY', 409);
          }
          const beneficiary: Beneficiary = {
            id: nextId('ben'),
            name,
            iban: iban.iban,
            createdAt: now().toISOString(),
          };
          beneficiaries.push(beneficiary);
          return beneficiary;
        }),
      remove: (id) =>
        delay(() => {
          const index = beneficiaries.findIndex((b) => b.id === id);
          if (index === -1) throw new ApiError('NOT_FOUND', 404);
          beneficiaries.splice(index, 1);
        }),
    },
    transfers: {
      quote: ({ accountId, beneficiaryId, amountMinor }) =>
        delay(() => {
          if (accountId !== DEMO_ACCOUNT_ID) throw new ApiError('NOT_FOUND', 404);
          findBeneficiary(beneficiaryId);
          assertAmount(amountMinor);
          const feeMinor = 0; // Instant local transfers are free.
          return { amountMinor, feeMinor, totalMinor: amountMinor + feeMinor, currency: 'SAR' as const };
        }),
      create: (input: TransferRequest) =>
        delay(() => {
          if (!input.idempotencyKey) throw new ApiError('VALIDATION', 422);
          const previous = transfersByKey.get(input.idempotencyKey);
          if (previous) return previous; // same key, same result, money moved once

          if (input.accountId !== DEMO_ACCOUNT_ID) throw new ApiError('NOT_FOUND', 404);
          const beneficiary = findBeneficiary(input.beneficiaryId);
          assertAmount(input.amountMinor);
          const note = input.note?.trim().slice(0, 50) || undefined;
          const feeMinor = 0;
          const total = input.amountMinor + feeMinor;
          if (total > account().availableMinor) throw new ApiError('INSUFFICIENT_FUNDS', 422);
          if (transferredToday() + input.amountMinor > DAILY_TRANSFER_LIMIT) {
            throw new ApiError('LIMIT_EXCEEDED', 422);
          }

          const at = now();
          const ref = reference(at, random);
          const tx: Transaction = {
            id: nextId('tx'),
            accountId: DEMO_ACCOUNT_ID,
            direction: 'debit',
            amountMinor: input.amountMinor,
            currency: 'SAR',
            category: 'transfer',
            status: 'completed',
            title: beneficiary.name,
            counterpartyIban: beneficiary.iban,
            note,
            reference: ref,
            createdAt: at.toISOString(),
          };
          transactions.unshift(tx);
          const transfer: Transfer = {
            id: nextId('trf'),
            status: 'completed',
            amountMinor: input.amountMinor,
            feeMinor,
            currency: 'SAR',
            beneficiary,
            purpose: input.purpose,
            note,
            reference: ref,
            transactionId: tx.id,
            createdAt: tx.createdAt,
          };
          transfersByKey.set(input.idempotencyKey, transfer);
          return transfer;
        }),
    },
    cards: {
      list: () => delay(() => cards),
      setStatus: (id, status) =>
        delay(() => {
          const card = findCard(id);
          card.status = status;
          return card;
        }),
      updateSettings: (id, settings) =>
        delay(() => {
          const card = findCard(id);
          card.settings = { ...card.settings, ...settings };
          return card;
        }),
      revealSecrets: (id) =>
        delay((): CardSecrets => {
          const card = findCard(id);
          const prefix = card.kind === 'virtual' ? '40001273819' : '58884520461';
          return {
            pan: demoPan(prefix, card.last4),
            cvv: card.id === 'card_virtual' ? '318' : '764',
            expiry: `${String(card.expiryMonth).padStart(2, '0')}/${String(card.expiryYear).slice(-2)}`,
          };
        }),
    },
  };
}

function netOf(transactions: Transaction[], status: Transaction['status']): Minor {
  return transactions
    .filter((t) => t.status === status)
    .reduce((sum, t) => sum + (t.direction === 'credit' ? t.amountMinor : -t.amountMinor), 0);
}

function structuredCloneSafe<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}
