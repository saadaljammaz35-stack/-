/**
 * صفحة صانع المحتوى (القسم 27): أداء الحساب بأشخاص مختلفين، وشروط الأرباح، والتوثيق.
 * التوثيق قرار مشرف من بيانات داخل اللعبة، وما يجي مع أي اشتراك.
 */
import type { AdminContentDto, RouteParsed, StudioDto } from '@sumu/contracts';
import { nextDailyOccurrence, RIYADH } from '@sumu/economy';
import { sql } from 'kysely';
import { transact } from '../db/tx.ts';
import type { Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId, newReference } from '../util/ids.ts';
import { excerpt } from '../util/text.ts';
import { type AdminActor, audit } from './admin.ts';
import { adPrices, campaignDtos, creatorsAt, isCreator, STUDIO_LINK } from './campaigns.ts';
import { access, requireLive } from './companies.ts';
import { emit, notify } from './events.ts';
import { once } from './idempotency.ts';
import { pictureDto } from './media.ts';
import { playWorld } from './play-world.ts';
import { characterByPublicNo, type PlayerActor } from './players.ts';
import { setting } from './settings.ts';
import { decideRemoval, type PostRow, postDtos, removePost } from './social.ts';
import { wallet } from './wallet.ts';

const DAY = 86_400_000;
const WEEK = 7 * DAY;

export async function studio(deps: Deps, actor: PlayerActor): Promise<StudioDto> {
  const { db } = deps;
  const me = actor.characterId;
  const now = deps.clock.now();
  const week = new Date(now.getTime() - WEEK);
  const month = new Date(now.getTime() - 30 * DAY);
  const { value: policy } = await setting(db, 'social.policy', now);
  const [[creator], person, stats, top, request, earnings, campaigns, own] = await Promise.all([
    creatorsAt(db, actor.worldId, now, me),
    db
      .selectFrom('characters')
      .select(['followers', 'verified'])
      .where('id', '=', me)
      .executeTakeFirstOrThrow(),
    sql<{ new_followers: number; posts: number; engaged: number }>`
      select (select count(*)::int from follows where target_id = ${me} and created_at > ${week}) as new_followers,
             (select count(*)::int from posts where author_id = ${me} and status = 'live'
                and kind <> 'reply' and company_id is null) as posts,
             (select count(distinct x.who)::int from (
                select l.character_id as who from post_likes l join posts p on p.id = l.post_id
                 where p.author_id = ${me} and p.company_id is null and l.created_at > ${week}
                union
                select r.author_id from posts r join posts p on p.id = r.parent_id
                 where p.author_id = ${me} and p.company_id is null and r.status = 'live' and r.created_at > ${week}
                union
                select v.character_id from poll_votes v join posts p on p.id = v.post_id
                 where p.author_id = ${me} and p.company_id is null and v.created_at > ${week}
              ) x where x.who <> ${me}) as engaged`.execute(db),
    db
      .selectFrom('posts as p')
      .innerJoin('cities', 'cities.id', 'p.city_id')
      .selectAll('p')
      .select('cities.name_ar as city_name')
      .where('p.author_id', '=', me)
      .where('p.company_id', 'is', null)
      .where('p.status', '=', 'live')
      .where('p.kind', '<>', 'reply')
      .where('p.created_at', '>', month)
      .orderBy(sql`p.likes + 2 * p.replies + 3 * p.shares`, 'desc')
      .orderBy('p.created_at', 'desc')
      .limit(3)
      .execute(),
    db
      .selectFrom('verifications')
      .select(['status', 'decision'])
      .where('character_id', '=', me)
      .where('company_id', 'is', null)
      .orderBy('created_at', 'desc')
      .executeTakeFirst(),
    db
      .selectFrom('creator_earnings')
      .selectAll()
      .where('character_id', '=', me)
      .orderBy('created_at', 'desc')
      .limit(14)
      .execute(),
    campaignDtos(db, actor),
    wallet(db, actor),
  ]);
  const facts = found(creator);
  const age = Math.floor((now.getTime() - facts.created_at.getTime()) / DAY);
  const { creator: rule } = policy;
  const prices = adPrices(policy, own.currency, now);
  const counted = found(stats.rows[0]);
  const needs = [
    {
      text: `${rule.followers} متابعين، وعندك ${facts.followers}`,
      done: facts.followers >= rule.followers,
    },
    { text: `${rule.posts} منشورات، وعندك ${facts.posts}`, done: facts.posts >= rule.posts },
    { text: `حساب عمره ${rule.days} أيام، وعمر حسابك ${age}`, done: age >= rule.days },
  ];
  return {
    followers: person.followers,
    newFollowers: counted.new_followers,
    posts: counted.posts,
    engaged: counted.engaged,
    top: await postDtos(db, actor, top as PostRow[], now),
    verification: {
      verified: person.verified,
      status: request?.status ?? null,
      decision: request?.decision ?? null,
    },
    creator: {
      eligible: isCreator(facts, rule, now),
      needs,
      payAt: nextDailyOccurrence(now, rule.payTime, RIYADH).toISOString(),
      explain:
        `${policy.ad.creatorBps / 100}٪ من اللي ينصرف على الإعلانات كل يوم يروح لصناع المحتوى. ` +
        'كل شخص تفاعل له صوت واحد ينقسم على اللي تفاعل معهم، فتكرار الإعجاب ما يزيد أرباحك.',
    },
    earnings: earnings.map((row) => ({
      day: row.day_key,
      source: row.source,
      engaged: row.engaged,
      sharePpm: row.share_ppm,
      amountMinor: row.amount_minor.toString(),
      currency: row.currency,
    })),
    campaigns,
    ad: {
      reachMinor: prices.reach.toString(),
      minBudgetMinor: prices.min.toString(),
      maxBudgetMinor: prices.max.toString(),
      days: [...policy.ad.days],
      currency: own.currency,
    },
  };
}

