import { ApiError, toErrorCode } from './errors';
import type {
  Account,
  Beneficiary,
  Card,
  CardSecrets,
  CardSettings,
  NabdApi,
  NewBeneficiary,
  OtpChallenge,
  Page,
  Tokens,
  Transaction,
  TransactionQuery,
  Transfer,
  TransferQuote,
  TransferQuoteRequest,
  TransferRequest,
  User,
} from './types';

export interface SessionBridge {
  getAccessToken(): string | null;
  /** Exchanges the refresh token; resolves to the new access token or null when signed out. */
  refresh(): Promise<string | null>;
  onUnauthorized(): void;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  auth?: boolean;
  idempotencyKey?: string;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * HTTP implementation of the NABD API contract (see docs/API.md for the wire format).
 * - Bearer auth with one transparent refresh on 401.
 * - Idempotency-Key header on every money-moving POST.
 * - Errors are normalised to ApiError with a stable code the UI can translate.
 */
export function createHttpApi(baseUrl: string, session: SessionBridge): NabdApi {
  const root = baseUrl.replace(/\/+$/, '');

  async function send<T>(path: string, options: RequestOptions = {}, retried = false): Promise<T> {
    const { method = 'GET', body, auth = true, idempotencyKey, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    if (auth) {
      const token = session.getAccessToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetch(`${root}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch {
      throw new ApiError('NETWORK', 0);
    } finally {
      clearTimeout(timer);
    }

    if (response.status === 401 && auth && !retried) {
      const fresh = await session.refresh();
      if (fresh) return send<T>(path, options, true);
      session.onUnauthorized();
      throw new ApiError('UNAUTHORIZED', 401);
    }

    if (response.status === 204) return undefined as T;

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const error = (payload as { error?: { code?: unknown; message?: string } } | null)?.error;
      const code = response.status === 429 ? 'RATE_LIMITED' : toErrorCode(error?.code);
      if (code === 'UNAUTHORIZED') session.onUnauthorized();
      throw new ApiError(code, response.status, error?.message);
    }
    return payload as T;
  }

  const query = (params: Record<string, string | number | undefined | null>) => {
    const entries = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '');
    if (entries.length === 0) return '';
    return `?${entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&')}`;
  };

  return {
    mode: 'http',
    auth: {
      requestOtp: (phone) =>
        send<OtpChallenge>('/v1/auth/otp', { method: 'POST', body: { phone }, auth: false }),
      verifyOtp: (challengeId, code) =>
        send<{ tokens: Tokens; user: User }>('/v1/auth/otp/verify', {
          method: 'POST',
          body: { challengeId, code },
          auth: false,
        }),
      refresh: (refreshToken) =>
        send<Tokens>('/v1/auth/refresh', { method: 'POST', body: { refreshToken }, auth: false }),
      logout: () => send<void>('/v1/auth/logout', { method: 'POST' }),
    },
    me: () => send<User>('/v1/me'),
    accounts: {
      list: () => send<Account[]>('/v1/accounts'),
    },
    transactions: {
      list: ({ accountId, cursor, limit, direction }: TransactionQuery) =>
        send<Page<Transaction>>(
          `/v1/accounts/${encodeURIComponent(accountId)}/transactions${query({ cursor, limit, direction })}`,
        ),
      get: (id) => send<Transaction>(`/v1/transactions/${encodeURIComponent(id)}`),
    },
    beneficiaries: {
      list: () => send<Beneficiary[]>('/v1/beneficiaries'),
      create: (input: NewBeneficiary) =>
        send<Beneficiary>('/v1/beneficiaries', { method: 'POST', body: input }),
      remove: (id) => send<void>(`/v1/beneficiaries/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    },
    transfers: {
      quote: (input: TransferQuoteRequest) =>
        send<TransferQuote>('/v1/transfers/quote', { method: 'POST', body: input }),
      create: ({ idempotencyKey, ...input }: TransferRequest) =>
        send<Transfer>('/v1/transfers', { method: 'POST', body: input, idempotencyKey }),
    },
    cards: {
      list: () => send<Card[]>('/v1/cards'),
      setStatus: (id, status) =>
        send<Card>(`/v1/cards/${encodeURIComponent(id)}/status`, { method: 'POST', body: { status } }),
      updateSettings: (id, settings: Partial<CardSettings>) =>
        send<Card>(`/v1/cards/${encodeURIComponent(id)}/settings`, { method: 'PATCH', body: settings }),
      revealSecrets: (id) =>
        send<CardSecrets>(`/v1/cards/${encodeURIComponent(id)}/secrets`, { method: 'POST' }),
    },
  };
}
