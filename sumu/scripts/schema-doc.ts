/**
 * يكتب docs/DATABASE.md من القاعدة نفسها بعد ترحيلها: كل جدول وعلاقاته، والقيود اللي تمنع التكرار.
 * pnpm db:docs [--check]. مع --check يفشل لو الملف قديم أو لو قيد مذكور هنا انشال من الترحيلات.
 */
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from '@sumu/server';
import { freePort, loadMigrations, pgRunner, ROOT, startPostgres, withClient } from './postgres.ts';

/** الجدول والأعمدة الفريدة (أو اسم الفهرس الجزئي)، ووش يمنع. */
const GUARDS: readonly (readonly [table: string, guard: string, protects: string])[] = [
  ['characters', '(world_id, user_id)', 'شخصية ثانية لنفس المستخدم لو انعاد طلب الإنشاء'],
  ['cards', 'cards_one_free_basic', 'بطاقتين مجانية لنفس اللاعب'],
  ['ledger_transactions', '(world_id, dedupe_key)', 'قيد مالي ثاني لنفس الحدث، أياً كان مصدره'],
  ['ledger_transactions', '(reversal_of)', 'عكس نفس العملية مرتين'],
  ['ledger_postings', '(account_id, account_version)', 'قيدين متزامنين على نفس رصيد الحساب'],
  ['ledger_holds', '(world_id, source_key)', 'حجز نفس المبلغ مرتين لنفس السبب'],
  ['transfers', '(sender_id, request_key)', 'حوالة ثانية لو ضاع الرد وانعاد الطلب'],
  ['transfers', 'transfers_one_per_quote', 'تأكيد نفس عرض التحويل مرتين'],
  ['task_assignments', '(character_id, task_id, period_key)', 'مكافأة المهمة مرتين بنفس الفترة'],
  ['notifications', '(character_id, event_key)', 'نفس الإشعار مرتين'],
  ['jobs', '(dedupe_key)', 'نفس الموعد المجدول مرتين من عاملين'],
  ['memberships', 'memberships_one_trial', 'تجربة العضوية المجانية أكثر من مرة'],
  ['freelance_upgrades', '(character_id, kind, level)', 'دفع قيمة نفس مستوى الترقية مرتين'],
  ['enrolments', '(character_id, course_id)', 'التسجيل بنفس الدورة مرتين'],
  ['employment_contracts', 'employment_contracts_active', 'عقدين فعالين بنفس فترة الدوام'],
  ['payroll_entries', '(contract_id, period_key)', 'راتب نفس اليوم مرتين'],
  ['company_payrolls', '(company_id, period_key)', 'صرف رواتب الشركة مرتين لنفس الموعد'],
  ['leases', 'leases_one_active', 'مستأجرين لنفس العقار بنفس الوقت'],
  ['branches', 'branches_one_place', 'فرعين بنفس المحل'],
  ['listings', 'listings_one_asset', 'عرض نفس الأصل للبيع مرتين'],
  ['auctions', 'auctions_one_asset', 'نفس الأصل بمزادين'],
  ['auction_bids', 'auction_bids_one_top', 'فائزين بنفس المزاد'],
  ['fines', '(world_id, source_key)', 'مخالفتين لنفس الواقعة'],
  ['vehicles', '(world_id, plate)', 'لوحتين متشابهة'],
  ['flights', '(airline_id, from_city, to_city, departs_at)', 'نفس الرحلة مرتين'],
  ['banks', 'banks_one_per_owner', 'بنكين لنفس المالك'],
  ['deposit_claims', '(liquidation_id, character_id)', 'تعويض نفس المودع مرتين بنفس التصفية'],
  ['credit_events', '(world_id, source_key)', 'تأثير نفس الحدث على الائتمان مرتين'],
  ['loans', 'loans_one_per_collateral', 'رهن نفس الأصل لتمويلين'],
  ['stocks', 'stocks_one_per_company', 'إدراج الشركة مرتين'],
  ['stock_offers', 'stock_offers_open', 'اكتتابين مفتوحة لنفس الشركة'],
  ['airline_routes', 'airline_routes_one_plane', 'الطائرة الوحدة على مسارين'],
  ['construction_projects', 'construction_one_per_land', 'مشروعين على نفس الأرض'],
  ['court_cases', 'court_cases_once', 'قضيتين لنفس الموضوع'],
  ['court_verdicts', '(case_id, level)', 'حكمين بنفس الدرجة'],
  ['contests', 'contests_once', 'نفس الدورة مرتين'],
  ['contest_results', '(contest_id, place)', 'فائزين بنفس المركز'],
  ['contest_entries', '(contest_id, character_id)', 'مشاركتين لنفس اللاعب بنفس الفعالية'],
  ['campaigns', 'campaigns_one_open', 'إعلانين على نفس المنشور'],
  ['store_events', '(store, event_id)', 'معالجة نفس إشعار المتجر مرتين'],
  ['owned_items', 'owned_items_once', 'شراء نفس المقتنى مرتين وهو عندك'],
];

interface Column {
  readonly table: string;
  readonly columns: number;
}
interface Link {
  readonly source: string;
  readonly target: string;
  readonly columns: string;
}
interface Index {
  readonly table: string;
  readonly name: string;
  readonly columns: string;
}

const migrations = loadMigrations();

