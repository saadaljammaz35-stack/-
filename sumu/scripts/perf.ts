/**
 * قياس الأداء على قاعدة مؤقتة: زمن كل مهمة دورية، وزمن أكثر الطلبات استعمالاً تحت ضغط متزامن.
 * pnpm perf [عدد اللاعبين=100] [دقائق المهام=20]
 */
import { sql } from 'kysely';
import { runDueJobs } from '@sumu/server';
import { fundForTest } from '@sumu/server/testing/fund';
import { key, openLab, type LabPlayer } from './lab.ts';

const PLAYERS = Number(process.argv[2] ?? 100);
const MINUTES = Number(process.argv[3] ?? 20);

const ms = (value: number) => `${value.toFixed(value < 10 ? 1 : 0)} م.ث`;
const at = (sorted: readonly number[], share: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0;

let skip = 0;
const lab = await openLab({ now: () => new Date(Date.now() + skip) });

/* اللاعبون */
const started = performance.now();
const players: (LabPlayer & { readonly account: string })[] = [];
for (let first = 1; first <= PLAYERS; first += 10) {
  const group = Array.from({ length: Math.min(10, PLAYERS - first + 1) }, async (_, step) => {
    const player = await lab.join(`perf_${first + step}`, `لاعب ${first + step}`);
    await fundForTest(lab.deps, player.id, 5_000_000n);
    const { accounts } = await player.api('bankAccounts', {});
    players.push({ ...player, account: accounts[0]!.id });
  });
  await Promise.all(group);
}
console.log(`${PLAYERS} لاعب جديد في ${ms(performance.now() - started)}`);

/* المهام الدورية */
const rounds: number[] = [];
for (let minute = 0; minute < MINUTES; minute += 1) {
  skip += 60_000;
  const round = performance.now();
  while ((await runDueJobs(lab.deps, 'perf', 250)) >= 250);
  rounds.push(performance.now() - round);
}
rounds.sort((a, b) => a - b);
console.log(`\nجولة المهام كل دقيقة: الوسيط ${ms(at(rounds, 0.5))}، الأبطأ ${ms(at(rounds, 1))}`);
const slow = await sql<{ kind: string; times: number; middle: number; worst: number }>`
  select kind, count(*)::int as times,
         percentile_cont(0.5) within group (order by took)::float8 as middle,
         max(took)::float8 as worst
    from (select kind, extract(epoch from finished_at - started_at) * 1000 as took
            from jobs where status = 'done') done
   group by kind order by worst desc limit 10
`.execute(lab.deps.db);
for (const row of slow.rows)
  console.log(
    `  ${row.kind.padEnd(22)} ${row.times} مرة، الوسيط ${ms(row.middle)}، الأبطأ ${ms(row.worst)}`,
  );

/* الطلبات */
async function measure(name: string, total: number, work: (index: number) => Promise<unknown>) {
  const times: number[] = [];
  let next = 0;
  const begin = performance.now();
  await Promise.all(
    Array.from({ length: 20 }, async () => {
      while (next < total) {
        const index = next++;
        const start = performance.now();
        await work(index);
        times.push(performance.now() - start);
      }
    }),
  );
  times.sort((a, b) => a - b);
  const rate = (total / (performance.now() - begin)) * 1_000;
  console.log(
    `  ${name.padEnd(18)} الوسيط ${ms(at(times, 0.5))}، 95٪ تحت ${ms(at(times, 0.95))}، ${rate.toFixed(0)} طلب/ث`,
  );
}
console.log('\nالطلبات من 20 لاعب بنفس اللحظة:');
const one = (index: number) => players[index % players.length]!;
await measure('home', 600, (index) => one(index).api('home', {}));
await measure('bankAccounts', 600, (index) => one(index).api('bankAccounts', {}));
await measure('cityMarket', 300, (index) => one(index).api('cityMarket', {}));
await measure('stocks', 200, (index) => one(index).api('stocks', { query: {} }));
await measure('feed', 300, (index) => one(index).api('feed', { query: { tab: 'latest' } }));
await measure('leaders', 200, (index) => one(index).api('leaders', { query: {} }));
await measure('حوالة كاملة', 200, async (index) => {
  const from = one(index);
  const { id } = await from.api('addBeneficiary', { body: { publicNo: one(index + 1).publicNo } });
  const quote = await from.api('quoteTransfer', {
    body: { fromAccountId: from.account, beneficiaryId: id, amountMinor: '1000', currency: 'SAR' },
  });
  await from.api('confirmTransfer', { body: { quoteId: quote.id } }, key());
});

for (const error of lab.errors.slice(0, 10)) console.log(`خطأ خادم: ${error}`);
const failed = lab.errors.length > 0;
await lab.stop();
process.exit(failed ? 1 : 0);
