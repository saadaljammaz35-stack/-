import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { PGlite } from '@electric-sql/pglite';

import { createApp } from '../src/app.js';
import type { SmsSender } from '../src/auth/sms.js';
import { defaultConfig } from '../src/config.js';
import type { Db, Queryable, Row } from '../src/lib/db.js';
import { loadSecrets, type Secrets } from '../src/secrets.js';

const MIGRATIONS = join(import.meta.dirname, '..', 'db', 'migrations');

/** A real Postgres (PGlite, in-process) with every migration applied. */
export async function createTestDb(): Promise<{ db: Db; pg: PGlite }> {
  const pg = new PGlite();
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    await pg.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));
  }
  const wrap = (q: { query: PGlite['query'] }): Queryable => ({
    query: async <T extends Row>(text: string, params?: unknown[]) => (await q.query<T>(text, params)).rows,
  });
  const db: Db = {
    ...wrap(pg),
    tx: (fn) => pg.transaction((tx) => fn(wrap(tx))),
  };
  return { db, pg };
}

export interface SentSms {
  to: string;
  body: string;
}

export async function createTestApp() {
  const { db, pg } = await createTestDb();
  const sent: SentSms[] = [];
  let smsFails = false;
  const sms: SmsSender = {
    provider: 'test',
    async send(to, body) {
      if (smsFails) throw new Error('provider down');
      sent.push({ to, body });
    },
  };
  let now = Date.now();
  let secrets: Promise<Secrets> | null = null;
  const app = createApp({
    db,
    config: { ...defaultConfig, otp: { ...defaultConfig.otp, resendAfterSeconds: 0 } },
    sms,
    clock: () => now,
    secrets: () => (secrets ??= loadSecrets(db)),
  });

  async function call(
    method: string,
    path: string,
    { body, token, headers = {} }: { body?: unknown; token?: string; headers?: Record<string, string> } = {},
  ) {
    const response = await app.request(path, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        'X-Forwarded-For': '203.0.113.7',
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const json: any = text ? JSON.parse(text) : null;
    return { status: response.status, json, headers: response.headers };
  }

  function lastCodeFor(phone: string): string {
    const message = [...sent].reverse().find((m) => m.to === phone);
    const code = message?.body.match(/[0-9]{6}/)?.[0];
    if (!code) throw new Error(`no SMS for ${phone}`);
    return code;
  }

  async function signIn(phone = '+966512345678') {
    const challenge = await call('POST', '/v1/auth/otp', { body: { phone } });
    if (challenge.status !== 200) throw new Error(`otp ${challenge.status} ${JSON.stringify(challenge.json)}`);
    const verified = await call('POST', '/v1/auth/otp/verify', {
      body: { challengeId: challenge.json.challengeId, code: lastCodeFor(phone) },
    });
    if (verified.status !== 200) throw new Error(`verify ${verified.status} ${JSON.stringify(verified.json)}`);
    return verified.json as {
      tokens: { accessToken: string; refreshToken: string; expiresAt: number };
      user: { id: string; fullName: string | null };
    };
  }

  /** Signs in, completes the profile, and returns the token and the opened account. */
  async function onboard(phone = '+966512345678', fullName = 'سارة محمد العتيبي') {
    const { tokens, user } = await signIn(phone);
    const profile = await call('PATCH', '/v1/me', {
      token: tokens.accessToken,
      body: { fullName, acceptTerms: true },
    });
    if (profile.status !== 200) throw new Error(`profile ${profile.status}`);
    const accounts = await call('GET', '/v1/accounts', { token: tokens.accessToken });
    return { token: tokens.accessToken, tokens, user, account: accounts.json[0] };
  }

  async function deposit(phone: string, amount: number, reference = `REF${Math.random().toString(36).slice(2)}`) {
    return db.query('select * from ops.deposit($1, $2, $3, $4)', [phone, amount, reference, 'tester']);
  }

  return {
    app,
    db,
    pg,
    sent,
    call,
    signIn,
    onboard,
    deposit,
    lastCodeFor,
    setSmsFailing: (value: boolean) => {
      smsFails = value;
    },
    advance: (ms: number) => {
      now += ms;
    },
  };
}

/** A valid Saudi IBAN for an 18-digit account at the given 2-digit bank code. */
export function buildIban(bank: string, account: string): string {
  const bban = `${bank}${account}`;
  let remainder = 0;
  for (const digit of `${bban}281000`) remainder = (remainder * 10 + Number(digit)) % 97; // S=28, A=10, 00
  return `SA${String(98 - remainder).padStart(2, '0')}${bban}`;
}

export const VALID_IBAN = 'SA0380000000608010167519';
export const OTHER_IBAN = buildIban('20', '000001234567891234');
