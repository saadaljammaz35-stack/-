import type { AttachmentDto, AttachmentRefDto, SocialSettingsDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { AttachmentCard, authorName, PostText, SOCIAL_TOUCH } from '../../../features/posts.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api, messageOf } from '../../../lib/api.ts';
import { mediaUrl, type Photo, PhotoTooBig, pickPhoto } from '../../../lib/photo.ts';
import { useRead } from '../../../lib/queries.ts';
import { showToast } from '../../../lib/toast.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Field } from '../../../ui/Field.tsx';
import { IconButton } from '../../../ui/IconButton.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Options } from '../../../ui/Options.tsx';
import { Card, NavRow, Section, ToggleRow } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Sheet } from '../../../ui/Sheet.tsx';
import { Txt } from '../../../ui/Txt.tsx';

const KINDS = ['listing', 'auction', 'job', 'property', 'company', 'stock', 'news'] as const;

/** منشور جديد أو رد أو مشاركة، بصور واستطلاع ومرفق من اللعبة. */
export default function NewPost() {
  const params = useLocalSearchParams<{
    replyTo?: string;
    share?: string;
    kind?: string;
    id?: string;
  }>();
  const settings = useRead('socialSettings', {});
  const title =
    params.replyTo !== undefined
      ? t.community.newReply
      : params.share !== undefined
        ? t.community.newShare
        : t.community.newPost;
  const kind = KINDS.find((item) => item === params.kind);
  return (
    <Screen testID="new-post" title={title} fallback="/community">
      <Load query={settings}>
        {(data) => (
          <Composer
            settings={data}
            replyTo={params.replyTo}
            share={params.share}
            initial={kind === undefined || params.id === undefined ? null : { kind, id: params.id }}
          />
        )}
      </Load>
    </Screen>
  );
}

