import { space } from '@sumu/ui';
import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { ReviewCard } from '../../../../features/contests.tsx';
import { useRead } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { Load } from '../../../../ui/Load.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Empty } from '../../../../ui/States.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

/** شرح كل جولة تقفلت: صافي كل عرض، واختيارك، والفرق عن الأعلى. */
export default function ReviewScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const contest = useRead('contest', { params: { id } });
  const query = useRead('contestReview', { params: { id } });
  return (
    <Screen
      testID="contest-review"
      title={t.contests.review}
      fallback={{ pathname: '/contests/[id]', params: { id } }}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {({ rounds }) =>
          rounds.length === 0 ? (
            <Empty icon="chart" title={t.contests.noReview} />
          ) : (
            <View style={{ gap: space.lg, paddingTop: space.sm }}>
              <Txt c="inkSoft">{t.contests.reviewBody}</Txt>
              {rounds.map((round) => (
                <ReviewCard
                  key={round.round}
                  review={round}
                  currency={contest.data?.currency ?? 'SAR'}
                  title={
                    round.mineId === null
                      ? `${t.contests.round(round.round + 1, contest.data?.rounds ?? rounds.length)}، ${t.contests.missed}`
                      : t.contests.round(round.round + 1, contest.data?.rounds ?? rounds.length)
                  }
                />
              ))}
            </View>
          )
        }
      </Load>
    </Screen>
  );
}
