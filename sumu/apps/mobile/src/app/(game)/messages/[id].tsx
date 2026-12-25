import type { AttachmentRefDto, ChatMessageDto, ChatPageDto } from '@sumu/contracts';
import { colors, fonts, space } from '@sumu/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { type ComponentRef, useEffect, useRef, useState } from 'react';
import { Image, Platform, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { copyText } from '../../../features/copy.ts';
import { AttachmentCard } from '../../../features/posts.tsx';
import { type Act, useAct } from '../../../features/useAct.ts';
import { api, messageOf } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { dayTitle, deviceClock } from '../../../lib/format.ts';
import { mediaUrl, PhotoTooBig, pickPhoto } from '../../../lib/photo.ts';
import { refresh } from '../../../lib/queries.ts';
import { showToast } from '../../../lib/toast.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { ConfirmSheet } from '../../../ui/ConfirmSheet.tsx';
import { Face, PlayerName } from '../../../ui/Face.tsx';
import { Field } from '../../../ui/Field.tsx';
import { IconButton } from '../../../ui/IconButton.tsx';
import { browserText, useLayout } from '../../../ui/layout.ts';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Press } from '../../../ui/Press.tsx';
import { NavRow, Section, ToggleRow } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Sheet } from '../../../ui/Sheet.tsx';
import { Txt } from '../../../ui/Txt.tsx';
import { AttachSheet } from '../community/new.tsx';

const TOUCH = ['message'] as const;

/** محادثة ثنائية أو مجموعة. الرسايل توصل لحظياً والشاشة تنزل لآخرها. */
export default function Thread() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [details, setDetails] = useState(false);
  const [chosen, setChosen] = useState<ChatMessageDto | null>(null);
  const query = useInfiniteQuery({
    queryKey: ['thread', id],
    initialPageParam: undefined as number | undefined,
    refetchInterval: 15_000,
    queryFn: ({ pageParam, signal }) =>
      api(
        'thread',
        { params: { id }, query: pageParam === undefined ? {} : { before: pageParam } },
        { signal },
      ),
    getNextPageParam: (page) => page.before ?? undefined,
  });
  const latest = query.data?.pages[0];
  const messages = [...(query.data?.pages ?? [])].reverse().flatMap((page) => page.messages);
  const lastSeq = messages.at(-1)?.seq ?? 0;
  const active = latest?.thread.state === 'active';

  useEffect(() => {
    if (!active || lastSeq === 0) return;
    void api('readThread', { params: { id }, body: { seq: lastSeq } })
      .then(() => refresh('message', 'notification'))
      .catch(() => undefined);
  }, [active, id, lastSeq]);

  // كبر المحتوى برسالة جديدة ينزّل الشاشة، وفتح الأقدم ما يحركها.
  const seen = useRef(0);
  const grow = () => {
    if (lastSeq === seen.current) return;
    scroll.current?.scrollToEnd({ animated: seen.current !== 0 });
    seen.current = lastSeq;
  };

  return (
    <Screen
      testID="thread"
      title={latest?.thread.name ?? t.messages.title}
      fallback="/messages"
      scrollRef={scroll}
      onGrow={grow}
      action={
        latest === undefined ? undefined : (
          <IconButton
            testID="thread-details"
            icon="more"
            label={t.messages.details}
            onPress={() => setDetails(true)}
          />
        )
      }
      footer={
        latest === undefined ? undefined : latest.thread.state === 'request' ? (
          <Request page={latest} />
        ) : latest.canSend ? (
          <Composer id={id} />
        ) : (
          <Notice tone="info" text={t.messages.closed} />
        )
      }
    >
      <Load query={query}>
        {() => (
          <View style={styles.list}>
            {query.hasNextPage ? (
              <Button
                kind="quiet"
                label={t.messages.older}
                busy={query.isFetchingNextPage}
                onPress={() => void query.fetchNextPage()}
              />
            ) : (
              <Txt v="caption" c="inkSoft" center>
                {t.messages.start}
              </Txt>
            )}
            {messages.map((message, index) => (
              <Bubble
                key={message.id}
                message={message}
                before={messages[index - 1]}
                group={latest?.thread.kind === 'group'}
                receipt={
                  latest?.thread.kind === 'direct' && message.mine && index === messages.length - 1
                    ? latest.seenSeq >= message.seq
                      ? t.messages.seen
                      : t.messages.sent
                    : null
                }
                onPress={() => setChosen(message)}
              />
            ))}
          </View>
        )}
      </Load>
      {details && latest !== undefined ? (
        <Details page={latest} onClose={() => setDetails(false)} />
      ) : null}
      {chosen === null ? null : <MessageMenu message={chosen} onClose={() => setChosen(null)} />}
    </Screen>
  );
}

