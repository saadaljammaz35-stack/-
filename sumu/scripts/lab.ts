/** معمل مؤقت: خادم اللعبة الحقيقي على قاعدة تُرمى بعد التشغيل، بساعة نتحكم فيها. للقياس فقط. */
import { createHash } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ApiClient, createClient } from '@sumu/contracts';
import {
  createApp,
  type Deps,
  migrate,
  type PasswordHasher,
  prepare,
  type RandomSource,
  silentLogger,
} from '@sumu/server';
import { createDeps, createPool } from '@sumu/server/node';
import { freePort, loadMigrations, pgRunner, startPostgres, withClient } from './postgres.ts';

export interface Lab {
  readonly deps: Deps;
  readonly url: string;
  /** أي خطأ كتبه الخادم أثناء التشغيل. القياس اللي فيه أخطاء ما يُعتمد. */
  readonly errors: string[];
  readonly client: (token: string | null) => ApiClient;
  readonly join: (username: string, displayName: string) => Promise<LabPlayer>;
  readonly stop: () => Promise<void>;
}

export interface LabPlayer {
  readonly api: ApiClient;
  readonly id: string;
  readonly publicNo: string;
}

/** تجزئة سريعة للقياس فقط: زمن كلمات المرور مقصود، ويخفي زمن بقية الطلب. */
const quick: PasswordHasher = {
  hash: (password) => Promise.resolve(`plain:${password}`),
  verify: (password, stored) => Promise.resolve(stored === `plain:${password}`),
};

/** عشوائية ببذرة ثابتة، عشان تتكرر نفس النتيجة بنفس الأرقام. */
export function seeded(seed: string): RandomSource {
  let counter = 0;
  let pool = Buffer.alloc(0);
  return {
    bytes(length) {
      while (pool.length < length) {
        counter += 1;
        pool = Buffer.concat([pool, createHash('sha256').update(`${seed}:${counter}`).digest()]);
      }
      const taken = new Uint8Array(pool.subarray(0, length));
      pool = pool.subarray(length);
      return taken;
    },
  };
}

export const key = () => ({ idempotencyKey: crypto.randomUUID() });

export async function openLab(options: {
  readonly now: () => Date;
  readonly random?: RandomSource;
}): Promise<Lab> {
  const dir = mkdtempSync(join(tmpdir(), 'sumu-lab-'));
  // خادم القاعدة يشتغل بمستخدم ثاني، ولازم يقدر يدخل المجلد.
  chmodSync(dir, 0o755);
  const postgres = await startPostgres({
    dir: join(dir, 'data'),
    port: await freePort(),
    persistent: false,
    disposable: true,
    initialise: true,
  });
  await withClient(postgres.url('postgres'), (client) => client.query('create database lab'));
  const url = postgres.url('lab');
  await withClient(url, (client) => migrate(pgRunner(client), loadMigrations(), new Date()));
  const pool = createPool(url, 16);
  pool.on('error', () => undefined);
  const errors: string[] = [];
  const base = createDeps(pool, {
    env: 'test',
    version: 'lab',
    rateLimitFactor: 100_000,
    corsOrigins: '*',
  });
  const deps: Deps = {
    ...base,
    hasher: quick,
    clock: { now: options.now },
    random: options.random ?? base.random,
    log: {
      ...silentLogger,
      error: (event, fields) => void errors.push(`${event} ${JSON.stringify(fields)}`),
    },
  };
  await prepare(deps);
  const app = createApp(deps);
  const client = (token: string | null): ApiClient =>
    createClient({
      baseUrl: () => 'http://lab',
      token: () => token,
      fetch: (request) => Promise.resolve(app.fetch(request)),
    });
  return {
    deps,
    url,
    errors,
    client,
    async join(username, displayName) {
      const session = await client(null)('register', {
        body: {
          username,
          password: 'roof-olive-41',
          device: { name: 'المعمل', platform: 'web' },
        },
      });
      const api = client(session.token);
      const { character } = await api(
        'createCharacter',
        { body: { displayName, avatar: 'falcon', difficulty: 'medium', cityId: 'riyadh' } },
        key(),
      );
      if (character === null) throw new Error('character was not created');
      return { api, id: character.id, publicNo: character.publicNo };
    },
    async stop() {
      await deps.db.destroy();
      await postgres.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
