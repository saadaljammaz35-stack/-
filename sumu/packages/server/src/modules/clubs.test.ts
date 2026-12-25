import { randomUUID } from 'node:crypto';
import type { ClubDto, ClubPersonDto } from '@sumu/contracts';
import { describe, expect, it } from 'vitest';
import { transact } from '../db/tx.ts';
import { once, useBusiness } from '../testing/business.ts';
import { PASSWORD, rejection, type TestPlayer, useWorld } from '../testing/index.ts';
import { createAdmin } from './admin.ts';
import { runDueJobs } from './jobs.ts';
import { post, systemAccountId } from './ledger.ts';

const world = useWorld();
const { work, found } = useBusiness(world);
const code = async (promise: Promise<unknown>) => (await rejection(promise)).code;
const HOUR = 3_600_000;
const LICENCE = '2000000';

let names = 0;
const clubName = () =>
  `نادي ${['الوادي', 'الجبل', 'الموج', 'النخل', 'السدر', 'الغيم'][names % 6]} ${++names}`;

/** يمشي الساعة إلى وقت محدد بخطوات والعامل شغّال. */
async function until(at: Date, stepHours = 1) {
  while (world.clock.now() < at) {
    const left = (at.getTime() - world.clock.now().getTime()) / 1_000;
    world.clock.advance({ seconds: Math.min(left, stepHours * 3_600) });
    await work();
  }
}
/** التاسعة مساءً الجاية بالرياض ودقيقة بعدها. */
const nextNine = () => {
  const now = world.clock.now().getTime();
  const nine = Math.floor(now / 86_400_000) * 86_400_000 + 18 * HOUR;
  return new Date((nine > now ? nine : nine + 86_400_000) + 60_000);
};

const read = (player: TestPlayer, id: string) => player.api('club', { params: { id } });
const team = (player: TestPlayer, id: string) => player.api('team', { params: { id } });
const balance = (page: ClubDto) => BigInt(page.desk!.money.balanceMinor);

async function newClub(
  owner: TestPlayer,
  {
    capitalMinor = 30_000_000n,
    discipline = 'arena' as 'football' | 'arena' | 'strike' | 'pitch',
  } = {},
) {
  const { id } = await owner.api(
    'foundClub',
    {
      body: {
        name: clubName(),
        crest: 'falcon',
        colour: '#0B7A5E',
        discipline,
        capitalMinor: capitalMinor.toString(),
        licenceMinor: LICENCE,
      },
    },
    once(),
  );
  await work();
  const page = await read(owner, id);
  return { id, teamId: page.teams[0]!.id, page };
}
const market = async (
  player: TestPlayer,
  query: {
    role: 'player' | 'coach' | 'physio' | 'scout';
    discipline?: 'football' | 'arena' | 'strike' | 'pitch';
    source?: 'free' | 'real' | 'clubs';
    clubId?: string;
  },
) => (await player.api('clubMarket', { query: { source: 'free', ...query } })).items;
const sign = (owner: TestPlayer, clubId: string, person: ClubPersonDto, days = 30, extra = {}) =>
  owner.api(
    'signPerson',
    {
      params: { id: clubId },
      body: {
        personId: person.id,
        wageMinor: person.wageMinor,
        signingMinor: person.signingMinor,
        days,
        ...extra,
      },
    },
    once(),
  );
/** يوقّع عدد من لاعبي السوق الأرخص. */
async function fill(owner: TestPlayer, clubId: string, count: number, days = 30) {
  const free = await market(owner, { role: 'player', discipline: 'arena' });
  const picks = free.slice(-count).map((row) => row.person);
  for (const person of picks) await sign(owner, clubId, person, days);
  return picks;
}
const books = async (clubId: string) =>
  world.db
    .selectFrom('club_books')
    .select(['day_key', 'line', 'amount_minor'])
    .where('club_id', '=', clubId)
    .execute();
const lineOf = async (clubId: string, line: string) =>
  (await books(clubId))
    .filter((row) => row.line === line)
    .reduce((sum, row) => sum + row.amount_minor, 0n);
const athlete = (player: TestPlayer) =>
  player.api('startAthlete', { body: { discipline: 'arena', position: 'mid' } }, once());

/** يفضي خزينة النادي إلا مبلغ محدد، بقيد متوازن مع السوق. */
async function drain(clubId: string, keepMinor: bigint) {
  await transact(world.deps, async (trx) => {
    const row = await trx
      .selectFrom('clubs as c')
      .innerJoin('ledger_accounts as l', 'l.id', 'c.ledger_account_id')
      .select(['l.id', 'l.balance_minor', 'c.world_id'])
      .where('c.id', '=', clubId)
      .executeTakeFirstOrThrow();
    const gap = keepMinor - row.balance_minor;
    await post(trx, world.deps, {
      worldId: row.world_id,
      kind: 'transfer',
      dedupeKey: `test:${randomUUID()}`,
      currency: 'SAR',
      occurredAt: world.clock.now(),
      postings: [
        { accountId: row.id, amountMinor: gap, entryKind: 'club_expense' },
        {
          accountId: await systemAccountId(trx, row.world_id, 'market', 'SAR'),
          amountMinor: -gap,
          entryKind: 'system',
        },
      ],
    });
  });
}