function Bubble({
  message,
  before,
  group,
  receipt,
  onPress,
}: {
  readonly message: ChatMessageDto;
  readonly before: ChatMessageDto | undefined;
  readonly group: boolean;
  readonly receipt: string | null;
  readonly onPress: () => void;
}) {
  const now = useServerNow();
  const { width, margin } = useLayout();
  const { mine, author, picture, attachment } = message;
  const day = dayTitle(message.createdAt, now);
  const fresh = before === undefined || dayTitle(before.createdAt, now) !== day;
  const live = message.status === 'live';
  const text = live
    ? message.body
    : message.status === 'deleted'
      ? t.messages.deleted
      : t.messages.removedByAdmin;
  const head =
    group &&
    !mine &&
    (fresh || before.author.publicNo !== author.publicNo || before.kind === 'event');
  const size = Math.min(240, width - margin * 2 - 90);
  return (
    <>
      {fresh ? (
        <Txt v="caption" w="semibold" c="inkSoft" center style={styles.day}>
          {day}
        </Txt>
      ) : null}
      {message.kind === 'event' ? (
        <Txt v="caption" c="inkSoft" center>
          {message.body}
        </Txt>
      ) : (
        <View style={[styles.row, mine && styles.mineRow]}>
          {head ? (
            <View style={styles.author}>
              <Face player={author} size={24} />
              <PlayerName name={author.displayName} verified={author.verified} size={13} />
            </View>
          ) : null}
          <Press
            testID={`message-${message.seq}`}
            accessibilityLabel={`${mine ? t.messages.you : author.displayName}، ${text}، ${deviceClock(message.createdAt)}`}
            onPress={onPress}
            disabled={!live}
            dim={0.8}
            style={[styles.bubble, mine ? styles.mine : styles.theirs]}
          >
            {live && picture !== null ? (
              <Image
                source={{ uri: mediaUrl(picture.path) }}
                style={{
                  width: size,
                  height: size * Math.min(1.3, picture.height / picture.width),
                  borderRadius: 12,
                }}
                resizeMode="cover"
                accessibilityLabel={t.messages.pictureLabel}
              />
            ) : null}
            {text === '' ? null : (
              <Txt
                c={live ? 'inkStrong' : 'inkSoft'}
                style={[styles.text, mine && live && styles.mineText]}
              >
                {text}
              </Txt>
            )}
            {live && attachment !== null ? (
              <View style={{ width: size }}>
                <AttachmentCard attachment={attachment} />
              </View>
            ) : null}
            <Txt
              v="caption"
              c="inkSoft"
              style={[styles.time, mine && styles.mineTime]}
              maxFontSizeMultiplier={1.4}
            >
              {deviceClock(message.createdAt)}
            </Txt>
          </Press>
          {receipt === null ? null : (
            <Txt v="caption" c="inkSoft">
              {receipt}
            </Txt>
          )}
        </View>
      )}
    </>
  );
}

function Composer({ id }: { readonly id: string }) {
  const act = useAct();
  const [text, setText] = useState('');
  const [picking, setPicking] = useState(false);
  const [uploading, setUploading] = useState(false);
  const send = async (extra: { media?: string; attachment?: AttachmentRefDto } = {}) => {
    const body = { body: text.trim(), ...extra };
    const sent = await act.run(
      `send:${id}:${JSON.stringify(body)}`,
      (options) => api('sendMessage', { params: { id }, body }, options),
      { touch: TOUCH, inline: true },
    );
    if (sent !== undefined) setText('');
  };
  const photo = async () => {
    setUploading(true);
    try {
      const picked = await pickPhoto();
      if (picked !== null) await send({ media: picked.id });
    } catch (cause) {
      showToast({
        tone: 'warning',
        title: cause instanceof PhotoTooBig ? t.community.photoBig : messageOf(cause),
      });
    } finally {
      setUploading(false);
    }
  };
  const busy = act.busy !== null || uploading;
  return (
    <View style={{ gap: 8 }}>
      {act.error === null ? null : <Notice tone="danger" text={act.error} />}
      <View style={styles.composer}>
        <IconButton
          testID="chat-photo"
          icon="image"
          label={t.messages.photo}
          disabled={busy}
          onPress={() => void photo()}
        />
        <IconButton
          testID="chat-attach"
          icon="tag"
          label={t.community.attach}
          disabled={busy}
          onPress={() => setPicking(true)}
        />
        <TextInput
          testID="chat-text"
          accessibilityLabel={t.messages.placeholder}
          placeholder={t.messages.placeholder}
          placeholderTextColor={colors.inkFaint}
          selectionColor={colors.green}
          value={text}
          onChangeText={setText}
          maxLength={1_000}
          multiline
          maxFontSizeMultiplier={1.5}
          {...(Platform.OS === 'web' ? { dir: 'rtl' } : null)}
          style={[styles.input, browserText(styles.input, 1.5)]}
        />
        <IconButton
          testID="chat-send"
          icon="send"
          label={t.messages.send}
          disabled={busy || text.trim() === ''}
          color={text.trim() === '' ? colors.inkFaint : colors.greenLink}
          onPress={() => void send()}
        />
      </View>
      {picking ? (
        <AttachSheet
          onClose={() => setPicking(false)}
          onPick={(item) => {
            setPicking(false);
            void send({ attachment: { kind: item.kind, id: item.id } });
          }}
        />
      ) : null}
    </View>
  );
}

