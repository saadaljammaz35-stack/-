/**
 * الرسائل (القسم 27): محادثات ثنائية ومجموعات.
 *
 * كل لاعب يقرر مين يراسله. اللي ما يتابعه توصل رسالته كطلب بدون تنبيه ولا صور، والحظر من أي طرف
 * يوقف المراسلة برد واحد ما يكشف السبب. رقم الاتصال والبريد والموقع الحقيقي ما تنرسل.
 */
import type { ChatMessageDto, ChatPageDto, ChatThreadDto, RouteParsed } from '@sumu/contracts';
import { type Selectable, sql } from 'kysely';
import type { DB } from '../db/schema.ts';
import { transact } from '../db/tx.ts';
import type { DbOrTrx, Deps, Trx } from '../deps.ts';
import { AppError, found } from '../errors.ts';
import { newId } from '../util/ids.ts';
import { excerpt, isReservedName } from '../util/text.ts';
import { attachmentKey, attachmentsOf } from './attachments.ts';
import { emit, notify } from './events.ts';
import { followsTarget } from './follows.ts';
import { once } from './idempotency.ts';
import { hideMedia, pictureDto, useMedia } from './media.ts';
import { character } from './party.ts';
import { cardsById, characterByPublicNo, isBlockedEitherWay, type PlayerActor } from './players.ts';
import { limit } from './rate-limit.ts';
import { registerReportSource } from './security.ts';
import { setting } from './settings.ts';
import { requirePublicText } from './social.ts';

type ThreadRow = Selectable<DB['threads']>;
type MemberRow = Selectable<DB['thread_members']>;
type MessageRow = Selectable<DB['messages']>;
const PAGE = 30;
/** رسائل الطلب قبل ما ينقبل. */
const REQUEST_MESSAGES = 3;

const messageLink = (id: string) => ({ type: 'module', id: 'messages', ref: id }) as const;
const hiddenFrom = (me: string, author: string) => sql<boolean>`exists (
  select 1 from player_blocks b where b.blocker_id = ${me} and b.blocked_id = ${sql.ref(author)})`;

/** كيف توصل رسالة لاعب للاعب ثاني: مباشرة، أو كطلب، أو ما توصل. */
async function reach(
  db: DbOrTrx,
  target: string,
  sender: string,
): Promise<'active' | 'request' | null> {
  const row = await db
    .selectFrom('characters')
    .select(['message_policy', 'status'])
    .where('id', '=', target)
    .executeTakeFirstOrThrow();
  if (row.status !== 'active' || (await isBlockedEitherWay(db, target, sender))) return null;
  if (row.message_policy === 'open' || (await followsTarget(db, target, sender))) return 'active';
  return row.message_policy === 'requests' ? 'request' : null;
}

/* ---------- القراءة ---------- */

