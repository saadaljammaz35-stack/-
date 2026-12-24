import { space } from '@sumu/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { ResultRow } from '../../../../features/contests.tsx';
import { api } from '../../../../lib/api.ts';
import { useRead } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { Button } from '../../../../ui/Button.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Card } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Empty } from '../../../../ui/States.tsx';

/** الترتيب كامل، ينفتح دفعة دفعة. */
export default function ResultsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const contest = useRead('contest', { params: { id } });
  const query = useInfiniteQuery({
    queryKey: ['contestResults', id],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      api('contestResults', { params: { id }, query: { after: pageParam } }, { signal }),
    getNextPageParam: (page) => page.nextAfter ?? undefined,
  });
  return (
    <Screen
      testID="contest-results"
      title={t.contests.fullTable}
      fallback={{ pathname: '/contests/[id]', params: { id } }}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching && !query.isFetchingNextPage}
    >
      <Load query={query}>
        {({ pages }) => {
          const rows = pages.flatMap((page) => page.items);
          return rows.length === 0 ? (
            <Empty icon="trophy" title={t.contests.tableEmpty} />
          ) : (
            <View style={{ gap: space.lg, paddingTop: space.sm }}>
              <Card>
                {rows.map((row, index) => (
                  <ResultRow
                    key={row.place}
                    row={row}
                    currency={contest.data?.currency ?? 'SAR'}
                    last={index === rows.length - 1}
                  />
                ))}
              </Card>
              {query.hasNextPage ? (
                <Button
                  kind="secondary"
                  label={t.contests.more}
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
