import type { ContestCardDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { CONTEST_TONE, contestClock, nextMoment } from '../../../features/contests.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { countdown, dayTitle, money } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Hero, HeroText } from '../../../ui/Hero.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Card, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty } from '../../../ui/States.tsx';
import { Stats } from '../../../ui/Stats.tsx';
import { Tag, Tags } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** الفعاليات: الجاية بعدّادها، والتدريب، وسجل اللاعب، ونتايج اللي فات. */
export default function Contests() {
  const query = useRead('contests', {}, { every: 30_000 });
  const router = useRouter();
  const act = useAct();
  const now = useServerNow(1_000);
  const open = (id: string) => router.push({ pathname: '/contests/[id]', params: { id } });

  const practise = async (current: ContestCardDto | null) => {
    const running = current !== null && current.status === 'live';
    const contest = running
      ? current
      : await act.run(
          'contest:practice',
          (options) => api('startPractice', { body: {} }, options),
          {
            touch: ['contest'],
          },
        );
    if (contest !== undefined) {
      router.push({ pathname: '/contests/play/[id]', params: { id: contest.id } });
    }
  };

  return (
    <Screen
      testID="contests"
      title={t.contests.title}
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {(data) => {
          const [first, ...rest] = data.upcoming;
          const { record } = data;
          return (
            <View style={styles.body}>
              {first === undefined ? (
                data.official ? (
                  <Empty icon="trophy" title={t.contests.noUpcoming} />
                ) : (
                  <Notice text={t.contests.demo} />
                )
              ) : (
                <Next contest={first} now={now} onOpen={() => open(first.id)} />
              )}
              <Card tone="mint">
                <View style={styles.practice}>
                  <Txt w="bold" c="inkStrong">
                    {t.contests.practice}
                  </Txt>
                  <Txt v="label" c="inkSoft">
                    {t.contests.practiceBody}
                  </Txt>
                  <Button
                    testID="practice"
                    kind="secondary"
                    icon="play"
                    label={
                      data.practice?.status === 'live'
                        ? t.contests.practiceOpen
                        : t.contests.practice
                    }
                    busy={act.busy !== null}
                    onPress={() => void practise(data.practice)}
                  />
                </View>
              </Card>
              {rest.length === 0 ? null : (
                <Section title={t.contests.upcoming}>
                  <Card>
                    {rest.map((contest, index) => (
                      <Row
                        key={contest.id}
                        contest={contest}
                        now={now}
                        onPress={() => open(contest.id)}
                        last={index === rest.length - 1}
                      />
                    ))}
                  </Card>
                </Section>
              )}
              {data.official ? (
                <Section title={t.contests.record}>
                  <Stats
                    items={[
                      { label: t.contests.stats.joined, value: String(record.joined) },
                      {
                        label: t.contests.stats.best,
                        value: record.best === null ? '-' : t.contests.place(record.best),
                      },
                      { label: t.contests.stats.topTen, value: String(record.topTen) },
                      { label: t.contests.stats.prizes, minor: record.prizesMinor },
                    ]}
                  />
                </Section>
              ) : null}
              {data.recent.length === 0 ? null : (
                <Section title={t.contests.recent}>
                  <Card>
                    {data.recent.map((contest, index) => (
                      <Row
                        key={contest.id}
                        contest={contest}
                        now={now}
                        onPress={() => open(contest.id)}
                        last={index === data.recent.length - 1}
                      />
                    ))}
                  </Card>
                </Section>
              )}
            </View>
          );
        }}
      </Load>
    </Screen>
  );
}

function Next({
  contest,
  now,
  onOpen,
}: {
  readonly contest: ContestCardDto;
  readonly now: Date;
  readonly onOpen: () => void;
}) {
  const moment = nextMoment(contest, now);
  return (
    <Hero
      testID="next-contest"
      label={contest.name}
      side={<Tag text={t.contests.status[contest.status]} tone="dark" />}
    >
      {moment === null ? null : (
        <View>
          <HeroText>{moment.label}</HeroText>
          <Txt v="title" w="bold" style={styles.clock}>
            {countdown(moment.at, now)}
          </Txt>
        </View>
      )}
      <HeroText
        strong
      >{`${t.contests.pool} ${money(contest.poolMinor, contest.currency)}`}</HeroText>
      <HeroText>{contestClock(contest.startsAt)}</HeroText>
      <Button
        testID="open-next"
        kind="light"
        label={
          contest.mine === null
            ? contest.status === 'open' || contest.status === 'live'
              ? t.contests.join
              : t.contests.homeOpen
            : contest.status === 'live'
              ? t.contests.enter
              : t.contests.homeOpen
        }
        onPress={onOpen}
      />
    </Hero>
  );
}

function Row({
  contest,
  now,
  onPress,
  last,
}: {
  readonly contest: ContestCardDto;
  readonly now: Date;
  readonly onPress: () => void;
  readonly last: boolean;
}) {
  const { mine } = contest;
  const won = mine !== null && mine.prizeMinor !== '0';
  return (
    <Item
      testID={`contest-${contest.cycle}`}
      icon="trophy"
      tone={contest.status === 'final' ? 'gray' : 'gold'}
      title={contest.name}
      subtitle={dayTitle(contest.startsAt, now)}
      minor={won ? mine.prizeMinor : contest.poolMinor}
      currency={contest.currency}
      note={won ? t.contests.prize : t.contests.pool}
      onPress={onPress}
      last={last}
    >
      <Tags>
        <Tag text={t.contests.status[contest.status]} tone={CONTEST_TONE[contest.status]} />
        {mine === null ? null : mine.place === null ? (
          <Tag text={t.contests.joined} />
        ) : (
          <Tag text={t.contests.place(mine.place)} tone={mine.place <= 10 ? 'gold' : 'mint'} />
        )}
      </Tags>
    </Item>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xl, paddingTop: space.sm },
  clock: { color: colors.offWhite, fontSize: 36, lineHeight: 50 },
  practice: { gap: 9, paddingVertical: 15 },
});