async function threadDtos(
  db: DbOrTrx,
  actor: PlayerActor,
  only: { readonly id?: string; readonly state?: 'active' | 'request' },
): Promise<ChatThreadDto[]> {
  const me = actor.characterId;
  const { rows } = await sql<{
    id: string;
    kind: 'direct' | 'group';
    name: string;
    last_at: Date;
    state: 'active' | 'request' | 'left';
    role: 'owner' | 'member';
    muted: boolean;
    other: string | null;
    members: number;
    unread: number;
    body: string | null;
    message_kind: 'text' | 'event' | null;
    status: 'live' | 'deleted' | 'removed' | null;
    author_id: string | null;
    author: string | null;
    created_at: Date | null;
    picture: boolean | null;
  }>`
    select t.id, t.kind, t.name, t.last_at, m.state, m.role, m.muted,
           case when t.kind = 'direct' then (select o.character_id from thread_members o
             where o.thread_id = t.id and o.character_id <> ${me} limit 1) end as other,
           (select count(*)::int from thread_members a where a.thread_id = t.id and a.state = 'active') as members,
           (select count(*)::int from messages x where x.thread_id = t.id
              and x.seq > greatest(m.read_seq, m.from_seq) and x.kind = 'text' and x.status = 'live'
              and x.author_id <> ${me} and not ${hiddenFrom(me, 'x.author_id')}) as unread,
           last.*
      from thread_members m join threads t on t.id = m.thread_id
      left join lateral (
        select x.body, x.kind as message_kind, x.status, x.author_id, a.display_name as author, x.created_at,
               x.media_id is not null as picture
          from messages x join characters a on a.id = x.author_id
         where x.thread_id = t.id and x.seq > m.from_seq and not ${hiddenFrom(me, 'x.author_id')}
         order by x.seq desc limit 1) last on true
     where m.character_id = ${me} and m.world_id = ${actor.worldId} and m.state <> 'left'
       and (${only.id ?? null}::uuid is null or t.id = ${only.id ?? null}::uuid)
       and (${only.state ?? null}::text is null
            or (m.state = ${only.state ?? null} and (t.kind = 'group' or t.last_seq > m.from_seq)))
     order by t.last_at desc, t.id limit 100`.execute(db);
  const cards = await cardsById(
    db,
    rows.flatMap((row) => row.other ?? []),
  );
  return rows.map((row) => {
    const other = row.other === null ? null : (cards.get(row.other) ?? null);
    const text =
      row.status !== 'live'
        ? 'رسالة محذوفة'
        : row.message_kind === 'event'
          ? `${row.author ?? ''} ${row.body ?? ''}`
          : excerpt(row.body ?? '', 80) || (row.picture === true ? 'صورة' : 'مرفق');
    return {
      id: row.id,
      kind: row.kind,
      name: other?.displayName ?? row.name,
      with: other,
      state: row.state,
      owner: row.role === 'owner',
      members: row.members,
      muted: row.muted,
      unread: row.unread,
      last:
        row.created_at === null
          ? null
          : {
              text,
              mine: row.author_id === me,
              author: row.author ?? '',
              at: row.created_at.toISOString(),
            },
      at: row.last_at.toISOString(),
    };
  });
}

export async function threads(deps: Deps, actor: PlayerActor, tab: 'active' | 'request') {
  const [active, requests] = await Promise.all([
    threadDtos(deps.db, actor, { state: 'active' }),
    threadDtos(deps.db, actor, { state: 'request' }),
  ]);
  return {
    items: tab === 'active' ? active : requests,
    requests: requests.length,
    unread: active.filter((item) => item.unread > 0 && !item.muted).length,
  };
}

async function messageDtos(
  db: DbOrTrx,
  actor: PlayerActor,
  rows: readonly MessageRow[],
  now: Date,
): Promise<ChatMessageDto[]> {
  if (rows.length === 0) return [];
  const live = rows.filter((row) => row.status === 'live');
  const mediaIds = live.flatMap((row) => row.media_id ?? []);
  const [cards, media, attachments] = await Promise.all([
    cardsById(
      db,
      rows.map((row) => row.author_id),
    ),
    mediaIds.length === 0
      ? []
      : db
          .selectFrom('media')
          .select(['id', 'key', 'width', 'height'])
          .where('id', 'in', mediaIds)
          .execute(),
    attachmentsOf(
      db,
      actor.worldId,
      live.flatMap((row) =>
        row.attachment_kind === null || row.attachment_id === null
          ? []
          : [{ kind: row.attachment_kind, id: row.attachment_id }],
      ),
      now,
    ),
  ]);
  return rows.map((row) => {
    const shown = row.status === 'live';
    const picture = media.find((item) => item.id === row.media_id);
    return {
      id: row.id,
      seq: row.seq,
      kind: row.kind,
      author: found(cards.get(row.author_id)),
      mine: row.author_id === actor.characterId,
      status: row.status,
      body: shown ? row.body : '',
      picture: picture === undefined || !shown ? null : pictureDto(picture),
      attachment:
        !shown || row.attachment_kind === null || row.attachment_id === null
          ? null
          : (attachments.get(attachmentKey({ kind: row.attachment_kind, id: row.attachment_id })) ??
            null),
      createdAt: row.created_at.toISOString(),
    };
  });
}

