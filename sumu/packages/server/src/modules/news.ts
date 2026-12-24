/**
 * أخبار النظام (القسم 27): كل خبر من حدث حصل فعلاً وبوقته، ومنفصل عن رأي اللاعب والإعلان.
 * أخبار الأسهم تنقرا من سجلها نفسه، وباقي المواضيع من جدول واحد.
 */
import type { NewsItemDto, NotificationDto } from '@sumu/contracts';
import {
  CITIES,
  CITY_IDS,
  civilDateKey,
  goodIndex,
  GOODS,
  lastDailyOccurrence,
  NEWS_TOPICS,
  type NewsTopicId,
  propertyIndex,
  RIYADH,
} from '@sumu/economy';
import { sql } from 'kysely';
import type { NewsTopic } from '../db/social-tables.ts';
import { json } from '../db/tx.ts';
import type { Deps, Trx } from '../deps.ts';
import { newId } from '../util/ids.ts';

const PAGE = 20;

export interface Headline {
  readonly worldId: string;
  readonly topic: NewsTopic;
  readonly cityId?: string | null;
  readonly title: string;
  readonly body: string;
  readonly link?: NotificationDto['link'];
  /** مفتاح الحدث، فما ينكتب له خبران. */
  readonly sourceKey: string;
  readonly at?: Date;
}

export async function headline(trx: Trx, deps: Deps, input: Headline): Promise<void> {
  const now = deps.clock.now();
  await trx
    .insertInto('news')
    .values({
      id: newId(deps),
      world_id: input.worldId,
      topic: input.topic,
      city_id: input.cityId ?? null,
      title: input.title,
      body: input.body,
      link: input.link ? json(input.link) : null,
      source_key: input.sourceKey,
      happened_at: input.at ?? now,
      created_at: now,
    })
    .onConflict((oc) => oc.columns(['world_id', 'source_key']).doNothing())
    .execute();
}

/** مؤشر صفحات ثابت: الوقت ثم المعرّف. */
export const cursorOf = (at: Date, id: string): string => `${at.toISOString()}|${id}`;
export function readCursor(cursor: string | undefined): { at: Date; id: string } | null {
  const [time, id] = (cursor ?? '').split('|');
  const at = new Date(time ?? '');
  return id === undefined || !/^[0-9a-f-]{36}$/.test(id) || Number.isNaN(at.getTime())
    ? null
    : { at, id };
}

export async function newsFeed(
  deps: Deps,
  worldId: string,
  input: { topic?: NewsTopicId | undefined; cursor?: string | undefined },
) {
  const after = readCursor(input.cursor);
  const { rows } = await sql<{
    id: string;
    topic: NewsTopicId;
    city: string | null;
    title: string;
    body: string;
    at: Date;
    link: NotificationDto['link'];
    shareable: boolean;
  }>`
    select * from (
      select n.id, n.topic, c.name_ar as city, n.title, n.body, n.happened_at as at, n.link, true as shareable
        from news n left join cities c on c.id = n.city_id
       where n.world_id = ${worldId} and (${input.topic ?? null}::text is null or n.topic = ${input.topic ?? null})
      union all
      select n.id, 'market', null, n.title, n.body, n.created_at,
             jsonb_build_object('type', 'module', 'id', 'stocks', 'ref', n.stock_id), false
        from stock_news n
       where n.world_id = ${worldId} and (${input.topic ?? null}::text is null or ${input.topic ?? null} = 'market')
    ) all_news
    where ${after === null ? sql`true` : sql`(at, id) < (${after.at}, ${after.id}::uuid)`}
    order by at desc, id desc limit ${PAGE + 1}`.execute(deps.db);
  const items = rows.slice(0, PAGE).map((row): NewsItemDto => ({
    id: row.id,
    topic: row.topic,
    topicName: NEWS_TOPICS[row.topic],
    cityName: row.city,
    title: row.title,
    body: row.body,
    happenedAt: row.at.toISOString(),
    link: row.link,
    shareable: row.shareable,
  }));
  const last = rows[PAGE - 1];
  return {
    topics: (Object.entries(NEWS_TOPICS) as [NewsTopicId, string][]).map(([id, name]) => ({
      id,
      name,
    })),
    items,
    nextCursor: rows.length > PAGE && last !== undefined ? cursorOf(last.at, last.id) : null,
  };
}

/* ---------- أخبار السوق اليومية ---------- */

/** أقل حركة تستاهل خبر: عقار 0.8% بالأسبوع، وسلعة 3% باليوم. */
const PROPERTY_MOVE = 0.008;
const GOOD_MOVE = 0.03;
const DAY_MS = 86_400_000;
const percentText = (change: number) => `${(Math.abs(change) * 100).toFixed(1)}٪`;

/** خبرين لكل مدينة من مؤشراتها الفعلية: اتجاه العقار، وأكثر سلعة تحرك سعرها. */
export async function marketNews(trx: Trx, deps: Deps, worldId: string, at: Date): Promise<void> {
  const day = civilDateKey(at, RIYADH);
  for (const cityId of CITY_IDS) {
    const city = CITIES[cityId].name;
    const index = (when: Date) => propertyIndex(cityId, when);
    const property = index(at) / index(new Date(at.getTime() - 7 * DAY_MS)) - 1;
    if (Math.abs(property) >= PROPERTY_MOVE) {
      await headline(trx, deps, {
        worldId,
        topic: 'property',
        cityId,
        title: `عقار ${city} ${property > 0 ? 'ارتفع' : 'نزل'} ${percentText(property)}`,
        body: 'مقارنة بمؤشر المدينة قبل أسبوع.',
        link: { type: 'module', id: 'real_estate' },
        sourceKey: `daily:${day}:${cityId}:property`,
        at,
      });
    }
    const before = new Date(at.getTime() - DAY_MS);
    const [top] = GOODS.map((item) => ({
      item,
      change: goodIndex(item, cityId, at) / goodIndex(item, cityId, before) - 1,
    })).sort((a, b) => Math.abs(b.change) - Math.abs(a.change));
    if (top === undefined || Math.abs(top.change) < GOOD_MOVE) continue;
    await headline(trx, deps, {
      worldId,
      topic: 'city',
      cityId,
      title: `سعر ${top.item.name} في ${city} ${top.change > 0 ? 'ارتفع' : 'نزل'} ${percentText(top.change)}`,
      body: 'أكبر حركة بين سلع المدينة من أمس لليوم.',
      link: { type: 'module', id: 'city_market', ref: `good:${top.item.id}` },
      sourceKey: `daily:${day}:${cityId}:good`,
      at,
    });
  }
}

/** كل يوم الساعة 8 الصباح بتوقيت الرياض. */
export async function dailyNews(trx: Trx, deps: Deps): Promise<void> {
  const at = lastDailyOccurrence(deps.clock.now(), '08:00', RIYADH);
  const worlds = await trx
    .selectFrom('worlds')
    .select('id')
    .where('kind', '=', 'play')
    .where('started_at', '<=', at)
    .execute();
  for (const { id } of worlds) await marketNews(trx, deps, id, at);
}