function Request({ page }: { readonly page: ChatPageDto }) {
  const router = useRouter();
  const act = useAct();
  const { thread } = page;
  const answer = async (accept: boolean) => {
    const done = await act.run(
      `answer:${accept}`,
      () => api('answerRequest', { params: { id: thread.id }, body: { accept } }),
      { touch: TOUCH, done: accept ? t.messages.accepted : t.messages.refusedDone },
    );
    if (done !== undefined && !accept) router.replace('/messages');
  };
  return (
    <View style={{ gap: 9 }}>
      <Txt v="label" c="inkSoft">
        {thread.kind === 'group'
          ? t.messages.groupInvite(thread.name)
          : t.messages.requestBody(thread.name)}
      </Txt>
      <View style={styles.answers}>
        <View style={styles.grow}>
          <Button
            testID="accept-request"
            label={t.messages.accept}
            busy={act.busy === 'answer:true'}
            disabled={act.busy !== null}
            onPress={() => void answer(true)}
          />
        </View>
        <View style={styles.grow}>
          <Button
            testID="refuse-request"
            kind="secondary"
            label={t.messages.refuse}
            busy={act.busy === 'answer:false'}
            disabled={act.busy !== null}
            onPress={() => void answer(false)}
          />
        </View>
      </View>
    </View>
  );
}

function MessageMenu({
  message,
  onClose,
}: {
  readonly message: ChatMessageDto;
  readonly onClose: () => void;
}) {
  const router = useRouter();
  const act = useAct();
  const [deleting, setDeleting] = useState(false);
  if (deleting) {
    return (
      <ConfirmSheet
        open
        danger
        title={t.messages.delete}
        body={t.messages.deleteBody}
        action={t.messages.delete}
        onClose={onClose}
        onConfirm={async () => {
          await act.run('delete', () => api('deleteMessage', { params: { id: message.id } }), {
            touch: TOUCH,
          });
        }}
      />
    );
  }
  return (
    <Sheet open title={t.messages.options} onClose={onClose} testID="message-menu">
      <View>
        {message.body === '' ? null : (
          <NavRow
            icon="copy"
            title={t.messages.copy}
            onPress={() => {
              void copyText(message.body);
              onClose();
            }}
          />
        )}
        {message.mine ? (
          <NavRow
            testID="delete-message"
            icon="trash"
            title={t.messages.delete}
            danger
            onPress={() => setDeleting(true)}
            last
          />
        ) : (
          <>
            <NavRow
              icon="person"
              title={t.community.page}
              onPress={() => {
                onClose();
                router.push({
                  pathname: '/community/player/[no]',
                  params: { no: message.author.publicNo },
                });
              }}
            />
            <NavRow
              testID="report-message"
              icon="flag"
              title={t.messages.report}
              danger
              onPress={() => {
                onClose();
                router.push({
                  pathname: '/courts/report',
                  params: {
                    refKind: 'message',
                    refId: message.id,
                    publicNo: message.author.publicNo,
                    name: message.author.displayName,
                  },
                });
              }}
              last
            />
          </>
        )}
      </View>
    </Sheet>
  );
}

