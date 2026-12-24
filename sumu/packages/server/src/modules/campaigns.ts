/**
 * الإعلان والرعاية (القسم 27): الميزانية تنحجز كاملة، وتنصرف بعدد أشخاص وصل لهم الإعلان فعلاً،
 * والباقي يرجع. ستون بالمئة من المصروف لصناع المحتوى والباقي رسوم المنصة، والنقر ما له قيمة.
 */
import {
  civilDateKey,
  convertMinor,
  creatorShares,
  type CurrencyCode,
  lastDailyOccurrence,
  RIYADH,
  type SocialPolicy,
} from '@sumu/economy';
import type { CampaignDto, RouteParsed } from '@sumu/contracts';
import { type Selectable, sql } from 'kysely';
import type { DB } from '../db/schema.ts';
import { attempt, lockFor } from '../db/lock.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId, newReference } from '../util/ids.ts';
import { excerpt } from '../util/text.ts';
import { book } from './books.ts';
import { registerCompanyEnd } from './company-end.ts';
import { access, requireLive } from './companies.ts';
import { emit, notify } from './events.ts';
import { blockedBetween, mutedBy } from './follows.ts';
import { once } from './idempotency.ts';
import { post, systemAccountId } from './ledger.ts';
import { partyName, type PartyRef, settle } from './party.ts';
import type { PlayerActor } from './players.ts';
import { setting } from './settings.ts';
import { receive, wallet } from './wallet.ts';

type CampaignRow = Selectable<DB['campaigns']>;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** صاحب المنشور يرد على طلب الرعاية خلالها، وبعدها يرجع المبلغ. */
const ANSWER_HOURS = 48;

export const STUDIO_LINK = { type: 'module', id: 'community', ref: 'studio' } as const;

/* ---------- العرض ---------- */

export interface ServedAd {
  readonly postId: string;
  readonly label: 'ad' | 'sponsor';
  readonly by: string;
}

/**
 * إعلانات موجز وحدة. الوصول ينحسب هنا في الخادم: مرة لكل شخص، وبدون صاحب الإعلان ولا كاتبه
 * ولا الحسابات الجديدة، وما ينصرف ريال فوق الميزانية.
 */
export async function serveCampaigns(
  deps: Deps,
  actor: PlayerActor,
  slots: number,
  shown: readonly string[],
): Promise<ServedAd[]> {
  if (slots === 0) return [];
  const now = deps.clock.now();
  const { value: policy } = await setting(deps.db, 'social.policy', now);
  const me = actor.characterId;
  const { rows } = await sql<{ id: string; post_id: string; label: 'ad' | 'sponsor'; by: string }>`
    select c.id, c.post_id, c.label, c.payer_name as by
      from campaigns c join posts p on p.id = c.post_id
     where c.world_id = ${actor.worldId} and c.status = 'active' and c.ends_at > ${now}
       and c.spent_minor + c.price_minor <= c.budget_minor
       and p.status = 'live' and p.author_id <> ${me} and c.started_by <> ${me}
       and p.id <> all(${[...shown]}::uuid[])
       and exists (select 1 from characters m where m.id = ${me}
                    and m.created_at <= ${new Date(now.getTime() - policy.ad.viewerHours * HOUR)})
       and not ${blockedBetween(me, sql.ref('p.author_id'))}
       and not ${mutedBy(me, sql.ref('p.author_id'))}
       and not exists (select 1 from campaign_views v where v.campaign_id = c.id and v.character_id = ${me})
     order by c.spent_minor::numeric / c.budget_minor, c.id limit ${slots}`.execute(deps.db);
  if (rows.length === 0) return [];
  return transact(deps, async (trx) => {
    const served = new Set<string>();
    for (const row of [...rows].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const seen = await trx
        .insertInto('campaign_views')
        .values({ world_id: actor.worldId, campaign_id: row.id, character_id: me, created_at: now })
        .onConflict((oc) => oc.columns(['campaign_id', 'character_id']).doNothing())
        .returning('campaign_id')
        .executeTakeFirst();
      if (seen !== undefined) {
        const paid = await trx
          .updateTable('campaigns')
          .set((eb) => ({
            reach: eb('reach', '+', 1),
            spent_minor: eb('spent_minor', '+', eb.ref('price_minor')),
          }))
          .where('id', '=', row.id)
          .where('status', '=', 'active')
          .where(sql<boolean>`spent_minor + price_minor <= budget_minor`)
          .returning('id')
          .executeTakeFirst();
        if (paid === undefined) {
          await trx
            .deleteFrom('campaign_views')
            .where('campaign_id', '=', row.id)
            .where('character_id', '=', me)
            .execute();
          continue;
        }
      }
      served.add(row.id);
    }
    return rows
      .filter((row) => served.has(row.id))
      .map((row) => ({ postId: row.post_id, label: row.label, by: row.by }));
  });
}

