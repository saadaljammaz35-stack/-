/**
 * الصدارة (القسم 26): لقطة وحدة كل خمس دقائق بنفس اللحظة ونفس الصرف لكل اللاعبين، ومنها كل الفئات.
 *
 * الثروة من نفس حساب المدير المالي. ودائع عملاء بنك اللاعب ما تدخل، والبيع بين اللاعبين
 * والتحويلات ما تدخل ترتيب التجارة، فالصفقات الدائرية ما ترفع أحد.
 */
import type { LeaderRowDto, LeadersDto, StandingDto } from '@sumu/contracts';
import {
  type ContestCycle,
  contestPoints,
  LEADER_CATEGORIES,
  LEADER_HONOURS,
  type LeaderCategory,
  LEADERS,
  toRiyals,
  wealthTitle,
} from '@sumu/economy';
import { sql } from 'kysely';
import { json } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId, newReference } from '../util/ids.ts';
import { dayKey, recentDays } from './books.ts';
import { emit, notify } from './events.ts';
import { tally, type Wealth, wealthOf, wealthOfMany } from './finance.ts';
import { once } from './idempotency.ts';
import { headline } from './news.ts';
import { cardsById, type PlayerActor } from './players.ts';
import { setting } from './settings.ts';

const CHUNK = 400;
const PAGE = 50;
const EVENT_DAYS = 90;

/** فئة تحسبها وحدتها، مثل نقاط الأندية. */
export type LeaderSource = (
  db: DbOrTrx,
  worldId: string,
  now: Date,
) => Promise<Map<string, bigint>>;
const SOURCES = new Map<LeaderCategory, LeaderSource>();
export const registerLeaderSource = (category: LeaderCategory, source: LeaderSource): void => {
  SOURCES.set(category, source);
};

/** مبيعات الفروع لزباين المدينة آخر أسبوع، لكل مالك بقدر حصته. */
registerLeaderSource('trade', async (db, worldId, now) => {
  const rows = await db
    .selectFrom('branch_sales as d')
    .innerJoin('branches as b', 'b.id', 'd.branch_id')
    .innerJoin('companies as c', 'c.id', 'b.company_id')
    .innerJoin('company_shares as s', 's.company_id', 'c.id')
    .select(['s.holder_id', 's.shares', 'c.total_shares', 'c.currency'])
    .select((eb) => eb.fn.sum<bigint>('d.crowd_minor').as('sales'))
    .where('d.world_id', '=', worldId)
    .where('d.day_key', 'in', recentDays(now, 7))
    .where('s.holder_kind', '=', 'character')
    .groupBy(['c.id', 's.holder_id', 's.shares', 'c.total_shares', 'c.currency'])
    .execute();
  return tally(
    rows,
    (row) => row.holder_id,
    (row) => toRiyals((BigInt(row.sales) * row.shares) / row.total_shares, row.currency, now),
  );
});

registerLeaderSource('events', async (db, worldId, now) => {
  const rows = await db
    .selectFrom('contest_results as r')
    .innerJoin('contests as c', 'c.id', 'r.contest_id')
    .select(['r.character_id', 'r.place', 'c.cycle'])
    .where('c.world_id', '=', worldId)
    .where('c.cycle', '<>', 'practice')
    .where('c.ranked_at', '>', new Date(now.getTime() - EVENT_DAYS * 86_400_000))
    .where('r.place', 'is not', null)
    .execute();
  return tally(
    rows,
    (row) => row.character_id,
    (row) => BigInt(contestPoints(row.place ?? 0, row.cycle as ContestCycle)),
  );
});

/* ---------- اللقطة ---------- */

const assetOf = (wealth: Wealth, kind: string): bigint =>
  wealth.assets.find((item) => item.kind === kind)?.amountMinor ?? 0n;

interface Score {
  readonly category: LeaderCategory;
  readonly character: string;
  readonly city: string;
  readonly value: string;
}