const memberOf = async (db: DbOrTrx, actor: PlayerActor, threadId: string): Promise<MemberRow> => {
  const row = await db
    .selectFrom('thread_members')
    .selectAll()
    .where('world_id', '=', actor.worldId)
    .where('thread_id', '=', threadId)
    .where('character_id', '=', actor.characterId)
    .where('state', '<>', 'left')
    .executeTakeFirst();
  return found(row);
};

const partnerOf = (db: DbOrTrx, threadId: string, me: string) =>
  db
    .selectFrom('thread_members')
    .selectAll()
    .where('thread_id', '=', threadId)
    .where('character_id', '<>', me)
    .executeTakeFirstOrThrow();

/** يقدر يرسل للطرف الثاني؟ ويعيد الحالة اللي توصله فيها الرسالة، أو null. */
async function deliverTo(
  db: DbOrTrx,
  partner: MemberRow,
  me: string,
): Promise<'active' | 'request' | null> {
  // المحادثة المقبولة تكمل حتى لو تغيّر الإعداد. الحظر وحده يوقفها.
  if (partner.state === 'active') {
    return (await stopped(db, partner.character_id, me)) ? null : 'active';
  }
  const way = await reach(db, partner.character_id, me);
  // رفض الطلب ينحفظ: ما ينفتح مرة ثانية إلا إذا راسل هو.
  if (partner.state === 'left') return partner.muted ? null : way;
  if (await stopped(db, partner.character_id, me)) return null;
  const { sent } = await db
    .selectFrom('messages')
    .select((eb) => eb.fn.countAll<bigint>().as('sent'))
    .where('thread_id', '=', partner.thread_id)
    .where('author_id', '=', me)
    .where('seq', '>', partner.from_seq)
    .executeTakeFirstOrThrow();
  return Number(sent) < REQUEST_MESSAGES ? (way === 'active' ? 'active' : 'request') : null;
}

/** الطرف الثاني مو موجود أو بينهم حظر. */
async function stopped(db: DbOrTrx, target: string, me: string): Promise<boolean> {
  const { status } = await db
    .selectFrom('characters')
    .select('status')
    .where('id', '=', target)
    .executeTakeFirstOrThrow();
  return status !== 'active' || (await isBlockedEitherWay(db, target, me));
}

export async function thread(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  before: number | undefined,
): Promise<ChatPageDto> {
  const { db } = deps;
  const me = actor.characterId;
  const mine = await memberOf(db, actor, id);
  let query = db
    .selectFrom('messages')
    .selectAll()
    .where('thread_id', '=', id)
    .where('seq', '>', mine.from_seq)
    .where(({ not }) => not(hiddenFrom(me, 'author_id')));
  if (before !== undefined) query = query.where('seq', '<', before);
  const [[dto], rows, members] = await Promise.all([
    threadDtos(db, actor, { id }),
    query
      .orderBy('seq', 'desc')
      .limit(PAGE + 1)
      .execute(),
    db
      .selectFrom('thread_members')
      .selectAll()
      .where('thread_id', '=', id)
      .where('state', '<>', 'left')
      .orderBy('role', 'desc')
      .orderBy('joined_at')
      .execute(),
  ]);
  const info = found(dto);
  const page = rows.slice(0, PAGE).reverse();
  const [cards, messages, partner] = await Promise.all([
    cardsById(
      db,
      members.map((row) => row.character_id),
    ),
    messageDtos(db, actor, page, deps.clock.now()),
    info.kind === 'direct' ? partnerOf(db, id, me) : null,
  ]);
  return {
    thread: info,
    members: members.map((row) => ({
      player: found(cards.get(row.character_id)),
      role: row.role,
      waiting: row.state === 'request',
    })),
    messages,
    before: rows.length > PAGE ? (page[0]?.seq ?? null) : null,
    seenSeq: partner?.state === 'active' ? partner.read_seq : 0,
    canSend: partner === null || (await deliverTo(db, partner, me)) !== null,
  };
}

/* ---------- الكتابة ---------- */

const lockThread = async (trx: Trx, worldId: string, id: string): Promise<ThreadRow> =>
  found(
    await trx
      .selectFrom('threads')
      .selectAll()
      .where('world_id', '=', worldId)
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst(),
  );

