import { describe, expect, it } from 'vitest';

import { buildIban, createTestApp, OTHER_IBAN, VALID_IBAN } from './helpers.js';

const PHONE = '+966512345678';

async function withBeneficiary(t: Awaited<ReturnType<typeof createTestApp>>, token: string, iban = VALID_IBAN) {
  const res = await t.call('POST', '/v1/beneficiaries', { token, body: { name: 'نورة القحطاني', iban } });
  expect(res.status).toBe(201);
  return res.json as { id: string; iban: string };
}

function transferBody(accountId: string, beneficiaryId: string, amountMinor: number) {
  return { accountId, beneficiaryId, amountMinor, purpose: 'family' as const };
}

describe('onboarding', () => {
  it('opens one SAR account with a valid account number once the profile is complete', async () => {
    const t = await createTestApp();
    const { tokens } = await t.signIn(PHONE);
    expect((await t.call('GET', '/v1/accounts', { token: tokens.accessToken })).json).toEqual([]);

    const bad = await t.call('PATCH', '/v1/me', { token: tokens.accessToken, body: { fullName: 'سارة', acceptTerms: true } });
    expect(bad.json.error.code).toBe('VALIDATION');
    const noConsent = await t.call('PATCH', '/v1/me', {
      token: tokens.accessToken,
      body: { fullName: 'سارة العتيبي', acceptTerms: false },
    });
    expect(noConsent.json.error.code).toBe('VALIDATION');

    const ok = await t.call('PATCH', '/v1/me', {
      token: tokens.accessToken,
      body: { fullName: '  سارة   محمد العتيبي ', acceptTerms: true },
    });
    expect(ok.json.fullName).toBe('سارة محمد العتيبي');
    await t.call('PATCH', '/v1/me', { token: tokens.accessToken, body: { fullName: 'سارة العتيبي', acceptTerms: true } });

    const accounts = (await t.call('GET', '/v1/accounts', { token: tokens.accessToken })).json;
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ currency: 'SAR', balanceMinor: 0, iban: null, status: 'active' });
    expect(accounts[0].number).toMatch(/^1[0-9]{11}$/);
    const [luhn] = await t.db.query<{ ok: boolean }>(
      'select nabd.luhn_digit(left($1, 11)) = right($1, 1)::int as ok',
      [accounts[0].number],
    );
    expect(luhn?.ok).toBe(true);
  });
});

describe('beneficiaries', () => {
  it('validates, de-duplicates and removes', async () => {
    const t = await createTestApp();
    const { token } = await t.onboard(PHONE);
    const invalid = await t.call('POST', '/v1/beneficiaries', {
      token,
      body: { name: 'x', iban: 'SA0380000000608010167518' },
    });
    expect(invalid.json.error.details.fields).toEqual(['name', 'iban']);

    const created = await t.call('POST', '/v1/beneficiaries', {
      token,
      body: { name: 'فهد الشمري', iban: 'sa03 8000 0000 6080 1016 7519' },
    });
    expect(created.status).toBe(201);
    expect(created.json.iban).toBe(VALID_IBAN);

    const dup = await t.call('POST', '/v1/beneficiaries', { token, body: { name: 'فهد', iban: VALID_IBAN } });
    expect(dup.json.error.code).toBe('DUPLICATE_BENEFICIARY');

    expect((await t.call('DELETE', `/v1/beneficiaries/${created.json.id}`, { token })).status).toBe(204);
    expect((await t.call('GET', '/v1/beneficiaries', { token })).json).toEqual([]);
    // Removed beneficiaries can be added again.
    expect((await t.call('POST', '/v1/beneficiaries', { token, body: { name: 'فهد', iban: VALID_IBAN } })).status).toBe(201);
  });

  it("never shows or deletes another customer's beneficiaries", async () => {
    const t = await createTestApp();
    const a = await t.onboard(PHONE);
    const b = await t.onboard('+966598765432', 'خالد عبدالله الدوسري');
    const beneficiary = await withBeneficiary(t, a.token);
    expect((await t.call('GET', '/v1/beneficiaries', { token: b.token })).json).toEqual([]);
    expect((await t.call('DELETE', `/v1/beneficiaries/${beneficiary.id}`, { token: b.token })).status).toBe(404);
  });
});

