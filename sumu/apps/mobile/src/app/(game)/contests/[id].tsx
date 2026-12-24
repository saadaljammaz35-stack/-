import type { ContestCardDto, ContestPageDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  CONTEST_TOUCH,
  contestClock,
  nextMoment,
  ResultRow,
  ReviewCard,
} from '../../../features/contests.tsx';
import { NoteSheet } from '../../../features/NoteSheet.tsx';
import { useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { countdown, money, when } from '../../../lib/format.ts';
import { useRead } from '../../../lib/queries.ts';
import { isPast, leftUntil } from '../../../lib/time-left.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Hero, HeroText } from '../../../ui/Hero.tsx';
import { Item } from '../../../ui/Item.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Card, Detail, NavRow, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Tag } from '../../../ui/Tag.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** فعالية وحدة: مواعيدها وجوائزها المحجوزة وقواعدها، وبعدها نتيجتك وشرحها وباب الاعتراض. */
export default function ContestScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useRead('contest', { params: { id } }, { every: 20_000 });
  const router = useRouter();
  const act = useAct();
  const now = useServerNow(1_000);
  const contest = query.data;

  const join = async (then: ContestCardDto) => {
    const done = await act.run(
      `contest:join:${id}`,
      (options) => api('joinContest', { params: { id }, body: {} }, options),
      { touch: CONTEST_TOUCH, done: t.contests.joinedToast },
    );
    if (done !== undefined && isPast(then.startsAt, now)) play();
  };
  const play = () => router.push({ pathname: '/contests/play/[id]', params: { id } });

  return (
    <Screen
      testID="contest"
      title={contest?.name ?? t.contests.title}
      fallback="/contests"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
      footer={
        contest === undefined ? null : contest.mine === null ? (
          (contest.status === 'open' || contest.status === 'live') &&
          !isPast(contest.closesAt, now) ? (
            <Button
              testID="join"
              label={contest.status === 'live' ? t.contests.late : t.contests.join}
              busy={act.busy !== null}
              onPress={() => void join(contest)}
            />
          ) : null
        ) : contest.status === 'live' ||
          (contest.status === 'open' && isPast(contest.startsAt, now)) ? (
          <Button testID="enter" icon="play" label={t.contests.enter} onPress={play} />
        ) : null
      }
    >
      <Load query={query}>{(data) => <Page contest={data} now={now} />}</Load>
    </Screen>
  );
}