/* ---------- التوثيق ---------- */

export async function requestVerification(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: RouteParsed<'requestVerification'>['body'],
): Promise<void> {
  await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'social.verify',
      key,
      request: input,
    },
    async (trx) => {
      let verified: boolean;
      if (input.companyId === undefined) {
        ({ verified } = await trx
          .selectFrom('characters')
          .select('verified')
          .where('id', '=', actor.characterId)
          .forUpdate()
          .executeTakeFirstOrThrow());
      } else {
        const { company } = await access(trx, actor, input.companyId, 'own');
        requireLive(company);
        ({ verified } = company);
      }
      if (verified) throw new AppError('STAGE_PASSED');
      const open = await trx
        .selectFrom('verifications')
        .select('id')
        .where('character_id', '=', actor.characterId)
        .where('company_id', input.companyId === undefined ? 'is' : '=', input.companyId ?? null)
        .where('status', '=', 'open')
        .executeTakeFirst();
      if (open !== undefined) throw new AppError('CASE_EXISTS');
      await trx
        .insertInto('verifications')
        .values({
          id: newId(deps),
          world_id: actor.worldId,
          reference: newReference(deps.random),
          character_id: actor.characterId,
          company_id: input.companyId ?? null,
          note: input.note,
          decision: null,
          created_at: deps.clock.now(),
          decided_at: null,
        })
        .execute();
      return { ok: true };
    },
  );
}

const setVerified = (
  trx: Trx,
  target: { kind: 'character' | 'company'; id: string },
  on: boolean,
) =>
  sql`update ${sql.table(target.kind === 'character' ? 'characters' : 'companies')} set verified = ${on} where id = ${target.id}`.execute(
    trx,
  );

async function tellOwner(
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
  await emit(trx, deps, worldId, [{ characterId, types: ['social', 'profile', 'notification'] }]);
}