/* ---------- دورة الإعلان ---------- */

export const adPrices = (policy: SocialPolicy, currency: CurrencyCode, now: Date) => {
  const local = (minor: string) => {
    const value = convertMinor(BigInt(minor), 'SAR', currency, now);
    return value > 0n ? value : 1n;
  };
  return {
    reach: local(policy.ad.reachMinor),
    min: local(policy.ad.minBudgetMinor),
    max: local(policy.ad.maxBudgetMinor),
  };
};

const payerOf = (row: Pick<CampaignRow, 'payer_kind' | 'payer_id'>): PartyRef => ({
  kind: row.payer_kind,
  id: row.payer_id,
});

/** بيانات الإعلانات لصفحة المتابعة. كل طرف يشوف اللي يخصه بس. */
export async function campaignDtos(
  db: DbOrTrx,
  actor: PlayerActor,
  only: { readonly id?: string } = {},
): Promise<CampaignDto[]> {
  const me = actor.characterId;
  const { rows } = await sql<
    CampaignRow & { body: string; author: string; author_id: string; engaged: number }
  >`
    select c.*, p.body, p.author_id, a.display_name as author,
           (select count(distinct x.who)::int from (
              select l.character_id as who from post_likes l where l.post_id = c.post_id and l.created_at >= c.starts_at
              union select r.author_id from posts r where r.parent_id = c.post_id and r.status = 'live' and r.created_at >= c.starts_at
            ) x where x.who <> p.author_id) as engaged
      from campaigns c join posts p on p.id = c.post_id join characters a on a.id = p.author_id
     where c.world_id = ${actor.worldId}
       and (c.started_by = ${me} or (c.label = 'sponsor' and p.author_id = ${me}))
       and (${only.id ?? null}::uuid is null or c.id = ${only.id ?? null}::uuid)
     order by (c.status in ('asked', 'active')) desc, c.created_at desc limit 20`.execute(db);
  return rows.map((row) => ({
    id: row.id,
    reference: row.reference,
    label: row.label,
    status: row.status,
    postId: row.post_id,
    excerpt: excerpt(row.body, 80),
    payer: row.payer_name,
    author: row.author,
    side: row.started_by === me ? 'payer' : 'author',
    currency: row.currency,
    budgetMinor: row.budget_minor.toString(),
    spentMinor: row.spent_minor.toString(),
    refundedMinor: row.refunded_minor.toString(),
    priceMinor: row.price_minor.toString(),
    reach: row.reach,
    engaged: row.engaged,
    startsAt: row.starts_at?.toISOString() ?? null,
    endsAt: row.ends_at.toISOString(),
    createdAt: row.created_at.toISOString(),
  }));
}

const oneCampaign = async (db: DbOrTrx, actor: PlayerActor, id: string): Promise<CampaignDto> =>
  found((await campaignDtos(db, actor, { id }))[0]);