function Page({ contest, now }: { readonly contest: ContestPageDto; readonly now: Date }) {
  const router = useRouter();
  const [appealing, setAppealing] = useState(false);
  const show = (minor: string) => money(minor, contest.currency);
  const moment = nextMoment(contest, now);
  const { mine, appeal } = contest;
  const practice = contest.cycle === 'practice';
  const last = contest.prizes.length - 1;
  return (
    <View style={styles.body}>
      <Hero
        label={contest.name}
        side={<Tag text={t.contests.status[contest.status]} tone="dark" />}
      >
        {moment === null ? null : (
          <View>
            <HeroText>{moment.label}</HeroText>
            <Txt v="title" w="bold" style={styles.clock} testID="contest-clock">
              {countdown(moment.at, now)}
            </Txt>
          </View>
        )}
        {practice ? null : (
          <HeroText strong>{`${t.contests.pool} ${show(contest.poolMinor)}`}</HeroText>
        )}
        <HeroText>
          {mine === null ? t.contests.entries(contest.entries) : t.contests.joined}
        </HeroText>
      </Hero>
      {mine === null && (contest.status === 'open' || contest.status === 'soon') ? (
        <Txt v="label" c="inkSoft">
          {t.contests.free}
        </Txt>
      ) : null}
      {mine !== null && (contest.status === 'final' || contest.status === 'paying') ? (
        <Section title={t.contests.result}>
          <Card testID="my-result">
            <Detail
              label={t.contests.result}
              value={mine.place === null ? t.contests.unplaced : t.contests.place(mine.place)}
              strong
            />
            {mine.netMinor === null ? null : (
              <Detail label={t.contests.total} value={show(mine.netMinor)} />
            )}
            {mine.right === null ? null : (
              <Detail
                label={t.contests.gotIt}
                value={t.contests.right(mine.right, contest.rounds)}
              />
            )}
            {practice ? null : (
              <Detail
                label={t.contests.prize}
                value={
                  mine.prizeMinor === '0'
                    ? t.contests.noPrize
                    : `${show(mine.prizeMinor)}، ${mine.paid ? t.contests.paid : t.contests.unpaid}`
                }
              />
            )}
            <NavRow
              testID="open-review"
              icon="chart"
              title={t.contests.review}
              onPress={() =>
                router.push({ pathname: '/contests/review/[id]', params: { id: contest.id } })
              }
              last
            />
          </Card>
          {mine.excluded === null ? null : (
            <Notice tone="warning" title={t.contests.excluded} text={mine.excluded} />
          )}
        </Section>
      ) : null}
      {contest.top.length === 0 ? null : (
        <Section
          title={t.contests.top}
          action={{
            label: t.contests.fullTable,
            onPress: () =>
              router.push({ pathname: '/contests/results/[id]', params: { id: contest.id } }),
          }}
        >
          <Card>
            {contest.top.map((row, index) => (
              <ResultRow
                key={row.place}
                row={row}
                currency={contest.currency}
                last={index === contest.top.length - 1}
              />
            ))}
          </Card>
        </Section>
      )}
      {practice || contest.status !== 'final' ? null : (
        <Card>
          {appeal.status === null ? null : (
            <Detail
              label={t.contests.appealStatus[appeal.status]}
              value={appeal.decision ?? ''}
              last={!appeal.open}
            />
          )}
          {appeal.open ? (
            <NavRow
              testID="appeal-contest"
              icon="scales"
              title={t.contests.appeal}
              {...(appeal.until === null
                ? {}
                : { subtitle: t.contests.appealUntil(leftUntil(appeal.until, now)) })}
              onPress={() => setAppealing(true)}
              last
            />
          ) : null}
          {appeal.open || appeal.status !== null ? null : (
            <Detail label={t.contests.endsAt} value={when(contest.endsAt, now)} last />
          )}
        </Card>
      )}
      {contest.corrections.length === 0 ? null : (
        <Section title={t.contests.corrections}>
          <Card>
            {contest.corrections.map((row, index) => (
              <Item
                key={row.at}
                icon="info"
                tone="gray"
                title={t.contests.moved(
                  row.fromPlace === null ? t.contests.noPlace : t.contests.place(row.fromPlace),
                  row.toPlace === null ? t.contests.noPlace : t.contests.place(row.toPlace),
                )}
                subtitle={row.reason}
                minor={row.deltaMinor === '0' ? undefined : row.deltaMinor}
                currency={contest.currency}
                last={index === contest.corrections.length - 1}
              />
            ))}
          </Card>
        </Section>
      )}
      <Section title={t.contests.times}>
        <Card>
          <Detail label={t.contests.registerAt} value={`${when(contest.registerAt, now)}`} />
          <Detail label={t.contests.startsAt} value={contestClock(contest.startsAt)} strong />
          <Detail label={t.contests.closesAt} value={contestClock(contest.closesAt)} />
          <Detail label={t.contests.endsAt} value={contestClock(contest.endsAt)} last />
        </Card>
        <Txt v="label" c="inkSoft">
          {t.contests.serverClock}
        </Txt>
      </Section>
      <Section title={t.contests.shape}>
        <Card>
          <Detail label={t.contests.rounds} value={t.contests.roundsOf(contest.rounds)} />
          <Detail label={t.contests.offers} value={String(contest.offers)} />
          <Detail label={t.contests.answerTime} value={t.contests.seconds(contest.answerSeconds)} />
          <Detail label={t.contests.pause} value={t.contests.seconds(contest.pauseSeconds)} />
          <Detail label={t.contests.budget} value={show(contest.budgetMinor)} last />
        </Card>
        <Txt v="label" c="inkSoft">
          {t.contests.budgetBody}
        </Txt>
      </Section>
      {practice ? null : (
        <Section title={t.contests.prizes}>
          <Card testID="prizes">
            {contest.prizes.map((tier, index) => (
              <Item
                key={tier.from}
                icon={index === 0 ? 'crown' : 'medal'}
                tone={index === 0 ? 'gold' : 'gray'}
                title={
                  tier.from === tier.to
                    ? t.contests.place(tier.from)
                    : t.contests.places(tier.from, tier.to)
                }
                value={t.contests.range(show(tier.topMinor), show(tier.bottomMinor))}
                last={index === last}
              />
            ))}
          </Card>
          <Card>
            <Detail label={t.contests.reserved} value={show(contest.reservedMinor)} strong />
            <Detail label={t.contests.reservedFrom} value={contest.reservedFrom} last />
          </Card>
          <Txt v="label" c="inkSoft">
            {contest.leftover}
          </Txt>
        </Section>
      )}
      <Section title={t.contests.rules}>
        <Card>
          <View style={styles.rules}>
            {contest.rules.map((rule, index) => (
              <View key={rule} style={styles.rule}>
                <Txt w="bold" c="greenLink" style={styles.number}>
                  {index + 1}
                </Txt>
                <Txt c="ink" style={styles.ruleText}>
                  {rule}
                </Txt>
              </View>
            ))}
          </View>
        </Card>
      </Section>
      <Section title={t.contests.example}>
        <ReviewCard
          review={contest.example}
          currency={contest.currency}
          title={t.contests.choose}
        />
        <Txt v="label" c="inkSoft">
          {t.contests.exampleBody}
        </Txt>
      </Section>
      {appealing ? (
        <NoteSheet
          title={t.contests.appeal}
          hint={t.contests.appealHint}
          min={10}
          onClose={() => setAppealing(false)}
          onSend={(act, note) =>
            act.run(
              `contest:appeal:${contest.id}`,
              (options) =>
                api('appealContest', { params: { id: contest.id }, body: { note } }, options),
              { touch: ['contest'], done: t.contests.appealSent, inline: true },
            )
          }
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xl, paddingTop: space.sm },
  clock: { color: colors.offWhite, fontSize: 36, lineHeight: 50 },
  rules: { gap: 10, paddingVertical: 14 },
  rule: { flexDirection: 'row', gap: 10 },
  number: { minWidth: 20 },
  ruleText: { flex: 1 },
});