describe('transfers', () => {
  it('moves money once per idempotency key and keeps it pending until the payout settles', async () => {
    const t = await createTestApp();
    const { token, account } = await t.onboard(PHONE);
    await t.deposit(PHONE, 100_000, 'BANK-1');
    const beneficiary = await withBeneficiary(t, token);
    const body = { ...transferBody(account.id, beneficiary.id, 25_050), note: '  إيجار   شهر ديسمبر ' };
    const headers = { 'Idempotency-Key': 'key-0000000000000001' };

    const first = await t.call('POST', '/v1/transfers', { token, body, headers });
    expect(first.status).toBe(201);
    expect(first.json).toMatchObject({ status: 'pending', amountMinor: 25_050, feeMinor: 0, note: 'إيجار شهر ديسمبر' });
    expect(first.json.reference).toMatch(/^NB[0-9]{6}[0-9A-F]{8}$/);

    const replay = await t.call('POST', '/v1/transfers', { token, body, headers });
    expect(replay.json.id).toBe(first.json.id);
    const conflict = await t.call('POST', '/v1/transfers', { token, body: { ...body, amountMinor: 1 }, headers });
    expect(conflict.json.error.code).toBe('IDEMPOTENCY_CONFLICT');

    const [acct] = (await t.call('GET', '/v1/accounts', { token })).json;
    expect(acct.balanceMinor).toBe(74_950);
    expect(acct.dailyTransferRemainingMinor).toBe(2_000_000 - 25_050);

    const tx = (await t.call('GET', `/v1/transactions/${first.json.transactionId}`, { token })).json;
    expect(tx).toMatchObject({ direction: 'debit', status: 'pending', category: 'transfer', title: 'نورة القحطاني' });

    await t.db.query(`select * from ops.settle_transfer($1, 'PARTNER-9', 'tester')`, [first.json.id]);
    const settled = (await t.call('GET', `/v1/transfers/${first.json.id}`, { token })).json;
    expect(settled.status).toBe('completed');
    expect((await t.call('GET', `/v1/transactions/${first.json.transactionId}`, { token })).json.status).toBe('completed');
    expect(await t.db.query('select * from ops.verify_ledger()')).toEqual([]);
  });

  it('refunds a failed payout with a reversal entry', async () => {
    const t = await createTestApp();
    const { token, account } = await t.onboard(PHONE);
    await t.deposit(PHONE, 50_000);
    const beneficiary = await withBeneficiary(t, token);
    const sent = await t.call('POST', '/v1/transfers', {
      token,
      body: transferBody(account.id, beneficiary.id, 20_000),
      headers: { 'Idempotency-Key': 'key-0000000000000002' },
    });
    await t.db.query(`select * from ops.fail_transfer($1, 'beneficiary account closed', 'tester')`, [sent.json.id]);

    const [acct] = (await t.call('GET', '/v1/accounts', { token })).json;
    expect(acct.balanceMinor).toBe(50_000);
    expect(acct.dailyTransferRemainingMinor).toBe(2_000_000); // failed transfers do not use the limit

    const statement = (await t.call('GET', `/v1/accounts/${account.id}/transactions`, { token })).json;
    expect(statement.items.map((i: { category: string; status: string }) => `${i.category}:${i.status}`)).toEqual([
      'refund:completed',
      'transfer:reversed',
      'topup:completed',
    ]);
    const again = await t.db
      .query(`select * from ops.fail_transfer($1, 'twice', 'tester')`, [sent.json.id])
      .catch((e: Error) => e.message);
    expect(again).toBe('TRANSFER_NOT_PENDING');
    expect(await t.db.query('select * from ops.verify_ledger()')).toEqual([]);
  });

  it('refuses overdrafts and transfers over the daily limit', async () => {
    const t = await createTestApp();
    const { token, account } = await t.onboard(PHONE);
    const beneficiary = await withBeneficiary(t, token);
    let n = 0;
    const send = (amount: number) =>
      t.call('POST', '/v1/transfers', {
        token,
        body: transferBody(account.id, beneficiary.id, amount),
        headers: { 'Idempotency-Key': `key-limit-${String(++n).padStart(8, '0')}` },
      });

    expect((await send(1)).json.error.code).toBe('INSUFFICIENT_FUNDS');
    await t.deposit(PHONE, 5_000_000);
    expect((await send(1_500_000)).status).toBe(201);
    expect((await send(500_001)).json.error.code).toBe('LIMIT_EXCEEDED');
    expect((await send(500_000)).status).toBe(201);
    expect((await t.call('GET', '/v1/accounts', { token })).json[0].balanceMinor).toBe(3_000_000);
  });

  it("cannot send from another customer's account or to their beneficiary", async () => {
    const t = await createTestApp();
    const a = await t.onboard(PHONE);
    const b = await t.onboard('+966598765432', 'خالد عبدالله الدوسري');
    await t.deposit(PHONE, 100_000);
    const aBeneficiary = await withBeneficiary(t, a.token);
    const bBeneficiary = await withBeneficiary(t, b.token, OTHER_IBAN);

    const fromA = await t.call('POST', '/v1/transfers', {
      token: b.token,
      body: transferBody(a.account.id, bBeneficiary.id, 100),
      headers: { 'Idempotency-Key': 'key-0000000000000003' },
    });
    expect(fromA.json.error.code).toBe('NOT_FOUND');
    const toB = await t.call('POST', '/v1/transfers', {
      token: a.token,
      body: transferBody(a.account.id, bBeneficiary.id, 100),
      headers: { 'Idempotency-Key': 'key-0000000000000004' },
    });
    expect(toB.json.error.code).toBe('NOT_FOUND');
    expect((await t.call('GET', `/v1/accounts/${a.account.id}/transactions`, { token: b.token })).status).toBe(404);
    expect(aBeneficiary.id).toBeTruthy();
  });

  it('requires an idempotency key and whole positive amounts', async () => {
    const t = await createTestApp();
    const { token, account } = await t.onboard(PHONE);
    const beneficiary = await withBeneficiary(t, token);
    const noKey = await t.call('POST', '/v1/transfers', { token, body: transferBody(account.id, beneficiary.id, 100) });
    expect(noKey.json.error.details.fields).toEqual(['Idempotency-Key']);
    for (const amountMinor of [0, -5, 10.5, 2_000_000_000]) {
      const res = await t.call('POST', '/v1/transfers', {
        token,
        body: transferBody(account.id, beneficiary.id, amountMinor),
        headers: { 'Idempotency-Key': 'key-0000000000000005' },
      });
      expect(res.json.error.code).toBe('VALIDATION');
    }
  });
});

