// Applies db/migrations/*.sql in order, once each, over Neon's HTTPS endpoint (works where port 5432 is blocked).
// Usage: MIGRATE_DATABASE_URL=<owner connection string> npm run migrate
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { neon } from '@neondatabase/serverless';

const url = process.env.MIGRATE_DATABASE_URL;
if (!url) {
  console.error('MIGRATE_DATABASE_URL is not set (use the database owner role).');
  process.exit(1);
}

/** Splits a SQL file into statements, keeping dollar-quoted bodies, quotes and comments intact. */
export function splitStatements(source) {
  const statements = [];
  let current = '';
  let i = 0;
  while (i < source.length) {
    const rest = source.slice(i);
    const dollar = rest.match(/^\$[A-Za-z_]*\$/);
    if (dollar) {
      const tag = dollar[0];
      const end = source.indexOf(tag, i + tag.length);
      if (end === -1) throw new Error('unterminated dollar quote');
      current += source.slice(i, end + tag.length);
      i = end + tag.length;
    } else if (rest.startsWith('--')) {
      const end = source.indexOf('\n', i);
      i = end === -1 ? source.length : end + 1;
      current += '\n';
    } else if (source[i] === "'") {
      let j = i + 1;
      while (j < source.length && !(source[j] === "'" && source[j + 1] !== "'")) j += source[j] === "'" ? 2 : 1;
      current += source.slice(i, j + 1);
      i = j + 1;
    } else if (source[i] === ';') {
      if (current.trim()) statements.push(current.trim());
      current = '';
      i += 1;
    } else {
      current += source[i];
      i += 1;
    }
  }
  if (current.trim()) statements.push(current.trim());
  return statements;
}

const sql = neon(url);
const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');

await sql.query(`create table if not exists public.schema_migrations (
  name text primary key, checksum text not null, applied_at timestamptz not null default now())`);
const applied = new Map((await sql.query('select name, checksum from public.schema_migrations')).map((r) => [r.name, r.checksum]));

for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
  const text = readFileSync(join(dir, file), 'utf8');
  const checksum = createHash('sha256').update(text).digest('hex');
  if (applied.has(file)) {
    if (applied.get(file) !== checksum) {
      console.error(`${file} changed after it was applied. Write a new migration instead.`);
      process.exit(1);
    }
    console.log(`= ${file}`);
    continue;
  }
  const statements = splitStatements(text);
  // One transaction per file: a migration applies completely or not at all.
  await sql.transaction([
    ...statements.map((s) => sql.query(s)),
    sql.query('insert into public.schema_migrations (name, checksum) values ($1, $2)', [file, checksum]),
  ]);
  console.log(`+ ${file} (${statements.length} statements)`);
}
