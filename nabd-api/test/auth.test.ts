import { describe, expect, it } from 'vitest';

import { createTestApp } from './helpers.js';

const PHONE = '+966512345678';

describe('phone sign-in', () => {
  it('accepts local spellings, sends one SMS and never returns the code', async () => {
    const t = await createTestApp();
    const res = await t.call('POST', '/v1/auth/otp', { body: { phone: '٠٥١٢٣٤٥٦٧٨' } });
    expect(res.status).toBe(200);
    expect(res.json.phone).toBe(PHONE);
    expect(Object.keys(res.json).sort()).toEqual(['challengeId', 'expiresAt', 'phone', 'resendAfter']);
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]?.to).toBe(PHONE);
  });

  it('rejects numbers that are not Saudi mobiles', async () => {
    const t = await createTestApp();
    for (const phone of ['0112345678', '+971501234567', '05123']) {
      const res = await t.call('POST', '/v1/auth/otp', { body: { phone } });
      expect(res.status).toBe(400);
      expect(res.json.error.code).toBe('VALIDATION');
    }
  });

  it('creates the customer on first sign-in and the same one after', async () => {
    const t = await createTestApp();
    const first = await t.signIn(PHONE);
    expect(first.user.fullName).toBeNull();
    const second = await t.signIn(PHONE);
    expect(second.user.id).toBe(first.user.id);
  });

  it('counts wrong codes down, then locks the challenge', async () => {
    const t = await createTestApp();
    const { json } = await t.call('POST', '/v1/auth/otp', { body: { phone: PHONE } });
    const right = t.lastCodeFor(PHONE);
    const wrong = right === '000000' ? '111111' : '000000';

    const remaining: number[] = [];
    for (let i = 0; i < 4; i++) {
      const res = await t.call('POST', '/v1/auth/otp/verify', { body: { challengeId: json.challengeId, code: wrong } });
      expect(res.json.error.code).toBe('INVALID_OTP');
      remaining.push(res.json.error.details.remaining);
    }
    expect(remaining).toEqual([4, 3, 2, 1]);

    const fifth = await t.call('POST', '/v1/auth/otp/verify', { body: { challengeId: json.challengeId, code: wrong } });
    expect(fifth.json.error.code).toBe('OTP_LOCKED');
    const afterLock = await t.call('POST', '/v1/auth/otp/verify', { body: { challengeId: json.challengeId, code: right } });
    expect(afterLock.json.error.code).toBe('OTP_LOCKED');
  });

  it('uses each code once and expires unused ones', async () => {
    const t = await createTestApp();
    const { json } = await t.call('POST', '/v1/auth/otp', { body: { phone: PHONE } });
    const code = t.lastCodeFor(PHONE);
    expect((await t.call('POST', '/v1/auth/otp/verify', { body: { challengeId: json.challengeId, code } })).status).toBe(200);
    const replay = await t.call('POST', '/v1/auth/otp/verify', { body: { challengeId: json.challengeId, code } });
    expect(replay.json.error.code).toBe('OTP_EXPIRED');

    const next = await t.call('POST', '/v1/auth/otp', { body: { phone: PHONE } });
    await t.db.query(`update nabd.otp_challenges set expires_at = now() - interval '1 second' where id = $1`, [
      next.json.challengeId,
    ]);
    const late = await t.call('POST', '/v1/auth/otp/verify', {
      body: { challengeId: next.json.challengeId, code: t.lastCodeFor(PHONE) },
    });
    expect(late.json.error.code).toBe('OTP_EXPIRED');
  });

  it('limits how often a number can ask for codes', async () => {
    const t = await createTestApp();
    for (let i = 0; i < 5; i++) {
      expect((await t.call('POST', '/v1/auth/otp', { body: { phone: PHONE } })).status).toBe(200);
    }
    const sixth = await t.call('POST', '/v1/auth/otp', { body: { phone: PHONE } });
    expect(sixth.status).toBe(429);
    expect(sixth.json.error.code).toBe('RATE_LIMITED');
  });

  it('keeps nothing when the SMS cannot be delivered', async () => {
    const t = await createTestApp();
    t.setSmsFailing(true);
    const res = await t.call('POST', '/v1/auth/otp', { body: { phone: PHONE } });
    expect(res.status).toBe(503);
    expect(res.json.error.code).toBe('SMS_UNAVAILABLE');
    expect(await t.db.query('select * from nabd.otp_challenges')).toHaveLength(0);
  });

  it('signs test numbers in with their fixed code without sending an SMS, until they expire', async () => {
    const t = await createTestApp();
    const phone = '+966500000001';
    await t.db.query(`select ops.set_test_number($1, '246810', now() + interval '1 day', 'store review')`, [phone]);
    const { json } = await t.call('POST', '/v1/auth/otp', { body: { phone } });
    expect(t.sent).toHaveLength(0);
    const ok = await t.call('POST', '/v1/auth/otp/verify', { body: { challengeId: json.challengeId, code: '246810' } });
    expect(ok.status).toBe(200);

    await t.db.query(`update nabd.test_phone_numbers set valid_until = now() - interval '1 second'`);
    await t.call('POST', '/v1/auth/otp', { body: { phone } });
    expect(t.sent).toHaveLength(1); // a real SMS now
  });
});

