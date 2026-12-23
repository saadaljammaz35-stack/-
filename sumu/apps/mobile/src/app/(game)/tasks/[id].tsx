import type { TaskDto, TaskOutcomeDto } from '@sumu/contracts';
import { colors, radius, space } from '@sumu/ui';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useHidden } from '../../../features/phone.ts';
import { api, messageOf } from '../../../lib/api.ts';
import { success } from '../../../lib/haptics.ts';
import { money } from '../../../lib/format.ts';
import { refresh, useTasks } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Icon } from '../../../ui/Icon.tsx';
import { Money } from '../../../ui/Money.tsx';
import { Notice } from '../../../ui/Notice.tsx';
import { Press } from '../../../ui/Press.tsx';
import { Card, Detail } from '../../../ui/Rows.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty, LoadError, Loading } from '../../../ui/States.tsx';
import { Txt } from '../../../ui/Txt.tsx';

export default function TaskScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useTasks();
  const task = query.data?.tasks.find((item) => item.id === id);
  if (task === undefined) {
    return (
      <Screen title={t.tasks.title} fallback="/tasks">
        {query.data !== undefined ? (
          <Empty icon="tasks" title={t.notFound.title} body={t.notFound.body} />
        ) : query.isError ? (
          <LoadError error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <Loading />
        )}
      </Screen>
    );
  }
  return <Mission task={task} />;
}

type Differences = TaskOutcomeDto['differences'];

function Mission({ task }: { readonly task: TaskDto }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [wrong, setWrong] = useState<Differences | null>(null);
  const [reward, setReward] = useState<TaskOutcomeDto['reward']>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };

  const accept = () =>
    run(async () => {
      await api('acceptTask', { params: { id: task.id } });
      await refresh('task');
    });

  const submit = () =>
    run(async () => {
      if (picked === null) return;
      const outcome = await api('submitTask', {
        params: { id: task.id },
        body: { optionId: picked },
      });
      if (outcome.correct) {
        setReward(outcome.reward);
        if (outcome.reward?.firstTime === true) success();
        await refresh('task', 'balance', 'notification');
      } else {
        setWrong(outcome.differences);
        await refresh('task');
      }
    });

  if (reward !== null || task.status === 'completed') {
    return <Completed task={task} reward={reward} />;
  }

  const accepted = task.status === 'accepted';
  return (
    <Screen
      testID="task"
      title={t.tasks.title}
      fallback="/tasks"
      footer={
        <>
          {error === null ? null : <Notice tone="danger" text={error} />}
          {accepted ? (
            <Button
              testID="submit-task"
              label={t.tasks.submit}
              busy={busy}
              disabled={picked === null}
              hint={picked === null ? t.tasks.pickFirst : undefined}
              onPress={() => void submit()}
            />
          ) : (
            <Button
              testID="accept-task"
              label={t.tasks.accept}
              busy={busy}
              onPress={() => void accept()}
            />
          )}
        </>
      }
    >
      <View style={styles.content}>
        <View style={styles.head}>
          <Txt v="title" w="bold" c="inkStrong" accessibilityRole="header">
            {task.title}
          </Txt>
          <Txt c="inkSoft">{task.summary}</Txt>
          <View style={styles.tags}>
            <Tag text={`${t.tasks.reward} ${money(task.rewardMinor, task.currency)}`} />
            <Tag text={t.tasks.free} />
          </View>
        </View>
        <View style={styles.block}>
          <Txt w="bold" c="inkStrong" style={styles.heading} accessibilityRole="header">
            {t.tasks.order}
          </Txt>
          <Card tone="mint">
            <Detail label={t.tasks.orderNo} value={task.order.orderNo} latin strong />
            <Detail label={t.tasks.destination} value={task.order.destination} strong />
            <Detail label={t.tasks.items} value={task.order.items} strong last />
          </Card>
        </View>
        {accepted ? (
          <View style={styles.block}>
            <Txt w="bold" c="inkStrong" style={styles.heading} accessibilityRole="header">
              {t.tasks.pick}
            </Txt>
            {wrong === null ? null : <Wrong differences={wrong} />}
            <View accessibilityRole="radiogroup" style={styles.options}>
              {task.options.map((option) => {
                const active = option.id === picked;
                return (
                  <Press
                    key={option.id}
                    testID={`shipment-${option.code}`}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active, selected: active }}
                    accessibilityLabel={`${t.tasks.shipment(option.code)}، ${option.orderNo}، ${option.destination}، ${option.items}`}
                    onPress={() => {
                      setPicked(option.id);
                      setWrong(null);
                    }}
                    style={[styles.option, active && styles.optionOn]}
                  >
                    <View style={styles.optionRow}>
                      <Icon
                        name="box"
                        size={30}
                        color={active ? colors.greenDarker : colors.inkSoft}
                      />
                      <View style={styles.optionText}>
                        <Txt w="bold" c="inkStrong">
                          {t.tasks.shipment(option.code)}
                        </Txt>
                        <Line label={t.tasks.orderNo} value={option.orderNo} />
                        <Line label={t.tasks.destination} value={option.destination} />
                        <Line label={t.tasks.items} value={option.items} />
                      </View>
                      <View style={[styles.radio, active && styles.radioOn]}>
                        {active ? (
                          <Icon name="check" size={15} color={colors.surface} weight={2.6} />
                        ) : null}
                      </View>
                    </View>
                  </Press>
                );
              })}
            </View>
          </View>
        ) : null}
      </View>
    </Screen>
  );
}