export async function startCampaign(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: RouteParsed<'startCampaign'>['body'],
): Promise<CampaignDto> {
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'social.campaign',
      key,
      request: input,
    },
    async (trx) => {
      const now = deps.clock.now();
      const { value: policy } = await setting(trx, 'social.policy', now);
      if (!policy.ad.days.includes(input.days)) {
        throw new AppError('VALIDATION', { fields: ['body.days'] });
      }
      await lockFor(trx, 'post-ad', input.postId);
      const row = found(
        await trx
          .selectFrom('posts')
          .selectAll()
          .where('world_id', '=', actor.worldId)
          .where('id', '=', input.postId)
          .where('status', '=', 'live')
          .where('kind', '<>', 'reply')
          .where(({ not }) => not(blockedBetween(actor.characterId, sql.ref('author_id'))))
          .executeTakeFirst(),
      );
      const mine = row.author_id === actor.characterId;
      if (!mine && !row.sponsorable) throw new AppError('NOT_SPONSORABLE');
      const open = await trx
        .selectFrom('campaigns')
        .select('id')
        .where('post_id', '=', row.id)
        .where('status', 'in', ['asked', 'active'])
        .executeTakeFirst();
      if (open !== undefined) throw new AppError('AD_OPEN');

      let payer: PartyRef;
      let currency: CurrencyCode;
      if (input.companyId === undefined) {
        payer = { kind: 'character', id: actor.characterId, accountId: input.accountId };
        ({ currency } = await wallet(trx, actor, { accountId: input.accountId }));
      } else {
        const { company } = await access(trx, actor, input.companyId, 'money');
        requireLive(company);
        payer = { kind: 'company', id: company.id };
        ({ currency } = company);
      }
      const budget = BigInt(input.budgetMinor);
      const prices = adPrices(policy, currency, now);
      if (budget < prices.min) {
        throw new AppError('AMOUNT_TOO_SMALL', { minMinor: prices.min.toString(), currency });
      }
      if (budget > prices.max) throw new AppError('VALIDATION', { fields: ['body.budgetMinor'] });
      const campaignId = newId(deps);
      const payerName = await partyName(trx, payer);
      await settle(trx, deps, {
        worldId: actor.worldId,
        kind: 'ad_campaign',
        dedupeKey: `ad:${campaignId}`,
        currency,
        from: payer,
        to: { system: 'escrow' },
        amountMinor: budget,
        fromKind: 'ad_spend',
        toKind: 'ad_spend',
        subject: mine ? 'إعلان لمنشورك' : 'رعاية منشور',
      });
      if (payer.kind === 'company') {
        await book(
          trx,
          { worldId: actor.worldId, companyId: payer.id, branchId: null },
          now,
          'other',
          -budget,
        );
      }
      await trx
        .insertInto('campaigns')
        .values({
          id: campaignId,
          world_id: actor.worldId,
          reference: newReference(deps.random),
          post_id: row.id,
          label: mine ? 'ad' : 'sponsor',
          payer_kind: payer.kind,
          payer_id: payer.id,
          payer_name: payerName,
          started_by: actor.characterId,
          currency,
          budget_minor: budget,
          price_minor: prices.reach,
          status: mine ? 'active' : 'asked',
          days: input.days,
          starts_at: mine ? now : null,
          ends_at: new Date(now.getTime() + (mine ? input.days * DAY : ANSWER_HOURS * HOUR)),
          created_at: now,
        })
        .execute();
      if (!mine) {
        await tell(
          trx,
          deps,
          actor.worldId,
          row.author_id,
          `campaign:${campaignId}`,
          `${payerName} يبي يرعى منشورك. افتح صفحة صانع المحتوى ووافق أو ارفض`,
        );
      }
      return { id: campaignId };
    },
  );
  return oneCampaign(deps.db, actor, id);
}