describe('التأسيس والخزينة', () => {
  it('يأسس نادي مرة وحدة مهما تكرر الطلب، ورسم الرخصة ورأس المال يطلعون من حسابه', async () => {
    const owner = await world.player('مؤسس', 60_000_000n);
    const name = clubName();
    const body = {
      name,
      crest: 'palm',
      colour: '#0B7A5E',
      discipline: 'football' as const,
      capitalMinor: '10000000',
      licenceMinor: LICENCE,
    };
    const key = once();
    const [a, b] = await Promise.all([
      owner.api('foundClub', { body }, key),
      owner.api('foundClub', { body }, key),
    ]);
    expect(a.id).toBe(b.id);
    expect(await world.balance(owner)).toBe(48_000_000n);
    const page = await read(owner, a.id);
    expect(page.desk!.money.balanceMinor).toBe('10000000');
    expect(page.role).toBe('owner');
    expect(page.teams).toHaveLength(1);
    expect(
      await code(owner.api('foundClub', { body: { ...body, name: clubName() } }, once())),
    ).toBe('LIMIT_REACHED');

    const other = await world.player('مؤسس ثاني', 60_000_000n);
    expect(await code(other.api('foundClub', { body }, once()))).toBe('NAME_TAKEN');
    expect(await code(other.api('foundClub', { body: { ...body, name: 'المشرف' } }, once()))).toBe(
      'NAME_NOT_ALLOWED',
    );
    expect(
      await code(
        other.api('foundClub', { body: { ...body, name: clubName(), licenceMinor: '1' } }, once()),
      ),
    ).toBe('PRICE_CHANGED');
    expect(
      await code(
        other.api(
          'foundClub',
          { body: { ...body, name: clubName(), capitalMinor: '100' } },
          once(),
        ),
      ),
    ).toBe('AMOUNT_TOO_SMALL');

    // الزائر يشوف النادي بدون مكتب إدارته.
    const seen = await read(other, a.id);
    expect(seen.role).toBeNull();
    expect(seen.desk).toBeNull();
    expect((await other.api('clubList', { query: { q: name } })).items).toHaveLength(1);
    const { items } = await other.api('news', { query: { topic: 'club' } });
    expect(items.some((item) => item.title.includes(name))).toBe(true);
  });

  it('الإيداع والسحب مرة وحدة، والسحب يبقي احتياط ثلاث أيام', async () => {
    const owner = await world.player('ممول', 60_000_000n);
    const { id } = await newClub(owner, { capitalMinor: 10_000_000n });
    const key = once();
    const deposit = { params: { id }, body: { direction: 'in' as const, amountMinor: '500000' } };
    await Promise.all([owner.api('fundClub', deposit, key), owner.api('fundClub', deposit, key)]);
    const page = await read(owner, id);
    expect(balance(page)).toBe(10_500_000n);

    const reserve = BigInt(page.desk!.money.dailyCostMinor) * 3n;
    expect(reserve).toBeGreaterThan(0n);
    const out = (amount: bigint) =>
      owner.api(
        'fundClub',
        { params: { id }, body: { direction: 'out', amountMinor: amount.toString() } },
        once(),
      );
    expect(await code(out(10_500_000n - reserve + 1n))).toBe('CLUB_RESERVE');
    expect(balance(await out(10_500_000n - reserve))).toBe(reserve);

    const stranger = await world.player('غريب');
    expect(
      await code(
        stranger.api(
          'fundClub',
          { params: { id }, body: { direction: 'out', amountMinor: '100' } },
          once(),
        ),
      ),
    ).toBe('FORBIDDEN');
  });

  it('توسعة الملعب تاخذ وقتها، والتذكرة لها حدود', async () => {
    const owner = await world.player('موسّع', 90_000_000n);
    const { id, page } = await newClub(owner);
    const next = page.venue.next!;
    const upgrade = (level = next.level, costMinor = next.costMinor) =>
      owner.api(
        'upgradeClub',
        { params: { id }, body: { facility: 'venue', level, costMinor } },
        once(),
      );
    expect(await code(upgrade(next.level, '1'))).toBe('PRICE_CHANGED');
    const building = await upgrade();
    expect(building.venue.level).toBe(1);
    expect(building.venue.readyAt).not.toBeNull();
    expect(await code(upgrade())).toBe('ASSET_BUSY');
    await until(new Date(world.clock.now().getTime() + next.hours * HOUR + 60_000));
    const done = await read(owner, id);
    expect(done.venue.level).toBe(2);
    expect(done.capacity).toBeGreaterThan(page.capacity);

    const price = (ticketMinor: string) =>
      owner.api('updateClub', { params: { id }, body: { ticketMinor } });
    expect(await code(price('100000'))).toBe('AMOUNT_OUT_OF_RANGE');
    expect((await price('2000')).ticketMinor).toBe('2000');
  });
});

