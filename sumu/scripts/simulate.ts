/**
 * محاكاة التوازن (القسم 35): ستة أنماط لعب على الخادم الحقيقي بساعة مسرّعة وبذرة ثابتة.
 * pnpm simulate [الأيام=30] [نسخ كل نمط=1] [ملف التقرير]
 *
 * اللاعب الآلي يعرف جواب المقابلة والمهمة، ويحط نص دخله للترقيات والدراسة، ونصه يدخره لهدفه:
 * عقار أو شركة أو أسهم. فالأرقام سقف معقول للاعب منتبه، مو متوسط كل الناس.
 */
import { writeFileSync } from 'node:fs';
import { ApiError, type FreelanceDto } from '@sumu/contracts';
import { CONTEST_NAMES, CONTEST_PRIZES, CONTEST_CYCLES, JOBS } from '@sumu/economy';
import { runDueJobs } from '@sumu/server';
import { sql } from 'kysely';
import { key, openLab, seeded, type LabPlayer } from './lab.ts';

const DAYS = Number(process.argv[2] ?? 30);
const COPIES = Number(process.argv[3] ?? 1);
const OUTPUT = process.argv[4];
const START = Date.parse('2027-01-03T06:00:00Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** ساعات الجولات بتوقيت الرياض. 21.2 بعد الرواتب بشوي، و26 يعني ثنتين الفجر. */
const ROUNDS = [8, 12, 16, 19.5, 21.2, 26] as const;
const MARKS = [7, 30, 90].filter((day) => day <= DAYS);

let clock = START;
const lab = await openLab({ now: () => new Date(clock), random: seeded('sumu-balance-1') });
const { db } = lab.deps;

type Act = (player: Player) => Promise<void>;
interface Style {
  readonly name: string;
  readonly rounds: readonly number[];
  readonly acts: readonly Act[];
}
const STYLES: Readonly<Record<string, Style>> = {
  quarter: { name: 'ربع ساعة باليوم', rounds: [19.5], acts: [job, home, upgrades] },
  visits: { name: 'يدخل على فترات', rounds: [8, 12, 16, 19.5, 21.2], acts: [job, home, upgrades] },
  employee: { name: 'موظف يدرس', rounds: [8, 16, 21.2], acts: [job, study, home] },
  trader: { name: 'تاجر أسهم', rounds: [12, 21.2], acts: [job, trade, upgrades] },
  owner: { name: 'مالك فروع', rounds: [8, 12, 16, 21.2], acts: [job, shops, upgrades] },
  member: { name: 'مشترك بالجمع التلقائي', rounds: [19.5], acts: [member, job, home, upgrades] },
};

interface Player extends LabPlayer {
  readonly style: Style;
  readonly name: string;
  readonly firsts: { upgrade?: number; property?: number; company?: number };
  readonly wealth: Map<number, number>;
  /** ساعات ضاعت لأن السعة امتلت قبل ما يرجع. */
  lostHours: number;
  spentUpgrades: bigint;
  collectedAt: number;
  companyId: string | null;
  /** اللي ادخره لهدفه، ونقده بنهاية آخر دخول. */
  saved: bigint;
  cash: bigint;
}

const mark = (player: Player, first: keyof Player['firsts']) => {
  player.firsts[first] ??= (clock - START) / DAY;
};

/** رفض متوقع من قواعد اللعبة، مثل عرض راح لغيره. ما يوقف المحاكاة، وينعد في التقرير. */
const refused = new Map<string, number>();
async function attempt<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof ApiError) || error.status >= 500) {
      console.error(lab.errors.join('\n'));
      throw error;
    }
    refused.set(error.code, (refused.get(error.code) ?? 0) + 1);
    return null;
  }
}

async function cashOf({ api }: Player): Promise<bigint> {
  const { accounts } = await api('bankAccounts', {});
  return accounts
    .filter(({ currency }) => currency === 'SAR')
    .reduce((sum, { availableMinor }) => sum + BigInt(availableMinor), 0n);
}

async function spendable(player: Player): Promise<bigint> {
  const free = (await cashOf(player)) - player.saved;
  return free > 0n ? free : 0n;
}

/** يجمع أول ما يدخل، ثم يقسم الدخل الجديد نصين. */
async function arrive(player: Player): Promise<void> {
  if (player.style !== STYLES['employee']) await collect(player);
  const cash = await cashOf(player);
  if (cash > player.cash) player.saved += (cash - player.cash) / 2n;
}

