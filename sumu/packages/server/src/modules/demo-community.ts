/** منشورات ورسالة لشخصيات عالم العرض، بنفس جداول المجتمع وقواعده. */
import { extractTags } from '@sumu/economy';
import { json } from '../db/tx.ts';
import type { Deps, Trx } from '../deps.ts';
import { newId } from '../util/ids.ts';
import { searchKey } from '../util/text.ts';
import { countFollow } from './follows.ts';
import { marketNews } from './news.ts';

interface Sample {
  readonly by: number;
  readonly hoursAgo: number;
  readonly body: string;
  readonly poll?: readonly string[];
  readonly likedBy?: readonly number[];
  readonly replies?: readonly { readonly by: number; readonly body: string }[];
}

const POSTS: readonly Sample[] = [
  {
    by: 0,
    hoursAgo: 2,
    body: 'نصيحة للي توه يبدأ: خل لك مبلغ طوارئ قبل ما تفتح أول فرع. #نصايح_البداية',
    likedBy: [1, 2, 3],
    replies: [{ by: 1, body: 'صدقت، أول أسبوع مصاريفه أكثر من مبيعاته.' }],
  },
  {
    by: 1,
    hoursAgo: 5,
    body: 'وش القطاع اللي تنصحون فيه لأول شركة؟ #أول_شركة',
    poll: ['الأغذية', 'التجارة', 'التقنية', 'السياحة'],
    likedBy: [0, 3],
  },
  {
    by: 2,
    hoursAgo: 9,
    body: 'أراقب أسعار السوق هالأسبوع قبل ما أشتري بالجملة. الصبر يوفر عليك. #سوق_الرياض',
    likedBy: [0],
  },
  {
    by: 3,
    hoursAgo: 14,
    body: 'مين داخل تحدي الليلة؟ التجربة المجانية قبله تفرق كثير. #تحدي_الليلة',
    likedBy: [0, 1],
    replies: [{ by: 2, body: 'أنا داخل، وبركز على حساب المصاريف قبل السعر.' }],
  },
];

export async function seedCommunity(
  trx: Trx,
  deps: Deps,
  input: {
    readonly worldId: string;
    readonly visitorId: string;
    readonly contacts: readonly string[];
  },
): Promise<void> {
  const { worldId, visitorId, contacts } = input;
  const now = deps.clock.now();
  const ago = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
  const who = (index: number): string => contacts[index % contacts.length] ?? visitorId;
  for (const sample of POSTS) {
    const id = newId(deps);
    const at = ago(sample.hoursAgo);
    const replies = sample.replies ?? [];
    const likedBy = sample.likedBy ?? [];
    await trx
      .insertInto('posts')
      .values([
        {
          id,
          world_id: worldId,
          author_id: who(sample.by),
          city_id: 'riyadh',
          kind: 'post' as const,
          body: sample.body,
          likes: likedBy.length,
          replies: replies.length,
          created_at: at,
        },
        ...replies.map((reply, index) => ({
          id: newId(deps),
          world_id: worldId,
          author_id: who(reply.by),
          city_id: 'riyadh',
          kind: 'reply' as const,
          parent_id: id,
          root_id: id,
          body: reply.body,
          created_at: new Date(at.getTime() + (index + 1) * 20 * 60_000),
        })),
      ])
      .execute();
    const tags = extractTags(sample.body, 5);
    if (tags.length > 0) {
      await trx
        .insertInto('post_tags')
        .values(
          tags.map((label) => ({
            world_id: worldId,
            post_id: id,
            tag: searchKey(label),
            label,
            created_at: at,
          })),
        )
        .execute();
    }
    if (likedBy.length > 0) {
      await trx
        .insertInto('post_likes')
        .values(
          likedBy.map((index) => ({
            world_id: worldId,
            post_id: id,
            character_id: who(index),
            created_at: new Date(at.getTime() + 600_000),
          })),
        )
        .execute();
    }
    if (sample.poll !== undefined) {
      await trx
        .insertInto('polls')
        .values({
          world_id: worldId,
          post_id: id,
          options: json([...sample.poll]),
          ends_at: new Date(now.getTime() + 24 * 3_600_000),
        })
        .execute();
      await trx
        .insertInto('poll_votes')
        .values(
          [0, 2, 3].map((index) => ({
            world_id: worldId,
            post_id: id,
            character_id: who(index),
            choice: index % 2,
            created_at: new Date(at.getTime() + 900_000),
          })),
        )
        .execute();
    }
  }
  // اللاعب يتابع أول اثنين، وأولهم يتابعه وراسله.
  const [first, second] = [who(0), who(1)];
  const links = [
    [visitorId, first],
    [visitorId, second],
    [first, visitorId],
  ] as const;
  for (const [follower, target] of links) {
    await trx
      .insertInto('follows')
      .values({
        world_id: worldId,
        follower_id: follower,
        target_kind: 'character',
        target_id: target,
        created_at: ago(20),
      })
      .execute();
    await countFollow(trx, follower, { kind: 'character', id: target }, 1);
  }
  const threadId = newId(deps);
  await trx
    .insertInto('threads')
    .values({
      id: threadId,
      world_id: worldId,
      kind: 'direct',
      direct_key: [visitorId, first].sort().join(':'),
      last_seq: 1,
      last_at: ago(1),
      created_at: ago(1),
    })
    .execute();
  await trx
    .insertInto('thread_members')
    .values(
      [visitorId, first].map((characterId) => ({
        world_id: worldId,
        thread_id: threadId,
        character_id: characterId,
        state: 'active' as const,
        read_seq: characterId === first ? 1 : 0,
        joined_at: ago(1),
      })),
    )
    .execute();
  await trx
    .insertInto('messages')
    .values({
      id: newId(deps),
      world_id: worldId,
      thread_id: threadId,
      seq: 1,
      author_id: first,
      body: 'حيّاك الله! إذا احتجت شي عن السوق أو التحويل أنا موجود.',
      created_at: ago(1),
    })
    .execute();
  await marketNews(trx, deps, worldId, now);
}