describe('العقود', () => {
  it('التوقيع يترتب عليه راتب يومي ينصرف مرة وحدة ولو اشتغل عاملين، وفسخه يدفع تعويضه', async () => {
    const owner = await world.player('مدير عقود', 60_000_000n);
    const { id, teamId } = await newClub(owner);
    const { person } = (await market(owner, { role: 'player', discipline: 'arena' }))[0]!;
    expect(await code(sign(owner, id, person, 30, { wageMinor: '1' }))).toBe('WAGE_REFUSED');
    expect(await code(sign(owner, id, person, 30, { signingMinor: '1' }))).toBe('PRICE_CHANGED');
    expect(await code(sign(owner, id, person, 31))).toBe('VALIDATION');
    // يوقّع مع بداية يوم مالي عشان يكون المستحق أجر يوم كامل.
    await until(nextNine());
    const before = balance(await read(owner, id));
    const signedAt = world.clock.now();
    const page = await sign(owner, id, person);
    expect(before - balance(page)).toBe(BigInt(person.signingMinor));
    const [member] = (await team(owner, teamId)).squad;
    expect(member!.contract).toMatchObject({ status: 'active', wageMinor: person.wageMinor });
    // عقده ساري، فما يقدر نادي ثاني يوقعه من السوق.
    const rival = await world.player('منافس', 60_000_000n);
    const other = await newClub(rival);
    expect(await code(sign(rival, other.id, person))).toBe('SOLD_OUT');

    await until(new Date(nextNine().getTime() - 120_000));
    expect(await lineOf(id, 'wages')).toBe(0n);
    world.clock.advance({ minutes: 3 });
    await Promise.all([
      runDueJobs(world.deps, 'w1', 500),
      runDueJobs(world.deps, 'w2', 500),
      runDueJobs(world.deps, 'w3', 500),
    ]);
    await work();
    const wage = -(await lineOf(id, 'wages'));
    const nine = Math.floor(world.clock.now().getTime() / 86_400_000) * 86_400_000 + 18 * HOUR;
    const share = (BigInt(person.wageMinor) * BigInt(nine - signedAt.getTime())) / 86_400_000n;
    expect(wage - share).toBeLessThanOrEqual(1n);
    expect(share - wage).toBeLessThanOrEqual(1n);

    const [now] = (await team(owner, teamId)).squad;
    const buyout = BigInt(now!.contract.buyoutMinor);
    // نص الأجر المتبقي تقريباً، فما يقدر يفسخه ببلاش.
    expect(buyout).toBeGreaterThan(BigInt(person.wageMinor) * 10n);
    const end = (buyoutMinor: bigint, key = once()) =>
      owner.api(
        'endContract',
        { params: { id: now!.contract.id }, body: { buyoutMinor: buyoutMinor.toString() } },
        key,
      );
    expect(await code(end(buyout - 1n))).toBe('PRICE_CHANGED');
    const treasury = balance(await read(owner, id));
    const key = once();
    await Promise.all([end(buyout, key), end(buyout, key)]);
    const after = await read(owner, id);
    const paid = treasury - balance(after);
    expect(paid).toBeGreaterThanOrEqual(buyout);
    expect(paid - buyout).toBeLessThan(BigInt(person.wageMinor));
    expect((await team(owner, teamId)).squad).toHaveLength(0);
    expect(await code(end(buyout))).toBe('STAGE_PASSED');

    // بعد الفسخ ما ينزل عليه راتب جديد.
    const settled = await lineOf(id, 'wages');
    await until(nextNine(), 6);
    expect(await lineOf(id, 'wages')).toBe(settled);
  });

  it('خزينة فاضية: الراتب يتراكم ويوقف التوقيع، والإيداع يسدد، وثلاث أيام بدون راتب يمشي اللاعب', async () => {
    const owner = await world.player('مفلس', 60_000_000n);
    const { id, teamId } = await newClub(owner);
    await until(nextNine());
    const picks = await fill(owner, id, 2);
    await drain(id, 0n);
    await until(nextNine(), 3);
    const late = await read(owner, id);
    const daily = picks.reduce((sum, person) => sum + BigInt(person.wageMinor), 0n);
    expect(BigInt(late.desk!.money.owedMinor)).toBeGreaterThan((daily * 9n) / 10n);
    const { items } = await owner.api('notifications', { query: {} });
    expect(items.some((item) => item.kind === 'club_unpaid')).toBe(true);
    const [free] = await market(owner, { role: 'player', discipline: 'arena' });
    expect(await code(sign(owner, id, free!.person))).toBe('CLUB_UNPAID');

    // إيداع يغطي المتأخر، ويتصفى بأول يوم مالي بعده.
    await owner.api(
      'fundClub',
      { params: { id }, body: { direction: 'in', amountMinor: '2000000' } },
      once(),
    );
    await until(nextNine(), 6);
    expect((await read(owner, id)).desk!.money.owedMinor).toBe('0');

    await drain(id, 0n);
    for (let day = 0; day < 4; day += 1) await until(nextNine(), 6);
    expect((await team(owner, teamId)).squad).toHaveLength(0);
    const ended = await world.db
      .selectFrom('club_contracts')
      .select(['status', 'closed_by'])
      .where('club_id', '=', id)
      .execute();
    expect(new Set(ended.map((row) => row.closed_by))).toEqual(new Set(['unpaid']));
  });

  it('العقد ينتهي بمدته، والتمديد مع لاعب النظام فوري بأجره الجديد', async () => {
    const owner = await world.player('ممدد', 60_000_000n);
    const { id, teamId } = await newClub(owner);
    const [first, second] = await fill(owner, id, 2, 7);
    const squad = (await team(owner, teamId)).squad;
    const row = squad.find(({ person }) => person.id === first!.id)!;
    const raise = (BigInt(row.person.wageMinor) * 2n).toString();
    const renewed = await owner.api(
      'renewContract',
      { params: { id: row.contract.id }, body: { wageMinor: raise, days: 30 } },
      once(),
    );
    expect(renewed.wageMinor).toBe(raise);
    for (let day = 0; day < 8; day += 1) await until(nextNine(), 12);
    const left = (await team(owner, teamId)).squad.map(({ person }) => person.id);
    expect(left).toEqual([first!.id]);
    const over = await world.db
      .selectFrom('club_contracts')
      .select(['status', 'closed_by'])
      .where('person_id', '=', second!.id)
      // نفس اللاعب ممكن يكون مر على نادي ثاني قبل في هذا الملف.
      .where('club_id', '=', id)
      .executeTakeFirstOrThrow();
    expect(over).toEqual({ status: 'ended', closed_by: 'term' });
  });
});

