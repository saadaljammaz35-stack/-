/**
 * تجربة النشر قبل النشر: ينفّذ خطوات docs/PUBLISHING.md نفسها بوضع production على قاعدة مؤقتة فاضية،
 * ويتأكد أن الخادم والعامل يشتغلون ويوقفون بنظافة. ما يلمس قاعدة التطوير ولا أي قاعدة خارجية.
 */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freePort, ROOT, startPostgres, withClient } from './postgres.ts';

const WEB = join(ROOT, 'apps/mobile/dist');
const PANEL = join(ROOT, 'apps/admin/dist');
if (!existsSync(join(WEB, 'index.html')) || !existsSync(join(PANEL, 'index.html'))) {
  throw new Error('ابنِ الواجهات أولاً: pnpm build:web');
}

const dir = mkdtempSync(join(tmpdir(), 'sumu-release-pg-'));
chmodSync(dir, 0o755);
const postgres = await startPostgres({
  dir: join(dir, 'data'),
  port: await freePort(),
  persistent: false,
  disposable: true,
  initialise: true,
});
const children: ChildProcess[] = [];
const failures: string[] = [];
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${name}${ok || detail === '' ? '' : `: ${detail}`}`);
  if (!ok) failures.push(name);
};

try {
  await withClient(postgres.url('postgres'), (client) => client.query('create database sumu'));
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    SUMU_ENV: 'production',
    DATABASE_URL: postgres.url('sumu'),
    HOST: '127.0.0.1',
    PORT: String(port),
    CORS_ORIGINS: url,
    SUPPORT_EMAIL: 'support@example.com',
    WEB_APP_DIR: WEB,
    ADMIN_PANEL_DIR: PANEL,
  };
  const command = (args: readonly string[], input = '') =>
    spawnSync(process.execPath, ['scripts/db.ts', ...args], {
      cwd: ROOT,
      env,
      input,
      encoding: 'utf8',
      timeout: 60_000,
    });

  const migrated = command(['migrate']);
  check('ترحيل قاعدة فاضية', migrated.status === 0, migrated.stderr);
  check('الترحيل مرة ثانية ما يغيّر شي', command(['migrate']).stdout.includes('آخر إصدار'));
  check('reset مرفوض على قاعدة النشر', command(['reset']).status !== 0);
  const password = randomBytes(12).toString('base64url');
  const admin = command(
    ['admin', '--username', 'release_owner', '--name', 'فحص النشر', '--role', 'owner'],
    `${password}\n`,
  );
  check('إنشاء حساب الإدارة الأول', admin.status === 0, admin.stderr);

  const log: string[] = [];
  for (const app of ['api', 'worker']) {
    const child = spawn(process.execPath, [`apps/${app}/src/main.ts`], {
      cwd: ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', (chunk: Buffer) => log.push(chunk.toString()));
    children.push(child);
  }
  const ok = async (path: string) => (await fetch(`${url}${path}`).catch(() => null))?.ok === true;
  for (let attempt = 0; attempt < 100 && !(await ok('/v1/health')); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  for (const path of ['/v1/health', '/', '/panel/', '/privacy', '/terms', '/delete-account']) {
    check(path, await ok(path), log.slice(-5).join(''));
  }
  check('بريد الدعم ظاهر', (await (await fetch(`${url}/support`)).text()).includes('@example.com'));

  const send = async (path: string, body: object, token?: string) => {
    const response = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: (await response.json()) as Record<string, unknown> };
  };
  const account = await send('/v1/auth/register', {
    username: 'release_player',
    password,
    device: { name: 'فحص', platform: 'ios' },
  });
  check('تسجيل لاعب', account.status === 200, JSON.stringify(account.data));
  const login = await send('/admin/v1/login', { username: 'release_owner', password });
  check('دخول لوحة الإدارة', login.status === 200, JSON.stringify(login.data));
  check(
    'لا رموز استعادة ولا كلمات مرور في السجل',
    !log.join('').includes(password) && !log.join('').includes(String(account.data['token'])),
  );
  const reconciled = command(['check']);
  check('الدفتر مطابق', reconciled.status === 0, reconciled.stdout);

  const codes = await Promise.all(
    children.map(
      (child) =>
        new Promise<number | null>((resolve) => {
          if (child.exitCode !== null) return resolve(child.exitCode);
          child.on('exit', resolve);
          child.kill('SIGTERM');
        }),
    ),
  );
  check(
    'إيقاف نظيف',
    codes.every((code) => code === 0),
    codes.join('، '),
  );
  check('السجل بلا أخطاء', !log.join('').includes('"level":"error"'), log.join('').slice(-800));
} finally {
  for (const child of children) if (child.exitCode === null) child.kill('SIGKILL');
  await postgres.stop();
  rmSync(dir, { recursive: true, force: true });
}
if (failures.length > 0) process.exitCode = 1;
else console.log('\nخطوات النشر سليمة.');
