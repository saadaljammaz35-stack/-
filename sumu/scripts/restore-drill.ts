/**
 * تمرين الاستعادة: نسخة احتياطية واللعبة شغّالة، ترجع على قاعدة جديدة، ونتأكد إن كل شي بمكانه ويكمل.
 * pnpm db:drill [عدد اللاعبين=30]
 *
 * يستعمل نفس أمري دليل النشر: pg_dump وpg_restore، بنسخة 17 أو أحدث. إذا كانت بمكان ثاني حط PG_BIN.
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { type DB, migrate, runDueJobs } from '@sumu/server';
import { fundForTest } from '@sumu/server/testing/fund';
import { type Kysely, sql } from 'kysely';
import { key, type LabPlayer, type LabServer, openLab } from './lab.ts';
import { loadMigrations, pgRunner, withClient } from './postgres.ts';

const PLAYERS = Number(process.argv[2] ?? 30);
const HOUR = 3_600_000;
const run = promisify(execFile);
const tool = (name: string) =>
  process.env['PG_BIN'] === undefined ? name : join(process.env['PG_BIN'], name);

const passed: string[] = [];
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) throw new Error(`فشل: ${name}${detail === '' ? '' : `\n${detail}`}`);
  passed.push(name);
  console.log(`✓ ${name}`);
}

// الأحد 6 مساءً بالرياض، والرواتب بعدها بثلاث ساعات.
let clock = Date.parse('2027-01-03T15:00:00Z');
const files = mkdtempSync(join(tmpdir(), 'sumu-backup-'));
const lab = await openLab({ now: () => new Date(clock) });

const work = async (server: LabServer) => {
  while ((await runDueJobs(server.deps, 'drill', 400)) >= 400);
};

async function backup(name: string): Promise<{ file: string; seconds: number; megabytes: number }> {
  const file = join(files, name);
  const start = performance.now();
  await run(tool('pg_dump'), ['--format=custom', '--no-owner', '--file', file, lab.url]);
  return {
    file,
    seconds: (performance.now() - start) / 1_000,
    megabytes: statSync(file).size / 1_048_576,
  };
}

async function restore(file: string, database: string) {
  const url = await lab.database(database);
  const start = performance.now();
  await run(tool('pg_restore'), [
    '--no-owner',
    '--exit-on-error',
    '--single-transaction',
    '--dbname',
    url,
    file,
  ]);
  return { url, seconds: (performance.now() - start) / 1_000, server: lab.attach(url) };
}

/** بصمة محتوى كل جدول، بغض النظر عن ترتيب صفوفه. */
async function prints(db: Kysely<DB>): Promise<Map<string, string>> {
  const { rows: tables } = await sql<{ name: string }>`
    select tablename as name from pg_tables where schemaname = 'public' order by 1`.execute(db);
  const result = new Map<string, string>();
  for (const { name } of tables) {
    const { rows } = await sql<{ print: string }>`
      select count(*) || ':' || coalesce(sum(('x' || left(md5(t::text), 15))::bit(60)::bigint), 0) as print
        from ${sql.table(name)} t`.execute(db);
    result.set(name, rows[0]!.print);
  }
  return result;
}

async function sound(server: LabServer, name: string): Promise<void> {
  const { rows } = await sql<{ drift: number; unbalanced: number; sum: string }>`
    select (select count(*)::int from ledger_drift) as drift,
           (select count(*)::int from ledger_unbalanced) as unbalanced,
           (select coalesce(sum(balance_minor), 0)::text from ledger_accounts) as sum`.execute(
    server.deps.db,
  );
  const { drift, unbalanced, sum } = rows[0]!;
  check(name, drift === 0 && unbalanced === 0 && sum === '0', JSON.stringify(rows[0]));
}

const cashOf = async (api: LabPlayer['api']) =>
  (await api('bankAccounts', {})).accounts.reduce(
    (sum, item) => sum + BigInt(item.ledgerMinor),
    0n,
  );

async function transfer(from: LabPlayer, to: LabPlayer, amountMinor: string): Promise<void> {
  const { api } = from;
  const { accounts } = await api('bankAccounts', {});
  const { beneficiaries } = await api('beneficiaries', {});
  const known = beneficiaries.find(({ player }) => player.publicNo === to.publicNo);
  const beneficiaryId =
    known?.id ?? (await api('addBeneficiary', { body: { publicNo: to.publicNo } })).id;
  const quote = await api('quoteTransfer', {
    body: { fromAccountId: accounts[0]!.id, beneficiaryId, amountMinor, currency: 'SAR' },
  });
  await api('confirmTransfer', { body: { quoteId: quote.id } }, key());
}

/* ---------- لعب حقيقي ---------- */