describe('الطاقم والراعي', () => {
  it('الأخصائي يرجّع اللياقة أسرع، والكشاف يضيّق تقدير الموهبة', async () => {
    const growth = async (withPhysio: boolean) => {
      const owner = await world.player(withPhysio ? 'نادي بأخصائي' : 'نادي بدونه', 60_000_000n);
      const { id, teamId } = await newClub(owner);
      await fill(owner, id, 2);
      if (withPhysio) {
        const [best] = await market(owner, { role: 'physio' });
        await sign(owner, id, best!.person);
      }
      const ids = (await team(owner, teamId)).squad.map(({ person }) => person.id);
      await world.db
        .updateTable('club_people')
        .set({ fitness: 3_000 })
        .where('id', 'in', ids)
        .execute();
      await until(nextNine());
      const { squad } = await team(owner, teamId);
      return { owner, id, fitness: squad.map(({ person }) => person.fitness) };
    };
    const [plain, helped] = [await growth(false), await growth(true)];
    expect(Math.min(...helped.fitness)).toBeGreaterThan(Math.max(...plain.fitness));

    const { owner, id } = helped;
    const spread = async () => {
      const [row] = await market(owner, { role: 'player', discipline: 'arena', clubId: id });
      const [low, high] = row!.person.potential;
      return high - low;
    };
    const wide = await spread();
    const [scout] = await market(owner, { role: 'scout' });
    await sign(owner, id, scout!.person);
    expect(await spread()).toBeLessThan(wide);
  });
});

describe('اللاعب الحقيقي', () => {
  it('يسجل ويتمرن مرة باليوم، ويوقع بموافقته، وراتبه ينزل بحسابه', async () => {
    const [owner, player] = [
      await world.player('رئيس النادي', 60_000_000n),
      await world.player('سلطان'),
    ];
    const { id, teamId } = await newClub(owner);
    const started = await athlete(player);
    expect(started.person.name).toBe('سلطان');
    expect(await code(athlete(player))).toBe('STAGE_PASSED');
    const trained = await player.api('trainAthlete', {}, once());
    expect(trained.person.skill).toBeGreaterThan(started.person.skill);
    expect(await code(player.api('trainAthlete', {}, once()))).toBe('TOO_SOON');

    const [listed] = (await market(owner, { role: 'player', discipline: 'arena', source: 'real' }))
      .map((row) => row.person)
      .filter((row) => row.id === started.person.id);
    expect(listed!.player?.publicNo).toBe(player.publicNo);
    const wage = BigInt(listed!.wageMinor);
    // عرض أعلى من خمس أضعاف مستواه مرفوض، عشان ما يصير طريق لتمرير فلوس.
    expect(await code(sign(owner, id, listed!, 30, { wageMinor: (wage * 6n).toString() }))).toBe(
      'AMOUNT_OUT_OF_RANGE',
    );
    await until(nextNine());
    const signingMinor = (BigInt(listed!.valueMinor) / 4n).toString();
    await sign(owner, id, listed!, 30, { signingMinor });
    expect(await code(sign(owner, id, listed!, 30, { signingMinor }))).toBe('APPLIED_BEFORE');
    // قبل موافقته ما يخصم من النادي شي ولا يدخل الفريق.
    expect((await team(owner, teamId)).squad).toHaveLength(0);
    const [offer] = (await player.api('clubs', {})).athlete!.offers;
    const stranger = await world.player('متطفل');
    const answer = (who: TestPlayer, accept = true) =>
      who.api('answerContract', { params: { id: offer!.id }, body: { accept } }, once());
    expect(await code(answer(stranger))).toBe('NOT_FOUND');
    const mine = await answer(player);
    expect(mine.contract?.status).toBe('active');
    expect(await world.balance(player)).toBe(BigInt(signingMinor));
    expect((await team(owner, teamId)).squad.map(({ person }) => person.name)).toEqual(['سلطان']);
    // ما ينباع لأحد بدون رضاه.
    expect(
      await code(
        owner.api(
          'sellPerson',
          { params: { id: offer!.id }, body: { priceMinor: listed!.valueMinor } },
          once(),
        ),
      ),
    ).toBe('NOT_SUITABLE');

    await until(nextNine(), 6);
    const got = (await world.balance(player)) - BigInt(signingMinor);
    expect(got).toBeGreaterThan((wage * 9n) / 10n);
    expect(got).toBeLessThanOrEqual(wage);

    // تركه بمنتصف العقد يرجع باقي المقدم.
    const before = await world.balance(player);
    await player.api('leaveClub', { params: { id: offer!.id } }, once());
    const back = before - (await world.balance(player));
    expect(back).toBeGreaterThan((BigInt(signingMinor) * 8n) / 10n);
    expect(back).toBeLessThan(BigInt(signingMinor));
    expect((await player.api('clubs', {})).athlete!.contract).toBeNull();
  });
});

