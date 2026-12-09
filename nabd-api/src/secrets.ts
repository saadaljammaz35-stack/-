import { randomToken } from './lib/crypto.js';
import type { Db } from './lib/db.js';

export interface Secrets {
  /** HS256 key for access tokens. */
  accessTokenKey: string;
  /** HMAC key for OTP hashes: a stolen table of hashes cannot be brute-forced offline. */
  otpPepper: string;
}

const NAMES = { accessTokenKey: 'access_token_key', otpPepper: 'otp_pepper' } as const;

/**
 * Generated inside the API on first start and kept in the database, so no person ever sees them.
 * Concurrent first starts agree: the first insert wins and everyone reads it back.
 * To rotate one, delete its row (every customer is signed out when the token key changes).
 */
export async function loadSecrets(db: Db): Promise<Secrets> {
  const names = Object.values(NAMES);
  const values = names.map(() => randomToken(48));
  await db.query(
    `insert into nabd.internal_secrets (name, value)
     select * from unnest($1::text[], $2::text[])
     on conflict (name) do nothing`,
    [names, values],
  );
  const rows = await db.query<{ name: string; value: string }>(
    'select name, value from nabd.internal_secrets where name = any($1::text[])',
    [names],
  );
  const byName = new Map(rows.map((r) => [r.name, r.value]));
  const accessTokenKey = byName.get(NAMES.accessTokenKey);
  const otpPepper = byName.get(NAMES.otpPepper);
  if (!accessTokenKey || !otpPepper) throw new Error('secrets missing');
  return { accessTokenKey, otpPepper };
}