function Composer({
  settings,
  replyTo,
  share,
  initial,
}: {
  readonly settings: SocialSettingsDto;
  readonly replyTo: string | undefined;
  readonly share: string | undefined;
  readonly initial: AttachmentRefDto | null;
}) {
  const router = useRouter();
  const act = useAct();
  const [body, setBody] = useState('');
  const [as, setAs] = useState('me');
  const [photos, setPhotos] = useState<readonly Photo[]>([]);
  const [poll, setPoll] = useState<readonly string[] | null>(null);
  const [hours, setHours] = useState(settings.limits.pollHours[1] ?? 24);
  const [attached, setAttached] = useState<AttachmentRefDto | null>(initial);
  const [picking, setPicking] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [sponsorable, setSponsorable] = useState(false);
  const target = replyTo ?? share;
  const original = useRead(
    'post',
    { params: { id: target ?? '' }, query: {} },
    { enabled: target !== undefined },
  );
  const reply = replyTo !== undefined;
  const plain = replyTo === undefined && share === undefined;
  const options = poll?.map((option) => option.trim()).filter((option) => option !== '') ?? null;
  const text = body.trim();
  const ready =
    (text !== '' || photos.length > 0 || attached !== null || share !== undefined) &&
    (options === null || (options.length >= 2 && new Set(options).size === options.length));

  const addPhoto = async () => {
    setUploading(true);
    try {
      const photo = await pickPhoto();
      if (photo !== null) setPhotos((before) => [...before, photo]);
    } catch (cause) {
      showToast({
        tone: 'warning',
        title: cause instanceof PhotoTooBig ? t.community.photoBig : messageOf(cause),
      });
    } finally {
      setUploading(false);
    }
  };

  const publish = async () => {
    const input = {
      body: text,
      media: photos.map((photo) => photo.id),
      ...(as === 'me' ? {} : { companyId: as }),
      ...(options === null ? {} : { poll: { options, hours } }),
      ...(attached === null ? {} : { attachment: attached }),
      ...(replyTo === undefined ? {} : { replyTo }),
      ...(share === undefined ? {} : { share }),
      sponsorable: plain && as === 'me' && sponsorable,
    };
    const post = await act.run(
      `post:${JSON.stringify(input)}`,
      (request) => api('createPost', { body: input }, request),
      {
        touch: SOCIAL_TOUCH,
        done: reply ? t.community.replied : t.community.published,
        inline: true,
      },
    );
    if (post === undefined) return;
    if (reply) router.back();
    else router.replace({ pathname: '/community/post/[id]', params: { id: post.id } });
  };

  const left = settings.limits.post - body.length;
  return (
    <View style={styles.body}>
      {original.data === undefined ? null : (
        <View style={styles.original}>
          <Txt v="label" w="bold" c="inkStrong">
            {reply
              ? t.community.replyingTo(authorName(original.data.post.author))
              : t.community.reshared(authorName(original.data.post.author))}
          </Txt>
          <PostText body={original.data.post.body} />
        </View>
      )}
      <View style={{ gap: 5 }}>
        <Field
          testID="post-body"
          label={reply ? t.community.writeReply : t.community.placeholder}
          value={body}
          onChangeText={setBody}
          maxLength={settings.limits.post}
          multiline
          autoFocus
        />
        <Txt v="caption" c="inkSoft">
          {left < 100 ? t.community.left(left) : t.community.privacy}
        </Txt>
      </View>
      {photos.length === 0 ? null : (
        <View style={styles.photos}>
          {photos.map((photo) => (
            <View key={photo.id} style={styles.photo}>
              <Image
                source={{ uri: mediaUrl(photo.path) }}
                style={StyleSheet.absoluteFill}
                resizeMode="cover"
                accessible={false}
              />
              <View style={styles.drop}>
                <IconButton
                  icon="close"
                  size={18}
                  color={colors.surface}
                  label={t.community.removePhoto}
                  onPress={() => setPhotos((all) => all.filter((item) => item.id !== photo.id))}
                />
              </View>
            </View>
          ))}
        </View>
      )}
      {attached === null ? null : <Attached value={attached} onRemove={() => setAttached(null)} />}
      {poll === null ? null : (
        <Section title={t.community.addPoll}>
          {poll.map((option, index) => (
            <Field
              key={index}
              testID={`poll-${index}`}
              label={t.community.option(index + 1)}
              value={option}
              maxLength={40}
              onChangeText={(value) =>
                setPoll(poll.map((item, place) => (place === index ? value : item)))
              }
            />
          ))}
          {poll.length < 4 ? (
            <Button
              kind="quiet"
              icon="plus"
              label={t.community.addOption}
              onPress={() => setPoll([...poll, ''])}
            />
          ) : null}
          <Segments<string>
            label={t.community.pollTime}
            value={String(hours)}
            onChange={(value) => setHours(Number(value))}
            options={settings.limits.pollHours.map((value) => ({
              value: String(value),
              label: t.community.hours(value),
            }))}
          />
        </Section>
      )}
      <Card>
        <NavRow
          testID="add-photo"
          icon="image"
          title={uploading ? t.common.loading : t.community.addPhoto}
          subtitle={t.community.photoNote}
          onPress={() => {
            if (!uploading && photos.length < settings.limits.images) void addPhoto();
          }}
        />
        <NavRow
          testID="add-attachment"
          icon="tag"
          title={t.community.attach}
          onPress={() => setPicking(true)}
          last={reply}
        />
        {reply ? null : (
          <NavRow
            testID="add-poll"
            icon="chart"
            title={poll === null ? t.community.addPoll : t.community.removePoll}
            onPress={() => setPoll(poll === null ? ['', ''] : null)}
            last={!plain || as !== 'me'}
          />
        )}
        {plain && as === 'me' ? (
          <ToggleRow
            testID="sponsorable"
            title={t.community.sponsorable}
            subtitle={t.community.sponsorableBody}
            value={sponsorable}
            onChange={setSponsorable}
            last
          />
        ) : null}
      </Card>
      {settings.pages.length === 0 || reply ? null : (
        <Options<string>
          label={t.community.asWho}
          testID="post-as"
          value={as}
          onChange={setAs}
          options={[
            { value: 'me', label: t.community.me },
            ...settings.pages.map((page) => ({ value: page.id, label: page.name })),
          ]}
        />
      )}
      {act.error === null ? null : <Notice tone="danger" text={act.error} />}
      <Button
        testID="publish"
        icon="send"
        label={reply ? t.community.send : t.community.publish}
        busy={act.busy !== null}
        disabled={!ready || uploading}
        onPress={() => void publish()}
      />
      {picking ? (
        <AttachSheet
          onClose={() => setPicking(false)}
          onPick={(item) => {
            setAttached({ kind: item.kind, id: item.id });
            setPicking(false);
          }}
        />
      ) : null}
    </View>
  );
}

function Attached({
  value,
  onRemove,
}: {
  readonly value: AttachmentRefDto;
  readonly onRemove: () => void;
}) {
  const query = useRead('attachment', { params: value });
  return query.data === undefined ? null : (
    <AttachmentCard attachment={query.data} onPress={() => undefined} onRemove={onRemove} />
  );
}

/** عروض اللاعب ومزاداته ووظائف شركاته وشركاته المفتوحة الحين. */
export function AttachSheet({
  onPick,
  onClose,
}: {
  readonly onPick: (item: AttachmentDto) => void;
  readonly onClose: () => void;
}) {
  const query = useRead('attachables', {});
  return (
    <Sheet open title={t.community.attachTitle} onClose={onClose} testID="attach-sheet">
      <Load query={query}>
        {({ items }) =>
          items.length === 0 ? (
            <Txt c="inkSoft">{t.community.attachEmpty}</Txt>
          ) : (
            <View style={{ gap: 9 }}>
              {items.map((item) => (
                <AttachmentCard
                  key={`${item.kind}:${item.id}`}
                  attachment={item}
                  onPress={() => onPick(item)}
                />
              ))}
            </View>
          )
        }
      </Load>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  original: {
    gap: 6,
    borderStartWidth: 3,
    borderStartColor: colors.mintCircle,
    paddingStart: 12,
  },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  photo: {
    width: 104,
    height: 104,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#E9EEEC',
  },
  drop: {
    position: 'absolute',
    top: 0,
    end: 0,
    borderBottomStartRadius: 14,
    backgroundColor: 'rgba(12, 38, 34, 0.62)',
  },
});
