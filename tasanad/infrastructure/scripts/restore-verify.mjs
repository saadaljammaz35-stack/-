#!/usr/bin/env node
/**
 * استعادة نسخة احتياطية في قاعدة منفصلة والتحقق منها (لا تلمس قاعدة الإنتاج أو التطوير).
 * الاستخدام: node infrastructure/scripts/restore-verify.mjs <file.dump> [--compare tasanad|tasanad_test] [--keep]
 *
 * التحقق:
 *  ١. سلامة الملف (sha256 إن وجد ملف البصمة).
 *  ٢. تطابق بصمة بيانات كل جدول مع القاعدة الأصلية (عند --compare).
 *  ٣. كل قيد محاسبي متوازن وله سطور، وميزان المراجعة لكل منشأة صفر.
 *  ٤. أرصدة المخزون = مجموع حركات المخزون.
 *  ٥. تسلسل الفواتير بدون فجوات وسلسلة البصمات متصلة.
 *  ٦. كل القيود (المفاتيح الأجنبية وغيرها) مفعّلة ومتحقق منها.
 *  ٧. عزل المنشآت (RLS) مفعّل ومفروض على نفس الجداول.
 * الاتصال كمشرف: PG_ADMIN_URL (مثل postgres://postgres:pw@localhost:5432/postgres) أو runuser -u postgres محليًا.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';


const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--compare');
const compare = args.includes('--compare') ? args[args.indexOf('--compare') + 1] : null;
const keep = args.includes('--keep');
if (!file || !existsSync(file)) {
  console.error('الاستخدام: node restore-verify.mjs <file.dump> [--compare DB] [--keep]');
  process.exit(2);
}

const adminUrl = process.env.PG_ADMIN_URL || null;
const target = `tasanad_restore_${Date.now()}`;
const urlFor = (db) => (adminUrl ? `${adminUrl.replace(/\/[^/]*$/, '')}/${db}` : null);

function admin(cmd, cmdArgs, input) {
  if (adminUrl) return execFileSync(cmd, cmdArgs, { input, stdio: ['pipe', 'pipe', 'pipe'] }).toString();
  return execFileSync('runuser', ['-u', 'postgres', '--', cmd, ...cmdArgs], { input, stdio: ['pipe', 'pipe', 'pipe'] }).toString();
}
function psqlAdmin(sql, db = 'postgres') {
  const conn = adminUrl ? ['-d', urlFor(db)] : ['-d', db];
  return admin('psql', [...conn, '-v', 'ON_ERROR_STOP=1', '-tAq', '-c', sql]);
}
/** استعلام بصلاحية المشرف عبر psql، النتيجة صفوف JSON. */
function query(db, sql) {
  const out = psqlAdmin(`SELECT coalesce(json_agg(t), '[]'::json) FROM (${sql}) t`, db).trim();
  const rows = JSON.parse(out || '[]');
  return { rows, rowCount: rows.length };
}

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
};

function tableFingerprints(db) {
  const tables = query(db, `SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename`).rows.map((r) => r.tablename);
  const out = {};
  for (const t of tables) {
    const r = query(db, `SELECT count(*)::bigint AS n, md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) AS h FROM "${t}" x`);
    out[t] = `${r.rows[0].n}:${r.rows[0].h}`;
  }
  return out;
}

function rlsState(db) {
  const r = query(db, 
    `SELECT c.relname, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity ORDER BY c.relname`,
  );
  return r.rows.map((x) => `${x.relname}:${x.forced}`).join(',');
}

