import type { NewsItemDto, RouteInput } from '@sumu/contracts';
import { colors, type IconName, space } from '@sumu/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api } from '../../lib/api.ts';
import { useServerNow } from '../../lib/clock.ts';
import { when } from '../../lib/format.ts';
import { hrefOf } from '../../lib/links.ts';
import { t } from '../../strings/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { Load } from '../../ui/Load.tsx';
import { NavRow } from '../../ui/Rows.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Segments } from '../../ui/Segments.tsx';
import { Empty } from '../../ui/States.tsx';
import { Tag, Tags } from '../../ui/Tag.tsx';
import { Txt } from '../../ui/Txt.tsx';

type Topic = NonNullable<NonNullable<RouteInput<'news'>['query']>['topic']>;
const ICON: Readonly<Record<Topic, IconName>> = {
  market: 'chart',
  company: 'factory',
  bank: 'bank',
  aviation: 'plane',
  property: 'building',
  auction: 'gavel',
  event: 'trophy',
  club: 'ball',
  city: 'pin',
};

/** أخبار النظام: كل خبر مربوط بحدثه ووقته، ومنفصل عن رأي اللاعبين والإعلانات. */
export default function News() {
  const params = useLocalSearchParams<{ id?: string }>();
  const [topic, setTopic] = useState<Topic | 'all'>('all');
  const query = useInfiniteQuery({
    queryKey: ['news', topic],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api(
        'news',
        {
          query: {
            ...(topic === 'all' ? {} : { topic }),
            ...(pageParam === undefined ? {} : { cursor: pageParam }),
          },
        },
        { signal },
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const topics = query.data?.pages[0]?.topics ?? [];
  return (
    <Screen
      testID="news"
      title={t.news.title}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching && !query.isFetchingNextPage}
    >
      <View style={styles.body}>
        <Segments<Topic | 'all'>
          label={t.news.topics}
          value={topic}
          onChange={setTopic}
          options={[
            { value: 'all', label: t.news.all },
            ...topics.map(({ id, name }) => ({ value: id, label: name })),
          ]}
        />
        <Load query={query}>
          {({ pages }) => {
            const items = pages.flatMap((page) => page.items);
            const picked = items.find((item) => item.id === params.id);
            const list =
              picked === undefined ? items : [picked, ...items.filter((item) => item !== picked)];
            return list.length === 0 ? (
              <Empty icon="megaphone" title={t.news.empty} />
            ) : (
              <View style={styles.list}>
                {list.map((item) => (
                  <NewsCard key={item.id} item={item} strong={item === picked} />
                ))}
                {query.hasNextPage ? (
                  <Button
                    kind="secondary"
                    label={t.news.more}
                    busy={query.isFetchingNextPage}
                    onPress={() => void query.fetchNextPage()}
                  />
                ) : null}
              </View>
            );
          }}
        </Load>
        <Txt v="label" c="inkSoft">
          {t.news.system}
        </Txt>
      </View>
    </Screen>
  );
}

function NewsCard({ item, strong }: { readonly item: NewsItemDto; readonly strong: boolean }) {
  const router = useRouter();
  const now = useServerNow();
  const href = hrefOf(item.link);
  return (
    <View testID={`news-${item.topic}`} style={[styles.card, strong && styles.picked]}>
      <View style={styles.head}>
        <View style={styles.icon}>
          <Icon name={ICON[item.topic]} size={22} color={colors.greenDarker} />
        </View>
        <View style={styles.grow}>
          <Txt w="bold" c="inkStrong">
            {item.title}
          </Txt>
          <Tags>
            <Tag text={item.topicName} tone="gray" />
            <Txt v="caption" c="inkSoft">
              {`${item.cityName === null ? '' : `${item.cityName} • `}${t.news.happened(when(item.happenedAt, now))}`}
            </Txt>
          </Tags>
        </View>
      </View>
      {item.body === '' ? null : <Txt c="ink">{item.body}</Txt>}
      {href === null && !item.shareable ? null : (
        <View style={styles.links}>
          {href === null ? null : (
            <NavRow
              icon="forward"
              title={t.news.open}
              onPress={() => router.push(href)}
              last={!item.shareable}
            />
          )}
          {item.shareable ? (
            <NavRow
              testID="share-news"
              icon="share"
              title={t.news.share}
              onPress={() =>
                router.push({
                  pathname: '/community/new',
                  params: { kind: 'news', id: item.id },
                })
              }
              last
            />
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  list: { gap: 12 },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    padding: 14,
    gap: 10,
  },
  picked: { borderColor: colors.greenLink, borderWidth: 1.5 },
  head: { flexDirection: 'row', gap: 12 },
  icon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: colors.mintRow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grow: { flex: 1, gap: 4 },
  links: { borderTopWidth: 1, borderTopColor: colors.lineWarm },
});