async function tell(
  trx: Trx,
  deps: Deps,
  worldId: string,
  characterId: string,
  eventKey: string,
  subject: string,
): Promise<void> {
  await notify(trx, deps, {
    worldId,
    characterId,
    eventKey,
    kind: 'system',
    subject,
    link: STUDIO_LINK,
  });
  await emit(trx, deps, worldId, [{ characterId, types: ['social', 'notification', 'balance'] }]);
}

/** يقفل الإعلان ويرجع المتبقي لصاحبه. */
async function close(
  trx: Trx,
  deps: Deps,
  row: CampaignRow,
  status: 'done' | 'refused',
): Promise<bigint> {
  const now = deps.clock.now();
  const left = row.budget_minor - row.spent_minor - row.refunded_minor;
  await trx
    .updateTable('campaigns')
    .set({ status, closed_at: now, refunded_minor: row.refunded_minor + left })
    .where('id', '=', row.id)
    .execute();
  if (left > 0n) {
    await settle(trx, deps, {
      worldId: row.world_id,
      kind: 'ad_refund',
      dedupeKey: `ad-refund:${row.id}`,
      currency: row.currency,
      from: { system: 'escrow' },
      to: payerOf(row),
      amountMinor: left,
      fromKind: 'refund',
      toKind: 'refund',
      subject: 'باقي ميزانية إعلان',
    });
    if (row.payer_kind === 'company') {
      await book(
        trx,
        { worldId: row.world_id, companyId: row.payer_id, branchId: null },
        now,
        'other',
        left,
      );
    }
  }
  return left;
}

const lockCampaign = async (trx: Trx, worldId: string, id: string): Promise<CampaignRow> =>
  found(
    await trx
      .selectFrom('campaigns')
      .selectAll()
      .where('world_id', '=', worldId)
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst(),
  );

export async function answerCampaign(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  accept: boolean,
): Promise<CampaignDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'social.campaign.answer',
      key,
      request: { id, accept },
    },
    async (trx) => {
      const now = deps.clock.now();
      const row = await lockCampaign(trx, actor.worldId, id);
      const owner = await trx
        .selectFrom('posts')
        .select(['author_id', 'body'])
        .where('id', '=', row.post_id)
        .executeTakeFirstOrThrow();
      if (row.label !== 'sponsor' || owner.author_id !== actor.characterId) {
        throw new AppError('NOT_FOUND');
      }
      if (row.status !== 'asked' || row.ends_at <= now) throw new AppError('STAGE_PASSED');
      if (accept) {
        await trx
          .updateTable('campaigns')
          .set({
            status: 'active',
            starts_at: now,
            ends_at: new Date(now.getTime() + row.days * DAY),
          })
          .where('id', '=', id)
          .execute();
      } else await close(trx, deps, row, 'refused');
      await tell(
        trx,
        deps,
        actor.worldId,
        row.started_by,
        `campaign-answer:${id}`,
        accept
          ? `انقبلت رعايتك وبدأ العرض: ${excerpt(owner.body, 40)}`
          : 'صاحب المنشور ما وافق على الرعاية، ومبلغك رجع كامل',
      );
      return { ok: true };
    },
  );
  return oneCampaign(deps.db, actor, id);
}

export async function stopCampaign(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
): Promise<CampaignDto> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'social.campaign.stop',
      key,
      request: { id },
    },
    async (trx) => {
      const row = await lockCampaign(trx, actor.worldId, id);
      if (row.started_by !== actor.characterId) throw new AppError('NOT_FOUND');
      if (row.status !== 'asked' && row.status !== 'active') throw new AppError('STAGE_PASSED');
      await close(trx, deps, row, 'done');
      await emit(trx, deps, actor.worldId, [
        { characterId: actor.characterId, types: ['social', 'balance'] },
      ]);
      return { ok: true };
    },
  );
  return oneCampaign(deps.db, actor, id);
}

const OPEN = ['asked', 'active'] as const;