async function leave(player: Player): Promise<void> {
  player.cash = await cashOf(player);
  if (player.saved > player.cash) player.saved = player.cash;
}

/* ---------- العمل الحر ---------- */

async function collect(player: Player): Promise<void> {
  const { api } = player;
  let state = await api('freelance', {});
  if (!state.started) state = await api('startFreelance', {}, key());
  if (state.full && !state.autoCollect)
    player.lostHours += Math.max(
      0,
      (clock - player.collectedAt) / HOUR - state.storageSeconds / 3_600,
    );
  player.collectedAt = clock;
  if (BigInt(state.readyMinor) > 0n) await attempt(() => api('collectFreelance', {}, key()));
}

/** دخل اليوم الفعلي لو يجمع كل `gap` ساعة: اللي فوق السعة يضيع. */
const perDay = (hourMinor: number, storageHours: number, gap: number, auto: boolean) =>
  hourMinor * (auto ? 24 : (Math.min(gap, storageHours) * 24) / gap);

/** يشتري الترقية اللي ترجّع قيمتها أسرع، ما دامت ترجع خلال شهرين. */
async function upgrades(player: Player): Promise<void> {
  const { api } = player;
  const gap = 24 / player.style.rounds.length;
  let state: FreelanceDto = await api('freelance', {});
  let budget = await spendable(player);
  for (let step = 0; step < 40; step += 1) {
    const hour = Number(state.perHourMinor);
    const storage = state.storageSeconds / 3_600;
    const today = perDay(hour, storage, gap, state.autoCollect);
    const best = state.upgrades
      .filter(({ priceMinor }) => priceMinor !== null)
      .map((item) => {
        const price = Number(item.priceMinor);
        const after =
          item.kind === 'storage'
            ? perDay(hour, storage + 0.4, gap, state.autoCollect)
            : perDay(Number(item.hourNextMinor), storage, gap, state.autoCollect);
        return { item, price, days: after > today ? price / (after - today) : Infinity };
      })
      .sort((a, b) => a.days - b.days)[0];
    if (best === undefined || best.days > 60 || BigInt(best.price) > budget) return;
    const { kind, level } = best.item;
    const done = await attempt(() =>
      api(
        'upgradeFreelance',
        { body: { kind, level: level + 1, priceMinor: String(best.price) } },
        key(),
      ),
    );
    if (done === null) return;
    state = done;
    budget -= BigInt(best.price);
    player.spentUpgrades += BigInt(best.price);
    mark(player, 'upgrade');
  }
}

async function member({ api }: Player): Promise<void> {
  const { tier } = await api('membership', {});
  if (tier === null)
    await attempt(() =>
      api('simulateMembership', { body: { tier: 'silver', period: 'month' } }, key()),
    );
  const work = await api('freelance', {});
  if (work.started && work.autoCollectAllowed && !work.autoCollect)
    await attempt(() => api('autoCollect', { body: { on: true } }, key()));
}

/* ---------- الوظيفة والدراسة ---------- */

async function answerOf(table: 'job_applications' | 'work_tasks', id: string): Promise<number> {
  const { rows } = await sql<{ answer: number }>`
    select answer from ${sql.table(table)} where id = ${id}
  `.execute(db);
  return rows[0]!.answer;
}

const pay = (item: { readonly dailyWageMinor: string; readonly allowanceMinor: string }) =>
  Number(item.dailyWageMinor) + Number(item.allowanceMinor);

async function job({ api }: Player): Promise<void> {
  const { contracts, applications, openings } = await api('careers', {});
  const active = contracts.filter(({ status }) => status === 'active');
  for (const item of applications.filter(({ status }) => status === 'interview')) {
    const params = { id: item.id };
    const option = await answerOf('job_applications', item.id);
    const offer = await attempt(() => api('interview', { params, body: { option } }, key()));
    if (offer?.status === 'offer')
      await attempt(() => api('acceptOffer', { params, body: { leaveCurrent: true } }, key()));
  }
  const wage = Math.max(0, ...active.map(pay));
  const waiting = applications.some(({ status }) =>
    ['review', 'interview', 'offer'].includes(status),
  );
  const better = openings
    .filter((item) => item.eligible && item.seatsLeft > 0 && item.cityId === 'riyadh')
    .filter((item) => item.kind === 'full' && pay(item) > wage * 1.1)
    .sort((a, b) => pay(b) - pay(a))[0];
  if (!waiting && better !== undefined)
    await attempt(() => api('applyForJob', { body: { openingId: better.id } }, key()));
  for (const contract of active) {
    for (let done = contract.tasksDone; done < contract.tasksMax; done += 1) {
      const task = await attempt(() => api('workTask', { params: { id: contract.id } }, key()));
      if (task === null) break;
      const option = await answerOf('work_tasks', task.id);
      await attempt(() =>
        api('answerWorkTask', { params: { id: task.id }, body: { option } }, key()),
      );
    }
  }
}