export async function decideVerification(
  deps: Deps,
  admin: AdminActor,
  id: string,
  input: { accepted: boolean; decision: string },
): Promise<void> {
  await transact(deps, async (trx) => {
    const now = deps.clock.now();
    const row = await trx
      .updateTable('verifications')
      .set({
        status: input.accepted ? 'accepted' : 'rejected',
        decision: input.decision,
        decided_at: now,
      })
      .where('id', '=', id)
      .where('status', '=', 'open')
      .returningAll()
      .executeTakeFirst();
    if (row === undefined) throw new AppError('STAGE_PASSED');
    if (input.accepted) {
      await setVerified(
        trx,
        row.company_id === null
          ? { kind: 'character', id: row.character_id }
          : { kind: 'company', id: row.company_id },
        true,
      );
    }
    await tellOwner(
      trx,
      deps,
      row.world_id,
      row.character_id,
      `verification:${id}`,
      input.accepted
        ? 'انقبل طلب التوثيق وظهرت العلامة'
        : `ما انقبل طلب التوثيق. ${input.decision}`,
    );
    await audit(trx, deps, {
      adminId: admin.adminId,
      action: input.accepted ? 'verification.accept' : 'verification.reject',
      target: row.reference,
      reason: input.decision,
    });
  });
}

export async function revokeVerification(
  deps: Deps,
  admin: AdminActor,
  input: RouteParsed<'adminRevokeVerification'>['body'],
): Promise<void> {
  const worldId = await playWorld(deps);
  await transact(deps, async (trx) => {
    const now = deps.clock.now();
    const { target } = input;
    let id: string;
    let kind: 'character' | 'company';
    if ('publicNo' in target) {
      kind = 'character';
      ({ id } = found(await characterByPublicNo(trx, worldId, target.publicNo)));
    } else {
      kind = 'company';
      id = target.companyId;
    }
    const row = found(
      await trx
        .selectFrom(kind === 'character' ? 'characters' : 'companies')
        .select('verified')
        .where('world_id', '=', worldId)
        .where('id', '=', id)
        .executeTakeFirst(),
    );
    if (!row.verified) throw new AppError('STAGE_PASSED');
    await setVerified(trx, { kind, id }, false);
    const revoked = await trx
      .updateTable('verifications')
      .set({ status: 'revoked', decision: input.reason, decided_at: now })
      .where(kind === 'character' ? 'character_id' : 'company_id', '=', id)
      .where('status', '=', 'accepted')
      .$if(kind === 'character', (query) => query.where('company_id', 'is', null))
      .returning(['id', 'character_id'])
      .execute();
    for (const item of revoked) {
      await tellOwner(
        trx,
        deps,
        worldId,
        item.character_id,
        `verification-revoked:${item.id}`,
        `انسحبت علامة التوثيق. السبب: ${input.reason}`,
      );
    }
    await audit(trx, deps, {
      adminId: admin.adminId,
      action: 'verification.revoke',
      target: 'publicNo' in target ? target.publicNo : target.companyId,
      reason: input.reason,
    });
  });
}

/* ---------- لوحة المحتوى ---------- */

