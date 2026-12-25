import type { GoalDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { StyleSheet, View } from 'react-native';
import { Gems, STORE_TOUCH } from '../../../features/store.tsx';
import { type Act, useAct } from '../../../features/useAct.ts';
import { api } from '../../../lib/api.ts';
import { useServerNow } from '../../../lib/clock.ts';
import { useRead } from '../../../lib/queries.ts';
import { leftUntil } from '../../../lib/time-left.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Hero } from '../../../ui/Hero.tsx';
import { Icon } from '../../../ui/Icon.tsx';
import { Load } from '../../../ui/Load.tsx';
import { Progress } from '../../../ui/Progress.tsx';
import { Card, Section } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Txt } from '../../../ui/Txt.tsx';

const RANK = { ready: 0, open: 1, claimed: 2 } as const;

/** مصدر الجواهر: أهداف تتجدد كل يوم، وإنجازات مرة بالعمر. */
export default function GoalsScreen() {
  const act = useAct();
  const now = useServerNow();
  const query = useRead('goals', {});
  return (
    <Screen
      testID="goals"
      title={t.store.goalsTitle}
      fallback="/store"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      <Load query={query}>
        {({ gems, daily, dailyResetsAt, items }) => (
          <View style={styles.body}>
            <Hero label={t.store.gems}>
              <Gems value={gems} size={34} light />
            </Hero>
            <Section title={t.store.daily}>
              <Card>
                {daily.map((goal, index) => (
                  <Row key={goal.id} goal={goal} act={act} last={index === daily.length - 1} />
                ))}
              </Card>
              <Txt v="label" c="inkSoft">
                {t.store.resets(leftUntil(dailyResetsAt, now))}
              </Txt>
            </Section>
            <Section title={t.store.achievements}>
              <Card>
                {[...items]
                  .sort((a, b) => RANK[a.state] - RANK[b.state])
                  .map((goal, index) => (
                    <Row key={goal.id} goal={goal} act={act} last={index === items.length - 1} />
                  ))}
              </Card>
            </Section>
          </View>
        )}
      </Load>
    </Screen>
  );
}

const number = (value: number) => Math.floor(value).toLocaleString('en-US');

function Row({
  goal,
  act,
  last,
}: {
  readonly goal: GoalDto;
  readonly act: Act;
  readonly last: boolean;
}) {
  const { id, name, about, gems, have, need, state } = goal;
  const done = state === 'claimed';
  return (
    <View testID={`goal-${id}`} style={[styles.row, !last && styles.line]}>
      <View style={[styles.mark, done && styles.done]}>
        <Icon
          name={done ? 'check' : 'gem'}
          size={22}
          color={done ? colors.greenDarker : '#8A5A0E'}
        />
      </View>
      <View style={styles.text}>
        <Txt w="semibold" c="inkStrong">
          {name}
        </Txt>
        <Txt v="label" c="inkSoft">
          {about}
        </Txt>
        {state === 'open' && need > 1 ? (
          <View style={styles.progress}>
            <Progress value={have / need} label={name} />
            <Txt v="caption" c="inkSoft">
              {t.store.progress(number(Math.min(have, need)), number(need))}
            </Txt>
          </View>
        ) : null}
      </View>
      {state === 'ready' ? (
        <Button
          testID={`claim-${id}`}
          label={t.store.claim}
          busy={act.busy === `claimGoal:${id}`}
          disabled={act.busy !== null}
          onPress={() =>
            void act.run(
              `claimGoal:${id}`,
              (options) => api('claimGoal', { params: { id } }, options),
              { touch: STORE_TOUCH, done: t.store.got(gems) },
            )
          }
        />
      ) : done ? (
        <Txt v="caption" c="inkSoft">
          {t.store.claimed}
        </Txt>
      ) : (
        <Gems value={gems} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13 },
  line: { borderBottomWidth: 1, borderBottomColor: colors.line },
  mark: {
    width: 44,
    height: 44,
    borderRadius: 15,
    backgroundColor: '#FAEFD9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  done: { backgroundColor: colors.mintRow },
  text: { flex: 1, gap: 2 },
  progress: { gap: 4, paddingTop: 6 },
});