/** كل القيم من معاملة قراءة وحدة ثابتة، فحوالة بين لاعبين وقت الحساب ما تنحسب مرتين. */
async function scoresOf(deps: Deps, worldId: string, now: Date): Promise<Score[]> {
  return deps.db
    .transaction()
    .setIsolationLevel('repeatable read')
    .setAccessMode('read only')
    .execute(async (db) => {
      const people = await db
        .selectFrom('characters')
        .select(['id', 'city_id'])
        .where('world_id', '=', worldId)
        .where('status', '=', 'active')
        .where('unranked', '=', false)
        .orderBy('id')
        .execute();
      const cities = new Map(people.map((row) => [row.id, row.city_id]));
      const scores: Score[] = [];
      const add = (category: LeaderCategory, character: string, value: bigint) => {
        const city = cities.get(character);
        if (value > 0n && city !== undefined) {
          scores.push({ category, character, city, value: value.toString() });
        }
      };
      for (let start = 0; start < people.length; start += CHUNK) {
        const ids = people.slice(start, start + CHUNK).map(({ id }) => id);
        for (const [id, wealth] of await wealthOfMany(db, ids, now)) {
          add('wealth', id, wealth.netMinor);
          add('companies', id, assetOf(wealth, 'companies'));
          add('property', id, assetOf(wealth, 'property'));
        }
      }
      for (const [category, source] of SOURCES) {
        for (const [id, value] of await source(db, worldId, now)) add(category, id, value);
      }
      return scores;
    });
}

export async function snapshotLeaders(trx: Trx, deps: Deps): Promise<void> {
  const now = deps.clock.now();
  const worlds = await trx.selectFrom('worlds').select('id').where('kind', '=', 'play').execute();
  for (const { id: worldId } of worlds) {
    const started = performance.now();
    const scores = await scoresOf(deps, worldId, now);
    const today = dayKey(now);
    // صف اللاعب ينكتب بس إذا تغيّر مركزه أو قيمته أو دخل يوم جديد.
    await sql`
      with scores as (
        select * from jsonb_to_recordset(cast(${JSON.stringify(scores)} as jsonb))
          as s(category text, character uuid, city text, value bigint)
      ), scoped as (
        select category, 'global' as scope, character, value from scores
        union all select category, city, character, value from scores
      ), placed as (
        select *, (row_number() over (partition by category, scope order by value desc, character))::int as place
          from scoped
      ), gone as (
        delete from leader_rows l where l.world_id = ${worldId} and not exists (
          select 1 from placed p where p.category = l.category and p.scope = l.scope and p.character = l.character_id)
      )
      insert into leader_rows as l (world_id, category, scope, character_id, place, value, day_key, day_place)
      select ${worldId}, category, scope, character, place, value, ${today}, place from placed
      on conflict (world_id, category, scope, character_id) do update
        set place = excluded.place, value = excluded.value,
            day_place = case when l.day_key = excluded.day_key then l.day_place else l.place end,
            day_key = excluded.day_key
        where (l.place, l.value, l.day_key) is distinct from (excluded.place, excluded.value, excluded.day_key)`.execute(
      trx,
    );
    await crown(trx, deps, worldId);
    await trx
      .insertInto('leader_runs')
      .values({
        id: newId(deps),
        world_id: worldId,
        at: now,
        players: new Set(scores.map((score) => score.character)).size,
        took_ms: Math.round(performance.now() - started),
      })
      .execute();
  }
}

