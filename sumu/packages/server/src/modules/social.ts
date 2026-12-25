/**
 * المجتمع (القسم 27): منشورات وردود ومشاركات واستطلاعات ووسوم، وصفحات اللاعبين والشركات.
 *
 * ما بين طرفين بينهم حظر ما يطلع لأي واحد منهم في موجز ولا صفحة ولا تنبيه، والمكتوم يختفي من
 * موجز صاحبه بس. المنشور المزال ما يشوفه إلا كاتبه وسببه معه، وله حق اعتراض واحد.
 */
import type {
  AttachmentRefDto,
  PostAuthorDto,
  PostDto,
  RouteParsed,
  SocialPageDto,
  SocialSettingsDto,
} from '@sumu/contracts';
import { extractTags, MESSAGE_POLICIES, privateInfo, SECTORS } from '@sumu/economy';
import { type Selectable, sql } from 'kysely';
import type { DB } from '../db/schema.ts';
import type { PartyKind } from '../db/social-tables.ts';
import { json, transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { excerpt, searchKey } from '../util/text.ts';
import { attachmentKey, attachmentsOf } from './attachments.ts';
import { serveCampaigns, stopCampaignsBy, stopCampaignsOn } from './campaigns.ts';
import { access, isLive, LIVE, requireLive } from './companies.ts';
import { emit, notify } from './events.ts';
import { blockedBetween, countFollow, followsTarget, mutedBy } from './follows.ts';
import { once } from './idempotency.ts';
import { hideMedia, pictureDto, useMedia } from './media.ts';
import { cursorOf, readCursor } from './news.ts';
import { character, company as firm, type PartyRef } from './party.ts';
import {
  cardColumns,
  cardsById,
  characterByPublicNo,
  isBlockedEitherWay,
  playerCard,
  type PlayerActor,
} from './players.ts';
import { limit } from './rate-limit.ts';
import { registerReportSource } from './security.ts';
import { setting } from './settings.ts';

export type PostRow = Selectable<DB['posts']> & { city_name: string };
const PAGE = 20;
/** نافذة ترتيب «العام»: التفاعل الحديث يغلب القديم. */
const PUBLIC_HOURS = 72;

export const postLink = (id: string) =>
  ({ type: 'module', id: 'community', ref: `post:${id}` }) as const;

export function requirePublicText(...texts: readonly string[]): void {
  for (const text of texts) {
    const found = privateInfo(text);
    if (found !== null) throw new AppError('CONTENT_PRIVATE', { kind: found });
  }
}

/* ---------- من يشوف وش ---------- */

const postRows = (db: DbOrTrx, actor: PlayerActor) =>
  db
    .selectFrom('posts as p')
    .innerJoin('cities', 'cities.id', 'p.city_id')
    .selectAll('p')
    .select('cities.name_ar as city_name')
    .where('p.world_id', '=', actor.worldId)
    .where(({ not }) => not(blockedBetween(actor.characterId, sql.ref('p.author_id'))));

/** منشور يقدر اللاعب يشوفه الحين: منشور حي، أو منشوره هو المزال. */
async function visiblePost(db: DbOrTrx, actor: PlayerActor, id: string): Promise<PostRow> {
  const row = await postRows(db, actor).where('p.id', '=', id).executeTakeFirst();
  if (
    row === undefined ||
    row.status === 'deleted' ||
    (row.status === 'removed' && row.author_id !== actor.characterId)
  ) {
    throw new AppError('NOT_FOUND');
  }
  return row;
}

/* ---------- العرض ---------- */

export interface Sponsored {
  readonly label: 'ad' | 'sponsor';
  readonly by: string;
}

export async function postDtos(
  db: DbOrTrx,
  actor: PlayerActor,
  rows: readonly PostRow[],
  now: Date,
  sponsored: ReadonlyMap<string, Sponsored> = new Map(),
): Promise<PostDto[]> {
  if (rows.length === 0) return [];
  const me = actor.characterId;
  const parents = [...new Set(rows.flatMap((row) => row.parent_id ?? []))];
  const originals =
    parents.length === 0
      ? []
      : await postRows(db, actor)
          .where('p.id', 'in', parents)
          .where('p.status', '=', 'live')
          .execute();
  const all = [...rows, ...originals];
  const ids = all.map((row) => row.id);
  const companyIds = [...new Set(all.flatMap((row) => row.company_id ?? []))];
  const [cards, companies, media, tags, polls, votes, likes, shares, attachments] =
    await Promise.all([
      cardsById(
        db,
        all.map((row) => row.author_id),
      ),
      companyIds.length === 0
        ? []
        : db
            .selectFrom('companies')
            .select(['id', 'name', 'logo', 'colour', 'verified'])
            .where('id', 'in', companyIds)
            .execute(),
      db
        .selectFrom('post_media as pm')
        .innerJoin('media as m', 'm.id', 'pm.media_id')
        .select(['pm.post_id', 'm.key', 'm.width', 'm.height'])
        .where('pm.post_id', 'in', ids)
        .orderBy('pm.position')
        .execute(),
      db
        .selectFrom('post_tags')
        .select(['post_id', 'label'])
        .where('post_id', 'in', ids)
        .orderBy('label')
        .execute(),
      db.selectFrom('polls').selectAll().where('post_id', 'in', ids).execute(),
      db
        .selectFrom('poll_votes')
        .select((eb) => [
          'post_id',
          'choice',
          eb.fn.countAll<bigint>().as('votes'),
          eb.fn.countAll<bigint>().filterWhere('character_id', '=', me).as('mine'),
        ])
        .where('post_id', 'in', ids)
        .groupBy(['post_id', 'choice'])
        .execute(),
      db
        .selectFrom('post_likes')
        .select('post_id')
        .where('post_id', 'in', ids)
        .where('character_id', '=', me)
        .execute(),
      db
        .selectFrom('posts')
        .select('parent_id')
        .where('author_id', '=', me)
        .where('kind', '=', 'share')
        .where('status', '=', 'live')
        .where('parent_id', 'in', ids)
        .execute(),
      attachmentsOf(
        db,
        actor.worldId,
        all.flatMap((row) =>
          row.attachment_kind === null || row.attachment_id === null
            ? []
            : [{ kind: row.attachment_kind, id: row.attachment_id }],
        ),
        now,
      ),
    ]);
  const authorOf = (row: PostRow): PostAuthorDto => {
    const page = companies.find((item) => item.id === row.company_id);
    return page === undefined
      ? { kind: 'character', player: found(cards.get(row.author_id)) }
      : { kind: 'company', ...page };
  };
  const nameOf = (author: PostAuthorDto) =>
    author.kind === 'company' ? author.name : author.player.displayName;
  const base = (row: PostRow) => ({
    id: row.id,
    kind: row.kind,
    author: authorOf(row),
    mine: row.author_id === me,
    status: row.status === 'removed' ? ('removed' as const) : ('live' as const),
    body: row.body,
    tags: tags.filter((item) => item.post_id === row.id).map((item) => item.label),
    pictures: media.filter((item) => item.post_id === row.id).map(pictureDto),
    attachment:
      row.attachment_kind === null || row.attachment_id === null
        ? null
        : (attachments.get(attachmentKey({ kind: row.attachment_kind, id: row.attachment_id })) ??
          null),
    cityName: row.city_name,
    createdAt: row.created_at.toISOString(),
  });
  return rows.map((row): PostDto => {
    const parent = originals.find((item) => item.id === row.parent_id);
    const poll = polls.find((item) => item.post_id === row.id);
    const counted = votes.filter((item) => item.post_id === row.id);
    const mine = counted.find((item) => Number(item.mine) > 0)?.choice ?? null;
    const closed = poll !== undefined && poll.ends_at <= now;
    const paid = sponsored.get(row.id);
    return {
      ...base(row),
      poll:
        poll === undefined
          ? null
          : {
              options: poll.options.map((text, index) => ({
                text,
                votes:
                  mine === null && !closed
                    ? null
                    : Number(counted.find((item) => item.choice === index)?.votes ?? 0n),
              })),
              total: counted.reduce((sum, item) => sum + Number(item.votes), 0),
              mine,
              endsAt: poll.ends_at.toISOString(),
              closed,
            },
      shared: row.kind === 'share' && parent !== undefined ? base(parent) : null,
      replyTo:
        row.kind === 'reply' && parent !== undefined
          ? { id: parent.id, name: nameOf(authorOf(parent)) }
          : null,
      sponsored:
        paid === undefined
          ? null
          : {
              label: paid.label,
              by: paid.by,
              text: paid.label === 'ad' ? 'إعلان' : `برعاية ${paid.by}`,
            },
      likes: row.likes,
      replies: row.replies,
      shares: row.shares,
      liked: likes.some((item) => item.post_id === row.id),
      reshared: shares.some((item) => item.parent_id === row.id),
      sponsorable: row.sponsorable && row.status === 'live',
      removal:
        row.status === 'removed' && row.author_id === me
          ? {
              reason: row.removed_reason ?? '',
              appeal: row.appeal_status,
              decision: row.appeal_decision,
            }
          : null,
    };
  });
}

const onePost = async (db: DbOrTrx, actor: PlayerActor, id: string, now: Date): Promise<PostDto> =>
  found((await postDtos(db, actor, [await visiblePost(db, actor, id)], now))[0]);

export async function feed(
  deps: Deps,
  actor: PlayerActor,
  input: RouteParsed<'feed'>['query'],
): Promise<{ items: PostDto[]; nextCursor: string | null }> {
  const { db } = deps;
  const now = deps.clock.now();
  const me = actor.characterId;
  let query = postRows(db, actor)
    .where('p.status', '=', 'live')
    .where('p.kind', '<>', 'reply')
    .where(({ not }) => not(mutedBy(me, sql.ref('p.author_id'))));
  if (input.tag !== undefined) {
    const tag = searchKey(input.tag.replace(/^#/, ''));
    query = query.where((eb) =>
      eb.exists(
        eb
          .selectFrom('post_tags as t')
          .select('t.post_id')
          .whereRef('t.post_id', '=', 'p.id')
          .where('t.tag', '=', tag),
      ),
    );
  }
  let rows: PostRow[];
  let nextCursor: string | null;
  if (input.tab === 'public' && input.tag === undefined) {
    // التفاعل من ناس مختلفين (إعجاب واحد لكل شخص) مقسوم على العمر.
    const offset = Math.min(400, Math.max(0, Number(input.cursor ?? 0) || 0));
    const age = sql<number>`extract(epoch from (${now}::timestamptz - p.created_at)) / 3600`;
    rows = await query
      .where('p.created_at', '>', new Date(now.getTime() - PUBLIC_HOURS * 3_600_000))
      .orderBy(
        sql`(1 + p.likes + 2 * p.replies + 3 * p.shares) / power(greatest(${age}, 0) + 2, 1.3)`,
        'desc',
      )
      .orderBy('p.id', 'desc')
      .offset(offset)
      .limit(PAGE + 1)
      .execute();
    nextCursor = rows.length > PAGE ? String(offset + PAGE) : null;
  } else {
    if (input.tag === undefined && input.tab === 'city') {
      query = query.where((eb) =>
        eb('p.city_id', '=', eb.selectFrom('characters').select('city_id').where('id', '=', me)),
      );
    }
    if (input.tag === undefined && input.tab === 'following') {
      query = query.where((eb) =>
        eb.or([
          eb('p.author_id', '=', me),
          eb.exists(
            eb
              .selectFrom('follows as f')
              .select('f.target_id')
              .where('f.follower_id', '=', me)
              .where('f.target_id', '=', sql<string>`coalesce(p.company_id, p.author_id)`),
          ),
        ]),
      );
    }
    const after = readCursor(input.cursor);
    if (after !== null) {
      query = query.where(sql<boolean>`(p.created_at, p.id) < (${after.at}, ${after.id}::uuid)`);
    }
    rows = await query
      .orderBy('p.created_at', 'desc')
      .orderBy('p.id', 'desc')
      .limit(PAGE + 1)
      .execute();
    const last = rows[PAGE - 1];
    nextCursor =
      rows.length > PAGE && last !== undefined ? cursorOf(last.created_at, last.id) : null;
  }
  const shown = rows.slice(0, PAGE);
  const { value: policy } = await setting(db, 'social.policy', now);
  // الإعلان ما يطلع في موجز اللي يتابعهم ولا في الوسوم، ومكانه ثابت وموسوم.
  const slots =
    input.tab === 'following' || input.tag !== undefined || shown.length < 2
      ? 0
      : Math.max(1, Math.floor(shown.length / policy.ad.everyPosts));
  const ads = await serveCampaigns(
    deps,
    actor,
    slots,
    shown.map((row) => row.id),
  );
  const adRows =
    ads.length === 0
      ? []
      : await postRows(db, actor)
          .where(
            'p.id',
            'in',
            ads.map((ad) => ad.postId),
          )
          .where('p.status', '=', 'live')
          .execute();
  const sponsored = new Map<string, Sponsored>(ads.map((ad) => [ad.postId, ad]));
  const [items, paid] = await Promise.all([
    postDtos(db, actor, shown, now),
    postDtos(db, actor, adRows, now, sponsored),
  ]);
  for (const [index, ad] of paid.entries()) {
    items.splice(Math.min(items.length, (index + 1) * policy.ad.everyPosts + index), 0, ad);
  }
  return { items, nextCursor };
}

export async function trends(deps: Deps, actor: PlayerActor) {
  const now = deps.clock.now();
  const { value: policy } = await setting(deps.db, 'social.policy', now);
  const { rows } = await sql<{ label: string; posts: number; authors: number }>`
    select min(t.label) as label, count(*)::int as posts, count(distinct p.author_id)::int as authors
      from post_tags t join posts p on p.id = t.post_id
     where t.world_id = ${actor.worldId} and t.created_at > ${new Date(now.getTime() - policy.trendHours * 3_600_000)}
       and p.status = 'live' and not ${blockedBetween(actor.characterId, sql.ref('p.author_id'))}
     group by t.tag order by authors desc, posts desc, t.tag limit 10`.execute(deps.db);
  return { items: rows.map((row) => ({ tag: row.label, posts: row.posts, authors: row.authors })) };
}

export async function post(deps: Deps, actor: PlayerActor, id: string, cursor: string | undefined) {
  const { db } = deps;
  const now = deps.clock.now();
  const row = await visiblePost(db, actor, id);
  const after = readCursor(cursor);
  let replies = postRows(db, actor)
    .where('p.parent_id', '=', id)
    .where('p.kind', '=', 'reply')
    .where('p.status', '=', 'live');
  if (after !== null) {
    replies = replies.where(sql<boolean>`(p.created_at, p.id) > (${after.at}, ${after.id}::uuid)`);
  }
  const [answers, parent] = await Promise.all([
    replies
      .orderBy('p.created_at')
      .orderBy('p.id')
      .limit(PAGE + 1)
      .execute(),
    row.kind !== 'reply' || row.parent_id === null
      ? undefined
      : postRows(db, actor)
          .where('p.id', '=', row.parent_id)
          .where('p.status', '=', 'live')
          .executeTakeFirst(),
  ]);
  const last = answers[PAGE - 1];
  const [[own], [above], items] = await Promise.all([
    postDtos(db, actor, [row], now),
    postDtos(db, actor, parent === undefined ? [] : [parent], now),
    postDtos(db, actor, answers.slice(0, PAGE), now),
  ]);
  return {
    post: found(own),
    parent: above ?? null,
    replies: items,
    nextCursor:
      answers.length > PAGE && last !== undefined ? cursorOf(last.created_at, last.id) : null,
  };
}

/* ---------- النشر ---------- */

/** تنبيه تفاعل: ما يوصل لصاحبه من نفسه، ولا من مكتوم أو محظور. */
async function tellAuthor(
  trx: Trx,
  deps: Deps,
  actor: PlayerActor,
  target: PostRow,
  input: { kind: 'post_reply' | 'post_like'; key: string; subject: string; ref: string },
): Promise<void> {
  const owner = target.author_id;
  if (owner === actor.characterId) return;
  const { rows } = await sql<{ quiet: boolean }>`
    select (${blockedBetween(owner, sql.val(actor.characterId))} or ${mutedBy(owner, sql.val(actor.characterId))}) as quiet`.execute(
    trx,
  );
  if (rows[0]?.quiet !== false) return;
  await notify(trx, deps, {
    worldId: actor.worldId,
    characterId: owner,
    eventKey: input.key,
    kind: input.kind,
    subject: input.subject,
    link: postLink(input.ref),
  });
  await emit(trx, deps, actor.worldId, [{ characterId: owner, types: ['social', 'notification'] }]);
}

export async function createPost(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: RouteParsed<'createPost'>['body'],
): Promise<PostDto> {
  await limit(deps, 'post.player', actor.characterId);
  requirePublicText(input.body, ...(input.poll?.options ?? []));
  const reply = input.replyTo !== undefined;
  const share = input.share !== undefined;
  const empty =
    input.body === '' && input.media.length === 0 && input.attachment === undefined && !share;
  if ((reply && share) || empty || (input.poll !== undefined && (reply || share))) {
    throw new AppError('VALIDATION', { fields: ['body.body'] });
  }
  const { id } = await once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'social.post',
      key,
      request: input,
    },
    async (trx) => {
      const now = deps.clock.now();
      const { value: policy } = await setting(trx, 'social.policy', now);
      if (
        input.poll !== undefined &&
        (!policy.pollHours.includes(input.poll.hours) || input.body === '')
      ) {
        throw new AppError('VALIDATION', { fields: ['body.poll'] });
      }
      if (input.companyId !== undefined) {
        const { company, permissions } = await access(trx, actor, input.companyId, 'manage');
        requireLive(company);
        if (!permissions.has('manage')) throw new AppError('FORBIDDEN');
      }
      if (input.attachment !== undefined) {
        const items = await attachmentsOf(trx, actor.worldId, [input.attachment], now);
        if (items.size === 0) throw new AppError('NOT_FOUND');
      }
      let parent: PostRow | null = null;
      const parentId = input.replyTo ?? input.share;
      if (parentId !== undefined) {
        parent = await visiblePost(trx, actor, parentId);
        // إعادة نشر فاضية: المشاركة تروح لأصلها.
        if (share && parent.kind === 'share' && parent.body === '' && parent.parent_id !== null) {
          parent = await visiblePost(trx, actor, parent.parent_id);
        }
        if (parent.status !== 'live') throw new AppError('NOT_FOUND');
      }
      const person = await trx
        .selectFrom('characters')
        .select(['city_id', 'display_name'])
        .where('id', '=', actor.characterId)
        .executeTakeFirstOrThrow();
      const postId = newId(deps);
      const added = await trx
        .insertInto('posts')
        .values({
          id: postId,
          world_id: actor.worldId,
          author_id: actor.characterId,
          company_id: input.companyId ?? null,
          city_id: person.city_id,
          kind: reply ? 'reply' : share ? 'share' : 'post',
          parent_id: parent?.id ?? null,
          root_id: parent === null ? null : (parent.root_id ?? parent.id),
          body: input.body,
          attachment_kind: input.attachment?.kind ?? null,
          attachment_id: input.attachment?.id ?? null,
          // منشور الشركة إعلانها منها، والرعاية لمنشور اللاعب نفسه.
          sponsorable: input.sponsorable && !reply && input.companyId === undefined,
          created_at: now,
        })
        .onConflict((oc) => oc.doNothing())
        .returning('id')
        .executeTakeFirst();
      // سبق وأعاد نشره بدون كلام.
      if (added === undefined) throw new AppError('ANSWERED');
      await useMedia(trx, actor, input.media, now);
      if (input.media.length > 0) {
        await trx
          .insertInto('post_media')
          .values(
            input.media.map((mediaId, position) => ({
              world_id: actor.worldId,
              post_id: postId,
              position,
              media_id: mediaId,
            })),
          )
          .execute();
      }
      const tags = new Map(
        extractTags(input.body, policy.tags).map((label) => [searchKey(label), label]),
      );
      if (tags.size > 0) {
        await trx
          .insertInto('post_tags')
          .values(
            [...tags].map(([tag, label]) => ({
              world_id: actor.worldId,
              post_id: postId,
              tag,
              label,
              created_at: now,
            })),
          )
          .execute();
      }
      if (input.poll !== undefined) {
        await trx
          .insertInto('polls')
          .values({
            world_id: actor.worldId,
            post_id: postId,
            options: json(input.poll.options),
            ends_at: new Date(now.getTime() + input.poll.hours * 3_600_000),
          })
          .execute();
      }
      if (parent !== null) {
        await countOn(trx, parent.id, reply ? 'replies' : 'shares', 1);
        await tellAuthor(trx, deps, actor, parent, {
          kind: 'post_reply',
          key: `post:${postId}`,
          subject:
            reply || input.body !== ''
              ? `${person.display_name}: ${excerpt(input.body) || 'صورة'}`
              : `${person.display_name} أعاد نشر منشورك`,
          ref: reply ? parent.id : postId,
        });
      }
      return { id: postId };
    },
  );
  return onePost(deps.db, actor, id, deps.clock.now());
}

const countOn = (trx: Trx, postId: string, column: 'likes' | 'replies' | 'shares', by: 1 | -1) =>
  sql`update posts set ${sql.ref(column)} = greatest(0, ${sql.ref(column)} + ${by}) where id = ${postId}`.execute(
    trx,
  );

const mediaOf = async (trx: Trx, postId: string) =>
  (
    await trx.selectFrom('post_media').select('media_id').where('post_id', '=', postId).execute()
  ).map((row) => row.media_id);

/** يوقف عرض منشور: صوره وإعلاناته معه، وعداد أصله ينقص. */
async function takeDown(trx: Trx, deps: Deps, row: PostRow | Selectable<DB['posts']>) {
  const now = deps.clock.now();
  if (row.parent_id !== null) {
    await countOn(trx, row.parent_id, row.kind === 'reply' ? 'replies' : 'shares', -1);
  }
  await hideMedia(trx, await mediaOf(trx, row.id), now);
  await stopCampaignsOn(trx, deps, row.id);
}

export async function deletePost(deps: Deps, actor: PlayerActor, id: string): Promise<void> {
  await transact(deps, async (trx) => {
    const row = await trx
      .updateTable('posts')
      .set({ status: 'deleted' })
      .where('id', '=', id)
      .where('author_id', '=', actor.characterId)
      .where('status', '=', 'live')
      .returningAll()
      .executeTakeFirst();
    if (row === undefined) throw new AppError('NOT_FOUND');
    await takeDown(trx, deps, row);
  });
}

export async function likePost(deps: Deps, actor: PlayerActor, id: string, on: boolean) {
  await limit(deps, 'social.tap', actor.characterId);
  return transact(deps, async (trx) => {
    const row = await visiblePost(trx, actor, id);
    if (row.status !== 'live') throw new AppError('NOT_FOUND');
    const changed = on
      ? await trx
          .insertInto('post_likes')
          .values({
            world_id: actor.worldId,
            post_id: id,
            character_id: actor.characterId,
            created_at: deps.clock.now(),
          })
          .onConflict((oc) => oc.columns(['post_id', 'character_id']).doNothing())
          .returning('post_id')
          .executeTakeFirst()
      : await trx
          .deleteFrom('post_likes')
          .where('post_id', '=', id)
          .where('character_id', '=', actor.characterId)
          .returning('post_id')
          .executeTakeFirst();
    if (changed !== undefined) {
      await countOn(trx, id, 'likes', on ? 1 : -1);
      if (on) {
        const { display_name: name } = await trx
          .selectFrom('characters')
          .select('display_name')
          .where('id', '=', actor.characterId)
          .executeTakeFirstOrThrow();
        await tellAuthor(trx, deps, actor, row, {
          kind: 'post_like',
          key: `like:${id}:${actor.characterId}`,
          subject: `${name}: ${excerpt(row.body) || 'منشورك'}`,
          ref: id,
        });
      }
    }
    const { likes } = await trx
      .selectFrom('posts')
      .select('likes')
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    return { likes, liked: on };
  });
}

export async function votePoll(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  choice: number,
): Promise<PostDto> {
  const now = deps.clock.now();
  await transact(deps, async (trx) => {
    const row = await visiblePost(trx, actor, id);
    const poll = found(
      await trx.selectFrom('polls').selectAll().where('post_id', '=', id).executeTakeFirst(),
    );
    if (row.status !== 'live' || poll.ends_at <= now) throw new AppError('STAGE_PASSED');
    if (choice >= poll.options.length)
      throw new AppError('VALIDATION', { fields: ['body.choice'] });
    const added = await trx
      .insertInto('poll_votes')
      .values({
        world_id: actor.worldId,
        post_id: id,
        character_id: actor.characterId,
        choice,
        created_at: now,
      })
      .onConflict((oc) => oc.columns(['post_id', 'character_id']).doNothing())
      .returning('post_id')
      .executeTakeFirst();
    if (added === undefined) throw new AppError('ANSWERED');
  });
  return onePost(deps.db, actor, id, now);
}

export async function previewAttachment(
  deps: Deps,
  actor: PlayerActor,
  ref: RouteParsed<'attachment'>['params'],
) {
  const items = await attachmentsOf(deps.db, actor.worldId, [ref], deps.clock.now());
  return found(items.get(attachmentKey(ref)));
}

const ATTACHABLE = 12;

/** كل شي مفتوح لي أو لشركاتي: معروض، مزاد، وظيفة، شركة، وسهم. */
export async function attachables(deps: Deps, actor: PlayerActor) {
  const { db } = deps;
  const companies = (
    await db
      .selectFrom('company_roles as r')
      .innerJoin('companies as c', 'c.id', 'r.company_id')
      .select('c.id')
      .where('r.character_id', '=', actor.characterId)
      .where('r.role', '=', 'ceo')
      .where('c.status', 'in', LIVE)
      .orderBy('c.activated_at')
      .execute()
  ).map((row) => row.id);
  const owners = [actor.characterId, ...companies];
  const none = Promise.resolve([] as { id: string }[]);
  const [listings, auctions, jobs, stocks] = await Promise.all([
    db
      .selectFrom('listings')
      .select('id')
      .where('seller_id', 'in', owners)
      .where('status', '=', 'open')
      .orderBy('created_at', 'desc')
      .limit(ATTACHABLE)
      .execute(),
    db
      .selectFrom('auctions')
      .select('id')
      .where('seller_id', 'in', owners)
      .where('status', '=', 'open')
      .orderBy('ends_at')
      .limit(ATTACHABLE)
      .execute(),
    companies.length === 0
      ? none
      : db
          .selectFrom('job_openings')
          .select('id')
          .where('company_id', 'in', companies)
          .where('status', '=', 'open')
          .limit(ATTACHABLE)
          .execute(),
    companies.length === 0
      ? none
      : db
          .selectFrom('stocks')
          .select('id')
          .where('company_id', 'in', companies)
          .where('status', 'in', ['listed', 'offering'])
          .execute(),
  ]);
  const refs = (kind: AttachmentRefDto['kind'], rows: readonly { id: string }[]) =>
    rows.map(({ id }) => ({ kind, id }));
  const items = await attachmentsOf(
    db,
    actor.worldId,
    [
      ...refs('listing', listings),
      ...refs('auction', auctions),
      ...refs('job', jobs),
      ...refs(
        'company',
        companies.map((id) => ({ id })),
      ),
      ...refs('stock', stocks),
    ],
    deps.clock.now(),
  );
  return { items: [...items.values()].filter((item) => item.live) };
}

/* ---------- الإزالة والاعتراض ---------- */

export async function removePost(trx: Trx, deps: Deps, id: string, reason: string): Promise<void> {
  const now = deps.clock.now();
  const row = await trx
    .updateTable('posts')
    .set({ status: 'removed', removed_reason: reason, removed_at: now })
    .where('id', '=', id)
    .where('status', '=', 'live')
    .returningAll()
    .executeTakeFirst();
  if (row === undefined) throw new AppError('STAGE_PASSED');
  await takeDown(trx, deps, row);
  await notify(trx, deps, {
    worldId: row.world_id,
    characterId: row.author_id,
    eventKey: `post-removed:${id}`,
    kind: 'system',
    subject: `النظام شال منشورك. السبب: ${reason}. تقدر تعترض من صفحته`,
    link: postLink(id),
  });
  await emit(trx, deps, row.world_id, [
    { characterId: row.author_id, types: ['social', 'notification'] },
  ]);
}

export async function appealPost(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  note: string,
): Promise<PostDto> {
  const changed = await deps.db
    .updateTable('posts')
    .set({ appeal_note: note, appeal_status: 'open' })
    .where('id', '=', id)
    .where('author_id', '=', actor.characterId)
    .where('status', '=', 'removed')
    .where('appeal_status', 'is', null)
    .returning('id')
    .executeTakeFirst();
  if (changed === undefined) throw new AppError('STAGE_PASSED');
  return onePost(deps.db, actor, id, deps.clock.now());
}

export async function decideRemoval(
  trx: Trx,
  deps: Deps,
  id: string,
  accepted: boolean,
  decision: string,
): Promise<void> {
  const row = await trx
    .selectFrom('posts')
    .selectAll()
    .where('id', '=', id)
    .where('appeal_status', '=', 'open')
    .forUpdate()
    .executeTakeFirst();
  if (row === undefined) throw new AppError('STAGE_PASSED');
  await trx
    .updateTable('posts')
    .set({
      appeal_status: accepted ? 'accepted' : 'rejected',
      appeal_decision: decision,
      ...(accepted ? { status: 'live', removed_reason: null, removed_at: null } : {}),
    })
    .where('id', '=', id)
    .execute();
  if (accepted) {
    await hideMedia(trx, await mediaOf(trx, id), null);
    if (row.parent_id !== null) {
      await countOn(trx, row.parent_id, row.kind === 'reply' ? 'replies' : 'shares', 1);
    }
  }
  await notify(trx, deps, {
    worldId: row.world_id,
    characterId: row.author_id,
    eventKey: `post-appeal:${id}`,
    kind: 'system',
    subject: `${accepted ? 'انقبل اعتراضك ورجع منشورك' : 'انراجع اعتراضك وبقى القرار'}. ${decision}`,
    link: postLink(id),
  });
  await emit(trx, deps, row.world_id, [
    { characterId: row.author_id, types: ['social', 'notification'] },
  ]);
}

const partyOf = (row: Pick<PostRow, 'author_id' | 'company_id'>): PartyRef =>
  row.company_id === null ? character(row.author_id) : firm(row.company_id);

registerReportSource('post', {
  read: async (db, actor, id) => {
    const row = await visiblePost(db, actor, id).catch(() => null);
    return row === null ? null : { owner: partyOf(row), content: row.body };
  },
  content: async (db, id) =>
    (await db.selectFrom('posts').select('body').where('id', '=', id).executeTakeFirst())?.body ??
    null,
  remove: removePost,
  tellsOwner: true,
});

/* ---------- المتابعة والكتم ---------- */

interface Target {
  readonly kind: PartyKind;
  readonly id: string;
}

async function targetOf(
  db: DbOrTrx,
  actor: PlayerActor,
  input: { publicNo?: string | undefined; companyId?: string | undefined },
): Promise<Target> {
  if (input.publicNo !== undefined) {
    const row = found(await characterByPublicNo(db, actor.worldId, input.publicNo));
    // اللي حظرك كأنه مو موجود.
    if (row.id !== actor.characterId && (await blockedBy(db, row.id, actor.characterId))) {
      throw new AppError('NOT_FOUND');
    }
    return { kind: 'character', id: row.id };
  }
  if (input.companyId === undefined) throw new AppError('VALIDATION', { fields: ['query'] });
  const row = found(
    await db
      .selectFrom('companies')
      .select('id')
      .where('world_id', '=', actor.worldId)
      .where('id', '=', input.companyId)
      .where('status', '<>', 'draft')
      .executeTakeFirst(),
  );
  return { kind: 'company', id: row.id };
}

const blockedBy = async (db: DbOrTrx, blocker: string, blocked: string): Promise<boolean> =>
  (await db
    .selectFrom('player_blocks')
    .select('blocker_id')
    .where('blocker_id', '=', blocker)
    .where('blocked_id', '=', blocked)
    .executeTakeFirst()) !== undefined;

export async function follow(deps: Deps, actor: PlayerActor, input: RouteParsed<'follow'>['body']) {
  await limit(deps, 'social.tap', actor.characterId);
  return transact(deps, async (trx) => {
    const me = actor.characterId;
    const target = await targetOf(trx, actor, input.target);
    if (target.id === me) throw new AppError('VALIDATION', { fields: ['body.target'] });
    if (target.kind === 'character' && (await isBlockedEitherWay(trx, me, target.id))) {
      throw new AppError('NOT_FOUND');
    }
    const changed = input.on
      ? await trx
          .insertInto('follows')
          .values({
            world_id: actor.worldId,
            follower_id: me,
            target_kind: target.kind,
            target_id: target.id,
            created_at: deps.clock.now(),
          })
          .onConflict((oc) => oc.columns(['follower_id', 'target_id']).doNothing())
          .returning('target_id')
          .executeTakeFirst()
      : await trx
          .deleteFrom('follows')
          .where('follower_id', '=', me)
          .where('target_id', '=', target.id)
          .returning('target_id')
          .executeTakeFirst();
    if (changed !== undefined) {
      await countFollow(trx, me, target, input.on ? 1 : -1);
      if (input.on && target.kind === 'character') {
        const card = found((await cardsById(trx, [me])).get(me));
        await notify(trx, deps, {
          worldId: actor.worldId,
          characterId: target.id,
          eventKey: `follow:${me}`,
          kind: 'new_follower',
          subject: card.displayName,
          link: { type: 'module', id: 'community', ref: `player:${card.publicNo}` },
        });
        await emit(trx, deps, actor.worldId, [
          { characterId: target.id, types: ['social', 'notification'] },
        ]);
      }
    }
    const { followers } = await trx
      .selectFrom(target.kind === 'character' ? 'characters' : 'companies')
      .select('followers')
      .where('id', '=', target.id)
      .executeTakeFirstOrThrow();
    return { followers, iFollow: input.on };
  });
}

export async function mutePlayer(
  deps: Deps,
  actor: PlayerActor,
  publicNo: string,
  on: boolean,
): Promise<void> {
  const target = found(await characterByPublicNo(deps.db, actor.worldId, publicNo));
  if (target.id === actor.characterId) throw new AppError('VALIDATION', { fields: ['publicNo'] });
  if (on) {
    await deps.db
      .insertInto('player_mutes')
      .values({
        world_id: actor.worldId,
        muter_id: actor.characterId,
        muted_id: target.id,
        created_at: deps.clock.now(),
      })
      .onConflict((oc) => oc.columns(['muter_id', 'muted_id']).doNothing())
      .execute();
  } else {
    await deps.db
      .deleteFrom('player_mutes')
      .where('muter_id', '=', actor.characterId)
      .where('muted_id', '=', target.id)
      .execute();
  }
}

/* ---------- الصفحات ---------- */

export async function pagePosts(
  deps: Deps,
  actor: PlayerActor,
  input: RouteParsed<'pagePosts'>['query'],
) {
  const { db } = deps;
  const now = deps.clock.now();
  const target = await targetOf(db, actor, input);
  const after = readCursor(input.cursor);
  let query = postRows(db, actor).where('p.kind', '<>', 'reply');
  query =
    target.kind === 'company'
      ? query.where('p.company_id', '=', target.id)
      : query.where('p.author_id', '=', target.id).where('p.company_id', 'is', null);
  query =
    target.id === actor.characterId
      ? query.where('p.status', 'in', ['live', 'removed'])
      : query.where('p.status', '=', 'live');
  if (after !== null) {
    query = query.where(sql<boolean>`(p.created_at, p.id) < (${after.at}, ${after.id}::uuid)`);
  }
  const rows = await query
    .orderBy('p.created_at', 'desc')
    .orderBy('p.id', 'desc')
    .limit(PAGE + 1)
    .execute();
  const last = rows[PAGE - 1];
  return {
    items: await postDtos(db, actor, rows.slice(0, PAGE), now),
    nextCursor:
      rows.length > PAGE && last !== undefined ? cursorOf(last.created_at, last.id) : null,
  };
}

export async function people(
  deps: Deps,
  actor: PlayerActor,
  input: RouteParsed<'people'>['query'],
) {
  const { db } = deps;
  const target = await targetOf(db, actor, input);
  const after = readCursor(input.cursor);
  const side = input.side === 'followers' ? 'f.follower_id' : 'f.target_id';
  const rows = await db
    .selectFrom('follows as f')
    .innerJoin('characters as c', 'c.id', side)
    .innerJoin('cities', 'cities.id', 'c.city_id')
    .select([...cardColumns, 'f.created_at'])
    .where(input.side === 'followers' ? 'f.target_id' : 'f.follower_id', '=', target.id)
    .where('c.status', '=', 'active')
    .where(({ not }) => not(blockedBetween(actor.characterId, sql.ref('c.id'))))
    .$if(after !== null, (query) =>
      query.where(
        sql<boolean>`(f.created_at, c.id) < (${after?.at ?? null}, ${after?.id ?? null}::uuid)`,
      ),
    )
    .orderBy('f.created_at', 'desc')
    .orderBy('c.id', 'desc')
    .limit(PAGE + 1)
    .execute();
  const last = rows[PAGE - 1];
  return {
    items: rows.slice(0, PAGE).map(playerCard),
    nextCursor:
      rows.length > PAGE && last !== undefined ? cursorOf(last.created_at, last.id) : null,
  };
}

const postCount = async (db: DbOrTrx, target: Target): Promise<number> => {
  const base = db
    .selectFrom('posts')
    .select((eb) => eb.fn.countAll<bigint>().as('count'))
    .where('status', '=', 'live')
    .where('kind', '<>', 'reply');
  const row = await (
    target.kind === 'company'
      ? base.where('company_id', '=', target.id)
      : base.where('author_id', '=', target.id).where('company_id', 'is', null)
  ).executeTakeFirstOrThrow();
  return Number(row.count);
};

export async function playerPage(
  deps: Deps,
  actor: PlayerActor,
  publicNo: string,
): Promise<SocialPageDto> {
  const { db } = deps;
  const me = actor.characterId;
  const target = await targetOf(db, actor, { publicNo });
  const [row, cards, posts, iFollow, followsMe, muted, blocked, companies] = await Promise.all([
    db
      .selectFrom('characters')
      .select(['bio', 'followers', 'following', 'message_policy'])
      .where('id', '=', target.id)
      .executeTakeFirstOrThrow(),
    cardsById(db, [target.id]),
    postCount(db, target),
    followsTarget(db, me, target.id),
    followsTarget(db, target.id, me),
    db
      .selectFrom('player_mutes')
      .select('muted_id')
      .where('muter_id', '=', me)
      .where('muted_id', '=', target.id)
      .executeTakeFirst(),
    blockedBy(db, me, target.id),
    db
      .selectFrom('company_roles as r')
      .innerJoin('companies as c', 'c.id', 'r.company_id')
      .select(['c.id', 'c.name', 'c.logo', 'c.colour'])
      .where('r.character_id', '=', target.id)
      .where('r.role', '=', 'ceo')
      .where('c.status', 'in', LIVE)
      .orderBy('c.activated_at')
      .limit(6)
      .execute(),
  ]);
  return {
    kind: 'character',
    player: found(cards.get(target.id)),
    company: null,
    bio: blocked ? '' : row.bio,
    followers: row.followers,
    following: row.following,
    posts: blocked ? 0 : posts,
    mine: target.id === me,
    iFollow,
    followsMe,
    muted: muted !== undefined,
    blocked,
    canMessage: target.id !== me && !blocked && (row.message_policy !== 'closed' || followsMe),
    companies: blocked ? [] : companies,
    offers: [],
  };
}

export async function companyPage(
  deps: Deps,
  actor: PlayerActor,
  id: string,
): Promise<SocialPageDto> {
  const { db } = deps;
  const now = deps.clock.now();
  const target = await targetOf(db, actor, { companyId: id });
  const [row, posts, iFollow, listings, jobs, stock, mine] = await Promise.all([
    db
      .selectFrom('companies as c')
      .innerJoin('cities', 'cities.id', 'c.city_id')
      .selectAll('c')
      .select('cities.name_ar as city_name')
      .where('c.id', '=', id)
      .executeTakeFirstOrThrow(),
    postCount(db, target),
    followsTarget(db, actor.characterId, id),
    db
      .selectFrom('listings')
      .select('id')
      .where('seller_kind', '=', 'company')
      .where('seller_id', '=', id)
      .where('status', '=', 'open')
      .orderBy('created_at', 'desc')
      .limit(6)
      .execute(),
    db
      .selectFrom('job_openings')
      .select('id')
      .where('company_id', '=', id)
      .where('status', '=', 'open')
      .limit(4)
      .execute(),
    db
      .selectFrom('stocks')
      .select('id')
      .where('company_id', '=', id)
      .where('status', 'in', ['listed', 'halted', 'offering'])
      .executeTakeFirst(),
    db
      .selectFrom('company_roles')
      .select('character_id')
      .where('company_id', '=', id)
      .where('character_id', '=', actor.characterId)
      .where('role', '=', 'ceo')
      .executeTakeFirst(),
  ]);
  const offers = await attachmentsOf(
    db,
    actor.worldId,
    [
      ...listings.map((item) => ({ kind: 'listing' as const, id: item.id })),
      ...jobs.map((item) => ({ kind: 'job' as const, id: item.id })),
    ],
    now,
  );
  return {
    kind: 'company',
    player: null,
    company: {
      id,
      name: row.name,
      logo: row.logo,
      colour: row.colour,
      sectorName: row.form === 'holding' ? 'قابضة' : SECTORS[row.sector].name,
      cityName: row.city_name,
      verified: row.verified,
      stockId: stock?.id ?? null,
    },
    bio: isLive(row) ? row.bio : 'الشركة مقفلة',
    followers: row.followers,
    following: null,
    posts,
    mine: mine !== undefined,
    iFollow,
    followsMe: false,
    muted: false,
    blocked: false,
    canMessage: false,
    companies: [],
    offers: [...offers.values()].filter((item) => item.live),
  };
}

export async function socialSettings(deps: Deps, actor: PlayerActor): Promise<SocialSettingsDto> {
  const { db } = deps;
  const [row, { value: policy }, pages] = await Promise.all([
    db
      .selectFrom('characters')
      .select(['bio', 'message_policy'])
      .where('id', '=', actor.characterId)
      .executeTakeFirstOrThrow(),
    setting(db, 'social.policy', deps.clock.now()),
    db
      .selectFrom('company_roles as r')
      .innerJoin('companies as c', 'c.id', 'r.company_id')
      .select(['c.id', 'c.name', 'c.logo', 'c.colour'])
      .where('r.character_id', '=', actor.characterId)
      .where('r.role', '=', 'ceo')
      .where('c.status', 'in', LIVE)
      .orderBy('c.activated_at')
      .execute(),
  ]);
  return {
    bio: row.bio,
    messagePolicy: row.message_policy,
    policies: Object.entries(MESSAGE_POLICIES).map(([id, item]) => ({ id, ...item })),
    limits: {
      post: policy.postMax,
      message: policy.messageMax,
      images: policy.images,
      bio: policy.bioMax,
      pollHours: [...policy.pollHours],
    },
    pages,
  };
}

export async function updateSocial(
  deps: Deps,
  actor: PlayerActor,
  input: RouteParsed<'updateSocial'>['body'],
): Promise<SocialSettingsDto> {
  if (input.bio !== undefined) requirePublicText(input.bio);
  if (input.bio !== undefined || input.messagePolicy !== undefined) {
    await deps.db
      .updateTable('characters')
      .set({
        ...(input.bio === undefined ? {} : { bio: input.bio.replace(/\n/g, ' ') }),
        ...(input.messagePolicy === undefined ? {} : { message_policy: input.messagePolicy }),
        updated_at: deps.clock.now(),
      })
      .where('id', '=', actor.characterId)
      .execute();
  }
  return socialSettings(deps, actor);
}

/* ---------- حذف الحساب ---------- */

/** اللي أقفل حسابه: منشوراته وصوره ومتابعاته تنشال، وعدّادات غيره تنضبط. */
export async function releaseSocial(trx: Trx, deps: Deps, id: string): Promise<void> {
  const live = await trx
    .updateTable('posts')
    .set({ status: 'deleted' })
    .where('author_id', '=', id)
    .where('status', '=', 'live')
    .returningAll()
    .execute();
  for (const row of live) await takeDown(trx, deps, row);
  await stopCampaignsBy(trx, deps, character(id));
  const likes = await trx
    .deleteFrom('post_likes')
    .where('character_id', '=', id)
    .returning('post_id')
    .execute();
  for (const row of likes) await countOn(trx, row.post_id, 'likes', -1);
  const links = await trx
    .deleteFrom('follows')
    .where((eb) => eb.or([eb('follower_id', '=', id), eb('target_id', '=', id)]))
    .returning(['follower_id', 'target_id', 'target_kind'])
    .execute();
  for (const row of links) {
    await countFollow(trx, row.follower_id, { kind: row.target_kind, id: row.target_id }, -1);
  }
  await trx
    .deleteFrom('player_mutes')
    .where((eb) => eb.or([eb('muter_id', '=', id), eb('muted_id', '=', id)]))
    .execute();
  await trx.updateTable('characters').set({ bio: '' }).where('id', '=', id).execute();
}