/** يختار الدورة اللي تفتح أعلى راتب بخبرته الحالية أو القريبة، والمجانية أول شي. */
async function study(player: Player): Promise<void> {
  const { courses } = await player.api('study', {});
  if (courses.some(({ status }) => status === 'studying')) return;
  const { experience } = await player.api('careers', {});
  const budget = await spendable(player);
  const worth = (id: string) =>
    Math.max(
      0,
      ...JOBS.filter(({ course, cityId }) => course === id && cityId === 'riyadh')
        .filter((item) => {
          const have = experience.find(({ id }) => id === item.field)?.effective ?? 0;
          return item.experience <= have + 10;
        })
        .map(({ wageMinor }) => Number(wageMinor)),
    );
  const next = courses
    .filter(({ status, priceMinor }) => status === 'open' && BigInt(priceMinor) <= budget)
    .map((course) => ({
      ...course,
      worth: course.priceMinor === '0' ? Infinity : worth(course.id),
    }))
    .filter((course) => course.worth > 0)
    .sort((a, b) => b.worth - a.worth)[0];
  if (next !== undefined)
    await attempt(() => player.api('enrol', { body: { courseId: next.id } }, key()));
}

/* ---------- العقار ---------- */

/** نقد إذا يكفي ادخاره، وإلا تمويل على أرخص عقار إذا وافق البنك. */
async function home(player: Player): Promise<void> {
  const { api } = player;
  if (player.saved < 1_000_000n || (await cashOf(player)) < player.saved) return;
  const { items } = await api('properties', { query: {} });
  const offers = items
    .filter((item) => item.priceMinor !== null && item.type !== 'land' && !item.mine)
    .map((item) => ({ item, total: BigInt(item.priceMinor!) + BigInt(item.feeMinor ?? 0) }))
    .sort((a, b) => Number(a.total - b.total));
  const paid = offers.filter(({ total }) => total <= player.saved).at(-1);
  const chosen = paid ?? offers[0];
  if (chosen === undefined) return;
  const params = { id: chosen.item.id };
  if (paid === undefined) {
    if (!(await mortgage(player, chosen.item.id))) return;
  } else {
    const body = { priceMinor: paid.item.priceMinor! };
    if ((await attempt(() => api('buyProperty', { params, body }, key()))) === null) return;
    player.saved -= paid.total;
  }
  mark(player, 'property');
  // مقر إذا كان يزيد دخل العمل الحر أكثر من إيجاره، وإلا ينعرض للإيجار.
  const { hq, fairRentMinor } = await api('property', { params });
  const gain = BigInt(hq.dayAfterMinor) - BigInt(hq.dayNowMinor);
  if (gain > BigInt(fairRentMinor))
    await attempt(() => api('setHeadquarters', { params, body: { on: true } }, key()));
  else
    await attempt(() => api('rentProperty', { params, body: { rentMinor: fairRentMinor } }, key()));
}

async function mortgage(player: Player, id: string): Promise<boolean> {
  const { api } = player;
  const { products } = await api('financing', { query: {} });
  const product = products.find((item) => item.id === 'property');
  const lender = product?.lenders[0];
  if (product === undefined || lender === undefined || product.blocked !== null) return false;
  const quote = await attempt(() =>
    api('quoteLoan', {
      body: {
        product: 'property',
        bankId: lender.bankId,
        days: 120,
        amountMinor: String(player.saved),
        asset: { kind: 'property', id },
      },
    }),
  );
  if (quote === null || !quote.eligible) return false;
  const signed = await attempt(() =>
    api('signLoan', { params: { id: quote.id }, body: { version: quote.version } }, key()),
  );
  if (signed === null) return false;
  player.saved -= BigInt(quote.downMinor);
  return true;
}