/** منشور انحذف أو انشال: إعلانه يوقف ويرجع الباقي. */
export async function stopCampaignsOn(trx: Trx, deps: Deps, postId: string): Promise<void> {
  const rows = await trx
    .selectFrom('campaigns')
    .selectAll()
    .where('post_id', '=', postId)
    .where('status', 'in', OPEN)
    .forUpdate()
    .execute();
  for (const row of rows) {
    await close(trx, deps, row, 'done');
    await tell(
      trx,
      deps,
      row.world_id,
      row.started_by,
      `campaign-end:${row.id}`,
      'توقف إعلانك لأن المنشور انشال، والباقي رجع لحسابك',
    );
  }
}

/** طرف يخرج من اللعبة (حساب محذوف أو شركة تقفل): إعلاناته توقف قبل ما ينقفل حسابه. */
export async function stopCampaignsBy(trx: Trx, deps: Deps, payer: PartyRef): Promise<void> {
  const rows = await trx
    .selectFrom('campaigns')
    .selectAll()
    .where('payer_kind', '=', payer.kind)
    .where('payer_id', '=', payer.id)
    .where('status', 'in', OPEN)
    .orderBy('id')
    .forUpdate()
    .execute();
  for (const row of rows) await close(trx, deps, row, 'done');
}

registerCompanyEnd({
  stop: (trx, deps, company) => stopCampaignsBy(trx, deps, { kind: 'company', id: company.id }),
  merge: async (trx, _deps, company, into) => {
    await trx
      .updateTable('campaigns')
      .set({ payer_id: into.id, payer_name: into.name })
      .where('payer_kind', '=', 'company')
      .where('payer_id', '=', company.id)
      .where('status', 'in', OPEN)
      .execute();
  },
});

/** ينهي الإعلانات اللي خلص وقتها أو ميزانيتها، وطلبات الرعاية بدون رد. */
export async function closeCampaigns(trx: Trx, deps: Deps): Promise<boolean> {
  const now = deps.clock.now();
  const rows = await trx
    .selectFrom('campaigns')
    .selectAll()
    .where('status', 'in', OPEN)
    .where((eb) =>
      eb.or([eb('ends_at', '<=', now), sql<boolean>`spent_minor + price_minor > budget_minor`]),
    )
    .orderBy('ends_at')
    .limit(20)
    .forUpdate()
    .skipLocked()
    .execute();
  for (const row of rows) {
    const asked = row.status === 'asked';
    await close(trx, deps, row, asked ? 'refused' : 'done');
    await tell(
      trx,
      deps,
      row.world_id,
      row.started_by,
      `campaign-end:${row.id}`,
      asked
        ? 'صاحب المنشور ما رد على طلب الرعاية، ومبلغك رجع كامل'
        : `خلص إعلانك. وصل إلى ${row.reach} شخص، والمتبقي من ميزانيته رجع لك`,
    );
  }
  return rows.length === 20;
}

/* ---------- أرباح صناع المحتوى ---------- */

/** شروط الأهلية محسوبة من بيانات اللاعب نفسها. */
export async function creatorsAt(
  db: DbOrTrx,
  worldId: string,
  now: Date,
  only?: string,
): Promise<{ id: string; followers: number; posts: number; created_at: Date }[]> {
  const { rows } = await sql<{ id: string; followers: number; posts: number; created_at: Date }>`
    select c.id, c.followers, c.created_at,
           (select count(*)::int from posts p where p.author_id = c.id and p.status = 'live'
               and p.kind <> 'reply' and p.company_id is null and p.created_at <= ${now}) as posts
      from characters c
     where c.world_id = ${worldId} and c.status = 'active' and (${only ?? null}::uuid is null or c.id = ${only ?? null}::uuid)`.execute(
    db,
  );
  return rows;
}

export const isCreator = (
  row: { followers: number; posts: number; created_at: Date },
  policy: SocialPolicy['creator'],
  now: Date,
): boolean =>
  row.followers >= policy.followers &&
  row.posts >= policy.posts &&
  row.created_at.getTime() <= now.getTime() - policy.days * DAY;

