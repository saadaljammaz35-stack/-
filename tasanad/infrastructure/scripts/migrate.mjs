#!/usr/bin/env node
// مشغّل الترحيلات: يطبق ملفات migrations/*.sql بالترتيب داخل معاملة لكل ملف، ويسجل البصمة لمنع تعديل ترحيل مطبّق.
// الاستخدام: node infrastructure/scripts/migrate.mjs [--test]
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(join(root, 'apps/api/package.json'));
const pg = require('pg');
loadEnv(join(root, '.env'));

const test = process.argv.includes('--test');
const url = test ? process.env.TEST_DATABASE_URL_OWNER : process.env.DATABASE_URL_OWNER;
if (!url) {
  console.error('DATABASE_URL_OWNER غير مضبوط. شغّل: pnpm db:setup');
  process.exit(1);
}
const client = new pg.Client({ connectionString: url });
await client.connect();
await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
  version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
const applied = new Map((await client.query('SELECT version, checksum FROM schema_migrations')).rows.map((r) => [r.version, r.checksum]));
const dir = join(root, 'migrations');
const files = readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
let count = 0;
for (const f of files) {
  const sql = readFileSync(join(dir, f), 'utf8');
  const sum = createHash('sha256').update(sql).digest('hex');
  if (applied.has(f)) {
    if (applied.get(f) !== sum) {
      console.error(`✗ الترحيل ${f} تغيّر بعد تطبيقه. لا تعدّل ترحيلًا مطبّقًا؛ أنشئ ترحيلًا جديدًا.`);
      process.exit(1);
    }
    continue;
  }
  try {
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)', [f, sum]);
    await client.query('COMMIT');
    console.log(`✓ ${f}`);
    count++;
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(`✗ ${f}: ${e.message}`);
    process.exit(1);
  }
}
console.log(count ? `طُبّق ${count} ترحيل على ${test ? 'tasanad_test' : 'tasanad'}` : 'قاعدة البيانات محدّثة');
await client.end();

function loadEnv(path) {
  try {
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
    }
  } catch {}
}
