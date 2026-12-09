import { buildIban } from '@/lib/iban';

import { ApiError } from '../errors';
import { DEMO_OTP, isLuhnValid } from '../mock/fixtures';
import { createMockApi } from '../mock/server';

const fixedNow = new Date('2026-12-09T10:00:00Z');
const make = () => createMockApi({ latency: [0, 0], now: () => fixedNow, seed: 2026 });

async function expectCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toBeInstanceOf(ApiError);
  await expect(promise).rejects.toMatchObject({ code });
}

describe('mock API: auth', () => {
  it('signs in with the demo code once only', async () => {
    const api = make();
    const challenge = await api.auth.requestOtp('0512345678');
    expect(challenge.phone).toBe('+966512345678');
    const session = await api.auth.verifyOtp(challenge.challengeId, DEMO_OTP);
    expect(session.user.phone).toBe('+966512345678');
    expect(session.tokens.accessToken).toBeTruthy();
    await expectCode(api.auth.verifyOtp(challenge.challengeId, DEMO_OTP), 'OTP_EXPIRED');
  });

  it('locks a challenge after five wrong codes', async () => {
    const api = make();
    const { challengeId } = await api.auth.requestOtp('0512345678');
    for (let i = 0; i < 4; i++) await expectCode(api.auth.verifyOtp(challengeId, '000000'), 'INVALID_OTP');
    await expectCode(api.auth.verifyOtp(challengeId, '000000'), 'OTP_LOCKED');
    await expectCode(api.auth.verifyOtp(challengeId, DEMO_OTP), 'OTP_LOCKED');
  });

  it('rejects invalid numbers and rate-limits code requests', async () => {
    const api = make();
    await expectCode(api.auth.requestOtp('123'), 'VALIDATION');
    for (let i = 0; i < 5; i++) await api.auth.requestOtp('0512345678');
    await expectCode(api.auth.requestOtp('0512345678'), 'RATE_LIMITED');
  });
});

describe('mock API: money', () => {
  it('derives a stable demo balance from the ledger', async () => {
    const [account] = await make().accounts.list();
    expect(account!.balanceMinor).toBe(1_248_075);
    expect(account!.availableMinor).toBeLessThanOrEqual(account!.balanceMinor);
  });

  it('moves money exactly once per idempotency key', async () => {
    const api = make();
    const [before] = await api.accounts.list();
    const [beneficiary] = await api.beneficiaries.list();
    const request = {
      accountId: before!.id,
      beneficiaryId: beneficiary!.id,
      amountMinor: 25_050,
      purpose: 'family' as const,
      idempotencyKey: 'key-1',
    };
    const first = await api.transfers.create(request);
    const retry = await api.transfers.create(request);
    expect(retry).toEqual(first);
    const [after] = await api.accounts.list();
    expect(after!.balanceMinor).toBe(before!.balanceMinor - 25_050);
    const { items } = await api.transactions.list({ accountId: before!.id, limit: 1 });
    expect(items[0]).toMatchObject({ id: first.transactionId, direction: 'debit', amountMinor: 25_050 });
  });

  it('refuses transfers above the available balance', async () => {
    const api = make();
    const [account] = await api.accounts.list();
    const [beneficiary] = await api.beneficiaries.list();
    await expectCode(
      api.transfers.create({
        accountId: account!.id,
        beneficiaryId: beneficiary!.id,
        amountMinor: account!.availableMinor + 1,
        purpose: 'other',
        idempotencyKey: 'too-much',
      }),
      'INSUFFICIENT_FUNDS',
    );
  });

  it('enforces the daily transfer limit across transfers', async () => {
    const api = createMockApi({ latency: [0, 0], now: () => fixedNow, seed: 2026, balanceMinor: 10_000_000 });
    const [account] = await api.accounts.list();
    const [beneficiary] = await api.beneficiaries.list();
    const send = (amountMinor: number, key: string) =>
      api.transfers.create({
        accountId: account!.id,
        beneficiaryId: beneficiary!.id,
        amountMinor,
        purpose: 'other',
        idempotencyKey: key,
      });
    const { items } = await api.transactions.list({ accountId: account!.id, limit: 50 });
    const alreadyToday = items
      .filter((t) => t.direction === 'debit' && t.category === 'transfer' && t.createdAt.startsWith('2026-12-09'))
      .reduce((sum, t) => sum + t.amountMinor, 0);
    const room = account!.dailyTransferLimitMinor - alreadyToday;
    await send(room - 100, 'a');
    await expectCode(send(101, 'b'), 'LIMIT_EXCEEDED');
    await expect(send(100, 'c')).resolves.toMatchObject({ amountMinor: 100 });
  });

  it.each([0, -100, 10.5])('rejects the amount %p', async (amountMinor: number) => {
    const api = make();
    const [account] = await api.accounts.list();
    const [beneficiary] = await api.beneficiaries.list();
    await expectCode(
      api.transfers.create({
        accountId: account!.id,
        beneficiaryId: beneficiary!.id,
        amountMinor,
        purpose: 'other',
        idempotencyKey: `bad-${amountMinor}`,
      }),
      'VALIDATION',
    );
  });
});

describe('mock API: beneficiaries, statement and cards', () => {
  it('validates and de-duplicates beneficiaries', async () => {
    const api = make();
    const iban = buildIban('SA', '15000000000000000042');
    await api.beneficiaries.create({ name: '  سارة   العنزي ', iban: iban.replace(/(.{4})/g, '$1 ') });
    const list = await api.beneficiaries.list();
    expect(list.find((b) => b.iban === iban)?.name).toBe('سارة العنزي');
    await expectCode(api.beneficiaries.create({ name: 'Other', iban }), 'DUPLICATE_BENEFICIARY');
    await expectCode(api.beneficiaries.create({ name: 'Bad', iban: 'SA00' }), 'VALIDATION');
  });

  it('pages through the statement newest first without gaps', async () => {
    const api = make();
    const [account] = await api.accounts.list();
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof api.transactions.list>> = await api.transactions.list({
        accountId: account!.id,
        cursor,
        limit: 7,
      });
      seen.push(...page.items.map((t) => t.createdAt));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen.length).toBeGreaterThan(20);
    expect([...seen].sort().reverse()).toEqual(seen);
  });

  it('returns copies, not live server state', async () => {
    const api = make();
    const [card] = await api.cards.list();
    card!.status = 'frozen';
    const [again] = await api.cards.list();
    expect(again!.status).toBe('active');
  });

  it('reveals Luhn-valid demo card numbers that match the last four digits', async () => {
    const api = make();
    for (const card of await api.cards.list()) {
      const secrets = await api.cards.revealSecrets(card.id);
      expect(secrets.pan).toHaveLength(16);
      expect(secrets.pan.endsWith(card.last4)).toBe(true);
      expect(isLuhnValid(secrets.pan)).toBe(true);
    }
  });
});
