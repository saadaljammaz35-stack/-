/**
 * PostgreSQL محلي للتطوير والاختبار بلا تثبيت مسبق: يستعمل الحزمة المضمّنة embedded-postgres.
 * الإنتاج لا يمر من هنا إطلاقاً، ويأخذ DATABASE_URL من بيئته.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import type { Migration, SqlRunner } from '@sumu/server';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

export const ROOT = join(import.meta.dirname, '..');

export interface LocalPostgres {
  readonly url: (database: string) => string;
  readonly stop: () => Promise<void>;
}

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() =>
        resolve(typeof address === 'object' && address !== null ? address.port : 0),
      );
    });
  });
}

export async function startPostgres(options: {
  readonly dir: string;
  readonly port: number;
  readonly persistent: boolean;
  /** يعطّل ضمانات القرص. للاختبارات فقط، حيث تُرمى القاعدة بعدها. */
  readonly disposable?: boolean;
  readonly initialise: boolean;
}): Promise<LocalPostgres> {
  const logs: string[] = [];
  const server = new EmbeddedPostgres({
    databaseDir: options.dir,
    port: options.port,
    user: 'sumu',
    password: 'sumu',
    persistent: options.persistent,
    createPostgresUser: process.getuid?.() === 0,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: [
      '-c',
      'listen_addresses=127.0.0.1',
      '-c',
      'max_connections=300',
      '-c',
      'timezone=UTC',
      ...(options.disposable
        ? ['-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off']
        : []),
    ],
    onLog: (line) => logs.push(String(line)),
    onError: (line) => logs.push(String(line)),
  });
  try {
    if (options.initialise) await server.initialise();
    await server.start();
  } catch (error) {
    throw new Error(`تعذر تشغيل PostgreSQL المحلي:\n${logs.slice(-15).join('\n')}`, {
      cause: error,
    });
  }
  return {
    url: (database) => `postgres://sumu:sumu@127.0.0.1:${options.port}/${database}`,
    stop: () => server.stop(),
  };
}

export function loadMigrations(): Migration[] {
  const dir = join(ROOT, 'db/migrations');
  return readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .map((name) => ({ name, sql: readFileSync(join(dir, name), 'utf8') }));
}

export function pgRunner(client: pg.Client): SqlRunner {
  return {
    exec: async (text) => {
      await client.query(text);
    },
    query: async (text, params) => (await client.query(text, params)).rows as never,
  };
}

export async function withClient<T>(
  url: string,
  work: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}