describe('المباريات والبطولات', () => {
  it('البطولة التجريبية: النتيجة ما تنكشف قبل وقتها ولا تنحسب مرتين، والجائزة مرة وحدة', async () => {
    const owner = await world.player('بطل', 60_000_000n);
    const { id, teamId } = await newClub(owner);
    const enter = () => owner.api('enterTrial', { params: { id: teamId } }, once());
    expect(await code(enter())).toBe('NO_STAFF');
    await fill(owner, id, 5);
    const card = await enter();
    expect(card).toMatchObject({ kind: 'trial', status: 'open', teams: 1, mine: true });
    expect(await code(enter())).toBe('TOO_SOON');

    const page = () => owner.api('tournament', { params: { id: card.id } });
    await until(new Date(card.startsAt), 0.25);
    world.clock.advance({ seconds: 30 });
    await work();
    const drawn = await page();
    expect(drawn.table).toHaveLength(4);
    expect(drawn.matches).toHaveLength(6);
    const mine = drawn.matches.find((row) => row.mine !== null)!;
    const live = await owner.api('match', { params: { id: mine.id } });
    expect(live.match.status).toBe('live');
    expect(live.sides).toHaveLength(2);
    const stored = await world.db
      .selectFrom('club_matches')
      .select(['events', 'home_score', 'away_score'])
      .where('id', '=', mine.id)
      .executeTakeFirstOrThrow();
    // الباقي من الأحداث محفوظ بالخادم وما يوصل لأحد قبل دقيقته.
    expect(stored.events!.length).toBeGreaterThan(live.events.length);
    expect(live.events.every((event) => new Date(event.at) <= world.clock.now())).toBe(true);
    expect(drawn.table.every((row) => row.played === 0)).toBe(true);

    const [home, away] = [mine.home.rating, mine.away.rating];
    world.clock.advance({ minutes: 10 });
    await Promise.all(['w1', 'w2', 'w3', 'w4'].map((name) => runDueJobs(world.deps, name, 500)));
    await work();
    const done = await owner.api('match', { params: { id: mine.id } });
    expect(done.match).toMatchObject({
      status: 'done',
      homeScore: stored.home_score,
      awayScore: stored.away_score,
    });
    expect(done.ratingChange).not.toBeNull();
    const own = await team(owner, teamId);
    const mySide = mine.mine === 'home' ? 1 : -1;
    expect(own.team.rating).toBe((mySide === 1 ? home : away) + mySide * done.ratingChange!);
    const people = own.squad.map(({ person }) => person);
    expect(people.every((person) => person.matches === 1)).toBe(true);
    // النتيجة نهائية حتى على مستوى القاعدة.
    await expect(
      world.db
        .updateTable('club_matches')
        .set({ home_score: 99 })
        .where('id', '=', mine.id)
        .execute(),
    ).rejects.toThrow();

    await until(new Date(new Date(card.endsAt).getTime() + 60_000), 0.5);
    await Promise.all(['w1', 'w2', 'w3'].map((name) => runDueJobs(world.deps, name, 500)));
    const over = await page();
    expect(over.card.status).toBe('done');
    expect(over.table.every((row) => row.played === 3)).toBe(true);
    const place = over.table.find((row) => row.mine)!;
    expect(await lineOf(id, 'prize')).toBe(BigInt(place.prizeMinor));
    const postings = await world.db
      .selectFrom('ledger_transactions')
      .select('dedupe_key')
      .where('kind', '=', 'club_prize')
      .where('dedupe_key', 'like', `%${teamId}`)
      .execute();
    expect(postings).toHaveLength(BigInt(place.prizeMinor) > 0n ? 1 : 0);
    // تدخلها من بكرة.
    const again = (await team(owner, teamId)).trialAt!;
    expect(new Date(again).getTime() - world.clock.now().getTime()).toBeLessThanOrEqual(24 * HOUR);
  });

  it('الدوري: القرعة مرة، والتذاكر والرعاة ونقاط الصدارة تنحسب، والموسم ينقفل بترتيبه', async () => {
    const owner = await world.player('مالك الدوري', 90_000_000n);
    const { id, teamId } = await newClub(owner);
    await fill(owner, id, 6, 60);
    const [offer] = (await read(owner, id)).desk!.offers;
    const sponsored = await owner.api(
      'takeSponsor',
      { params: { id }, body: { key: offer!.key } },
      once(),
    );
    expect(sponsored.sponsors).toHaveLength(1);
    const { leagueAt } = await team(owner, teamId);
    await until(new Date(new Date(leagueAt).getTime() + 16 * 60_000), 3);
    await Promise.all(['w1', 'w2'].map((name) => runDueJobs(world.deps, name, 500)));
    const league = (await team(owner, teamId)).team.league!;
    expect(league.of).toBe(8);
    const page = () => owner.api('tournament', { params: { id: league.id } });
    const start = await page();
    expect(start.matches).toHaveLength(28);
    expect(start.matches.filter((row) => row.mine !== null)).toHaveLength(7);
    // كل فريق يلعب مرة بكل جولة.
    for (let round = 1; round <= 7; round += 1) {
      const teams = start.matches
        .filter((row) => row.round === round)
        .flatMap((row) => [row.home.id, row.away.id]);
      expect(new Set(teams).size).toBe(8);
    }
    const { count } = await world.db
      .selectFrom('tournaments')
      .select((eb) => eb.fn.countAll<bigint>().as('count'))
      .where('kind', '=', 'league')
      .where('discipline', '=', 'arena')
      .executeTakeFirstOrThrow();
    expect(Number(count)).toBe(1);

    await until(new Date(new Date(start.card.endsAt).getTime() + 5 * 60_000), 4);
    await work();
    const over = await page();
    expect(over.card.status).toBe('done');
    expect(over.table.map((row) => row.place)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(over.table.every((row) => row.played === 7)).toBe(true);
    const mine = over.table.find((row) => row.mine)!;
    expect(await lineOf(id, 'prize')).toBe(BigInt(mine.prizeMinor));
    const games = over.matches.filter((row) => row.mine === 'home');
    const gates = await Promise.all(
      games.map((row) => owner.api('match', { params: { id: row.id } })),
    );
    const gate = gates.reduce((sum, row) => sum + BigInt(row.gateMinor ?? 0), 0n);
    expect(gate).toBeGreaterThan(0n);
    expect(await lineOf(id, 'gate')).toBe(gate);
    expect(await lineOf(id, 'sponsor')).toBeGreaterThan(BigInt(offer!.dailyMinor));
    // مكافأة الراعي عن كل فوز بالدوري، ومرة وحدة لكل مباراة.
    const contract = await world.db
      .selectFrom('club_sponsors')
      .select(['days', 'closed_at'])
      .where('club_id', '=', id)
      .executeTakeFirstOrThrow();
    const wins = over.matches.filter((row) => {
      // العقد اللي خلصت مدته ما يدفع عن مباريات بعده.
      if (row.mine === null || (contract.closed_at ?? Infinity) < new Date(row.kickoffAt)) {
        return false;
      }
      const lead = (row.homeScore ?? 0) - (row.awayScore ?? 0);
      return row.mine === 'home' ? lead > 0 : lead < 0;
    }).length;
    const bonuses = await world.db
      .selectFrom('ledger_transactions as t')
      .innerJoin('ledger_postings as p', 'p.transaction_id', 't.id')
      .innerJoin('clubs as c', 'c.ledger_account_id', 'p.account_id')
      .select('p.amount_minor')
      .where('c.id', '=', id)
      .where('t.dedupe_key', 'like', 'club-win:%')
      .execute();
    expect(bonuses.map((row) => row.amount_minor)).toEqual(
      Array<bigint>(BigInt(offer!.winMinor) > 0n ? wins : 0).fill(BigInt(offer!.winMinor)),
    );
    // المعروض من تغير التصنيف يساوي صفر بمجموعه.
    const { items } = await owner.api('clubRanking', { query: { discipline: 'arena' } });
    expect(items.find((row) => row.id === teamId)?.mine).toBe(true);
    const tier = (await team(owner, teamId)).team.tier;
    expect(tier).toBe(mine.place <= 2 ? 'regional' : 'local');
    // الصدارة تتحدث كل خمس دقايق.
    world.clock.advance({ minutes: 6 });
    await work();
    const standing = await owner.api('leaders', { query: { category: 'clubs', scope: 'global' } });
    expect(standing.items.some((row) => row.player.publicNo === owner.publicNo)).toBe(true);
  }, 90_000);

  it('المدرب يغير تشكيلته وخطته، والإداري يرتب الفريق بدون ما يلمس الفلوس', async () => {
    const [owner, helper] = [await world.player('مالك', 60_000_000n), await world.player('إداري')];
    const { id, teamId } = await newClub(owner);
    const picks = await fill(owner, id, 6);
    const invite = { params: { id }, body: { publicNo: helper.publicNo, on: true } };
    expect((await owner.api('clubManager', invite)).desk!.managers[0]!.waiting).toBe(true);
    const change = (who: TestPlayer, body: object) =>
      who.api('setTeam', { params: { id: teamId }, body });
    expect(await code(change(helper, { arrange: true }))).toBe('FORBIDDEN');
    expect((await helper.api('clubs', {})).invites).toHaveLength(1);
    await helper.api('answerClubInvite', { params: { id }, body: { accept: true } });
    const arranged = await change(helper, { arrange: true, style: 'attack', training: 'hard' });
    expect(arranged).toMatchObject({ canManage: true, style: 'attack', training: 'hard' });
    expect(arranged.slots.every((slot) => slot.personId !== null)).toBe(true);
    const bench = picks.find((person) => !arranged.slots.some((s) => s.personId === person.id))!;
    const swapped = await change(helper, { lineup: [{ slot: 0, personId: bench.id }] });
    expect(swapped.slots[0]!.personId).toBe(bench.id);
    expect(
      await code(change(helper, { lineup: [0, 1].map((slot) => ({ slot, personId: bench.id })) })),
    ).toBe('VALIDATION');
    expect(
      await code(
        helper.api(
          'fundClub',
          { params: { id }, body: { direction: 'out', amountMinor: '100' } },
          once(),
        ),
      ),
    ).toBe('FORBIDDEN');
  });
});

describe('الانتقالات والرعاية', () => {
  it('الانتقال يحجز المبلغ، والقبول ينقل اللاعب والفلوس مرة، والضريبة للخزينة', async () => {
    const [seller, buyer, late] = [
      await world.player('بائع', 60_000_000n),
      await world.player('مشتري', 60_000_000n),
      await world.player('متأخر', 60_000_000n),
    ];
    const [a, b, c] = [await newClub(seller), await newClub(buyer), await newClub(late)];
    const [person] = await fill(seller, a.id, 1);
    const offerOf = (who: TestPlayer, clubId: string, feeMinor: bigint) =>
      who.api(
        'offerTransfer',
        {
          params: { id: clubId },
          body: {
            personId: person!.id,
            feeMinor: feeMinor.toString(),
            wageMinor: person!.wageMinor,
            days: 30,
          },
        },
        once(),
      );
    const value = BigInt(person!.valueMinor);
    expect(await code(offerOf(buyer, b.id, value * 4n))).toBe('AMOUNT_OUT_OF_RANGE');
    expect(await code(offerOf(seller, a.id, value))).toBe('NOT_SUITABLE');
    const before = {
      seller: balance(await read(seller, a.id)),
      buyer: balance(await read(buyer, b.id)),
      late: balance(await read(late, c.id)),
    };
    const sent = await offerOf(buyer, b.id, value);
    await offerOf(late, c.id, value / 2n);
    expect(await code(offerOf(buyer, b.id, value))).toBe('APPLIED_BEFORE');
    const transfer = sent.desk!.transfers[0]!;
    const incoming = (await read(seller, a.id)).desk!.transfers;
    expect(incoming).toHaveLength(2);
    expect(incoming.every((row) => row.incoming)).toBe(true);
    const answer = (who: TestPlayer, accept: boolean, transferId = transfer.id) =>
      who.api('answerTransfer', { params: { id: transferId }, body: { accept } }, once());
    expect(await code(answer(buyer, true))).toBe('FORBIDDEN');
    const second = incoming.find((row) => row.id !== transfer.id)!;
    // قبول العرضين بنفس اللحظة: اللاعب يروح لواحد بس.
    const results = await Promise.allSettled([
      answer(seller, true),
      answer(seller, true, second.id),
    ]);
    expect(results.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    const won = results[0]!.status === 'fulfilled';
    const fee = won ? value : value / 2n;
    const [toSeller, toBuyer, toLate] = [
      await read(seller, a.id),
      await read(buyer, b.id),
      await read(late, c.id),
    ];
    const wages = -(await lineOf(a.id, 'wages'));
    expect(balance(toSeller)).toBe(before.seller + fee - (fee * 500n) / 10_000n - wages);
    expect(balance(toBuyer)).toBe(won ? before.buyer - fee : before.buyer);
    expect(balance(toLate)).toBe(won ? before.late : before.late - fee);
    expect((await team(won ? buyer : late, won ? b.teamId : c.teamId)).squad).toHaveLength(1);
    expect((await team(seller, a.teamId)).squad).toHaveLength(0);
    const holds = await world.db
      .selectFrom('ledger_holds')
      .select('status')
      .where('source_key', 'like', 'club-transfer:%')
      .execute();
    expect(holds.map((row) => row.status).sort()).toEqual(['captured', 'released']);
  });

  it('بيع لاعب لنادي خارجي: السعر المعروض بالضبط، ومرة وحدة مهما تكرر الطلب', async () => {
    const owner = await world.player('مالك يبيع', 60_000_000n);
    const { id, teamId } = await newClub(owner);
    const [person] = await fill(owner, id, 1);
    const [coach] = await market(owner, { role: 'coach', discipline: 'arena' });
    await sign(owner, id, coach!.person);
    const members = [...(await team(owner, teamId)).squad, ...(await read(owner, id)).desk!.staff];
    const mine = members.find((member) => member.person.id === person!.id)!;
    const staff = members.find((member) => member.person.id === coach!.person.id)!;
    expect(mine.abroadMinor).not.toBeNull();
    expect(staff.abroadMinor).toBeNull();
    const price = BigInt(mine.abroadMinor!);
    const sell = (contractId: string, priceMinor: bigint, key = once()) =>
      owner.api(
        'sellPerson',
        { params: { id: contractId }, body: { priceMinor: priceMinor.toString() } },
        key,
      );
    expect(await code(sell(mine.contract.id, price + 1n))).toBe('PRICE_CHANGED');
    expect(await code(sell(staff.contract.id, price))).toBe('NOT_SUITABLE');
    const before = balance(await read(owner, id));
    const key = once();
    await sell(mine.contract.id, price, key);
    await sell(mine.contract.id, price, key);
    const after = await read(owner, id);
    expect(balance(after)).toBe(before + price);
    expect(await lineOf(id, 'transfer_in')).toBe(price);
    expect((await team(owner, teamId)).squad).toHaveLength(0);
    expect(await code(sell(mine.contract.id, price))).toBe('STAGE_PASSED');
  });

  it('عرض انتقال بدون رد ينتهي بيوم ويفك مبلغه', async () => {
    const [seller, buyer] = [
      await world.player('بائع صامت', 60_000_000n),
      await world.player('مشتري منتظر', 60_000_000n),
    ];
    const [a, b] = [await newClub(seller), await newClub(buyer)];
    const [person] = await fill(seller, a.id, 1);
    await buyer.api(
      'offerTransfer',
      {
        params: { id: b.id },
        body: {
          personId: person!.id,
          feeMinor: person!.valueMinor,
          wageMinor: person!.wageMinor,
          days: 30,
        },
      },
      once(),
    );
    const held = () =>
      world.db
        .selectFrom('clubs as c')
        .innerJoin('ledger_accounts as l', 'l.id', 'c.ledger_account_id')
        .select('l.held_minor')
        .where('c.id', '=', b.id)
        .executeTakeFirstOrThrow();
    expect((await held()).held_minor).toBe(BigInt(person!.valueMinor));
    await until(new Date(world.clock.now().getTime() + 25 * HOUR), 5);
    expect((await held()).held_minor).toBe(0n);
    expect((await read(buyer, b.id)).desk!.transfers).toHaveLength(0);
  });

  it('رعاية شركة حقيقية: المبلغ ينحجز ثم يدخل الضمان، وينصرف يوم بيوم، والباقي يرجع لها', async () => {
    const [owner, sponsor] = [
      await world.player('صاحب نادي', 60_000_000n),
      await world.player('صاحب شركة', 90_000_000n),
    ];
    const { id } = await newClub(owner);
    const company = await found(sponsor, 'food', 20_000_000n);
    await work();
    const own = await found(owner, 'food', 5_000_000n);
    const offer = (who: TestPlayer, companyId: string) =>
      who.api(
        'offerSponsorship',
        { params: { id }, body: { companyId, dailyMinor: '50000', days: 5 } },
        once(),
      );
    expect(await code(offer(owner, own.id))).toBe('OWN_SIDE');
    expect(await code(offer(owner, company.id))).toBe('NOT_FOUND');
    const sent = await offer(sponsor, company.id);
    expect(sent.status).toBe('offered');
    const cash = async () => {
      const row = await world.db
        .selectFrom('companies as c')
        .innerJoin('ledger_accounts as l', 'l.id', 'c.ledger_account_id')
        .select(['l.balance_minor', 'l.held_minor'])
        .where('c.id', '=', company.id)
        .executeTakeFirstOrThrow();
      return [row.balance_minor, row.held_minor] as const;
    };
    const [start, held] = await cash();
    expect(held).toBe(250_000n);
    const answer = (accept: boolean) =>
      owner.api('answerSponsorship', { params: { id: sent.id! }, body: { accept } }, once());
    expect((await answer(true)).status).toBe('active');
    expect(await cash()).toEqual([start - 250_000n, 0n]);
    await until(nextNine(), 6);
    await until(nextNine(), 6);
    expect(await lineOf(id, 'sponsor')).toBe(100_000n);
    expect((await answer(false)).status).toBe('cancelled');
    expect((await cash())[0]).toBe(start - 100_000n);
  });
});

describe('الإقفال والإدارة', () => {
  it('إقفال النادي يعطي اللاعب الحقيقي حقه ويرجع الباقي للمالك', async () => {
    const [owner, player] = [await world.player('مقفل', 60_000_000n), await world.player('ضحية')];
    const { id } = await newClub(owner);
    await fill(owner, id, 2);
    const { person } = await athlete(player);
    await sign(owner, id, person, 30, { signingMinor: '0' });
    const [offer] = (await player.api('clubs', {})).athlete!.offers;
    await player.api(
      'answerContract',
      { params: { id: offer!.id }, body: { accept: true } },
      once(),
    );
    const treasury = balance(await read(owner, id));
    const cash = await world.balance(owner);
    const key = once();
    await Promise.all([
      owner.api('closeClub', { params: { id } }, key),
      owner.api('closeClub', { params: { id } }, key),
    ]);
    expect(await code(read(owner, id))).toBe('NOT_FOUND');
    const got = await world.balance(player);
    expect(got).toBeGreaterThan(0n);
    const back = (await world.balance(owner)) - cash;
    expect(back).toBeGreaterThan(0n);
    expect(back).toBeLessThan(treasury);
    const home = await player.api('clubs', {});
    expect(home.athlete!.contract).toBeNull();
    // يقدر يأسس من جديد بعد الإقفال.
    expect((await newClub(owner, { capitalMinor: 5_000_000n })).id).not.toBe(id);
  });

  it('حذف الحساب يقفل ناديه ويطلعه من فريقه بدون قيود معلقة', async () => {
    const [owner, player] = [
      await world.player('راحل', 60_000_000n),
      await world.player('لاعب راحل'),
    ];
    const { id, teamId } = await newClub(owner);
    const { person } = await athlete(player);
    await sign(owner, id, person, 30, { signingMinor: '0' });
    const [offer] = (await player.api('clubs', {})).athlete!.offers;
    await player.api(
      'answerContract',
      { params: { id: offer!.id }, body: { accept: true } },
      once(),
    );
    const leave = (who: TestPlayer) =>
      who.api('deleteAccount', { body: { password: PASSWORD, confirm: 'احذف حسابي' } }, once());
    await leave(player);
    expect((await team(owner, teamId)).squad).toHaveLength(0);
    await leave(owner);
    const row = await world.db
      .selectFrom('clubs as c')
      .innerJoin('ledger_accounts as l', 'l.id', 'c.ledger_account_id')
      .select(['c.status', 'l.balance_minor', 'l.held_minor'])
      .where('c.id', '=', id)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ status: 'closed', balance_minor: 0n, held_minor: 0n });
  });

  it('الإدارة تشوف الأندية وتغير اسم مخالف بسبب مسجل', async () => {
    const owner = await world.player('مخالف', 60_000_000n);
    const { id } = await newClub(owner);
    const login = async (role: 'content' | 'finance') => {
      const username = `clubstaff${role}`;
      await createAdmin(world.deps, {
        username,
        password: PASSWORD,
        name: 'مشرف',
        roles: [role],
        origin: 'dev',
      });
      const { token } = await world.api()('adminLogin', { body: { username, password: PASSWORD } });
      return world.api(token);
    };
    const staff = await login('content');
    const { items, stuck } = await staff('adminClubs', { query: {} });
    expect(items.some((row) => row.id === id)).toBe(true);
    expect(stuck).toBe(0);
    const body = { name: clubName(), reason: 'الاسم السابق مخالف' };
    expect(await code((await login('finance'))('adminRenameClub', { params: { id }, body }))).toBe(
      'FORBIDDEN',
    );
    await staff('adminRenameClub', { params: { id }, body });
    expect((await read(owner, id)).card.name).toBe(body.name);
    const { items: notes } = await owner.api('notifications', { query: {} });
    expect(notes.some((note) => note.kind === 'system')).toBe(true);
  });
});
