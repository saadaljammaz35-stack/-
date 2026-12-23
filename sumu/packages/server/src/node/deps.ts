import { scrypt } from 'node:crypto';
import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import type { DB } from '../db/schema.ts';
import {
  type Deps,
  jsonLogger,
  type Logger,
  type ServerConfig,
  systemClock,
  webRandom,
} from '../deps.ts';
import { SCRYPT_DEFAULT, type ScryptDerive, scryptHasher } from '../util/crypto.ts';

const INT8 = 20;

/** المبالغ int8 تُقرأ bigint ولا تمر بعدد عائم أبداً. */
const getTypeParser = ((oid: number, format: 'text' | 'binary') =>
  oid === INT8 && format !== 'binary'
    ? (value: string) => BigInt(value)
    : pg.types.getTypeParser(oid, format)) as typeof pg.types.getTypeParser;

export function createPool(connectionString: string, max: number): pg.Pool {
  return new pg.Pool({ connectionString, max, types: { getTypeParser } });
}

/** scrypt الأصلي في Node يعمل خارج خيط الطلبات، فلا يوقف الخادم أثناء تسجيل الدخول. */
const nativeScrypt: ScryptDerive = (password, salt, { N, r, p }) =>
  new Promise((resolve, reject) => {
    scrypt(password, salt, 32, { N, r, p, maxmem: 256 * N * r }, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });

export function createDeps(pool: pg.Pool, config: ServerConfig, log: Logger = jsonLogger): Deps {
  return {
    db: new Kysely<DB>({ dialect: new PostgresDialect({ pool }) }),
    clock: systemClock,
    random: webRandom,
    hasher: scryptHasher(webRandom, SCRYPT_DEFAULT, nativeScrypt),
    config,
    log,
  };
}
