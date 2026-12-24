import type { ContestPageDto, RouteOutput } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { DealCard, ReviewCard } from '../../../../features/contests.tsx';
import { useAct } from '../../../../features/useAct.ts';
import { api } from '../../../../lib/api.ts';
import { useServerNow } from '../../../../lib/clock.ts';
import { countdown, money } from '../../../../lib/format.ts';
import { tick } from '../../../../lib/haptics.ts';
import { useRead } from '../../../../lib/queries.ts';
import { t } from '../../../../strings/index.ts';
import { Button } from '../../../../ui/Button.tsx';
import { Hero, HeroText } from '../../../../ui/Hero.tsx';
import { Load } from '../../../../ui/Load.tsx';
import { Notice } from '../../../../ui/Notice.tsx';
import { Progress } from '../../../../ui/Progress.tsx';
import { Card, Detail } from '../../../../ui/Rows.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

type Round = RouteOutput<'contestRound'>;

/** الجولات الحية. الوقت من ساعة الخادم، والقرار ينحفظ عنده، ومن انقطع يرجع للجولة الجارية. */
export default function PlayScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const contest = useRead('contest', { params: { id } });
  const query = useRead('contestRound', { params: { id } }, { every: 10_000 });
  const now = useServerNow(250);
  const round = query.data;
  const next = round === undefined ? null : boundary(round);
  const { refetch } = query;

  // عند كل حد من حدود الجولات نسأل الخادم على طول، بدل ما ننتظر السؤال الدوري.
  useEffect(() => {
    if (next === null) return;
    const wait = Math.max(300, new Date(next).getTime() - now.getTime() + 350);
    const timer = setTimeout(() => void refetch(), Math.min(wait, 60_000));
    return () => clearTimeout(timer);
    // العد من لحظة وصول الحد نفسه، لا من كل نبضة ساعة.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [next, refetch, query.dataUpdatedAt]);

  return (
    <Screen
      testID="contest-play"
      title={contest.data?.name ?? t.contests.title}
      fallback={{ pathname: '/contests/[id]', params: { id } }}
    >
      <Load query={query}>
        {(data) =>
          contest.data === undefined ? null : (
            <Live round={data} contest={contest.data} now={now} key={data.round} />
          )
        }
      </Load>
    </Screen>
  );
}

const boundary = (round: Round): string | null =>
  round.phase === 'waiting'
    ? round.opensAt
    : round.phase === 'deal'
      ? round.closesAt
      : round.phase === 'pause'
        ? round.nextAt
        : null;

function Live({
  round,
  contest,
  now,
}: {
  readonly round: Round;
  readonly contest: ContestPageDto;
  readonly now: Date;
}) {
  const router = useRouter();
  const act = useAct();
  const [choice, setChoice] = useState<string | null>(null);
  const { currency, id } = contest;
  const chosen = round.answer ?? choice;
  const at = boundary(round);
  const left = at === null ? 0 : (new Date(at).getTime() - now.getTime()) / 1_000;
  const span = round.phase === 'deal' ? contest.answerSeconds : contest.pauseSeconds;

  if (round.phase === 'over') {
    return (
      <View style={styles.body}>
        <Hero label={t.contests.overTitle}>
          <Txt v="title" w="bold" style={styles.clock} testID="contest-total">
            {money(round.totalMinor, currency)}
          </Txt>
          <HeroText>{t.contests.right(round.right, round.rounds)}</HeroText>
        </Hero>
        <Notice
          text={contest.cycle === 'practice' ? t.contests.overPractice : t.contests.overBody}
        />
        {round.last === null ? null : (
          <ReviewCard
            review={round.last}
            currency={currency}
            title={t.contests.round(round.last.round + 1, round.rounds)}
          />
        )}
        <Button
          testID="open-review"
          icon="chart"
          label={t.contests.review}
          onPress={() => router.replace({ pathname: '/contests/review/[id]', params: { id } })}
        />
      </View>
    );
  }

  const confirm = () => {
    if (choice === null) return;
    void act.run(
      `contest:${id}:${round.round}`,
      (options) =>
        api(
          'answerContest',
          { params: { id }, body: { round: round.round, offerId: choice } },
          options,
        ),
      { touch: ['contest'] },
    );
  };

  return (
    <View style={styles.body}>
      <Card tone="mint">
        <View style={styles.head}>
          <View style={styles.headRow}>
            <Txt w="bold" c="inkStrong">
              {round.phase === 'waiting'
                ? contest.name
                : t.contests.round(round.round + 1, round.rounds)}
            </Txt>
            <Txt v="label" c="inkSoft">
              {`${t.contests.total} ${money(round.totalMinor, currency)}`}
            </Txt>
          </View>
          <View style={styles.headRow}>
            <Txt v="label" c="inkSoft">
              {t.contests.phase[round.phase]}
            </Txt>
            <Txt w="bold" c="inkStrong" style={styles.count} testID="round-clock">
              {at === null ? '' : countdown(at, now)}
            </Txt>
          </View>
          {round.phase === 'waiting' ? null : (
            <Progress
              value={left / span}
              label={t.contests.phase[round.phase]}
              color={left <= 10 && round.phase === 'deal' ? colors.danger : colors.green}
            />
          )}
        </View>
      </Card>
      {round.phase === 'deal' ? (
        <>
          <Txt w="bold" c="inkStrong" style={styles.question} accessibilityRole="header">
            {t.contests.choose}
          </Txt>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel={t.contests.choose}
            style={styles.deals}
          >
            {round.deals.map((deal) => (
              <DealCard
                key={deal.id}
                deal={deal}
                currency={currency}
                state={chosen === deal.id ? 'chosen' : round.answer === null ? 'idle' : 'dim'}
                disabled={round.answer !== null || act.busy !== null}
                onPress={() => {
                  tick();
                  setChoice(deal.id);
                }}
              />
            ))}
          </View>
          {round.answer === null ? (
            <Button
              testID="confirm-deal"
              label={choice === null ? t.contests.pick : t.contests.confirm}
              disabled={choice === null}
              busy={act.busy !== null}
              onPress={confirm}
            />
          ) : (
            <Notice tone="success" text={t.contests.locked} />
          )}
        </>
      ) : round.phase === 'waiting' ? (
        <>
          <Notice text={t.contests.wait} />
          <Card>
            <Detail label={t.contests.rounds} value={t.contests.roundsOf(contest.rounds)} />
            <Detail
              label={t.contests.answerTime}
              value={t.contests.seconds(contest.answerSeconds)}
            />
            <Detail label={t.contests.budget} value={money(contest.budgetMinor, currency)} last />
          </Card>
          <ReviewCard review={contest.example} currency={currency} title={t.contests.example} />
        </>
      ) : round.last === null ? null : (
        <ReviewCard
          review={round.last}
          currency={currency}
          title={
            round.last.mineId === null
              ? t.contests.missed
              : t.contests.round(round.last.round + 1, round.rounds)
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  clock: { color: colors.offWhite, fontSize: 34, lineHeight: 48 },
  head: { gap: 8, paddingVertical: 14 },
  headRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 10,
  },
  count: { fontSize: 24, lineHeight: 34 },
  question: { fontSize: 19, lineHeight: 30 },
  deals: { gap: 10 },
});
