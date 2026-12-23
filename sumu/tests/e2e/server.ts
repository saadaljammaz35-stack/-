/** بيئة كاملة لكل تشغيل: قاعدة مؤقتة، ثم الخادم والعامل الحقيقيان على منفذ حر. */
import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AdminRoleDto } from '@sumu/contracts';
import { createAdmin, ensureReferenceData, migrate, silentLogger } from '@sumu/server';
import { createDeps, createPool } from '@sumu/server/node';
import {
  freePort,
  loadMigrations,
  pgRunner,
  ROOT,
  startPostgres,
  withClient,
} from '../../scripts/postgres.ts';

export default async function setup(): Promise<() => Promise<void>> {
  const [web, panel] = ['mobile', 'admin'].map((name) => join(ROOT, 'apps', name, 'dist'));
  for (const dir of [web, panel]) {
    if (!existsSync(join(dir!, 'index.html'))) throw new Error('ابنِ الواجهات أولاً: pnpm build:web');
  }

  const dir = mkdtempSync(join(tmpdir(), 'sumu-e2e-pg-'));
  chmodSync(dir, 0o755);
  const postgres = await startPostgres({
    dir: join(dir, 'data'),
    port: await freePort(),
    persistent: false,
    disposable: true,
    initialise: true,
  });
  await withClient(postgres.url('postgres'), (client) => client.query('create database sumu_e2e'));
  const databaseUrl = postgres.url('sumu_e2e');
  await withClient(databaseUrl, (client) =>
    migrate(pgRunner(client), loadMigrations(), new Date()),
  );

  const pool = createPool(databaseUrl, 2);
  const deps = {
    ...createDeps(pool, {
      env: 'test',
      version: 'e2e',
      rateLimitFactor: 1_000,
      corsOrigins: '*',
    }),
    log: silentLogger,
  };
  await ensureReferenceData(deps);
  const password = randomBytes(12).toString('base64url');
  for (const role of ['owner', 'support', 'auditor'] satisfies AdminRoleDto[]) {
    await createAdmin(deps, {
      username: `e2e_${role}`,
      password,
      name: `اختبار ${role}`,
      roles: [role],
      origin: 'dev',
    });
  }
  await deps.db.destroy();

  const port = await freePort();
  const env = {
    ...process.env,
    SUMU_ENV: 'test',
    DATABASE_URL: databaseUrl,
    PORT: String(port),
    HOST: '127.0.0.1',
    RATE_LIMIT_FACTOR: '1000',
    WORKER_INTERVAL_MS: '1000',
    WEB_APP_DIR: web,
    ADMIN_PANEL_DIR: panel,
  };
  const log: string[] = [];
  const children = ['api', 'worker'].map((app): ChildProcess => {
    const child = spawn(process.execPath, ['src/main.ts'], {
      cwd: join(ROOT, 'apps', app),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const stream of [child.stdout, child.stderr])
      stream?.on('data', (chunk: Buffer) => log.push(chunk.toString()));
    return child;
  });

  const url = `http://127.0.0.1:${port}`;
  const ready = async () => (await fetch(`${url}/v1/health`).catch(() => null))?.ok === true;
  for (let attempt = 0; !(await ready()); attempt += 1) {
    if (attempt === 80) throw new Error(`الخادم ما اشتغل:\n${log.slice(-20).join('')}`);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  process.env['E2E_URL'] = url;
  process.env['E2E_ADMIN_PASSWORD'] = password;
  process.env['E2E_DATABASE_URL'] = databaseUrl;

  return async () => {
    await Promise.all(
      children.map(
        (child) =>
          new Promise<void>((resolve) => {
            if (child.exitCode !== null) return resolve();
            child.on('exit', () => resolve());
            child.kill('SIGTERM');
          }),
      ),
    );
    await postgres.stop();
    rmSync(dir, { recursive: true, force: true });
    const errors = log
      .join('')
      .split('\n')
      .filter((line) => line.includes('"level":"error"'));
    if (errors.length > 0) throw new Error(`الخادم سجّل أخطاء:\n${errors.slice(0, 10).join('\n')}`);
  };
}