/** إطار الثلاثة الأوائل يتبع الترتيب نفسه: ينزل من اللي طلع منها ويوصل اللي دخلها. */
async function crown(trx: Trx, deps: Deps, worldId: string): Promise<void> {
  const now = deps.clock.now();
  const [top, held] = await Promise.all([
    trx
      .selectFrom('leader_rows')
      .select(['place', 'character_id'])
      .where('world_id', '=', worldId)
      .where('category', '=', 'wealth')
      .where('scope', '=', 'global')
      .where('place', '<=', 3)
      .orderBy('place')
      .execute(),
    trx
      .selectFrom('leader_honours')
      .selectAll()
      .where('world_id', '=', worldId)
      .orderBy('place')
      .execute(),
  ]);
  const same = (place: number, id: string) =>
    held.some((row) => row.place === place && row.character_id === id);
  if (top.length === held.length && top.every((row) => same(row.place, row.character_id))) return;
  await trx.deleteFrom('leader_honours').where('world_id', '=', worldId).execute();
  if (top.length > 0) {
    await trx
      .insertInto('leader_honours')
      .values(
        top.map((row) => ({
          world_id: worldId,
          place: row.place,
          character_id: row.character_id,
          since: same(row.place, row.character_id)
            ? (held.find(({ place }) => place === row.place)?.since ?? now)
            : now,
        })),
      )
      .execute();
  }
  const touched = [...new Set([...top, ...held].map((row) => row.character_id))].filter(
    (id) => !top.some((row) => row.character_id === id && same(row.place, id)),
  );
  for (const id of touched.sort()) {
    const place = top.find((row) => row.character_id === id)?.place;
    await trx
      .updateTable('characters')
      .set({ honour: (place ?? null) as 1 | 2 | 3 | null })
      .where('id', '=', id)
      .execute();
    if (place === undefined) continue;
    const honour = LEADER_HONOURS[place as 1 | 2 | 3];
    await notify(trx, deps, {
      worldId,
      characterId: id,
      eventKey: `honour:${place}:${dayKey(now)}`,
      kind: 'system',
      subject: `صرت رقم ${place} في الثروة على مستوى سُمُوّ. ${honour.name} لك ما دمت بمكانك`,
      link: { type: 'module', id: 'leaders' },
    });
    if (place !== 1) continue;
    const { display_name: name } = await trx
      .selectFrom('characters')
      .select('display_name')
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    await headline(trx, deps, {
      worldId,
      topic: 'city',
      title: `${name} صار رقم واحد في الثروة`,
      body: 'الترتيب يتحدث كل خمس دقايق من صافي ثروة كل لاعب.',
      link: { type: 'module', id: 'leaders' },
      sourceKey: `wealth-top:${dayKey(now)}:${id}`,
    });
  }
  await emit(
    trx,
    deps,
    worldId,
    touched.map((characterId) => ({ characterId, types: ['profile', 'notification'] })),
  );
}

export async function trimLeaders(trx: Trx, before: Date): Promise<void> {
  await trx.deleteFrom('leader_runs').where('at', '<', before).execute();
}

/* ---------- القراءة ---------- */

const lastRun = (db: DbOrTrx, worldId: string) =>
  db
    .selectFrom('leader_runs')
    .select('at')
    .where('world_id', '=', worldId)
    .orderBy('at', 'desc')
    .limit(1)
    .executeTakeFirst();

export async function leaders(
  deps: Deps,
  actor: PlayerActor,
  input: { category: LeaderCategory; scope: 'global' | 'city'; after: number },
): Promise<LeadersDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const place = await db
    .selectFrom('characters as c')
    .innerJoin('cities', 'cities.id', 'c.city_id')
    .select(['c.city_id', 'cities.name_ar'])
    .where('c.id', '=', actor.characterId)
    .executeTakeFirstOrThrow();
  const scope = input.scope === 'global' ? 'global' : place.city_id;
  const base = db
    .selectFrom('leader_rows')
    .where('world_id', '=', actor.worldId)
    .where('category', '=', input.category)
    .where('scope', '=', scope);
  const [run, every, rows, total, mine, honours] = await Promise.all([
    lastRun(db, actor.worldId),
    setting(db, 'leaders.every_minutes', now),
    base.selectAll().where('place', '>', input.after).orderBy('place').limit(PAGE).execute(),
    base.select((eb) => eb.fn.countAll<bigint>().as('count')).executeTakeFirstOrThrow(),
    base.selectAll().where('character_id', '=', actor.characterId).executeTakeFirst(),
    db.selectFrom('leader_honours').selectAll().where('world_id', '=', actor.worldId).execute(),
  ]);
  const next =
    mine === undefined || mine.place === 1
      ? undefined
      : await base
          .selectAll()
          .where('place', '=', mine.place - 1)
          .executeTakeFirst();
  const cards = await cardsById(db, [
    ...rows.map((row) => row.character_id),
    ...honours.map((row) => row.character_id),
    ...(mine === undefined ? [] : [mine.character_id]),
    ...(next === undefined ? [] : [next.character_id]),
  ]);
  const today = dayKey(now);
  const dto = (row: (typeof rows)[number]): LeaderRowDto => ({
    place: row.place,
    player: found(cards.get(row.character_id)),
    value: row.value.toString(),
    title: input.category === 'wealth' ? wealthTitle(row.value).name : null,
    change: row.day_key === today ? row.day_place - row.place : 0,
    me: row.character_id === actor.characterId,
  });
  const about = LEADERS[input.category];
  return {
    updatedAt: run?.at.toISOString() ?? null,
    nextAt:
      run === undefined ? null : new Date(run.at.getTime() + every.value * 60_000).toISOString(),
    everyMinutes: every.value,
    category: input.category,
    name: about.name,
    about: about.about,
    unit: about.unit,
    scope: input.scope,
    cityName: place.name_ar,
    total: Number(total.count),
    items: rows.map(dto),
    nextAfter: rows.length === PAGE ? (rows.at(-1)?.place ?? null) : null,
    me: mine === undefined ? null : dto(mine),
    ahead:
      mine === undefined || next === undefined
        ? null
        : {
            player: found(cards.get(next.character_id)),
            place: next.place,
            gap: (next.value - mine.value).toString(),
          },
    honours: ([1, 2, 3] as const).map((rank) => {
      const holder = honours.find((row) => row.place === rank);
      return {
        place: rank,
        ...LEADER_HONOURS[rank],
        player: holder === undefined ? null : found(cards.get(holder.character_id)),
        since: holder?.since.toISOString() ?? null,
      };
    }),
  };
}