export async function adminContent(deps: Deps, q: string | undefined): Promise<AdminContentDto> {
  const { db } = deps;
  const worldId = await playWorld(deps);
  const text = (q ?? '').replace(/[%_\\]/g, '');
  let posts = db
    .selectFrom('posts as p')
    .innerJoin('characters as c', 'c.id', 'p.author_id')
    .leftJoin('companies as f', 'f.id', 'p.company_id')
    .select([
      'p.id',
      'p.body',
      'p.status',
      'p.likes',
      'p.replies',
      'p.created_at',
      'c.public_no',
      'c.display_name',
      'f.name as company_name',
    ])
    .where('p.world_id', '=', worldId);
  if (text !== '') {
    posts = posts.where((eb) =>
      eb.or([eb('p.body', 'ilike', `%${text}%`), eb('c.display_name', 'ilike', `%${text}%`)]),
    );
  }
  const [verifications, appeals, latest, active] = await Promise.all([
    db
      .selectFrom('verifications as v')
      .innerJoin('characters as c', 'c.id', 'v.character_id')
      .leftJoin('companies as f', 'f.id', 'v.company_id')
      .select([
        'v.id',
        'v.reference',
        'v.note',
        'v.created_at',
        'c.public_no',
        'c.display_name',
        'f.name as company_name',
        sql<number>`coalesce(f.followers, c.followers)`.as('followers'),
      ])
      .where('v.world_id', '=', worldId)
      .where('v.status', '=', 'open')
      .orderBy('v.created_at')
      .limit(50)
      .execute(),
    db
      .selectFrom('posts as p')
      .innerJoin('characters as c', 'c.id', 'p.author_id')
      .select([
        'p.id',
        'p.body',
        'p.removed_reason',
        'p.appeal_note',
        'p.created_at',
        'c.display_name',
      ])
      .where('p.world_id', '=', worldId)
      .where('p.appeal_status', '=', 'open')
      .orderBy('p.removed_at')
      .limit(50)
      .execute(),
    posts.orderBy('p.created_at', 'desc').limit(40).execute(),
    sql<{ active: number; held: string }>`
      select count(*) filter (where status = 'active')::int as active,
             coalesce(sum(budget_minor - settled_minor - refunded_minor) filter (where currency = 'SAR'), 0)::text as held
        from campaigns where world_id = ${worldId}`.execute(db),
  ]);
  const media =
    latest.length === 0
      ? []
      : await db
          .selectFrom('post_media as pm')
          .innerJoin('media as m', 'm.id', 'pm.media_id')
          .select(['pm.post_id', 'm.key', 'm.width', 'm.height'])
          .where(
            'pm.post_id',
            'in',
            latest.map((row) => row.id),
          )
          .where('m.removed_at', 'is', null)
          .orderBy('pm.position')
          .execute();
  return {
    verifications: verifications.map((row) => ({
      id: row.id,
      reference: row.reference,
      player: { publicNo: row.public_no, displayName: row.display_name },
      companyName: row.company_name,
      note: row.note,
      followers: row.followers,
      createdAt: row.created_at.toISOString(),
    })),
    appeals: appeals.map((row) => ({
      id: row.id,
      author: row.display_name,
      body: row.body,
      reason: row.removed_reason ?? '',
      note: row.appeal_note ?? '',
      createdAt: row.created_at.toISOString(),
    })),
    posts: latest.map((row) => ({
      id: row.id,
      author: { publicNo: row.public_no, displayName: row.display_name },
      companyName: row.company_name,
      body: row.body,
      status: row.status,
      pictures: media.filter((item) => item.post_id === row.id).map(pictureDto),
      likes: row.likes,
      replies: row.replies,
      createdAt: row.created_at.toISOString(),
    })),
    campaigns: { active: active.rows[0]?.active ?? 0, heldMinor: active.rows[0]?.held ?? '0' },
  };
}

export async function adminRemovePost(
  deps: Deps,
  admin: AdminActor,
  id: string,
  reason: string,
): Promise<void> {
  await transact(deps, async (trx) => {
    const row = found(
      await trx.selectFrom('posts').select('body').where('id', '=', id).executeTakeFirst(),
    );
    await removePost(trx, deps, id, reason);
    await audit(trx, deps, {
      adminId: admin.adminId,
      action: 'post.remove',
      target: id,
      reason,
      details: { excerpt: excerpt(row.body, 120) },
    });
  });
}

export async function adminDecideRemoval(
  deps: Deps,
  admin: AdminActor,
  id: string,
  input: { accepted: boolean; decision: string },
): Promise<void> {
  await transact(deps, async (trx) => {
    await decideRemoval(trx, deps, id, input.accepted, input.decision);
    await audit(trx, deps, {
      adminId: admin.adminId,
      action: input.accepted ? 'post.restore' : 'post.appeal-reject',
      target: id,
      reason: input.decision,
    });
  });
}
