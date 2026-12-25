import type { AttachmentDto, PlayerCardDto, PostDto } from '@sumu/contracts';
import { colors } from '@sumu/ui';
import { type Href, useRouter } from 'expo-router';
import { Fragment, useState } from 'react';
import { Image, Platform, StyleSheet, View } from 'react-native';
import { api } from '../lib/api.ts';
import { useServerNow } from '../lib/clock.ts';
import { ago, money, percent } from '../lib/format.ts';
import { tick } from '../lib/haptics.ts';
import { hrefOf } from '../lib/links.ts';
import { mediaUrl } from '../lib/photo.ts';
import { leftUntil } from '../lib/time-left.ts';
import { t } from '../strings/index.ts';
import { ConfirmSheet } from '../ui/ConfirmSheet.tsx';
import { Face, PlayerName } from '../ui/Face.tsx';
import { Icon } from '../ui/Icon.tsx';
import { useLayout } from '../ui/layout.ts';
import { Notice } from '../ui/Notice.tsx';
import { Press } from '../ui/Press.tsx';
import { NavRow } from '../ui/Rows.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { Tag, Tags } from '../ui/Tag.tsx';
import { Txt } from '../ui/Txt.tsx';
import { NoteSheet } from './NoteSheet.tsx';
import { CompanyLogo } from './pictures.tsx';
import { useAct } from './useAct.ts';

export const SOCIAL_TOUCH = ['social'] as const;

type Author = PostDto['author'];
export const authorName = (author: Author): string =>
  author.kind === 'character' ? author.player.displayName : author.name;

export function pageOf(author: Author): Href {
  return author.kind === 'character'
    ? { pathname: '/community/player/[no]', params: { no: author.player.publicNo } }
    : { pathname: '/community/company/[id]', params: { id: author.id } };
}

export function AuthorFace({ author, size }: { readonly author: Author; readonly size: number }) {
  return author.kind === 'character' ? (
    <Face player={author.player} size={size} />
  ) : (
    <CompanyLogo logo={author.logo} colour={author.colour} size={size} />
  );
}