describe('statement', () => {
  it('pages newest first with a stable cursor and filters by direction', async () => {
    const t = await createTestApp();
    const { token, account } = await t.onboard(PHONE);
    for (let i = 1; i <= 5; i++) await t.deposit(PHONE, i * 100, `DEP-${i}`);
    const beneficiary = await withBeneficiary(t, token, buildIban('80', '000000000000000123'));
    await t.call('POST', '/v1/transfers', {
      token,
      body: transferBody(account.id, beneficiary.id, 50),
      headers: { 'Idempotency-Key': 'key-0000000000000006' },
    });

    const page1 = (await t.call('GET', `/v1/accounts/${account.id}/transactions?limit=4`, { token })).json;
    expect(page1.items.map((i: { amountMinor: number }) => i.amountMinor)).toEqual([50, 500, 400, 300]);
    const page2 = (
      await t.call('GET', `/v1/accounts/${account.id}/transactions?limit=4&cursor=${page1.nextCursor}`, { token })
    ).json;
    expect(page2.items.map((i: { amountMinor: number }) => i.amountMinor)).toEqual([200, 100]);
    expect(page2.nextCursor).toBeNull();

    const credits = (await t.call('GET', `/v1/accounts/${account.id}/transactions?direction=credit`, { token })).json;
    expect(credits.items).toHaveLength(5);
    expect(credits.items.every((i: { direction: string }) => i.direction === 'credit')).toBe(true);
  });
});

describe('ledger integrity', () => {
  it('rejects edits, deletes and unbalanced journals', async () => {
    const t = await createTestApp();
    await t.onboard(PHONE);
    await t.deposit(PHONE, 1_000, 'X1');
    await expect(t.db.query('update nabd.ledger_entries set amount = 1')).rejects.toThrow('LEDGER_IMMUTABLE');
    await expect(t.db.query('delete from nabd.journals')).rejects.toThrow('LEDGER_IMMUTABLE');
    await expect(
      t.db.query(
        `select nabd.post_journal('adjustment', 'BAD-1', null, 'test', null, null,
           jsonb_build_array(jsonb_build_object('account', nabd.system_account('fee_income'), 'side', 'debit', 'amount', 5)))`,
      ),
    ).rejects.toThrow('UNBALANCED_JOURNAL');
  });

  it('applies a bank deposit reference only once', async () => {
    const t = await createTestApp();
    const { token } = await t.onboard(PHONE);
    await t.deposit(PHONE, 1_000, 'SAME');
    await t.deposit(PHONE, 1_000, 'SAME');
    await expect(t.deposit(PHONE, 2_000, 'SAME')).rejects.toThrow('REFERENCE_ALREADY_USED');
    expect((await t.call('GET', '/v1/accounts', { token })).json[0].balanceMinor).toBe(1_000);
  });
});