describe('sessions', () => {
  it('rejects missing, forged and expired access tokens', async () => {
    const t = await createTestApp();
    const { tokens } = await t.signIn(PHONE);
    expect((await t.call('GET', '/v1/me')).status).toBe(401);
    const [h, p] = tokens.accessToken.split('.');
    expect((await t.call('GET', '/v1/me', { token: `${h}.${p}.forged` })).status).toBe(401);
    expect((await t.call('GET', '/v1/me', { token: tokens.accessToken })).status).toBe(200);
    t.advance(16 * 60 * 1000);
    expect((await t.call('GET', '/v1/me', { token: tokens.accessToken })).status).toBe(401);
  });

  it('rotates refresh tokens and revokes the session when an old one is replayed', async () => {
    const t = await createTestApp();
    const { tokens } = await t.signIn(PHONE);
    const first = await t.call('POST', '/v1/auth/refresh', { body: { refreshToken: tokens.refreshToken } });
    expect(first.status).toBe(200);
    expect(first.json.refreshToken).not.toBe(tokens.refreshToken);

    const replay = await t.call('POST', '/v1/auth/refresh', { body: { refreshToken: tokens.refreshToken } });
    expect(replay.status).toBe(401);
    // The whole session is gone: the rotated token and its access token no longer work either.
    expect((await t.call('POST', '/v1/auth/refresh', { body: { refreshToken: first.json.refreshToken } })).status).toBe(401);
    expect((await t.call('GET', '/v1/me', { token: first.json.accessToken })).status).toBe(401);
  });

  it('signs out at once on logout and on suspension', async () => {
    const t = await createTestApp();
    const a = await t.signIn(PHONE);
    expect((await t.call('POST', '/v1/auth/logout', { token: a.tokens.accessToken })).status).toBe(204);
    expect((await t.call('GET', '/v1/me', { token: a.tokens.accessToken })).status).toBe(401);

    const b = await t.signIn(PHONE);
    await t.db.query(`select ops.suspend_user($1, 'fraud review', 'tester')`, [PHONE]);
    expect((await t.call('GET', '/v1/me', { token: b.tokens.accessToken })).status).toBe(401);
    const again = await t.call('POST', '/v1/auth/otp', { body: { phone: PHONE } });
    const blocked = await t.call('POST', '/v1/auth/otp/verify', {
      body: { challengeId: again.json.challengeId, code: t.lastCodeFor(PHONE) },
    });
    expect(blocked.json.error.code).toBe('ACCOUNT_SUSPENDED');
  });
});
