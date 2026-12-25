import type { RouteInput } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { PostCard } from '../../../features/posts.tsx';
import { api } from '../../../lib/api.ts';
import { useHome, useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Icon } from '../../../ui/Icon.tsx';
import { IconButton } from '../../../ui/IconButton.tsx';
import { useLayout } from '../../../ui/layout.ts';
import { Load } from '../../../ui/Load.tsx';
import { Press } from '../../../ui/Press.tsx';
import { NavRow } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Segments } from '../../../ui/Segments.tsx';
import { Sheet } from '../../../ui/Sheet.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Txt } from '../../../ui/Txt.tsx';

type Tab = NonNullable<NonNullable<RouteInput<'feed'>['query']>['tab']>;
const TABS = ['city', 'latest', 'public', 'following'] as const;

/** موجز المجتمع: مدينتي والأحدث والعام واللي أتابعهم، والوسوم الرايجة فوقه. */
export default function Community() {
  const router = useRouter();
  const { tag } = useLocalSearchParams<{ tag?: string }>();
  const home = useHome();
  const [tab, setTab] = useState<Tab>('city');
  const [menu, setMenu] = useState(false);
  const trends = useRead('trends', {}, { enabled: tag === undefined });
  const query = useInfiniteQuery({
    queryKey: ['feed', tag === undefined ? tab : 'tag', tag ?? ''],
    initialPageParam: undefined as string | undefined,
    refetchInterval: 60_000,
    queryFn: ({ pageParam, signal }) =>
      api(
        'feed',
        {
          query: {
            tab: tag === undefined ? tab : 'public',
            ...(tag === undefined ? {} : { tag }),
            ...(pageParam === undefined ? {} : { cursor: pageParam }),
          },
        },
        { signal },
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const publicNo = home.data?.character.publicNo;
  const go = (path: '/community/settings' | '/community/studio' | '/messages') => {
    setMenu(false);
    router.push(path);
  };

  return (
    <Screen
      testID="community"
      title={tag === undefined ? t.community.title : t.community.tag(tag)}
      onRefresh={() => void Promise.all([query.refetch(), trends.refetch()])}
      refreshing={query.isRefetching && !query.isFetchingNextPage}
      action={
        <IconButton
          testID="community-menu"
          icon="more"
          label={t.community.pageOptions}
          onPress={() => setMenu(true)}
        />
      }
      footer={
        <Button
          testID="write-post"
          icon="edit"
          label={t.community.write}
          onPress={() => router.push('/community/new')}
        />
      }
    >
      <View style={styles.body}>
        {tag === undefined ? (
          <>
            <Segments<Tab>
              label={t.community.title}
              value={tab}
              onChange={setTab}
              options={TABS.map((id) => ({ value: id, label: t.community.tabs[id] }))}
            />
            <Trends items={trends.data?.items ?? []} />
          </>
        ) : null}
        <Load query={query}>
          {({ pages }) => {
            const posts = pages.flatMap((page) => page.items);
            return posts.length === 0 ? (
              <Empty
                icon="chat"
                title={
                  tag === undefined && tab === 'following'
                    ? t.community.emptyFollowing
                    : t.community.empty
                }
                body={
                  tag === undefined && tab === 'following'
                    ? t.community.emptyFollowingBody
                    : t.community.emptyBody
                }
              />
            ) : (
              <View style={styles.list}>
                {posts.map((post) => (
                  <PostCard key={post.id} post={post} />
                ))}
                {query.hasNextPage ? (
                  <Button
                    testID="more-posts"
                    kind="secondary"
                    label={t.community.more}
                    busy={query.isFetchingNextPage}
                    onPress={() => void query.fetchNextPage()}
                  />
                ) : null}
              </View>
            );
          }}
        </Load>
      </View>
      <Sheet open={menu} title={t.community.title} onClose={() => setMenu(false)}>
        <View>
          {publicNo === undefined ? null : (
            <NavRow
              testID="my-page"
              icon="person"
              title={t.community.myPage}
              onPress={() => {
                setMenu(false);
                router.push({ pathname: '/community/player/[no]', params: { no: publicNo } });
              }}
            />
          )}
          <NavRow
            testID="open-studio"
            icon="chart"
            title={t.community.studio}
            onPress={() => go('/community/studio')}
          />
          <NavRow icon="chat" title={t.messages.title} onPress={() => go('/messages')} />
          <NavRow
            testID="open-social-settings"
            icon="sliders"
            title={t.community.settings}
            onPress={() => go('/community/settings')}
            last
          />
        </View>
      </Sheet>
    </Screen>
  );
}

function Trends({
  items,
}: {
  readonly items: readonly {
    readonly tag: string;
    readonly posts: number;
    readonly authors: number;
  }[];
}) {
  const router = useRouter();
  const { margin } = useLayout();
  if (items.length === 0) return null;
  return (
    <View style={styles.trends}>
      <View style={styles.trendsHead}>
        <Icon name="bolt" size={18} color={colors.warning} />
        <Txt v="label" w="bold" c="inkStrong">
          {t.community.trends}
        </Txt>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ marginHorizontal: -margin }}
        contentContainerStyle={[styles.trendRow, { paddingHorizontal: margin }]}
      >
        {items.map((item) => (
          <Press
            key={item.tag}
            testID={`trend-${item.tag}`}
            accessibilityLabel={`${item.tag}، ${t.community.trend(item.posts, item.authors)}`}
            onPress={() => router.push({ pathname: '/community', params: { tag: item.tag } })}
            style={styles.trend}
          >
            <Txt w="bold" c="greenDarker">
              {t.community.tag(item.tag)}
            </Txt>
            <Txt v="caption" c="inkSoft">
              {t.community.trend(item.posts, item.authors)}
            </Txt>
          </Press>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  list: { gap: 14 },
  trends: { gap: 9 },
  trendsHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  trendRow: { gap: 9 },
  trend: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#D5E5DD',
    backgroundColor: '#F4FAF6',
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
});