/** وصف الجدول: التعليق اللي فوقه مباشرة في ملف الترحيل. */
const about = new Map<string, string>();
const areaOf = new Map<string, string>();
for (const { name, sql } of migrations) {
  const lines = sql.split('\n');
  for (const [index, line] of lines.entries()) {
    const table = /^create table (\w+)/.exec(line)?.[1];
    if (table === undefined) continue;
    areaOf.set(table, name);
    const words: string[] = [];
    for (let up = index - 1; up >= 0 && lines[up]!.startsWith('-- '); up -= 1)
      words.unshift(lines[up]!.slice(3).trim());
    if (words.length > 0) about.set(table, words.join(' '));
  }
}

const dir = mkdtempSync(join(tmpdir(), 'sumu-schema-'));
// PostgreSQL يرفض العمل كـ root، فيشتغل بمستخدم آخر يحتاج عبور هذا المجلد.
chmodSync(dir, 0o755);
const server = await startPostgres({
  dir: join(dir, 'pg'),
  port: await freePort(),
  persistent: false,
  disposable: true,
  initialise: true,
});
let columns: readonly Column[];
let links: readonly Link[];
let uniques: readonly Index[];
try {
  await withClient(server.url('postgres'), (client) => client.query('create database sumu_docs'));
  ({ columns, links, uniques } = await withClient(server.url('sumu_docs'), async (client) => {
    await migrate(pgRunner(client), migrations, new Date());
    const read = async <T>(text: string) =>
      (await client.query(text)).rows as unknown as readonly T[];
    return {
      columns: await read<Column>(`
        select c.relname as table, count(*)::int as columns
        from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
        where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace
        group by c.relname order by c.relname`),
      links: await read<Link>(`
        select distinct s.relname as source, t.relname as target,
          (select string_agg(a.attname, ', ' order by k.n) from unnest(con.conkey) with ordinality k(num, n)
             join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.num
             where a.attname <> 'world_id' or cardinality(con.conkey) = 1) as columns
        from pg_constraint con
          join pg_class s on s.oid = con.conrelid join pg_class t on t.oid = con.confrelid
        where con.contype = 'f' and s.relnamespace = 'public'::regnamespace
        order by 1, 2, 3`),
      uniques: await read<Index>(`
        select t.relname as table, i.relname as name,
          '(' || (select string_agg(a.attname, ', ' order by k.n) from unnest(x.indkey::int2[]) with ordinality k(num, n)
             join pg_attribute a on a.attrelid = x.indrelid and a.attnum = k.num) || ')' as columns
        from pg_index x join pg_class i on i.oid = x.indexrelid join pg_class t on t.oid = x.indrelid
        where x.indisunique and t.relnamespace = 'public'::regnamespace
        order by 1, 2`),
    };
  }));
} finally {
  await server.stop();
  rmSync(dir, { recursive: true, force: true });
}

const missing = GUARDS.filter(
  ([table, guard]) =>
    !uniques.some(
      (index) => index.table === table && (index.name === guard || index.columns === guard),
    ),
);
if (missing.length > 0)
  throw new Error(
    `قيود مذكورة في الوثيقة وما هي في القاعدة:\n${missing.map(([table, guard]) => `${table} ${guard}`).join('\n')}`,
  );

const titleOf = (name: string) => {
  const migration = migrations.find((item) => item.name === name)!;
  return /^-- (.+)$/m.exec(migration.sql)?.[1] ?? name;
};
const lines = [
  '# قاعدة البيانات',
  '',
  'يكتبه `pnpm db:docs` من القاعدة نفسها بعد تشغيل كل الترحيلات. لا تعدّله بيدك.',
  '',
  `${columns.length} جدول، و${links.length} علاقة. كل جدول لعب فيه \`world_id\`، والعلاقات مركّبة معه، فما يقدر سجل في عالم العرض يشير لسجل في عالم اللعب.`,
  '',
  '## القيود اللي تحمي من التكرار',
  '',
  'هذي قيود داخل القاعدة نفسها، فتشتغل حتى لو تزامن طلبين أو عاملين.',
  '',
  '| الجدول | القيد الفريد | يمنع |',
  '| --- | --- | --- |',
  ...GUARDS.map(([table, guard, protects]) => `| \`${table}\` | \`${guard}\` | ${protects} |`),
  '',
  'وفوقها: الدفتر ما ينعدل ولا ينحذف منه (مشغّل `append-only`)، ومجموع كل عملية صفر لكل عملة (مشغّل مؤجل لنهاية المعاملة)، ومجموع حصص كل شركة ثابت.',
];
for (const { name } of migrations) {
  const tables = columns.filter(({ table }) => areaOf.get(table) === name);
  if (tables.length === 0) continue;
  lines.push(
    '',
    `## ${titleOf(name)}`,
    '',
    `الملف: \`db/migrations/${name}\``,
    '',
    '| الجدول | الأعمدة | وصفه |',
    '| --- | --- | --- |',
  );
  for (const { table, columns: count } of tables)
    lines.push(`| \`${table}\` | ${count} | ${about.get(table)?.replaceAll('|', '/') ?? ''} |`);
  const local = links.filter(
    ({ source, target }) => areaOf.get(source) === name && target !== 'worlds',
  );
  if (local.length > 0) {
    lines.push('', '```mermaid', 'erDiagram');
    for (const { source, target, columns: by } of local)
      lines.push(`  ${target} ||--o{ ${source} : "${by}"`);
    lines.push('```');
  }
}
const text = `${lines.join('\n')}\n`;
const file = join(ROOT, 'docs/DATABASE.md');
if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8') !== text)
    throw new Error('docs/DATABASE.md قديم. شغّل: pnpm db:docs');
} else {
  writeFileSync(file, text);
  console.log(`كُتب docs/DATABASE.md: ${columns.length} جدول.`);
}
