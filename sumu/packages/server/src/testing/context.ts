import { Kysely, PostgresDialect } from 'kysely';
import type { DB } from '../db/schema.ts';
import { type Clock, type ServerConfig, webRandom } from '../deps.ts';
import { createPool } from '../node/deps.ts';
import { scryptHasher } from '../util/crypto.ts';

export function connect(connectionString: string, max = 12): Kysely<DB> {
  return new Kysely<DB>({
    dialect: new PostgresDialect({ pool: createPool(connectionString, max) }),
  });
}

export const testConfig: ServerConfig = {
  env: 'test',
  version: 'test',
  rateLimitFactor: 1_000,
  corsOrigins: '*',
};

/** معاملات خفيفة ليسرع الاختبار. الصيغة والمسار هما نفسهما في الإنتاج. */
export const testHasher = scryptHasher(webRandom, { N: 16, r: 1, p: 1 });

/** ساعة اختبار قابلة للضبط، منفصلة تماماً عن ساعة الإنتاج. */
export class TestClock implements Clock {
  #now: number;

  constructor(start: Date) {
    this.#now = start.getTime();
  }

  now(): Date {
    return new Date(this.#now);
  }

  advance({
    hours = 0,
    minutes = 0,
    seconds = 0,
  }: {
    hours?: number;
    minutes?: number;
    seconds?: number;
  }): void {
    this.#now += ((hours * 60 + minutes) * 60 + seconds) * 1000;
  }

  set(at: string): void {
    this.#now = new Date(at).getTime();
  }
}
