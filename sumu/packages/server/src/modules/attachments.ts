/**
 * مرفقات المنشورات والرسائل: عرض أو مزاد أو وظيفة أو عقار أو شركة أو سهم أو خبر بمعرّفه الفعلي.
 * الحالة والسعر ينقرون لحظة العرض، فالعرض اللي انتهى يبان منتهي على طول في كل مكان.
 */
import type { AttachmentDto, AttachmentRefDto } from '@sumu/contracts';
import { CITIES, isCityId, NEWS_TOPICS, propertyDistrict, SECTORS } from '@sumu/economy';
import type { DbOrTrx } from '../deps.ts';

const LISTING = { open: 'معروض', sold: 'انباع', cancelled: 'انسحب العرض' } as const;
const AUCTION = {
  open: 'المزاد شغّال',
  sold: 'انباع بالمزاد',
  unsold: 'ما انباع',
  cancelled: 'انلغى المزاد',
} as const;
const STOCK = {
  offering: 'طرح أولي مفتوح',
  listed: 'يتداول الحين',
  halted: 'تداوله موقوف',
  delisted: 'انشطب من السوق',
  cancelled: 'انلغى طرحه',
} as const;

const cityName = (id: string) => (isCityId(id) ? CITIES[id].name : id);
const module = (
  id: 'city_market' | 'auctions' | 'jobs' | 'real_estate' | 'community' | 'stocks' | 'news',
  ref: string,
) => ({ type: 'module', id, ref }) as const;

export const attachmentKey = (ref: AttachmentRefDto): string => `${ref.kind}:${ref.id}`;

export async function attachmentsOf(
  db: DbOrTrx,
  worldId: string,
  refs: readonly AttachmentRefDto[],
  now: Date,
): Promise<Map<string, AttachmentDto>> {
  const found = new Map<string, AttachmentDto>();
  const add = (item: AttachmentDto) => found.set(attachmentKey(item), item);
  const ids = (kind: AttachmentRefDto['kind']) => [
    ...new Set(refs.filter((ref) => ref.kind === kind).map((ref) => ref.id)),
  ];

  const listings = ids('listing');
  if (listings.length > 0) {
    const rows = await db
      .selectFrom('listings')
      .selectAll()
      .where('world_id', '=', worldId)
      .where('id', 'in', listings)
      .execute();
    for (const row of rows) {
      add({
        kind: 'listing',
        id: row.id,
        title: row.title,
        subtitle: `${row.seller_name}، ${cityName(row.city_id)}`,
        priceMinor: row.unit_minor.toString(),
        currency: row.currency,
        live: row.status === 'open',
        status: LISTING[row.status],
        link: module('city_market', `listing:${row.id}`),
      });
    }
  }

  const auctions = ids('auction');
  if (auctions.length > 0) {
    const rows = await db
      .selectFrom('auctions')
      .selectAll()
      .where('world_id', '=', worldId)
      .where('id', 'in', auctions)
      .execute();
    for (const row of rows) {
      const live = row.status === 'open' && row.ends_at > now;
      add({
        kind: 'auction',
        id: row.id,
        title: row.title,
        subtitle: row.bids === 0 ? 'ما عليه مزايدة للحين' : `المزايدات: ${row.bids}`,
        priceMinor: (row.top_minor ?? row.start_minor).toString(),
        currency: row.currency,
        live,
        status: row.status === 'open' && !live ? 'انتهى وقته' : AUCTION[row.status],
        link: module('auctions', row.id),
      });
    }
  }

  const jobs = ids('job');
  if (jobs.length > 0) {
    const rows = await db
      .selectFrom('job_openings')
      .selectAll()
      .where('world_id', '=', worldId)
      .where('id', 'in', jobs)
      .execute();
    for (const row of rows) {
      const live = row.status === 'open' && row.filled < row.seats;
      add({
        kind: 'job',
        id: row.id,
        title: row.title,
        subtitle: `${row.employer_name}، ${cityName(row.city_id)}`,
        priceMinor: row.daily_wage_minor.toString(),
        currency: row.currency,
        live,
        status: live ? 'التقديم مفتوح' : 'اكتملت المقاعد',
        link: module('jobs', row.id),
      });
    }
  }

  const properties = ids('property');
  if (properties.length > 0) {
    const rows = await db
      .selectFrom('properties as p')
      .leftJoin('listings as l', (join) =>
        join
          .onRef('l.asset_id', '=', 'p.id')
          .on('l.asset_kind', '=', 'property')
          .on('l.status', '=', 'open'),
      )
      .select([
        'p.id',
        'p.title',
        'p.city_id',
        'p.district_id',
        'p.owner_kind',
        'p.currency',
        'l.unit_minor',
      ])
      .where('p.world_id', '=', worldId)
      .where('p.id', 'in', properties)
      .execute();
    for (const row of rows) {
      const live = row.owner_kind === 'system' || row.unit_minor !== null;
      add({
        kind: 'property',
        id: row.id,
        title: row.title,
        subtitle: `${propertyDistrict(row.district_id).name}، ${cityName(row.city_id)}`,
        priceMinor: row.unit_minor?.toString() ?? null,
        currency: row.currency,
        live,
        status: live ? 'للبيع' : 'مملوك',
        link: module('real_estate', row.id),
      });
    }
  }

  const companies = ids('company');
  if (companies.length > 0) {
    const rows = await db
      .selectFrom('companies')
      .select(['id', 'name', 'sector', 'form', 'city_id', 'status'])
      .where('world_id', '=', worldId)
      .where('id', 'in', companies)
      .where('status', '<>', 'draft')
      .execute();
    for (const row of rows) {
      const live = row.status === 'active' || row.status === 'restructuring';
      add({
        kind: 'company',
        id: row.id,
        title: row.name,
        subtitle: `${row.form === 'holding' ? 'قابضة' : SECTORS[row.sector].name}، ${cityName(row.city_id)}`,
        priceMinor: null,
        currency: null,
        live,
        status: live ? 'شغّالة' : 'مقفلة',
        link: module('community', `company:${row.id}`),
      });
    }
  }

  const stocks = ids('stock');
  if (stocks.length > 0) {
    const rows = await db
      .selectFrom('stocks as s')
      .innerJoin('stock_exchanges as x', 'x.id', 's.exchange_id')
      .select([
        's.id',
        's.code',
        's.name',
        's.status',
        's.last_minor',
        's.prev_close_minor',
        'x.currency',
      ])
      .where('s.world_id', '=', worldId)
      .whereRef('x.world_id', '=', 's.world_id')
      .where('s.id', 'in', stocks)
      .execute();
    for (const row of rows) {
      add({
        kind: 'stock',
        id: row.id,
        title: row.name,
        subtitle: row.code,
        priceMinor: (row.last_minor ?? row.prev_close_minor).toString(),
        currency: row.currency,
        live: row.status === 'listed' || row.status === 'offering',
        status: STOCK[row.status],
        link: module('stocks', row.id),
      });
    }
  }

  const news = ids('news');
  if (news.length > 0) {
    const rows = await db
      .selectFrom('news')
      .select(['id', 'title', 'topic'])
      .where('world_id', '=', worldId)
      .where('id', 'in', news)
      .execute();
    for (const row of rows) {
      add({
        kind: 'news',
        id: row.id,
        title: row.title,
        subtitle: `أخبار ${NEWS_TOPICS[row.topic]}`,
        priceMinor: null,
        currency: null,
        live: true,
        status: 'خبر من النظام',
        link: module('news', row.id),
      });
    }
  }
  return found;
}