/** نص المنشور، والوسوم فيه تفتح موجزها. */
export function PostText({
  body,
  large = false,
}: {
  readonly body: string;
  readonly large?: boolean;
}) {
  const router = useRouter();
  if (body === '') return null;
  const parts = body.split(/((?<![\p{L}\p{N}_])#[\p{L}\p{N}\p{M}_]{2,30})/gu);
  return (
    <Txt c="inkStrong" selectable={large} style={large ? styles.largeText : styles.text}>
      {parts.map((part, index) =>
        part.startsWith('#') ? (
          <Txt
            key={`${index}-${part}`}
            c="greenLink"
            w="semibold"
            accessibilityRole="link"
            style={large ? styles.largeText : styles.text}
            onPress={() => router.push({ pathname: '/community', params: { tag: part.slice(1) } })}
          >
            {part}
          </Txt>
        ) : (
          <Fragment key={`${index}-${part.length}`}>{part}</Fragment>
        ),
      )}
    </Txt>
  );
}

/** صور المنشور: وحدة بعرض البطاقة، أو شبكة من مربعين. الضغط يكبّرها. */
export function Pictures({
  pictures,
  width,
}: {
  readonly pictures: PostDto['pictures'];
  readonly width: number;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const [one] = pictures;
  if (one === undefined) return null;
  const single = pictures.length === 1;
  const side = (width - 6) / 2;
  const shown = open === null ? undefined : pictures[open];
  const tall = Math.min(1.25, Math.max(0.45, one.height / one.width));
  return (
    <>
      <View style={styles.pictures}>
        {pictures.map((picture, index) => (
          <Press
            key={picture.path}
            testID={`picture-${index}`}
            accessibilityRole="imagebutton"
            accessibilityLabel={t.community.picture(index + 1, pictures.length)}
            onPress={() => setOpen(index)}
            style={styles.picture}
          >
            <Image
              source={{ uri: mediaUrl(picture.path) }}
              style={
                single ? { width, height: width * tall } : { width: side, height: side * 0.86 }
              }
              resizeMode="cover"
              accessible={false}
            />
          </Press>
        ))}
      </View>
      {shown === undefined ? null : (
        <Sheet
          open
          title={t.community.picture((open ?? 0) + 1, pictures.length)}
          onClose={() => setOpen(null)}
        >
          <Image
            source={{ uri: mediaUrl(shown.path) }}
            style={[styles.full, { aspectRatio: shown.width / shown.height }]}
            resizeMode="contain"
            accessibilityLabel={t.community.picture((open ?? 0) + 1, pictures.length)}
          />
        </Sheet>
      )}
    </>
  );
}

const ATTACHED = {
  listing: 'box',
  auction: 'gavel',
  job: 'briefcase',
  property: 'building',
  company: 'factory',
  stock: 'chart',
  news: 'megaphone',
} as const;

/** مرفق من اللعبة: يفتح صفحته، والشراء ما يتم إلا من ملخص الطلب هناك. */
export function AttachmentCard({
  attachment,
  onPress,
  onRemove,
}: {
  readonly attachment: AttachmentDto;
  readonly onPress?: () => void;
  readonly onRemove?: () => void;
}) {
  const router = useRouter();
  const href = hrefOf(attachment.link);
  const { title, subtitle, status, live, priceMinor, currency } = attachment;
  const price = priceMinor === null || currency === null ? null : money(priceMinor, currency);
  return (
    <Press
      testID={`attachment-${attachment.kind}`}
      accessibilityLabel={[title, subtitle, price, status].filter(Boolean).join('، ')}
      disabled={onPress === undefined && href === null}
      onPress={onPress ?? (() => (href === null ? undefined : router.push(href)))}
      style={[styles.attached, !live && styles.ended]}
    >
      <View style={styles.attachedRow}>
        <View style={styles.attachedIcon}>
          <Icon name={ATTACHED[attachment.kind]} size={23} color={colors.greenDarker} />
        </View>
        <View style={styles.grow}>
          <Txt w="bold" c="inkStrong">
            {title}
          </Txt>
          <Txt v="label" c="inkSoft">
            {subtitle}
          </Txt>
          <Tags>
            <Tag text={status} tone={live ? 'mint' : 'gray'} />
            {price === null ? null : (
              <Txt v="label" w="bold" c="inkStrong">
                {price}
              </Txt>
            )}
          </Tags>
        </View>
        {onRemove === undefined ? (
          <Icon name="forward" size={18} color={colors.inkFaint} />
        ) : (
          <Press
            accessibilityLabel={t.community.removeAttachment}
            onPress={onRemove}
            style={styles.close}
          >
            <Icon name="close" size={19} color={colors.inkSoft} />
          </Press>
        )}
      </View>
    </Press>
  );
}

function Poll({ post }: { readonly post: PostDto }) {
  const act = useAct();
  const now = useServerNow();
  const { poll } = post;
  if (poll === null) return null;
  const open = !poll.closed && poll.mine === null && !post.mine;
  return (
    <View style={styles.poll}>
      {poll.options.map((option, index) => {
        const share = poll.total === 0 || option.votes === null ? 0 : option.votes / poll.total;
        const mine = poll.mine === index;
        const label = (
          <View style={styles.pollRow}>
            <Txt w={mine ? 'bold' : 'medium'} c="inkStrong" style={styles.grow}>
              {option.text}
            </Txt>
            {mine ? <Icon name="check" size={16} color={colors.greenDarker} weight={3} /> : null}
            {option.votes === null ? null : (
              <Txt v="label" w="bold" c="inkStrong">
                {percent(Math.round(share * 1_000_000))}
              </Txt>
            )}
          </View>
        );
        return open ? (
          <Press
            key={option.text}
            testID={`vote-${index}`}
            accessibilityLabel={option.text}
            disabled={act.busy !== null}
            onPress={() => {
              tick();
              void act.run(
                `vote:${post.id}`,
                () => api('votePoll', { params: { id: post.id }, body: { choice: index } }),
                { touch: SOCIAL_TOUCH },
              );
            }}
            style={[styles.choice, styles.choiceOpen]}
          >
            {label}
          </Press>
        ) : (
          <View key={option.text} style={styles.choice}>
            <View
              style={[
                styles.fill,
                { width: `${share * 100}%`, backgroundColor: mine ? '#CBE7D5' : '#E6EEEA' },
              ]}
            />
            {label}
          </View>
        );
      })}
      <Txt v="caption" c="inkSoft">
        {`${t.community.votes(poll.total)}، ${
          poll.closed ? t.community.pollClosed : t.community.pollLeft(leftUntil(poll.endsAt, now))
        }${open ? `، ${t.community.pollHint}` : ''}`}
      </Txt>
    </View>
  );
}

function Quoted({ post }: { readonly post: NonNullable<PostDto['shared']> }) {
  const router = useRouter();
  const { width, margin } = useLayout();
  return (
    <Press
      accessibilityLabel={`${authorName(post.author)}، ${post.body}`}
      onPress={() => router.push({ pathname: '/community/post/[id]', params: { id: post.id } })}
      style={styles.quoted}
    >
      <View style={styles.quoteHead}>
        <AuthorFace author={post.author} size={26} />
        <Txt v="label" w="bold" c="inkStrong" numberOfLines={1} style={styles.shrink}>
          {authorName(post.author)}
        </Txt>
      </View>
      <PostText body={post.body} />
      <Pictures pictures={post.pictures} width={width - margin * 2 - 60} />
      {post.attachment === null ? null : <AttachmentCard attachment={post.attachment} />}
    </Press>
  );
}

/** منشور في الموجز أو في صفحته. الإعلان والرعاية وخبر النظام موسومين بوضوح. */
export function PostCard({
  post,
  large = false,
}: {
  readonly post: PostDto;
  readonly large?: boolean;
}) {
  const router = useRouter();
  const now = useServerNow();
  const act = useAct();
  const { width, margin } = useLayout();
  const [menu, setMenu] = useState(false);
  const [like, setLike] = useState<{ readonly liked: boolean; readonly likes: number } | null>(
    null,
  );
  const { author, sponsored, removal } = post;
  const name = authorName(author);
  const verified = author.kind === 'character' ? author.player.verified : author.verified;
  const { liked, likes } = like ?? post;
  const live = post.status === 'live';
  const open = () => router.push({ pathname: '/community/post/[id]', params: { id: post.id } });

  const toggleLike = async () => {
    tick();
    const on = !liked;
    setLike({ liked: on, likes: Math.max(0, likes + (on ? 1 : -1)) });
    const done = await act.run(`like:${post.id}`, () =>
      api('likePost', { params: { id: post.id }, body: { on } }),
    );
    setLike(done ?? null);
  };

  return (
    <View testID={`post-${post.id}`} style={styles.card}>
      <View style={styles.head}>
        <Press
          accessibilityLabel={`${t.community.page}، ${name}`}
          onPress={() => router.push(pageOf(author))}
          style={styles.author}
        >
          <View style={styles.authorRow}>
            <AuthorFace author={author} size={44} />
            <View style={styles.grow}>
              <PlayerName name={name} verified={verified} />
              <Txt v="caption" c="inkSoft" numberOfLines={1}>
                {`${ago(new Date(post.createdAt), now)} • ${post.cityName}`}
              </Txt>
            </View>
          </View>
        </Press>
        <Press
          testID="post-options"
          accessibilityLabel={t.community.options}
          onPress={() => setMenu(true)}
          style={styles.more}
        >
          <Icon name="more" size={22} color={colors.inkSoft} />
        </Press>
      </View>
      {sponsored === null ? null : (
        <Tags>
          <Tag text={t.community.sponsored[sponsored.label]} tone="gold" icon="megaphone" />
          <Txt v="caption" c="inkSoft">
            {t.community.paidBy(sponsored.by)}
          </Txt>
        </Tags>
      )}
      {post.replyTo === null || large ? null : (
        <Press
          accessibilityLabel={t.community.replyingTo(post.replyTo.name)}
          onPress={() =>
            router.push({
              pathname: '/community/post/[id]',
              params: { id: post.replyTo?.id ?? post.id },
            })
          }
          style={styles.replyTo}
        >
          <Txt v="label" c="inkSoft">
            {t.community.replyingTo(post.replyTo.name)}
          </Txt>
        </Press>
      )}
      {removal === null ? null : <Removal post={post} />}
      {large ? (
        <PostText body={post.body} large />
      ) : post.body === '' ? null : (
        <Press accessibilityLabel={post.body} onPress={open} dim={0.8} style={styles.bodyPress}>
          <PostText body={post.body} />
        </Press>
      )}
      <Pictures pictures={post.pictures} width={width - margin * 2 - 30} />
      <Poll post={post} />
      {post.attachment === null ? null : <AttachmentCard attachment={post.attachment} />}
      {post.kind !== 'share' ? null : post.shared === null ? (
        <Notice text={t.community.originalGone} />
      ) : (
        <Quoted post={post.shared} />
      )}
      {live ? (
        <View style={styles.actions}>
          <Action
            testID="like"
            icon={liked ? 'heartFull' : 'heart'}
            color={liked ? '#C2354E' : colors.inkSoft}
            count={likes}
            label={`${liked ? t.community.unlike : t.community.like}، ${t.community.likes(likes)}`}
            onPress={() => void toggleLike()}
          />
          <Action
            testID="reply"
            icon="chat"
            count={post.replies}
            label={`${t.community.reply}، ${t.community.replies(post.replies)}`}
            onPress={() =>
              large
                ? router.push({ pathname: '/community/new', params: { replyTo: post.id } })
                : open()
            }
          />
          <Action
            testID="share"
            icon="repeat"
            color={post.reshared ? colors.greenLink : colors.inkSoft}
            count={post.shares}
            label={`${t.community.share}، ${t.community.shares(post.shares)}`}
            onPress={() => router.push({ pathname: '/community/new', params: { share: post.id } })}
          />
        </View>
      ) : null}
      {menu ? <PostMenu post={post} onClose={() => setMenu(false)} /> : null}
    </View>
  );
}

function Action({
  icon,
  color = colors.inkSoft,
  count,
  label,
  onPress,
  testID,
}: {
  readonly icon: 'heart' | 'heartFull' | 'chat' | 'repeat';
  readonly color?: string;
  readonly count: number;
  readonly label: string;
  readonly onPress: () => void;
  readonly testID: string;
}) {
  return (
    <Press testID={testID} accessibilityLabel={label} onPress={onPress} style={styles.action}>
      <View style={styles.actionRow}>
        <Icon name={icon} size={21} color={color} weight={1.9} />
        <Txt v="label" w="semibold" c="inkSoft">
          {count === 0 ? '' : String(count)}
        </Txt>
      </View>
    </Press>
  );
}

function Removal({ post }: { readonly post: PostDto }) {
  const [appealing, setAppealing] = useState(false);
  const { removal } = post;
  if (removal === null) return null;
  return (
    <Notice tone="warning" title={t.community.removedByAdmin} text={removal.reason}>
      {removal.appeal === null ? (
        <Press
          testID="appeal-post"
          onPress={() => setAppealing(true)}
          accessibilityLabel={t.community.appeal}
        >
          <Txt w="bold" c="greenLink">
            {t.community.appeal}
          </Txt>
        </Press>
      ) : (
        <Txt v="label" w="semibold">
          {`${t.community.appealStatus[removal.appeal]}${
            removal.decision === null ? '' : `: ${removal.decision}`
          }`}
        </Txt>
      )}
      {appealing ? (
        <NoteSheet
          title={t.community.appeal}
          hint={t.community.appealHint}
          min={10}
          onClose={() => setAppealing(false)}
          onSend={(act, note) =>
            act.run(
              `appeal-post:${post.id}`,
              () => api('appealPost', { params: { id: post.id }, body: { note } }),
              { touch: SOCIAL_TOUCH, done: t.community.appealSent, inline: true },
            )
          }
        />
      ) : null}
    </Notice>
  );
}

function PostMenu({ post, onClose }: { readonly post: PostDto; readonly onClose: () => void }) {
  const router = useRouter();
  const act = useAct();
  const [removing, setRemoving] = useState(false);
  const { author } = post;
  const go = (href: Href) => {
    onClose();
    router.push(href);
  };
  if (removing) {
    return (
      <ConfirmSheet
        open
        danger
        title={t.community.remove}
        body={t.community.removeBody}
        action={t.community.remove}
        onClose={onClose}
        onConfirm={async () => {
          await act.run(
            `delete-post:${post.id}`,
            () => api('deletePost', { params: { id: post.id } }),
            { touch: SOCIAL_TOUCH, done: t.community.removed },
          );
        }}
      />
    );
  }
  const campaign: Href = { pathname: '/community/campaign', params: { id: post.id } };
  return (
    <Sheet open title={t.community.options} onClose={onClose} testID="post-menu">
      <View>
        {post.mine ? (
          <>
            {post.status === 'live' && post.kind !== 'reply' ? (
              <NavRow
                testID="promote"
                icon="megaphone"
                title={t.community.promote}
                onPress={() => go(campaign)}
              />
            ) : null}
            <NavRow
              testID="delete-post"
              icon="trash"
              title={t.community.remove}
              danger
              onPress={() => setRemoving(true)}
              last
            />
          </>
        ) : (
          <>
            {post.sponsorable ? (
              <NavRow
                testID="sponsor-post"
                icon="megaphone"
                title={t.community.sponsor}
                onPress={() => go(campaign)}
              />
            ) : null}
            <NavRow icon="person" title={t.community.page} onPress={() => go(pageOf(author))} />
            <NavRow
              testID="report-post"
              icon="flag"
              title={t.community.report}
              danger
              onPress={() =>
                go({
                  pathname: '/courts/report',
                  params: {
                    refKind: 'post',
                    refId: post.id,
                    name: authorName(author),
                    ...(author.kind === 'character'
                      ? { publicNo: author.player.publicNo }
                      : { companyId: author.id }),
                  },
                })
              }
              last
            />
          </>
        )}
      </View>
    </Sheet>
  );
}

/** سطر لاعب بصورته واسمه ومدينته في قوائم المتابعين والأعضاء. */
export function PersonRow({
  player,
  note,
  last,
  onPress,
}: {
  readonly player: PlayerCardDto;
  readonly note?: string;
  readonly last: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Press
      testID={`person-${player.publicNo}`}
      accessibilityLabel={[player.displayName, player.cityName, note].filter(Boolean).join('، ')}
      onPress={onPress}
      style={[styles.person, !last && styles.line]}
    >
      <View style={styles.authorRow}>
        <Face player={player} size={44} />
        <View style={styles.grow}>
          <PlayerName name={player.displayName} verified={player.verified} />
          <Txt v="label" c="inkSoft">
            {`${player.publicNo} • ${player.cityName}`}
          </Txt>
        </View>
        {note === undefined ? null : (
          <Txt v="caption" w="semibold" c="inkSoft">
            {note}
          </Txt>
        )}
        <Icon name="forward" size={18} color={colors.inkFaint} />
      </View>
    </Press>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    padding: 14,
    gap: 10,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  author: { flex: 1 },
  authorRow: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  grow: { flex: 1, gap: 1 },
  shrink: { flexShrink: 1 },
  more: { width: 44, alignItems: 'center', marginEnd: -8 },
  bodyPress: { justifyContent: 'flex-start' },
  replyTo: { minHeight: 0, paddingVertical: 2 },
  text: { fontSize: 16, lineHeight: 26 },
  largeText: { fontSize: 18, lineHeight: 30 },
  pictures: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  picture: { borderRadius: 14, overflow: 'hidden', backgroundColor: '#E9EEEC' },
  full: { width: '100%', borderRadius: 14 },
  attached: {
    borderRadius: 15,
    borderWidth: 1,
    borderColor: '#CFE2D8',
    backgroundColor: '#F4FAF6',
    padding: 11,
  },
  ended: { borderColor: colors.line, backgroundColor: '#F5F6F6' },
  attachedRow: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  attachedIcon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: colors.mintRow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  close: { width: 44, alignItems: 'center' },
  poll: { gap: 7 },
  choice: {
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  choiceOpen: { borderColor: colors.greenLink, borderWidth: 1.5 },
  fill: { position: 'absolute', top: 0, bottom: 0, start: 0 },
  pollRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  quoted: {
    borderRadius: 15,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 11,
    gap: 8,
  },
  quoteHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  actions: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: colors.lineWarm,
    marginBottom: -8,
  },
  action: { flex: 1, alignItems: 'center' },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: Platform.OS === 'web' ? 44 : undefined,
    justifyContent: 'center',
  },
  person: { minHeight: 62, paddingVertical: 8 },
  line: { borderBottomWidth: 1, borderBottomColor: colors.lineWarm },
});