/* ---------- الأسهم ---------- */

/** يشتري النازل، ويبيع على ربح 6٪ أو خسارة 8٪. */
async function trade(player: Player): Promise<void> {
  const { api } = player;
  const { items: held } = await api('portfolio', { query: {} });
  for (const { stock, position } of held) {
    const gain = Number(position.unrealisedMinor) / Math.max(1, Number(position.costMinor));
    if (gain > 0.06 || gain < -0.08) await order(player, stock.id, 'sell', position.shares);
  }
  if (player.saved < 200_000n || held.length >= 5) return;
  const { items } = await api('stocks', { query: { exchange: 'riyadh', sort: 'falling' } });
  const target = items.find(
    ({ id, status }) => status === 'listed' && !held.some(({ stock }) => stock.id === id),
  );
  if (target === undefined) return;
  const shares = (player.saved * 4n) / 10n / BigInt(target.lastMinor);
  if (shares === 0n) return;
  if (await order(player, target.id, 'buy', String(shares)))
    player.saved -= shares * BigInt(target.lastMinor);
}

async function order(
  { api }: Player,
  id: string,
  side: 'buy' | 'sell',
  shares: string,
): Promise<boolean> {
  const body = { side, kind: 'market' as const, shares, slippageBps: 300 };
  return (await attempt(() => api('placeOrder', { params: { id }, body }, key()))) !== null;
}

/* ---------- الشركات ---------- */

const CAPITAL = 5_000_000n;
const PLACES = ['riyadh_olaya', 'riyadh_malaz', 'riyadh_narjis', 'riyadh_diriyah'];

async function shops(player: Player): Promise<void> {
  const { api } = player;
  if (player.companyId === null) {
    if (player.saved < CAPITAL || (await cashOf(player)) < CAPITAL) return;
    const company = await attempt(() =>
      api(
        'foundCompany',
        {
          body: {
            name: `بقالة ${player.name}`,
            sector: 'food',
            form: 'sole',
            logo: 'store',
            colour: '#0B7A5E',
            contributionMinor: String(CAPITAL),
            sharePpm: 1_000_000,
            partners: [],
          },
        },
        key(),
      ),
    );
    if (company === null) return;
    player.companyId = company.id;
    player.saved -= CAPITAL;
    mark(player, 'company');
  }
  const params = { id: player.companyId };
  const company = await api('company', { params });
  if (company.company.status === 'bankrupt' || company.company.status === 'closed') return;
  const cash = BigInt(company.cashMinor);
  const dues = BigInt(company.nextDuesMinor);
  for (const { id } of company.branches) await restock(player, id, dues);
  if (company.branches.length >= 6) return;
  if (company.branches.some(({ status }) => status === 'preparing')) return;
  // الفرع الجاي لما تغطي الخزنة تجهيزه وبضاعة أسبوع ومستحقات ثلاث أيام.
  const districtId = PLACES[company.branches.length % PLACES.length]!;
  const forecast = await api('branchForecast', { params, query: { districtId } });
  const { setupMinor, costOfSalesMinor } = forecast;
  if (cash < BigInt(setupMinor) + BigInt(costOfSalesMinor) / 4n + dues * 3n) return;
  const name = `فرع ${company.branches.length + 1}`;
  await attempt(() => api('openBranch', { params, body: { name, districtId, setupMinor } }, key()));
}

async function restock({ api }: Player, branchId: string, dues: bigint): Promise<void> {
  const params = { id: branchId };
  const branch = await api('branch', { params });
  for (const parcel of branch.shipments.filter(({ canReceive }) => canReceive))
    await attempt(() => api('receiveShipment', { params: { id: parcel.id } }, key()));
  if (branch.status === 'closed') return;
  const { cashMinor } = await api('company', { params: { id: branch.company.id } });
  let left = BigInt(cashMinor) - dues;
  for (const { goodId } of branch.needs) {
    const have = branch.stock.find((item) => item.goodId === goodId)?.quantity ?? 0;
    const coming = branch.shipments
      .filter((item) => item.goodId === goodId && item.status === 'transit')
      .reduce((sum, item) => sum + item.quantity, 0);
    if (have + coming > 250) continue;
    const quantity = 300;
    const { quotes } = await api('supplyQuotes', {
      params,
      query: { goodId, quantity, insured: 'false' },
    });
    const local = quotes.find(({ source }) => source === 'local');
    if (local === undefined || BigInt(local.totalMinor) > left) continue;
    left -= BigInt(local.totalMinor);
    const { totalMinor } = local;
    await attempt(() =>
      api(
        'orderSupply',
        { params, body: { goodId, quantity, source: 'local', insured: false, totalMinor } },
        key(),
      ),
    );
  }
}

