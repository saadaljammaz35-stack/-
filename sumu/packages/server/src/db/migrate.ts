import { sha256Bytes, toHex } from '../util/crypto.ts';

/** أقل واجهة يحتاجها المُرحِّل، لتعمل مع pg وPGlite بلا اعتماد على أيهما. */
export interface SqlRunner {
  exec(text: string): Promise<void>;
  query<T>(text: string, params?: unknown[]): Promise<T[]>;
}

export interface Migration {
  readonly name: string;
  readonly sql: string;
}

/**
 * يطبّق الترحيلات الناقصة بالترتيب، كل واحد في معاملة مستقلة مع سجله.
 * ملف مُطبَّق تغيّر محتواه = توقف. التعديل على قاعدة قائمة يكون بترحيل جديد.
 */
export async function migrate(
  db: SqlRunner,
  migrations: readonly Migration[],
  now: Date,
): Promise<string[]> {
  await db.exec(`create table if not exists schema_migrations (
    name text primary key, checksum text not null, applied_at timestamptz not null)`);
  // عاملان ينشران معاً: الثاني ينتظر الأول ثم يجد العمل منجزاً.
  await db.query('select pg_advisory_lock(705102)');
  try {
    const rows = await db.query<{ name: string; checksum: string }>(
      'select name, checksum from schema_migrations',
    );
    const applied = new Map(rows.map((row) => [row.name, row.checksum]));
    const done: string[] = [];
    for (const { name, sql } of [...migrations].sort((a, b) => a.name.localeCompare(b.name))) {
      const checksum = toHex(sha256Bytes(sql));
      const previous = applied.get(name);
      if (previous !== undefined) {
        if (previous !== checksum)
          throw new Error(`migration ${name} changed after it was applied`);
        continue;
      }
      await db.exec('begin');
      try {
        await db.exec(sql);
        await db.query('insert into schema_migrations values ($1, $2, $3)', [name, checksum, now]);
        await db.exec('commit');
      } catch (error) {
        await db.exec('rollback');
        throw new Error(`migration ${name} failed`, { cause: error });
      }
      done.push(name);
    }
    return done;
  } finally {
    await db.query('select pg_advisory_unlock(705102)');
  }
}
