/** قاعدة التطوير المحلية: مجلد .data (خارج المستودع) ومنفذ ثابت. */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect as connectSocket } from 'node:net';
import { join } from 'node:path';
import {
  createAdmin,
  createCharacter,
  type Deps,
  ensureReferenceData,
  migrate,
  register,
  silentLogger,
} from '@sumu/server';
import { createDeps, createPool } from '@sumu/server/node';
import {
  loadMigrations,
  type LocalPostgres,
  pgRunner,
  ROOT,
  startPostgres,
  withClient,
} from './postgres.ts';

const DATA = join(ROOT, '.data');
const PORT = 54_329;
const DATABASE = 'sumu_dev';
const ACCOUNTS_FILE = join(DATA, 'dev-accounts.json');

export interface DevAccount {
  readonly role: string;
  readonly username: string;
  readonly password: string;
}

function isListening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connectSocket({ port, host: '127.0.0.1' }, () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('error', () => resolve(false));
  });
}

/** يستعمل القاعدة الشغالة إن وُجدت، وإلا يشغّلها. */
export async function openLocalDatabase(): Promise<{ url: string; stop: () => Promise<void> }> {
  const urlOf = (database: string) => `postgres://sumu:sumu@127.0.0.1:${PORT}/${database}`;
  let server: LocalPostgres | null = null;
  if (!(await isListening(PORT))) {
    mkdirSync(DATA, { recursive: true });
    const dir = join(DATA, 'postgres');
    server = await startPostgres({
      dir,
      port: PORT,
      persistent: true,
      initialise: !existsSync(join(dir, 'PG_VERSION')),
    });
  }
  await withClient(urlOf('postgres'), async (client) => {
    const { rowCount } = await client.query('select 1 from pg_database where datname = $1', [
      DATABASE,
    ]);
    if (rowCount === 0) await client.query(`create database ${DATABASE}`);
  });
  return { url: urlOf(DATABASE), stop: async () => server?.stop() };
}

export async function dropLocalDatabase(): Promise<void> {
  const { stop } = await openLocalDatabase();
  await withClient(`postgres://sumu:sumu@127.0.0.1:${PORT}/postgres`, (client) =>
    client.query(`drop database if exists ${DATABASE} with (force)`),
  );
  rmSync(ACCOUNTS_FILE, { force: true });
  await stop();
}

export async function migrateDatabase(url: string): Promise<readonly string[]> {
  return withClient(url, (client) => migrate(pgRunner(client), loadMigrations(), new Date()));
}

export async function withDeps<T>(
  url: string,
  env: 'development' | 'production',
  work: (deps: Deps) => Promise<T>,
): Promise<T> {
  const deps = createDeps(
    createPool(url, 4),
    { env, version: 'cli', rateLimitFactor: 1_000, corsOrigins: '*' },
    silentLogger,
  );
  try {
    return await work(deps);
  } finally {
    await deps.db.destroy();
  }
}

/**
 * حسابات التطوير: لاعبان ومشرف، بكلمات مرور عشوائية تُولَّد على جهازك وتُحفظ في .data فقط.
 * مصدرها `dev`، فيرفضها الخادم في الإنتاج حتى لو نُقلت القاعدة.
 */
export async function seedDevAccounts(url: string): Promise<readonly DevAccount[]> {
  if (existsSync(ACCOUNTS_FILE))
    return JSON.parse(readFileSync(ACCOUNTS_FILE, 'utf8')) as DevAccount[];
  const password = () => randomBytes(9).toString('base64url');
  const accounts = await withDeps(url, 'development', async (deps) => {
    await ensureReferenceData(deps);
    const created: DevAccount[] = [];
    for (const [username, displayName, avatar] of [
      ['tester_one', 'لاعب التجربة الأول', 'falcon'],
      ['tester_two', 'لاعب التجربة الثاني', 'palm'],
    ] as const) {
      const account = { role: 'لاعب', username, password: password() };
      const { me } = await register(
        deps,
        'local-seed',
        { ...account, device: { name: 'تهيئة التطوير', platform: 'unknown' } },
        'dev',
      );
      await createCharacter(
        deps,
        { userId: me.user.id, worldId: me.world.id, sessionId: '' },
        crypto.randomUUID(),
        { displayName, avatar, cityId: 'riyadh', difficulty: 'medium' },
      );
      created.push(account);
    }
    const admin = { role: 'مشرف (لوحة الإدارة)', username: 'dev_admin', password: password() };
    await createAdmin(deps, { ...admin, name: 'مشرف التطوير', roles: ['owner'], origin: 'dev' });
    return [...created, admin];
  });
  writeFileSync(ACCOUNTS_FILE, `${JSON.stringify(accounts, null, 2)}\n`, { mode: 0o600 });
  return accounts;
}

export { ACCOUNTS_FILE };
