/**
 * أوامر القاعدة: migrate | seed | reset | check | admin
 * بلا DATABASE_URL تعمل على قاعدة التطوير المحلية. reset وseed محليان فقط ولا يعملان على قاعدة خارجية.
 */
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { createAdmin, ensureReferenceData, reconcile } from '@sumu/server';
import { ADMIN_ROLES } from '@sumu/contracts';
import {
  dropLocalDatabase,
  migrateDatabase,
  openLocalDatabase,
  seedDevAccounts,
  withDeps,
} from './local-db.ts';

const [command = 'help'] = process.argv.slice(2);
const external = process.env['DATABASE_URL'];
const env = external === undefined ? 'development' : 'production';

function localOnly(): void {
  if (external !== undefined || process.env['SUMU_ENV'] === 'production') {
    throw new Error(`«${command}» يعمل على قاعدة التطوير المحلية فقط. أزل DATABASE_URL وSUMU_ENV.`);
  }
}

async function run(work: (url: string) => Promise<void>): Promise<void> {
  if (external !== undefined) return work(external);
  const { url, stop } = await openLocalDatabase();
  try {
    await work(url);
  } finally {
    await stop();
  }
}

async function applyMigrations(url: string): Promise<void> {
  const applied = await migrateDatabase(url);
  await withDeps(url, env, ensureReferenceData);
  console.log(applied.length === 0 ? 'القاعدة على آخر إصدار.' : `رُحّلت: ${applied.join('، ')}`);
}

switch (command) {
  case 'migrate':
    await run(applyMigrations);
    break;
  case 'seed':
    localOnly();
    await run(async (url) => {
      await applyMigrations(url);
      console.table(await seedDevAccounts(url));
    });
    break;
  case 'reset':
    localOnly();
    await dropLocalDatabase();
    await run(async (url) => {
      await applyMigrations(url);
      console.table(await seedDevAccounts(url));
    });
    break;
  case 'check':
    await run(async (url) => {
      const result = await withDeps(url, env, (deps) => reconcile(deps.db, deps));
      console.log(JSON.stringify(result, null, 2));
      if (result.drifted.length > 0 || result.unbalanced.length > 0) process.exitCode = 1;
    });
    break;
  case 'admin': {
    // كلمة المرور تُكتب في الطرفية ولا تمر بسطر الأوامر ولا بملف.
    const { values } = parseArgs({
      args: process.argv.slice(3),
      options: {
        username: { type: 'string' },
        name: { type: 'string' },
        role: { type: 'string', multiple: true },
      },
    });
    const roles = (values.role ?? []).map((role) => {
      const known = ADMIN_ROLES.find((item) => item === role);
      if (known === undefined)
        throw new Error(`دور غير معروف: ${role}. المتاح: ${ADMIN_ROLES.join('، ')}`);
      return known;
    });
    const { username, name } = values;
    if (!username || !name || roles.length === 0)
      throw new Error('الاستعمال: pnpm db:admin --username x --name "الاسم" --role auditor');
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    const password = await prompt.question('كلمة المرور (12 حرفاً أو أكثر): ');
    prompt.close();
    if (password.length < 12) throw new Error('كلمة المرور قصيرة');
    await run(async (url) => {
      await withDeps(url, env, (deps) =>
        createAdmin(deps, { username, name, password, roles, origin: 'admin' }),
      );
      console.log('أُنشئ حساب الإدارة.');
    });
    break;
  }
  default:
    console.log('الأوامر: migrate | seed | reset | check | admin');
}