/* ---------- التشغيل ---------- */

const players: Player[] = [];
for (let copy = 1; copy <= COPIES; copy += 1) {
  for (const style of Object.values(STYLES)) {
    const index = players.length + 1;
    const name = `لاعب ${index}`;
    const joined = await lab.join(`sim_${index}`, name);
    const { api } = joined;
    const [task] = (await api('tasks', {})).tasks;
    const params = { id: task!.id };
    await api('acceptTask', { params }, key());
    const { orderNo, destination, items } = task!.order;
    const right = task!.options.find(
      (option) =>
        option.orderNo === orderNo && option.destination === destination && option.items === items,
    )!;
    await api('submitTask', { params, body: { optionId: right.id } }, key());
    players.push({
      ...joined,
      style,
      name,
      firsts: {},
      wealth: new Map(),
      lostHours: 0,
      spentUpgrades: 0n,
      collectedAt: clock,
      companyId: null,
      saved: 0n,
      cash: 0n,
    });
  }
}

const money: { readonly day: number; readonly supply: number }[] = [];
const began = Date.now();
for (let date = 0; date < DAYS; date += 1) {
  for (const round of ROUNDS) {
    clock = START + date * DAY + (round - 9) * HOUR;
    if (clock <= START) continue;
    while ((await runDueJobs(lab.deps, 'simulation', 400)) >= 400);
    for (const player of players) {
      if (!player.style.rounds.includes(round)) continue;
      await arrive(player);
      for (const act of player.style.acts) await act(player);
      await leave(player);
    }
  }
  if (!MARKS.includes(date + 1)) continue;
  for (const player of players) {
    const { wealth } = await player.api('finance', { query: {} });
    player.wealth.set(date + 1, Number(wealth.netMinor));
  }
  const { rows } = await sql<{ total: string }>`
    select coalesce(sum(l.balance_minor), 0)::text as total
      from ledger_accounts l join worlds w on w.id = l.world_id and w.code = 'main'
     where l.kind in ('customer', 'company', 'club') and l.currency = 'SAR'
  `.execute(db);
  money.push({ day: date + 1, supply: Number(rows[0]!.total) });
}

/* ---------- التقرير ---------- */