/** تفاعل حقيقي خلال فترة: شخص مع صانع محتوى، بدون تكرار ولا تفاعل مع النفس. */
async function engagements(
  db: DbOrTrx,
  worldId: string,
  { since, until, engagerDays }: { since: Date; until: Date; engagerDays: number },
): Promise<{ creator: string; engager: string }[]> {
  const { rows } = await sql<{ creator: string; engager: string }>`
    select a.creator, a.engager from (
      select p.author_id as creator, l.character_id as engager
        from post_likes l join posts p on p.id = l.post_id
       where l.world_id = ${worldId} and l.created_at > ${since} and l.created_at <= ${until}
         and p.status = 'live' and p.company_id is null
      union
      select p.author_id, r.author_id from posts r join posts p on p.id = r.parent_id
       where r.world_id = ${worldId} and r.created_at > ${since} and r.created_at <= ${until}
         and r.status = 'live' and p.status = 'live' and p.company_id is null
      union
      select p.author_id, v.character_id from poll_votes v join posts p on p.id = v.post_id
       where v.world_id = ${worldId} and v.created_at > ${since} and v.created_at <= ${until}
         and p.status = 'live' and p.company_id is null
    ) a join characters e on e.id = a.engager
    where a.creator <> a.engager and e.status = 'active'
      and e.created_at <= ${new Date(until.getTime() - engagerDays * DAY)}`.execute(db);
  return rows;
}

/**
 * تسوية اليوم الساعة 9:20 مساءً بتوقيت الرياض: اللي انصرف من الإعلانات ينقسم على صناع المحتوى
 * المؤهلين حسب عدد الأشخاص اللي تفاعلوا معهم، ونصيب الرعاية يروح لصاحب المنشور مباشرة.
 */
export async function payCreators(trx: Trx, deps: Deps): Promise<void> {
  const now = deps.clock.now();
  const { value: policy } = await setting(trx, 'social.policy', now);
  const at = lastDailyOccurrence(now, policy.creator.payTime, RIYADH);
  const day = civilDateKey(at, RIYADH);
  const { rows: worlds } = await sql<{ world_id: string }>`
    select distinct c.world_id from campaigns c
     where (c.spent_minor > c.settled_minor or c.status = 'active') and c.created_at <= ${at}
       and not exists (select 1 from creator_runs r where r.world_id = c.world_id and r.day_key = ${day})`.execute(
    trx,
  );
  for (const { world_id: worldId } of worlds) {
    const run = await trx
      .insertInto('creator_runs')
      .values({ world_id: worldId, day_key: day, at: now })
      .onConflict((oc) => oc.columns(['world_id', 'day_key']).doNothing())
      .returning('day_key')
      .executeTakeFirst();
    if (run !== undefined) await settleWorld(trx, deps, worldId, day, at, policy);
  }
}