/** يضيف سطراً للمحادثة برقمها التالي، والقفل على صفها يضمن ترتيباً واحداً عند الكل. */
async function append(
  trx: Trx,
  deps: Deps,
  row: ThreadRow,
  input: Pick<MessageRow, 'author_id' | 'kind' | 'body'> &
    Partial<Pick<MessageRow, 'media_id' | 'attachment_kind' | 'attachment_id'>>,
): Promise<MessageRow> {
  const now = deps.clock.now();
  const { last_seq: seq } = await trx
    .updateTable('threads')
    .set((eb) => ({ last_seq: eb('last_seq', '+', 1), last_at: now }))
    .where('id', '=', row.id)
    .returning('last_seq')
    .executeTakeFirstOrThrow();
  return trx
    .insertInto('messages')
    .values({
      id: newId(deps),
      world_id: row.world_id,
      thread_id: row.id,
      seq,
      author_id: input.author_id,
      kind: input.kind,
      body: input.body,
      media_id: input.media_id ?? null,
      attachment_kind: input.attachment_kind ?? null,
      attachment_id: input.attachment_id ?? null,
      removed_reason: null,
      created_at: now,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}

/** يحدّث أجهزة الأعضاء. التنبيه لأول رسالة ما انقرت بس، والطلبات والمكتوم بدون تنبيه. */
async function spread(trx: Trx, deps: Deps, row: ThreadRow, message: MessageRow): Promise<void> {
  const members = await trx
    .selectFrom('thread_members')
    .selectAll()
    .where('thread_id', '=', row.id)
    .where('state', '<>', 'left')
    .where(({ not }) =>
      not(sql<boolean>`exists (select 1 from player_blocks b
        where b.blocker_id = thread_members.character_id and b.blocked_id = ${message.author_id})`),
    )
    .execute();
  const sender = found((await cardsById(trx, [message.author_id])).get(message.author_id));
  const alerted = new Set<string>();
  for (const member of members) {
    if (
      message.kind === 'event' ||
      member.character_id === message.author_id ||
      member.state !== 'active' ||
      member.muted
    ) {
      continue;
    }
    const waiting = await trx
      .selectFrom('messages')
      .select('id')
      .where('thread_id', '=', row.id)
      .where('kind', '=', 'text')
      .where('author_id', '<>', member.character_id)
      .where('seq', '>', Math.max(member.read_seq, member.from_seq))
      .where('seq', '<', message.seq)
      .limit(1)
      .executeTakeFirst();
    if (waiting !== undefined) continue;
    const text = excerpt(message.body, 50) || (message.media_id === null ? 'مرفق' : 'صورة');
    await notify(trx, deps, {
      worldId: row.world_id,
      characterId: member.character_id,
      eventKey: `message:${message.id}`,
      kind: 'message',
      subject:
        row.kind === 'group'
          ? `${row.name}، ${sender.displayName}: ${text}`
          : `${sender.displayName}: ${text}`,
      link: messageLink(row.id),
    });
    alerted.add(member.character_id);
  }
  await emit(
    trx,
    deps,
    row.world_id,
    members.map((member) => ({
      characterId: member.character_id,
      types: alerted.has(member.character_id) ? ['message', 'notification'] : ['message'],
    })),
  );
}

export async function openDirect(
  deps: Deps,
  actor: PlayerActor,
  publicNo: string,
): Promise<{ id: string }> {
  const me = actor.characterId;
  return transact(deps, async (trx) => {
    const target = found(await characterByPublicNo(trx, actor.worldId, publicNo));
    if (target.id === me) throw new AppError('VALIDATION', { fields: ['body.publicNo'] });
    const now = deps.clock.now();
    const directKey = [me, target.id].sort().join(':');
    const existing = await trx
      .selectFrom('threads')
      .select(['id', 'last_seq'])
      .where('world_id', '=', actor.worldId)
      .where('direct_key', '=', directKey)
      .forUpdate()
      .executeTakeFirst();
    if (existing !== undefined) {
      // يرجع يفتحها حتى لو سبق وحذفها من عنده.
      await trx
        .updateTable('thread_members')
        .set({ state: 'active', muted: false })
        .where('thread_id', '=', existing.id)
        .where('character_id', '=', me)
        .where('state', '=', 'left')
        .execute();
      return { id: existing.id };
    }
    const way = await reach(trx, target.id, me);
    if (way === null) throw new AppError('MESSAGES_CLOSED');
    const id = newId(deps);
    const added = await trx
      .insertInto('threads')
      .values({
        id,
        world_id: actor.worldId,
        kind: 'direct',
        direct_key: directKey,
        last_at: now,
        created_at: now,
      })
      .onConflict((oc) => oc.columns(['world_id', 'direct_key']).doNothing())
      .returning('id')
      .executeTakeFirst();
    if (added === undefined) {
      const same = await trx
        .selectFrom('threads')
        .select('id')
        .where('world_id', '=', actor.worldId)
        .where('direct_key', '=', directKey)
        .executeTakeFirstOrThrow();
      return { id: same.id };
    }
    await trx
      .insertInto('thread_members')
      .values(
        [
          { character_id: me, state: 'active' as const },
          { character_id: target.id, state: way },
        ].map((item) => ({ world_id: actor.worldId, thread_id: id, joined_at: now, ...item })),
      )
      .execute();
    return { id };
  });
}

function requireGroupName(name: string): void {
  requirePublicText(name);
  if (isReservedName(name)) throw new AppError('VALIDATION', { fields: ['body.name'] });
}

/** يدعو لاعبين. اللي ما يتابع صاحب الدعوة تجيه كطلب. */
async function invite(
  trx: Trx,
  deps: Deps,
  actor: PlayerActor,
  row: ThreadRow,
  numbers: readonly string[],
): Promise<void> {
  const { value: policy } = await setting(trx, 'social.policy', deps.clock.now());
  const now = deps.clock.now();
  for (const publicNo of [...new Set(numbers)]) {
    const target = found(await characterByPublicNo(trx, actor.worldId, publicNo));
    if (target.id === actor.characterId) continue;
    const way = await reach(trx, target.id, actor.characterId);
    if (way === null) throw new AppError('MESSAGES_CLOSED', { player: target.display_name });
    await trx
      .insertInto('thread_members')
      .values({
        world_id: actor.worldId,
        thread_id: row.id,
        character_id: target.id,
        state: way,
        from_seq: row.last_seq,
        read_seq: row.last_seq,
        joined_at: now,
      })
      .onConflict((oc) =>
        oc
          .columns(['thread_id', 'character_id'])
          .doUpdateSet({
            // اللي سبق وطلع ترجع له الدعوة كطلب يقبله هو.
            state: 'request',
            muted: false,
            role: 'member',
            from_seq: row.last_seq,
            read_seq: row.last_seq,
            joined_at: now,
          })
          .where('thread_members.state', '=', 'left'),
      )
      .execute();
  }
  const { count } = await trx
    .selectFrom('thread_members')
    .select((eb) => eb.fn.countAll<bigint>().as('count'))
    .where('thread_id', '=', row.id)
    .where('state', '<>', 'left')
    .executeTakeFirstOrThrow();
  if (Number(count) > policy.groupMembers) {
    throw new AppError('GROUP_FULL', { max: policy.groupMembers });
  }
}

export async function createGroup(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  input: RouteParsed<'createGroup'>['body'],
): Promise<{ id: string }> {
  await limit(deps, 'group.player', actor.characterId);
  requireGroupName(input.name);
  return once(
    deps,
    {
      actorId: actor.characterId,
      worldId: actor.worldId,
      scope: 'message.group',
      key,
      request: input,
    },
    async (trx) => {
      const now = deps.clock.now();
      const row = await trx
        .insertInto('threads')
        .values({
          id: newId(deps),
          world_id: actor.worldId,
          kind: 'group',
          name: input.name,
          direct_key: null,
          last_at: now,
          created_at: now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      await trx
        .insertInto('thread_members')
        .values({
          world_id: actor.worldId,
          thread_id: row.id,
          character_id: actor.characterId,
          state: 'active',
          role: 'owner',
          joined_at: now,
        })
        .execute();
      await invite(trx, deps, actor, row, input.members);
      await say(trx, deps, row, actor.characterId, 'أنشأ المجموعة');
      return { id: row.id };
    },
  );
}

/** سطر من النظام داخل المجموعة: دخول أو خروج أو تغيير اسم. */
async function say(
  trx: Trx,
  deps: Deps,
  row: ThreadRow,
  authorId: string,
  body: string,
): Promise<void> {
  await spread(
    trx,
    deps,
    row,
    await append(trx, deps, row, { author_id: authorId, kind: 'event', body }),
  );
}

const requireOwner = (row: ThreadRow, mine: MemberRow) => {
  if (row.kind !== 'group' || mine.role !== 'owner' || mine.state !== 'active') {
    throw new AppError('FORBIDDEN');
  }
};

export async function updateGroup(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  input: RouteParsed<'updateGroup'>['body'],
): Promise<ChatThreadDto> {
  const { name } = input;
  if (name !== undefined) requireGroupName(name);
  await transact(deps, async (trx) => {
    const row = await lockThread(trx, actor.worldId, id);
    const mine = await memberOf(trx, actor, id);
    if (input.muted !== undefined) {
      await trx
        .updateTable('thread_members')
        .set({ muted: input.muted })
        .where('thread_id', '=', id)
        .where('character_id', '=', actor.characterId)
        .execute();
    }
    if (name !== undefined && name !== row.name) {
      requireOwner(row, mine);
      await trx.updateTable('threads').set({ name }).where('id', '=', id).execute();
      await say(trx, deps, { ...row, name }, actor.characterId, `غيّر الاسم إلى «${name}»`);
    }
  });
  return found((await threadDtos(deps.db, actor, { id }))[0]);
}

export async function changeMembers(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  input: RouteParsed<'changeMembers'>['body'],
): Promise<void> {
  await transact(deps, async (trx) => {
    const row = await lockThread(trx, actor.worldId, id);
    requireOwner(row, await memberOf(trx, actor, id));
    if (input.add.length > 0) await invite(trx, deps, actor, row, input.add);
    if (input.remove !== undefined) {
      const target = found(await characterByPublicNo(trx, actor.worldId, input.remove));
      if (target.id === actor.characterId) {
        throw new AppError('VALIDATION', { fields: ['body.remove'] });
      }
      const out = await trx
        .updateTable('thread_members')
        .set({ state: 'left', from_seq: row.last_seq })
        .where('thread_id', '=', id)
        .where('character_id', '=', target.id)
        .where('state', '<>', 'left')
        .returning('character_id')
        .executeTakeFirst();
      if (out === undefined) throw new AppError('NOT_FOUND');
      await emit(trx, deps, actor.worldId, [{ characterId: target.id, types: ['message'] }]);
      await say(trx, deps, row, actor.characterId, `أخرج ${target.display_name}`);
    } else if (input.add.length > 0) {
      await say(trx, deps, row, actor.characterId, 'دعا أعضاء جدد');
    }
  });
}

export async function sendMessage(
  deps: Deps,
  actor: PlayerActor,
  key: string,
  id: string,
  input: RouteParsed<'sendMessage'>['body'],
): Promise<ChatMessageDto> {
  await limit(deps, 'message.player', actor.characterId);
  const { body, media, attachment } = input;
  if (body === '' && media === undefined && attachment === undefined) {
    throw new AppError('VALIDATION', { fields: ['body.body'] });
  }
  requirePublicText(body);
  const me = actor.characterId;
  const { messageId } = await once(
    deps,
    {
      actorId: me,
      worldId: actor.worldId,
      scope: 'message.send',
      key,
      request: { id, ...input },
    },
    async (trx) => {
      const now = deps.clock.now();
      const row = await lockThread(trx, actor.worldId, id);
      const mine = await memberOf(trx, actor, id);
      if (row.kind === 'direct') {
        const partner = await partnerOf(trx, id, me);
        const way = await deliverTo(trx, partner, me);
        if (way === null) throw new AppError('MESSAGES_CLOSED');
        if (way === 'request' && media !== undefined) {
          throw new AppError('VALIDATION', { fields: ['body.media'] });
        }
        if (partner.state !== way) {
          await trx
            .updateTable('thread_members')
            .set({ state: way })
            .where('thread_id', '=', id)
            .where('character_id', '=', partner.character_id)
            .execute();
        }
      } else if (mine.state !== 'active') throw new AppError('MESSAGES_CLOSED');
      if (attachment !== undefined) {
        const items = await attachmentsOf(trx, actor.worldId, [attachment], now);
        if (items.size === 0) throw new AppError('NOT_FOUND');
      }
      if (media !== undefined) await useMedia(trx, actor, [media], now);
      const message = await append(trx, deps, row, {
        author_id: me,
        kind: 'text',
        body,
        media_id: media ?? null,
        attachment_kind: attachment?.kind ?? null,
        attachment_id: attachment?.id ?? null,
      });
      // الرد على طلب مراسلة قبول له.
      await trx
        .updateTable('thread_members')
        .set({ state: 'active', read_seq: message.seq })
        .where('thread_id', '=', id)
        .where('character_id', '=', me)
        .execute();
      await spread(trx, deps, row, message);
      return { messageId: message.id };
    },
  );
  const row = await deps.db
    .selectFrom('messages')
    .selectAll()
    .where('id', '=', messageId)
    .executeTakeFirstOrThrow();
  return found((await messageDtos(deps.db, actor, [row], deps.clock.now()))[0]);
}

const tellThread = async (trx: Trx, deps: Deps, worldId: string, threadId: string) => {
  const members = await trx
    .selectFrom('thread_members')
    .select('character_id')
    .where('thread_id', '=', threadId)
    .where('state', '<>', 'left')
    .execute();
  await emit(
    trx,
    deps,
    worldId,
    members.map((member) => ({ characterId: member.character_id, types: ['message'] })),
  );
};

export async function deleteMessage(deps: Deps, actor: PlayerActor, id: string): Promise<void> {
  await transact(deps, async (trx) => {
    const row = await trx
      .updateTable('messages')
      .set({ status: 'deleted', body: '' })
      .where('id', '=', id)
      .where('author_id', '=', actor.characterId)
      .where('kind', '=', 'text')
      .where('status', '=', 'live')
      .returning(['thread_id', 'media_id'])
      .executeTakeFirst();
    if (row === undefined) throw new AppError('NOT_FOUND');
    if (row.media_id !== null) await hideMedia(trx, [row.media_id], deps.clock.now());
    await tellThread(trx, deps, actor.worldId, row.thread_id);
  });
}

export async function readThread(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  seq: number,
): Promise<void> {
  await memberOf(deps.db, actor, id);
  await deps.db
    .updateTable('thread_members')
    .set({
      read_seq: sql<number>`greatest(read_seq, least(${seq}::int, (select last_seq from threads where id = ${id})))`,
    })
    .where('thread_id', '=', id)
    .where('character_id', '=', actor.characterId)
    .execute();
  // تنبيه الرسالة ينقرا مع قراءتها.
  await deps.db
    .updateTable('notifications')
    .set({ read_at: deps.clock.now() })
    .where('character_id', '=', actor.characterId)
    .where('kind', '=', 'message')
    .where('read_at', 'is', null)
    .where(sql<boolean>`link ->> 'ref' = ${id}`)
    .execute();
}

export async function answerRequest(
  deps: Deps,
  actor: PlayerActor,
  id: string,
  accept: boolean,
): Promise<void> {
  await transact(deps, async (trx) => {
    const row = await lockThread(trx, actor.worldId, id);
    const mine = await memberOf(trx, actor, id);
    if (mine.state !== 'request') throw new AppError('STAGE_PASSED');
    await trx
      .updateTable('thread_members')
      .set(accept ? { state: 'active' } : { state: 'left', from_seq: row.last_seq, muted: true })
      .where('thread_id', '=', id)
      .where('character_id', '=', actor.characterId)
      .execute();
    if (accept && row.kind === 'group') {
      await say(trx, deps, row, actor.characterId, 'دخل المجموعة');
    } else await tellThread(trx, deps, actor.worldId, id);
  });
}

/** خروج عضو. إذا كان صاحب المجموعة تروح لأقدم عضو. */
async function leave(trx: Trx, deps: Deps, row: ThreadRow, mine: MemberRow): Promise<void> {
  await trx
    .updateTable('thread_members')
    .set({ state: 'left', role: 'member', muted: false, from_seq: row.last_seq })
    .where('thread_id', '=', row.id)
    .where('character_id', '=', mine.character_id)
    .execute();
  if (row.kind !== 'group') return;
  if (mine.role === 'owner') {
    const next = await trx
      .selectFrom('thread_members')
      .select('character_id')
      .where('thread_id', '=', row.id)
      .where('state', '=', 'active')
      .orderBy('joined_at')
      .orderBy('character_id')
      .executeTakeFirst();
    if (next !== undefined) {
      await trx
        .updateTable('thread_members')
        .set({ role: 'owner' })
        .where('thread_id', '=', row.id)
        .where('character_id', '=', next.character_id)
        .execute();
    }
  }
  if (mine.state === 'active') await say(trx, deps, row, mine.character_id, 'طلع من المجموعة');
}

export async function leaveThread(deps: Deps, actor: PlayerActor, id: string): Promise<void> {
  await transact(deps, async (trx) => {
    const row = await lockThread(trx, actor.worldId, id);
    await leave(trx, deps, row, await memberOf(trx, actor, id));
    await emit(trx, deps, actor.worldId, [{ characterId: actor.characterId, types: ['message'] }]);
  });
}

/* ---------- البلاغات وحذف الحساب ---------- */

registerReportSource('message', {
  read: async (db, actor, id) => {
    const row = await db
      .selectFrom('messages as x')
      .innerJoin('thread_members as m', 'm.thread_id', 'x.thread_id')
      .select(['x.author_id', 'x.body'])
      .where('x.id', '=', id)
      .where('x.world_id', '=', actor.worldId)
      .where('x.kind', '=', 'text')
      .where('x.status', '=', 'live')
      .where('m.character_id', '=', actor.characterId)
      .where('m.state', '<>', 'left')
      .whereRef('x.seq', '>', 'm.from_seq')
      .executeTakeFirst();
    return row === undefined ? null : { owner: character(row.author_id), content: row.body };
  },
  content: async (db, id) =>
    (await db.selectFrom('messages').select('body').where('id', '=', id).executeTakeFirst())
      ?.body ?? null,
  remove: async (trx, deps, id, reason) => {
    const row = await trx
      .updateTable('messages')
      .set({ status: 'removed', removed_reason: reason })
      .where('id', '=', id)
      .where('status', '=', 'live')
      .returning(['world_id', 'thread_id', 'author_id', 'media_id'])
      .executeTakeFirst();
    if (row === undefined) throw new AppError('STAGE_PASSED');
    if (row.media_id !== null) await hideMedia(trx, [row.media_id], deps.clock.now());
    await notify(trx, deps, {
      worldId: row.world_id,
      characterId: row.author_id,
      eventKey: `message-removed:${id}`,
      kind: 'system',
      subject: `النظام شال رسالة لك. السبب: ${reason}`,
      link: messageLink(row.thread_id),
    });
    await tellThread(trx, deps, row.world_id, row.thread_id);
  },
});

/** حذف الحساب: رسائله تنمسح ويطلع من مجموعاته. */
export async function releaseMessages(trx: Trx, deps: Deps, id: string): Promise<void> {
  const wiped = await trx
    .updateTable('messages')
    .set({ status: 'deleted', body: '' })
    .where('author_id', '=', id)
    .where('kind', '=', 'text')
    .where('status', '=', 'live')
    .returning('media_id')
    .execute();
  await hideMedia(
    trx,
    wiped.flatMap((row) => row.media_id ?? []),
    deps.clock.now(),
  );
  const joined = await trx
    .selectFrom('thread_members')
    .selectAll()
    .where('character_id', '=', id)
    .where('state', '<>', 'left')
    .orderBy('thread_id')
    .execute();
  for (const mine of joined) {
    const row = await trx
      .selectFrom('threads')
      .selectAll()
      .where('id', '=', mine.thread_id)
      .forUpdate()
      .executeTakeFirstOrThrow();
    await leave(trx, deps, row, mine);
  }
}