function Details({ page, onClose }: { readonly page: ChatPageDto; readonly onClose: () => void }) {
  const router = useRouter();
  const act = useAct();
  const { thread, members } = page;
  const [leaving, setLeaving] = useState(false);
  const [name, setName] = useState(thread.name);
  const group = thread.kind === 'group';
  const update = (body: { name?: string; muted?: boolean }) =>
    void act.run('thread', () => api('updateGroup', { params: { id: thread.id }, body }), {
      touch: TOUCH,
      done: t.community.saved,
    });
  if (leaving) {
    return (
      <ConfirmSheet
        open
        danger
        title={group ? t.messages.leaveGroup : t.messages.leaveDirect}
        body={group ? t.messages.leaveGroupBody : t.messages.leaveDirectBody}
        action={group ? t.messages.leaveGroup : t.messages.leaveDirect}
        onClose={onClose}
        onConfirm={async () => {
          const done = await act.run(
            'leave',
            () => api('leaveThread', { params: { id: thread.id } }),
            { touch: TOUCH, done: group ? t.messages.leftGroup : t.messages.left },
          );
          if (done !== undefined) router.replace('/messages');
        }}
      />
    );
  }
  return (
    <Sheet open title={thread.name} onClose={onClose} testID="thread-sheet">
      <ToggleRow
        testID="mute-thread"
        title={t.messages.mute}
        subtitle={t.messages.muteBody}
        value={thread.muted}
        onChange={(muted) => update({ muted })}
        last
      />
      {group && thread.owner ? (
        <View style={{ gap: 10 }}>
          <Field label={t.messages.groupName} value={name} onChangeText={setName} maxLength={40} />
          <Button
            kind="secondary"
            label={t.messages.rename}
            disabled={name.trim().length < 2 || name.trim() === thread.name}
            busy={act.busy === 'thread'}
            onPress={() => update({ name: name.trim() })}
          />
        </View>
      ) : null}
      <Section title={group ? t.messages.membersCount(members.length) : t.messages.members}>
        <View>
          {members.map(({ player, role, waiting }, index) => (
            <Member
              key={player.publicNo}
              act={act}
              threadId={thread.id}
              player={player}
              note={
                role === 'owner' && group
                  ? t.messages.owner
                  : waiting
                    ? t.messages.invited
                    : player.cityName
              }
              canKick={group && thread.owner && role !== 'owner'}
              last={index === members.length - 1}
              onClose={onClose}
            />
          ))}
        </View>
      </Section>
      <View>
        {group && thread.owner ? (
          <NavRow
            testID="add-members"
            icon="plus"
            title={t.messages.addMembers}
            onPress={() => {
              onClose();
              router.push({ pathname: '/messages/new', params: { addTo: thread.id } });
            }}
          />
        ) : null}
        <NavRow
          testID="leave-thread"
          icon="logout"
          title={group ? t.messages.leaveGroup : t.messages.leaveDirect}
          danger
          onPress={() => setLeaving(true)}
          last
        />
      </View>
    </Sheet>
  );
}

function Member({
  act,
  threadId,
  player,
  note,
  canKick,
  last,
  onClose,
}: {
  readonly act: Act;
  readonly threadId: string;
  readonly player: ChatPageDto['members'][number]['player'];
  readonly note: string;
  readonly canKick: boolean;
  readonly last: boolean;
  readonly onClose: () => void;
}) {
  const router = useRouter();
  return (
    <NavRow
      leading={<Face player={player} size={40} />}
      title={player.displayName}
      subtitle={note}
      onPress={() => {
        onClose();
        router.push({ pathname: '/community/player/[no]', params: { no: player.publicNo } });
      }}
      trailing={
        canKick ? (
          <IconButton
            icon="close"
            size={18}
            label={`${t.messages.kick}، ${player.displayName}`}
            disabled={act.busy !== null}
            onPress={() =>
              void act.run(
                `kick:${player.publicNo}`,
                () =>
                  api('changeMembers', {
                    params: { id: threadId },
                    body: { add: [], remove: player.publicNo },
                  }),
                { touch: TOUCH, done: t.messages.kicked },
              )
            }
          />
        ) : undefined
      }
      last={last}
    />
  );
}

const styles = StyleSheet.create({
  list: { gap: 7, paddingTop: space.sm },
  day: { paddingVertical: 8 },
  row: { alignItems: 'flex-start', gap: 3 },
  mineRow: { alignItems: 'flex-end' },
  author: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 5 },
  bubble: {
    maxWidth: '84%',
    borderRadius: 18,
    paddingHorizontal: 13,
    paddingVertical: 8,
    gap: 5,
    alignItems: 'flex-start',
  },
  mine: { backgroundColor: '#D9EFE1', borderBottomEndRadius: 6 },
  theirs: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderBottomStartRadius: 6,
  },
  text: { fontSize: 16, lineHeight: 25 },
  mineText: { color: colors.inkStrong },
  time: { alignSelf: 'flex-end', fontSize: 11.5, lineHeight: 16 },
  mineTime: { color: '#4D6D62' },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 2 },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    maxHeight: 130,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    backgroundColor: colors.surface,
    paddingHorizontal: 15,
    paddingVertical: 10,
    fontFamily: fonts.regular,
    fontSize: 16,
    color: colors.inkStrong,
    textAlign: Platform.OS === 'web' ? 'right' : undefined,
  },
  answers: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  grow: { flex: 1, minWidth: 120 },
});