function Tag({ text }: { readonly text: string }) {
  return (
    <View style={styles.tag}>
      <Txt v="label" w="semibold" c="greenDarker">
        {text}
      </Txt>
    </View>
  );
}

function Line({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <Txt v="label" c="inkSoft">
      {`${label}: `}
      <Txt v="label" w="semibold">
        {value}
      </Txt>
    </Txt>
  );
}

/** عند الخطأ: وش المطلوب ووش اللي اختاره، حتى يفهم الفرق ويعيد المحاولة. */
function Wrong({ differences }: { readonly differences: Differences }) {
  return (
    <Notice tone="warning" title={t.tasks.wrong} testID="task-wrong">
      {differences.map(({ field, expected, chosen }) => (
        <View key={field} style={styles.difference}>
          <Txt v="label" w="bold" c="ink">
            {t.tasks.fields[field]}
          </Txt>
          <Line label={t.tasks.needed} value={expected} />
          <Line label={t.tasks.chosen} value={chosen} />
        </View>
      ))}
      <Txt v="label" c="ink">
        {t.tasks.wrongBody}
      </Txt>
    </Notice>
  );
}

function Completed({
  task,
  reward,
}: {
  readonly task: TaskDto;
  readonly reward: TaskOutcomeDto['reward'];
}) {
  const router = useRouter();
  const hidden = useHidden();
  const first = reward?.firstTime === true;
  const entryId = reward?.entryId ?? task.rewardEntryId;
  return (
    <Screen
      testID="task-completed"
      title={t.tasks.title}
      fallback="/tasks"
      footer={
        <>
          {entryId === null ? null : (
            <Button
              testID="open-reward-entry"
              label={t.tasks.openEntry}
              onPress={() =>
                router.push({ pathname: '/bank/transactions/[id]', params: { id: entryId } })
              }
            />
          )}
          <Button
            testID="back-home"
            kind="secondary"
            label={t.tasks.backHome}
            onPress={() => router.dismissTo('/')}
          />
        </>
      }
    >
      <View style={styles.success} accessibilityLiveRegion="polite">
        <View style={styles.disc}>
          <Icon name="check" size={40} color={colors.surface} weight={2.4} />
        </View>
        <Txt
          testID="reward-title"
          v="title"
          w="bold"
          c="inkStrong"
          center
          accessibilityRole="header"
        >
          {first ? t.tasks.success : t.tasks.already}
        </Txt>
        <Money
          testID="reward-amount"
          minor={task.rewardMinor}
          currency={task.currency}
          sign="always"
          size={36}
          color={colors.positive}
          spokenLabel={t.tasks.reward}
        />
        {reward === null ? null : (
          <View style={styles.balance}>
            <Txt c="inkSoft">{t.tasks.newBalance}</Txt>
            <Money
              testID="reward-balance"
              minor={reward.balanceMinor}
              currency={reward.currency}
              hidden={hidden}
              size={19}
              spokenLabel={t.tasks.newBalance}
            />
          </View>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: space.xl, paddingTop: space.sm },
  head: { gap: space.sm },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 4 },
  tag: {
    borderRadius: 11,
    backgroundColor: colors.mintTile,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  block: { gap: space.md },
  heading: { fontSize: 18 },
  options: { gap: space.md },
  option: {
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    borderRadius: radius.tile,
    backgroundColor: colors.surface,
    padding: 14,
  },
  optionOn: {
    borderWidth: 2,
    borderColor: colors.greenDarker,
    backgroundColor: '#EFF8F2',
    padding: 13,
  },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: 13 },
  optionText: { flex: 1 },
  radio: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1.5,
    borderColor: colors.fieldBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOn: { backgroundColor: colors.green, borderColor: colors.green },
  difference: { paddingVertical: 5 },
  success: { alignItems: 'center', gap: space.sm, paddingTop: 44 },
  disc: {
    width: 86,
    height: 86,
    borderRadius: 43,
    backgroundColor: colors.green,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.md,
  },
  balance: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: space.sm },
});
