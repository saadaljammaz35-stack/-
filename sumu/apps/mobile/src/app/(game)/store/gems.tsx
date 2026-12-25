import { space } from '@sumu/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { Gems } from '../../../features/store.tsx';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { ltr, when } from '../../../lib/format.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Hero } from '../../../ui/Hero.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Card } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty } from '../../../ui/States.tsx';

/** دفتر الجواهر: من وين جت ووين راحت، منفصل عن الفلوس. */
export default function GemsScreen() {
  const now = useServerNow();
  const router = useRouter();
  const query = useInfiniteQuery({
    queryKey: ['gems'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api('gems', { query: pageParam === undefined ? {} : { cursor: pageParam } }, { signal }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  return (
    <Screen
      testID="gems"
      title={t.store.gemsTitle}
      fallback="/store"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching && !query.isFetchingNextPage}
    >
      <Load query={query}>
        {({ pages }) => {
          const items = pages.flatMap((page) => page.items);
          return (
            <View style={styles.body}>
              <Hero label={t.store.gems}>
                <Gems value={pages[0]?.balance ?? 0} size={34} light />
              </Hero>
              {items.length === 0 ? (
                <Empty icon="gem" title={t.store.noGems} body={t.store.noGemsBody}>
                  <Button label={t.store.earn} onPress={() => router.push('/store/goals')} />
                </Empty>
              ) : (
                <Card>
                  {items.map((entry, index) => (
                    <Item
                      key={entry.id}
                      icon={
                        entry.kind === 'earn'
                          ? 'gem'
                          : entry.kind === 'refund'
                            ? 'refresh'
                            : 'store'
                      }
                      tone={entry.amount > 0 ? 'gold' : 'gray'}
                      title={entry.title}
                      subtitle={when(entry.createdAt, now)}
                      value={ltr(entry.amount > 0 ? `+${entry.amount}` : `−${-entry.amount}`)}
                      note={t.store.balanceAfter(entry.balanceAfter)}
                      last={index === items.length - 1}
                    />
                  ))}
                </Card>
              )}
              {query.hasNextPage ? (
                <Button
                  kind="secondary"
                  label={t.common.more}
                  busy={query.isFetchingNextPage}
                  onPress={() => void query.fetchNextPage()}
                />
              ) : null}
            </View>
          );
        }}
      </Load>
    </Screen>
  );
}

const styles = StyleSheet.create({ body: { gap: space.lg, paddingTop: space.sm } });