const players: LabPlayer[] = [];
for (let index = 1; index <= PLAYERS; index += 1) {
  const player = await lab.join(`drill_${index}`, `لاعب ${index}`);
  await fundForTest(lab.deps, player.id, 2_000_000n);
  await player.api('startFreelance', {}, key());
  players.push(player);
}
// أول جولة مهام تحط أوامر السوق والوظائف.
await work(lab);
for (const [index, player] of players.entries()) {
  const { openings } = await player.api('careers', {});
  const opening = openings.find(({ eligible, seatsLeft }) => eligible && seatsLeft > 0);
  if (index % 3 === 0 && opening !== undefined)
    await player.api('applyForJob', { body: { openingId: opening.id } }, key());
  const { items } = await player.api('stocks', { query: { exchange: 'riyadh' } });
  const { id } = items[index % items.length]!;
  await player.api(
    'placeOrder',
    { params: { id }, body: { side: 'buy', kind: 'market', shares: '10', slippageBps: 500 } },
    key(),
  );
}
await work(lab);

/* ---------- نسخة واللعبة شغّالة ---------- */

let playing = true;
let moves = 0;
const load = Promise.all(
  Array.from({ length: 6 }, async (_, lane) => {
    while (playing) {
      const from = players[(moves * 7 + lane) % players.length]!;
      const to = players[(moves * 7 + lane + 1 + (moves % 5)) % players.length]!;
      if (from !== to) await transfer(from, to, '100');
      moves += 1;
    }
  }),
);
const live = await backup('live.dump');
playing = false;
await load;
const first = await restore(live.file, 'from_live');
check(`نسخة أثناء ${moves} تحويل، رجعت كاملة`, moves > 0);
await sound(first.server, 'دفتر النسخة متوازن: ما فيه تحويل ناقص طرف');

/* ---------- نسخة بعد الرواتب ---------- */

// ساعة بساعة مثل الواقع: مراجعة الطلب، ثم المقابلة والعقد، ثم الرواتب.
clock += HOUR;
await work(lab);
for (const { api } of players) {
  const { applications } = await api('careers', {});
  for (const { id, status } of applications.filter((item) => item.status === 'interview')) {
    const { rows } = await sql<{ answer: number }>`
      select answer from job_applications where id = ${id}`.execute(lab.deps.db);
    const params = { id };
    check(`مقابلة وعقد عمل (${status})`, rows[0] !== undefined);
    await api('interview', { params, body: { option: rows[0]!.answer } }, key());
    await api('acceptOffer', { params, body: { leaveCurrent: true } }, key());
  }
}
clock += 3 * HOUR;
await work(lab);
await sound(lab, 'الدفتر الأصلي متوازن بعد الرواتب');
const quiet = await backup('quiet.dump');
const expected = await prints(lab.deps.db);
const second = await restore(quiet.file, 'from_quiet');
const { server } = second;
const got = await prints(server.deps.db);
const different = [...expected].filter(([name, print]) => got.get(name) !== print);
check(
  `${expected.size} جدول مطابقة صف بصف`,
  got.size === expected.size && different.length === 0,
  different.map(([name]) => name).join('، '),
);
const pending = await withClient(second.url, (client) =>
  migrate(pgRunner(client), loadMigrations(), new Date(clock)),
);
check('إصدار القاعدة محفوظ، وما يعيد أي ترحيل', pending.length === 0);

/* ---------- اللعبة تكمل من النسخة ---------- */

const [me, friend] = [players[0]!, players[1]!].map((player) => ({
  ...player,
  api: server.client(player.token),
}));
const before = await cashOf(me!.api);
check('جلسات اللاعبين تكمل بدون دخول جديد', before === (await cashOf(players[0]!.api)));
const total = async () => {
  const { rows } = await sql<{ paid: string }>`
    select coalesce(sum(amount_minor), 0)::text as paid from ledger_postings
     where entry_kind = 'salary' and amount_minor > 0`.execute(server.deps.db);
  return rows[0]!.paid;
};
const paid = await total();
check('فيه رواتب اندفعت قبل النسخة', paid !== '0');
await work(server);
check('مهام انتهت قبل النسخة ما تنعاد بعدها: الراتب ما يتكرر', (await total()) === paid);
await transfer(me!, friend!, '12345');
check('تحويل جديد على القاعدة المستعادة', (await cashOf(me!.api)) === before - 12_345n);
clock += 24 * HOUR;
await work(server);
check('راتب اليوم الثاني ينزل', BigInt(await total()) > BigInt(paid));
const refusal = await sql`delete from ledger_postings`.execute(server.deps.db).then(
  () => '',
  (error: unknown) => String(error),
);
check('حماية سجل الدفتر من الحذف رجعت معه', refusal.includes('append-only'));
await sound(server, 'الدفتر متوازن بعد يوم لعب على القاعدة المستعادة');

const errors = [...lab.errors, ...first.server.errors, ...server.errors];
check('ما فيه أخطاء خادم', errors.length === 0, errors.slice(0, 5).join('\n'));
console.log(
  `\nالنسخة ${quiet.megabytes.toFixed(1)} م.ب، أخذها ${quiet.seconds.toFixed(1)} ث، واستعادتها ${second.seconds.toFixed(1)} ث. ${passed.length} فحص ناجح.`,
);
await lab.stop();
rmSync(files, { recursive: true, force: true });
process.exit(0);