export async function leaderStanding(deps: Deps, actor: PlayerActor): Promise<StandingDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const [wealth, rows, appeals] = await Promise.all([
    wealthOf(db, actor, now),
    db
      .selectFrom('leader_rows')
      .select(['category', 'scope', 'place'])
      .where('world_id', '=', actor.worldId)
      .where('character_id', '=', actor.characterId)
      .execute(),
    db
      .selectFrom('leader_appeals')
      .selectAll()
      .where('character_id', '=', actor.characterId)
      .orderBy('created_at', 'desc')
      .limit(20)
      .execute(),
  ]);
  const title = wealthTitle(wealth.netMinor);
  const placeIn = (category: LeaderCategory, global: boolean) =>
    rows.find((row) => row.category === category && (row.scope === 'global') === global)?.place ??
    null;
  return {
    title: title.name,
    next:
      title.next === null
        ? null
        : {
            name: title.next.name,
            fromMinor: title.next.fromMinor.toString(),
            leftMinor: (title.next.fromMinor - wealth.netMinor).toString(),
          },
    netMinor: wealth.netMinor.toString(),
    places: LEADER_CATEGORIES.map((category) => ({
      category,
      name: LEADERS[category].name,
      global: placeIn(category, true),
      city: placeIn(category, false),
    })),
    appeals: appeals.map((row) => ({
      reference: row.reference,
      category: row.category,
      note: row.note,
      status: row.status,
      decision: row.decision,
      createdAt: row.created_at.toISOString(),
    })),
  };
}

/** اعتراض على تقييم أصل: نرفق أرقام صاحبه وحده وقت الاعتراض. */
export async function appealValuation(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: { category: LeaderCategory; note: string },
): Promise<{ reference: string }> {
  return once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'leaders.appeal',
      key,
      request: input,
    },
    async (trx) => {
      const now = deps.clock.now();
      const wealth = await wealthOf(trx, actor, now);
      const reference = newReference(deps.random);
      const saved = await trx
        .insertInto('leader_appeals')
        .values({
          id: newId(deps),
          world_id: actor.worldId,
          reference,
          character_id: actor.characterId,
          category: input.category,
          note: input.note,
          facts: json({
            'الصافي بالهللة': wealth.netMinor.toString(),
            ...Object.fromEntries(
              wealth.assets.map((item) => [`${item.kind} بالهللة`, item.amountMinor.toString()]),
            ),
          }),
          created_at: now,
        })
        .onConflict((oc) =>
          oc.columns(['character_id', 'category']).where('status', '=', 'open').doNothing(),
        )
        .returning('reference')
        .executeTakeFirst();
      if (saved === undefined) throw new AppError('CASE_EXISTS');
      return saved;
    },
  );
}