async function settleWorld(
  trx: Trx,
  deps: Deps,
  worldId: string,
  day: string,
  at: Date,
  policy: SocialPolicy,
): Promise<void> {
  const now = deps.clock.now();
  const rows = await trx
    .selectFrom('campaigns as c')
    .innerJoin('posts as p', 'p.id', 'c.post_id')
    .selectAll('c')
    .select('p.author_id')
    .where('c.world_id', '=', worldId)
    .where(sql<boolean>`c.spent_minor > c.settled_minor`)
    .orderBy('c.id')
    .forUpdate('c')
    .execute();
  if (rows.length === 0) return;

  interface Share {
    creator: string;
    source: 'pool' | 'sponsor';
    currency: CurrencyCode;
    amount: bigint;
    engaged: number;
    ppm: number;
  }
  const spent = new Map<CurrencyCode, bigint>();
  const pool = new Map<CurrencyCode, bigint>();
  const shares: Share[] = [];
  for (const row of rows) {
    const used = row.spent_minor - row.settled_minor;
    const part = (used * BigInt(policy.ad.creatorBps)) / 10_000n;
    spent.set(row.currency, (spent.get(row.currency) ?? 0n) + used);
    if (row.label === 'ad') pool.set(row.currency, (pool.get(row.currency) ?? 0n) + part);
    else {
      const same = shares.find(
        (item) => item.creator === row.author_id && item.currency === row.currency,
      );
      const people = Number(used / row.price_minor);
      if (same === undefined) {
        shares.push({
          creator: row.author_id,
          source: 'sponsor',
          currency: row.currency,
          amount: part,
          engaged: people,
          ppm: policy.ad.creatorBps * 100,
        });
      } else {
        same.amount += part;
        same.engaged += people;
      }
    }
    await trx
      .updateTable('campaigns')
      .set({ settled_minor: row.spent_minor })
      .where('id', '=', row.id)
      .execute();
  }

  if (pool.size > 0) {
    const eligible = new Set(
      (await creatorsAt(trx, worldId, at))
        .filter((row) => isCreator(row, policy.creator, at))
        .map((row) => row.id),
    );
    const acts = await engagements(trx, worldId, {
      since: new Date(at.getTime() - DAY),
      until: at,
      engagerDays: policy.creator.engagerDays,
    });
    const split = creatorShares(acts.filter((act) => eligible.has(act.creator)));
    for (const [currency, amount] of pool) {
      for (const [creator, { ppm, engaged }] of split) {
        shares.push({
          creator,
          source: 'pool',
          currency,
          amount: (amount * BigInt(ppm)) / 1_000_000n,
          engaged,
          ppm,
        });
      }
    }
  }

  const paid = new Map<CurrencyCode, bigint>();
  for (const share of shares.sort((a, b) => (a.creator < b.creator ? -1 : 1))) {
    if (share.amount <= 0n) continue;
    const done = await attempt(
      trx,
      async () => {
        await receive(trx, deps, {
          owner: { worldId, characterId: share.creator },
          amountMinor: share.amount,
          currency: share.currency,
          kind: 'ad_payout',
          entryKind: 'ad_income',
          subject: share.source === 'pool' ? 'أرباح محتواك' : 'نصيبك من الرعاية',
          dedupeKey: `ad-income:${day}:${share.currency}:${share.source}:${share.creator}`,
          from: { system: 'escrow' },
        });
        await trx
          .insertInto('creator_earnings')
          .values({
            world_id: worldId,
            day_key: day,
            character_id: share.creator,
            source: share.source,
            currency: share.currency,
            engaged: share.engaged,
            share_ppm: share.ppm,
            amount_minor: share.amount,
            created_at: now,
          })
          .execute();
        return true;
      },
      // حساب موقوف أو محذوف: نصيبه يروح لرسوم المنصة.
      () => undefined,
    );
    if (done !== true) continue;
    paid.set(share.currency, (paid.get(share.currency) ?? 0n) + share.amount);
    await tell(
      trx,
      deps,
      worldId,
      share.creator,
      `ad-income:${day}:${share.currency}:${share.source}`,
      share.source === 'pool'
        ? `نزلت أرباح محتواك من ${share.engaged} متفاعل`
        : `نزل نصيبك من الرعاية، وصلت إلى ${share.engaged} شخص`,
    );
  }
  for (const [currency, used] of spent) {
    const fee = used - (paid.get(currency) ?? 0n);
    if (fee <= 0n) continue;
    await post(trx, deps, {
      worldId,
      kind: 'ad_fees',
      dedupeKey: `ad-fees:${day}:${currency}`,
      currency,
      occurredAt: now,
      postings: [
        {
          accountId: await systemAccountId(trx, worldId, 'escrow', currency),
          amountMinor: -fee,
          entryKind: 'system',
        },
        {
          accountId: await systemAccountId(trx, worldId, 'fees', currency),
          amountMinor: fee,
          entryKind: 'system',
        },
      ],
    });
  }
}
