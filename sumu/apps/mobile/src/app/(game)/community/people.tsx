import { space } from '@sumu/ui';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { View } from 'react-native';
import { PersonRow } from '../../../features/posts.tsx';
import { api } from '../../../lib/api.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Card } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty } from '../../../ui/States.tsx';

/** المتابعون، أو اللي يتابعهم اللاعب. */
export default function People() {
  const router = useRouter();
  const { publicNo, companyId, side } = useLocalSearchParams<{
    publicNo?: string;
    companyId?: string;
    side?: string;
  }>();
  const list = side === 'following' ? 'following' : 'followers';
  const target = publicNo === undefined ? { companyId: companyId ?? '' } : { publicNo };
  const query = useInfiniteQuery({
    queryKey: ['people', target, list],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api(
        'people',
        {
          query: {
            ...target,
            side: list,
            ...(pageParam === undefined ? {} : { cursor: pageParam }),
          },
        },
        { signal },
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  return (
    <Screen
      testID="people"
      title={list === 'following' ? t.community.followingTitle : t.community.followers}
      fallback="/community"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching && !query.isFetchingNextPage}
    >
      <Load query={query}>
        {({ pages }) => {
          const players = pages.flatMap((page) => page.items);
          return players.length === 0 ? (
            <Empty icon="users" title={t.community.noPeople} />
          ) : (
            <View style={{ gap: space.lg, paddingTop: space.sm }}>
              <Card>
                {players.map((player, index) => (
                  <PersonRow
                    key={player.publicNo}
                    player={player}
                    last={index === players.length - 1}
                    onPress={() =>
                      router.push({
                        pathname: '/community/player/[no]',
                        params: { no: player.publicNo },
                      })
                    }
                  />
                ))}
              </Card>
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
