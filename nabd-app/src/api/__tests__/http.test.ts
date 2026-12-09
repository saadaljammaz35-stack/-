import { ApiError } from '../errors';
import { createHttpApi, type SessionBridge } from '../http';

type Call = { url: string; init: RequestInit };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function setup(responses: Response[], token: string | null = 'access-1') {
  const calls: Call[] = [];
  const queue = [...responses];
  global.fetch = jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = queue.shift();
    if (!next) throw new Error('unexpected request');
    return next;
  }) as typeof fetch;
  let current = token;
  const refresh = jest.fn(async () => {
    current = 'access-2';
    return current;
  });
  const onUnauthorized = jest.fn();
  const session: SessionBridge = { getAccessToken: () => current, refresh, onUnauthorized };
  return { api: createHttpApi('https://api.test/', session), calls, refresh, onUnauthorized };
}

const header = (call: Call | undefined, name: string) => (call?.init.headers as Record<string, string>)[name];

describe('HTTP client', () => {
  it('sends the bearer token and the idempotency key on transfers, but not in the body', async () => {
    const { api, calls } = setup([json(201, { id: 't1' })]);
    await api.transfers.create({
      accountId: 'a',
      beneficiaryId: 'b',
      amountMinor: 100,
      purpose: 'family',
      idempotencyKey: 'key-123',
    });
    expect(calls[0]?.url).toBe('https://api.test/v1/transfers');
    expect(header(calls[0], 'Authorization')).toBe('Bearer access-1');
    expect(header(calls[0], 'Idempotency-Key')).toBe('key-123');
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      accountId: 'a',
      beneficiaryId: 'b',
      amountMinor: 100,
      purpose: 'family',
    });
  });

  it('refreshes once on 401 and retries with the new token', async () => {
    const { api, calls, refresh } = setup([json(401, { error: { code: 'UNAUTHORIZED' } }), json(200, [])]);
    await expect(api.accounts.list()).resolves.toEqual([]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(header(calls[1], 'Authorization')).toBe('Bearer access-2');
  });

  it('after a cold start, refreshes before the first call instead of taking a 401', async () => {
    const { api, calls, refresh } = setup([json(200, [])], null);
    await expect(api.accounts.list()).resolves.toEqual([]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1);
    expect(header(calls[0], 'Authorization')).toBe('Bearer access-2');
  });

  it('keeps error codes and details from the server', async () => {
    const { api } = setup([json(400, { error: { code: 'INVALID_OTP', details: { remaining: 3 } } })], null);
    const error = await api.auth.verifyOtp('c', '000000').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('INVALID_OTP');
    expect((error as ApiError).details).toEqual({ remaining: 3 });
  });

  it('maps unknown codes to UNKNOWN, platform 429s to RATE_LIMITED and network failures to NETWORK', async () => {
    const { api } = setup([json(500, { error: { code: 'INTERNAL' } }), new Response('busy', { status: 429 })]);
    expect(((await api.cards.list().catch((e: unknown) => e)) as ApiError).code).toBe('UNKNOWN');
    expect(((await api.cards.list().catch((e: unknown) => e)) as ApiError).code).toBe('RATE_LIMITED');

    global.fetch = jest.fn(async () => {
      throw new TypeError('Network request failed');
    }) as typeof fetch;
    const offline = (await api.me.get().catch((e: unknown) => e)) as ApiError;
    expect(offline.code).toBe('NETWORK');
    expect(offline.isTransient).toBe(true);
  });

  it('completes the profile with PATCH /v1/me', async () => {
    const { api, calls } = setup([json(200, { id: 'u', phone: '+966500000001', fullName: 'سارة العتيبي', tier: 'basic' })]);
    const user = await api.me.completeProfile({ fullName: 'سارة العتيبي', acceptTerms: true });
    expect(user.fullName).toBe('سارة العتيبي');
    expect(calls[0]?.init.method).toBe('PATCH');
    expect(calls[0]?.url).toBe('https://api.test/v1/me');
  });
});
