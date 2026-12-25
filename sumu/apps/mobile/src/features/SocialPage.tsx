import type { SocialPageDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { type Href, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../lib/api.ts';
import { tick } from '../lib/haptics.ts';
import { t } from '../strings/index.ts';
import { Button } from '../ui/Button.tsx';
import { ConfirmSheet } from '../ui/ConfirmSheet.tsx';
import { Face, PlayerName } from '../ui/Face.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Press } from '../ui/Press.tsx';
import { NavRow, Section } from '../ui/Rows.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { Tag, Tags } from '../ui/Tag.tsx';
import { Txt } from '../ui/Txt.tsx';
import { AttachmentCard, PostCard, SOCIAL_TOUCH } from './posts.tsx';
import { CompanyLogo } from './pictures.tsx';
import { useAct } from './useAct.ts';

const targetOf = (page: SocialPageDto) =>
  page.player === null ? { companyId: page.company?.id ?? '' } : { publicNo: page.player.publicNo };

/** صفحة لاعب أو شركة: النبذة والمتابعة والعروض المفتوحة والمنشورات. */
export function SocialPageView({ page }: { readonly page: SocialPageDto }) {
  const router = useRouter();
  const act = useAct();
  const { player, company } = page;
  const name = player?.displayName ?? company?.name ?? '';
  const verified = player?.verified ?? company?.verified ?? false;
  const target = targetOf(page);
  const people = (side: 'followers' | 'following'): Href => ({
    pathname: '/community/people',
    params: { ...target, side, name },
  });
  const follow = () => {
    tick();
    void act.run('follow', () => api('follow', { body: { target, on: !page.iFollow } }), {
      touch: SOCIAL_TOUCH,
    });
  };
  const write = async () => {
    if (player === null) return;
    const opened = await act.run('direct', () =>
      api('openDirect', { body: { publicNo: player.publicNo } }),
    );
    if (opened !== undefined) {
      router.push({ pathname: '/messages/[id]', params: { id: opened.id } });
    }
  };

  return (
    <View style={styles.body}>
      <View style={styles.head}>
        {player !== null ? (
          <Face player={player} size={92} />
        ) : company !== null ? (
          <CompanyLogo logo={company.logo} colour={company.colour} size={92} />
        ) : null}
        <PlayerName name={name} verified={verified} size={22} lines={2} />
        <Txt v="label" c="inkSoft" center>
          {player === null
            ? `${company?.sectorName ?? ''} • ${company?.cityName ?? ''}`
            : `${t.community.playerNo(player.publicNo)} • ${player.cityName}`}
        </Txt>
        {page.followsMe ? <Tag text={t.community.followsYou} tone="gray" /> : null}
        {page.bio === '' ? null : (
          <Txt center c="ink">
            {page.bio}
          </Txt>
        )}
      </View>
      <View style={styles.counts}>
        <Count
          testID="open-followers"
          value={page.followers}
          label={t.community.followers}
          onPress={() => router.push(people('followers'))}
        />
        {page.following === null ? null : (
          <Count
            value={page.following}
            label={t.community.followingTitle}
            onPress={() => router.push(people('following'))}
          />
        )}
        <Count value={page.posts} label={t.community.postsCount} />
      </View>
      {page.blocked ? <Notice tone="warning" text={t.community.blockedNote} /> : null}
      {page.mine ? (
        player === null ? null : (
          <Button
            testID="edit-page"
            kind="secondary"
            icon="edit"
            label={t.community.settings}
            onPress={() => router.push('/community/settings')}
          />
        )
      ) : page.blocked ? null : (
        <View style={styles.actions}>
          <View style={styles.grow}>
            <Button
              testID="follow"
              kind={page.iFollow ? 'secondary' : 'primary'}
              icon={page.iFollow ? 'check' : 'plus'}
              label={page.iFollow ? t.community.following : t.community.follow}
              hint={page.iFollow ? t.community.unfollow : undefined}
              busy={act.busy === 'follow'}
              onPress={follow}
            />
          </View>
          {page.canMessage ? (
            <View style={styles.grow}>
              <Button
                testID="message-player"
                kind="secondary"
                icon="chat"
                label={t.community.message}
                busy={act.busy === 'direct'}
                onPress={() => void write()}
              />
            </View>
          ) : null}
        </View>
      )}
      {company === null || company.stockId === null ? null : (
        <Button
          kind="secondary"
          icon="chart"
          label={t.community.stock}
          onPress={() =>
            router.push({ pathname: '/stocks/[id]', params: { id: company.stockId ?? '' } })
          }
        />
      )}
      {page.companies.length === 0 ? null : (
        <Section title={t.community.companies}>
          <Tags>
            {page.companies.map((item) => (
              <Press
                key={item.id}
                accessibilityLabel={item.name}
                onPress={() =>
                  router.push({ pathname: '/community/company/[id]', params: { id: item.id } })
                }
                style={styles.company}
              >
                <View style={styles.companyRow}>
                  <CompanyLogo logo={item.logo} colour={item.colour} size={30} />
                  <Txt v="label" w="semibold" c="inkStrong" style={styles.shrink}>
                    {item.name}
                  </Txt>
                </View>
              </Press>
            ))}
          </Tags>
        </Section>
      )}
      {page.offers.length === 0 ? null : (
        <Section title={t.community.offers}>
          <View style={styles.list}>
            {page.offers.map((offer) => (
              <AttachmentCard key={`${offer.kind}:${offer.id}`} attachment={offer} />
            ))}
          </View>
        </Section>
      )}
      {page.blocked ? null : <PagePosts target={target} />}
    </View>
  );
}

function Count({
  value,
  label,
  onPress,
  testID,
}: {
  readonly value: number;
  readonly label: string;
  readonly onPress?: () => void;
  readonly testID?: string;
}) {
  const inner = (
    <View style={styles.count}>
      <Txt v="heading" w="bold" c="inkStrong" center>
        {value.toLocaleString('en-US')}
      </Txt>
      <Txt v="caption" c="inkSoft" center>
        {label}
      </Txt>
    </View>
  );
  return onPress === undefined ? (
    <View style={styles.grow}>{inner}</View>
  ) : (
    <Press
      testID={testID}
      accessibilityLabel={`${label}: ${value}`}
      onPress={onPress}
      style={styles.grow}
    >
      {inner}
    </Press>
  );
}

function PagePosts({
  target,
}: {
  readonly target: { readonly publicNo: string } | { readonly companyId: string };
}) {
  const query = useInfiniteQuery({
    queryKey: ['pagePosts', target],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api(
        'pagePosts',
        { query: { ...target, ...(pageParam === undefined ? {} : { cursor: pageParam }) } },
        { signal },
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const posts = query.data?.pages.flatMap((page) => page.items) ?? [];
  if (query.data === undefined) return null;
  return (
    <Section title={t.community.pagePosts}>
      {posts.length === 0 ? (
        <Txt c="inkSoft">{t.community.noPosts}</Txt>
      ) : (
        <View style={styles.list}>
          {posts.map((post) => (
            <PostCard key={post.id} post={post} />
          ))}
        </View>
      )}
      {query.hasNextPage ? (
        <Button
          kind="secondary"
          label={t.common.more}
          busy={query.isFetchingNextPage}
          onPress={() => void query.fetchNextPage()}
        />
      ) : null}
    </Section>
  );
}

/** تحويل أو كتم أو حظر أو بلاغ من صفحة لاعب ثاني. */
export function PageMenu({
  page,
  onClose,
}: {
  readonly page: SocialPageDto;
  readonly onClose: () => void;
}) {
  const router = useRouter();
  const act = useAct();
  const [blocking, setBlocking] = useState(false);
  const { player, company } = page;
  const name = player?.displayName ?? company?.name ?? '';
  const report = () => {
    onClose();
    router.push({ pathname: '/courts/report', params: { ...targetOf(page), name } });
  };
  if (blocking && player !== null) {
    return (
      <ConfirmSheet
        open
        danger
        title={t.community.block}
        body={t.community.blockBody}
        action={t.community.block}
        onClose={onClose}
        onConfirm={async () => {
          await act.run('block', () => api('block', { body: { publicNo: player.publicNo } }), {
            touch: ['social', 'message', 'profile'],
            done: t.community.blocked,
          });
        }}
      />
    );
  }
  const mute = async () => {
    if (player === null) return;
    const on = !page.muted;
    await act.run('mute', () => api('mutePlayer', { body: { publicNo: player.publicNo, on } }), {
      touch: SOCIAL_TOUCH,
      done: on ? t.community.muted : t.community.unmuted,
    });
    onClose();
  };
  const unblock = async () => {
    if (player === null) return;
    await act.run('unblock', () => api('unblock', { params: { publicNo: player.publicNo } }), {
      touch: ['social', 'message', 'profile'],
      done: t.community.unblocked,
    });
    onClose();
  };
  return (
    <Sheet open title={t.community.pageOptions} onClose={onClose} testID="page-menu">
      <View>
        {player === null || page.blocked ? null : (
          <NavRow
            testID="transfer-to"
            icon="transfer"
            title={t.community.transfer}
            onPress={() => {
              onClose();
              router.push({ pathname: '/transfer/add', params: { publicNo: player.publicNo } });
            }}
          />
        )}
        {player === null ? null : page.blocked ? (
          <NavRow
            testID="unblock"
            icon="block"
            title={t.community.unblock}
            onPress={() => void unblock()}
          />
        ) : (
          <>
            <NavRow
              testID="mute"
              icon="bell"
              title={page.muted ? t.community.unmute : t.community.mute}
              onPress={() => void mute()}
            />
            <NavRow
              testID="block"
              icon="block"
              title={t.community.block}
              danger
              onPress={() => setBlocking(true)}
            />
          </>
        )}
        <NavRow
          testID="report-page"
          icon="flag"
          title={t.community.report}
          danger
          onPress={report}
          last
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  head: { alignItems: 'center', gap: 6 },
  counts: { flexDirection: 'row', gap: 8 },
  count: { gap: 1, paddingVertical: 6 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  grow: { flex: 1, minWidth: 92 },
  company: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#DFE7E4',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 10,
    paddingVertical: 6,
    maxWidth: '100%',
  },
  companyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  shrink: { flexShrink: 1 },
  list: { gap: 14 },
});
