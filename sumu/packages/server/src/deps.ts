import type { Kysely, Transaction } from 'kysely';
import type { DB } from './db/schema.ts';

/** الساعة الوحيدة المعتمدة. لا يُقرأ توقيت الجهاز ولا new Date() داخل الوحدات. */
export interface Clock {
  now(): Date;
}

export interface RandomSource {
  bytes(length: number): Uint8Array;
}

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(password: string, stored: string): Promise<boolean>;
}

export interface Logger {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
}

export interface ServerConfig {
  readonly env: 'production' | 'development' | 'test' | 'preview';
  readonly version: string;
  /** معامل حدود الطلبات. 1 في الإنتاج، وأكبر في التطوير والاختبار. */
  readonly rateLimitFactor: number;
  readonly corsOrigins: readonly string[] | '*';
}

export interface Deps {
  readonly db: Kysely<DB>;
  readonly clock: Clock;
  readonly random: RandomSource;
  readonly hasher: PasswordHasher;
  readonly config: ServerConfig;
  readonly log: Logger;
}

export type Db = Kysely<DB>;
export type Trx = Transaction<DB>;
export type DbOrTrx = Db | Trx;

export const systemClock: Clock = { now: () => new Date() };
export const webRandom: RandomSource = {
  bytes: (length) => globalThis.crypto.getRandomValues(new Uint8Array(length)),
};
export const silentLogger: Logger = { info() {}, warn() {}, error() {} };

/** سجل تشغيل بسطر JSON لكل حدث. لا يُمرَّر له رصيد أو رمز أو كلمة مرور. */
export const jsonLogger: Logger = {
  info: (event, fields) => console.info(JSON.stringify({ level: 'info', event, ...fields })),
  warn: (event, fields) => console.warn(JSON.stringify({ level: 'warn', event, ...fields })),
  error: (event, fields) => console.error(JSON.stringify({ level: 'error', event, ...fields })),
};
