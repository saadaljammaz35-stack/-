/**
 * pnpm server: كل ما يحتاجه المجرب بأمر واحد.
 * قاعدة محلية + ترحيلات + حسابات تطوير + الخادم + العامل، ثم يطبع العناوين.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join, relative } from 'node:path';
import { ACCOUNTS_FILE, migrateDatabase, openLocalDatabase, seedDevAccounts } from './local-db.ts';
import { ROOT } from './postgres.ts';

const port = Number(process.env['PORT'] ?? 4800);
const database = await openLocalDatabase();
await migrateDatabase(database.url);
const accounts = await seedDevAccounts(database.url);

const optional = (dir: string) =>
  existsSync(join(ROOT, dir, 'index.html')) ? join(ROOT, dir) : '';
const extension = join(ROOT, 'private/extension.ts');
const env = {
  ...process.env,
  ...(existsSync(extension) ? { SERVER_EXTENSION: extension } : {}),
  SUMU_ENV: 'development',
  DATABASE_URL: database.url,
  PORT: String(port),
  WEB_APP_DIR: optional('apps/mobile/dist'),
  ADMIN_PANEL_DIR: optional('apps/admin/dist'),
};

const children: ChildProcess[] = [];
let stopping = false;
async function stop(code: number): Promise<void> {
  if (stopping) return;
  stopping = true;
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
  await database.stop();
  process.exit(code);
}
for (const app of ['api', 'worker']) {
  const child = spawn(process.execPath, ['src/main.ts'], {
    cwd: join(ROOT, 'apps', app),
    env,
    stdio: 'inherit',
  });
  child.on('exit', (code) => {
    if (!stopping) console.error(`توقف ${app} برمز ${code}`);
    void stop(code ?? 1);
  });
  children.push(child);
}
process.on('SIGINT', () => void stop(0));
process.on('SIGTERM', () => void stop(0));

for (let attempt = 0; attempt < 60 && !stopping; attempt += 1) {
  const ready = await fetch(`http://127.0.0.1:${port}/v1/health`).then(
    (response) => response.ok,
    () => false,
  );
  if (ready) break;
  await new Promise((resolve) => setTimeout(resolve, 250));
}
const lan = Object.values(networkInterfaces())
  .flat()
  .find((address) => address?.family === 'IPv4' && !address.internal)?.address;
const base = `http://${lan ?? 'localhost'}:${port}`;
console.log(`
سُمُوّ شغال محلياً
  عنوان الخادم للجوال:     ${base}
  نسخة المتصفح:            ${env.WEB_APP_DIR ? base : 'غير مبنية. ابنها بالأمر: pnpm phone:build-web'}
  لوحة الإدارة:            ${env.ADMIN_PANEL_DIR ? `${base}/panel/` : 'غير مبنية. ابنها بالأمر: pnpm admin:build'}
  حسابات التطوير محفوظة في ${relative(process.cwd(), ACCOUNTS_FILE)}
`);
console.table(accounts);