let exitCode = 0;
try {
  // ١. سلامة الملف
  const shaFile = `${file}.sha256`;
  if (existsSync(shaFile)) {
    const expected = readFileSync(shaFile, 'utf8').trim();
    const actual = createHash('sha256').update(readFileSync(file)).digest('hex');
    check('بصمة ملف النسخة', expected === actual);
  } else {
    check('بصمة ملف النسخة', true, 'لا يوجد ملف بصمة، تم التخطي');
  }

  // الاستعادة في قاعدة مستقلة
  psqlAdmin(`CREATE DATABASE ${target} OWNER tasanad_owner ENCODING 'UTF8' TEMPLATE template0`);
  if (adminUrl) {
    execFileSync('pg_restore', ['--dbname', urlFor(target), '--exit-on-error', '--no-password', resolve(file)], { stdio: ['ignore', 'pipe', 'pipe'] });
  } else {
    // الملف محمي (600) لذلك يُقرأ هنا ويُمرر عبر إعادة التوجيه؛ المسار يمر كمعامل وليس داخل نص الأمر
    execFileSync('bash', ['-c', 'runuser -u postgres -- pg_restore --dbname "$1" --exit-on-error < "$2"', 'restore', target, resolve(file)], { stdio: ['ignore', 'pipe', 'pipe'] });
  }
  check(`استعادة النسخة في قاعدة منفصلة (${target})`, true);

  const c = { query: async (sql) => query(target, sql) };

  // ٢. تطابق البيانات
  if (compare) {
    {
      const [a, b] = [tableFingerprints(compare), tableFingerprints(target)];
      const diff = Object.keys({ ...a, ...b }).filter((t) => a[t] !== b[t]);
      check('تطابق بيانات كل الجداول مع الأصل', diff.length === 0, diff.length ? `مختلف: ${diff.join(', ')}` : `${Object.keys(a).length} جدول`);
      const [ra, rb] = [rlsState(compare), rlsState(target)];
      check('سياسات عزل المنشآت (RLS) مطابقة للأصل', ra === rb && ra.length > 0);
    }
  }

  // ٣. القيود المحاسبية
  const unbalanced = await c.query(`SELECT entry_id FROM journal_lines GROUP BY entry_id HAVING sum(debit) <> sum(credit)`);
  check('كل القيود المحاسبية متوازنة', unbalanced.rowCount === 0, `${unbalanced.rowCount} غير متوازن`);
  const empty = await c.query(`SELECT e.id FROM journal_entries e WHERE NOT EXISTS (SELECT 1 FROM journal_lines l WHERE l.entry_id=e.id)`);
  check('لا قيود بدون سطور', empty.rowCount === 0);
  const tb = await c.query(`SELECT tenant_id FROM journal_lines GROUP BY tenant_id HAVING sum(debit) <> sum(credit)`);
  check('ميزان المراجعة لكل منشأة متوازن', tb.rowCount === 0);

  // ٤. المخزون
  const stock = await c.query(
    `SELECT coalesce(l.warehouse_id, m.warehouse_id) AS w FROM stock_levels l
     FULL JOIN (SELECT warehouse_id, item_id, sum(quantity) AS q FROM stock_movements GROUP BY 1,2) m ON m.warehouse_id=l.warehouse_id AND m.item_id=l.item_id
     WHERE coalesce(l.quantity,0) <> coalesce(m.q,0)`,
  );
  check('أرصدة المخزون = مجموع الحركات', stock.rowCount === 0, `${stock.rowCount} فرق`);

  // ٥. الفواتير
  const gaps = await c.query(
    `SELECT tenant_id FROM invoices GROUP BY tenant_id HAVING min(counter) <> 1 OR max(counter) <> count(*)`,
  );
  check('تسلسل الفواتير بدون فجوات', gaps.rowCount === 0);
  const chain = await c.query(
    `SELECT i.id FROM invoices i LEFT JOIN invoices p ON p.tenant_id=i.tenant_id AND p.counter=i.counter-1
     WHERE (i.counter = 1 AND i.previous_hash IS NOT NULL) OR (i.counter > 1 AND i.previous_hash IS DISTINCT FROM p.hash)`,
  );
  check('سلسلة بصمات الفواتير متصلة', chain.rowCount === 0);

  // ٦. القيود والعلاقات
  const notValid = await c.query(`SELECT conname FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='public' AND NOT c.convalidated`);
  check('كل المفاتيح الأجنبية والقيود متحقق منها', notValid.rowCount === 0);
  const fkCount = await c.query(`SELECT count(*)::int AS n FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='public' AND c.contype='f'`);
  check('العلاقات (المفاتيح الأجنبية) موجودة', fkCount.rows[0].n > 50, `${fkCount.rows[0].n} علاقة`);

  // ٧. العزل والمشغلات
  const rls = await c.query(`SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND c.relrowsecurity AND c.relforcerowsecurity`);
  check('عزل المنشآت مفروض بعد الاستعادة', rls.rows[0].n > 20, `${rls.rows[0].n} جدول`);
  const trg = await c.query(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname LIKE '%append_only%' AND NOT tgisinternal`);
  check('مشغلات منع التعديل على السجلات المالية موجودة', trg.rows[0].n >= 4, `${trg.rows[0].n} مشغل`);
} catch (e) {
  check('الاستعادة', false, e.stderr?.toString() || e.message);
} finally {
  if (!keep) {
    try {
      psqlAdmin(`DROP DATABASE IF EXISTS ${target} WITH (FORCE)`);
    } catch {
      /* تجاهل */
    }
  }
}

const failed = results.filter((r) => !r.ok);
if (failed.length) {
  console.error(`✗ فشل التحقق (${failed.length} من ${results.length})`);
  exitCode = 1;
} else {
  console.log(`✓ النسخة سليمة وقابلة للاستعادة (${results.length} فحص)${keep ? ` — القاعدة المستعادة: ${target}` : ''}`);
}
process.exit(exitCode);