const lines: string[] = [];
const riyals = (minor: number) => Math.round(minor / 100).toLocaleString('en-US');
const middle = (values: readonly number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const when = (values: readonly (number | undefined)[]) => {
  const reached = values.filter((value) => value !== undefined);
  if (reached.length === 0) return 'ما وصل';
  const value = middle(reached);
  return value < 1 ? `بعد ${Math.round(value * 24)} ساعة` : `اليوم ${Math.ceil(value)}`;
};
const table = (head: readonly string[], rows: readonly (readonly string[])[]) => {
  lines.push(`| ${head.join(' | ')} |`, `|${head.map(() => ' --- ').join('|')}|`);
  for (const row of rows) lines.push(`| ${row.join(' | ')} |`);
  lines.push('');
};

lines.push(`### ${DAYS} يوم، ${players.length} لاعب آلي`, '');
table(
  [
    'نمط اللعب',
    'أول ترقية',
    'أول عقار',
    'أول شركة',
    ...MARKS.map((day) => `الثروة يوم ${day}`),
    'صرف الترقيات',
    'ساعات ضاعت بالسعة',
  ],
  Object.values(STYLES).map((style) => {
    const group = players.filter((player) => player.style === style);
    return [
      style.name,
      when(group.map(({ firsts }) => firsts.upgrade)),
      when(group.map(({ firsts }) => firsts.property)),
      when(group.map(({ firsts }) => firsts.company)),
      ...MARKS.map((day) => riyals(middle(group.map(({ wealth }) => wealth.get(day) ?? 0)))),
      riyals(middle(group.map(({ spentUpgrades }) => Number(spentUpgrades)))),
      String(Math.round(middle(group.map(({ lostHours }) => lostHours)))),
    ];
  }),
);

// صافي كل نوع حركة على حسابات اللاعبين والشركات والأندية. التحويل بينهم صافيه صفر من نفسه.
const flows = await sql<{ kind: string; net: string }>`
  select t.kind, sum(p.amount_minor)::text as net
    from ledger_postings p
    join ledger_accounts a on a.id = p.account_id
    join ledger_transactions t on t.id = p.transaction_id
    join worlds w on w.id = a.world_id and w.code = 'main'
   where a.currency = 'SAR' and a.kind in ('customer', 'company', 'club')
   group by 1 having sum(p.amount_minor) <> 0
`.execute(db);
const sides = flows.rows
  .map(({ kind, net }) => ({ kind, net: Number(net) }))
  .sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
for (const [title, sign] of [
  ['مصادر العملة: دخلت على اللاعبين والشركات', 1],
  ['مصارف العملة: طلعت منهم', -1],
] as const) {
  lines.push(`#### ${title}`, '');
  table(
    ['الحركة', 'المجموع بالريال', 'لكل لاعب باليوم'],
    sides
      .filter(({ net }) => net * sign > 0)
      .slice(0, 14)
      .map(({ kind, net }) => [
        `\`${kind}\``,
        riyals(Math.abs(net)),
        riyals(Math.abs(net) / players.length / DAYS),
      ]),
  );
}

/* الجوائز ما تدخل المحاكاة، لأنها تتبع عدد اللاعبين الفعلي. نقيس حجمها على الدخل العادي. */
/** أيام الدورة الوحدة، نفس حساب صفحة الاقتصاد في لوحة الإدارة. */
const CYCLE_DAYS = { daily: 1, weekly: 7, monthly: 365 / 12, yearly: 365 } as const;
const prizes = CONTEST_CYCLES.map((cycle) => ({
  cycle,
  perDay: Number(CONTEST_PRIZES[cycle].poolMinor) / CYCLE_DAYS[cycle],
}));
const normal =
  sides.filter(({ net }) => net > 0).reduce((sum, { net }) => sum + net, 0) / players.length / DAYS;
const prizeDay = prizes.reduce((sum, { perDay }) => sum + perDay, 0);
lines.push('#### ضخ الجوائز مقابل الدخل العادي', '');
table(
  ['الفعالية', 'مجموع الجوائز', 'المتوسط لكل يوم'],
  prizes.map(({ cycle, perDay }) => [
    CONTEST_NAMES[cycle],
    riyals(Number(CONTEST_PRIZES[cycle].poolMinor)),
    riyals(perDay),
  ]),
);
lines.push(
  `الدخل العادي ${riyals(normal)} ريال لكل لاعب باليوم في هذه المحاكاة. الجوائز كلها ${riyals(prizeDay)} باليوم،`,
  `فتساوي الدخل العادي عند ${Math.round(prizeDay / normal).toLocaleString('en-US')} لاعب نشط، وتنزل لعُشره عند ${Math.round((prizeDay * 10) / normal).toLocaleString('en-US')}.`,
  '',
);

lines.push('#### العرض النقدي', '');
table(
  ['اليوم', 'المجموع عند اللاعبين والشركات', 'لكل لاعب'],
  money.map(({ day, supply }) => [String(day), riyals(supply), riyals(supply / players.length)]),
);

const tally = async (table: 'companies' | 'loans') => {
  const { rows } = await sql<{ status: string; count: number }>`
    select t.status, count(*)::int as count from ${sql.table(table)} t
      join worlds w on w.id = t.world_id and w.code = 'main'
     ${table === 'companies' ? sql`where t.founder_id is not null` : sql``}
     group by 1 order by 2 desc`.execute(db);
  return rows.map(({ status, count }) => `${count} ${status}`).join('، ') || 'ما فيه';
};
lines.push(
  `- الشركات: ${await tally('companies')}`,
  `- التمويلات: ${await tally('loans')}`,
  `- رفض متوقع من القواعد: ${[...refused].map(([code, count]) => `${count} ${code}`).join('، ') || 'ما فيه'}`,
  ...lab.errors.slice(0, 10).map((error) => `- خطأ خادم: ${error}`),
);

const report = lines.join('\n');
console.log(report);
console.log(`\nزمن التشغيل ${Math.round((Date.now() - began) / 1000)} ث`);
if (OUTPUT !== undefined) writeFileSync(OUTPUT, `${report}\n`);
const failed = lab.errors.length > 0;
await lab.stop();
process.exit(failed ? 1 : 0);
