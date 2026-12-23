import type { WorkOutcomeDto } from '@sumu/contracts';
import { space } from '@sumu/ui';
import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAct } from '../../../../features/useAct.ts';
import { api, hasCode } from '../../../../lib/api.ts';
import { success } from '../../../../lib/haptics.ts';
import { money, percent } from '../../../../lib/format.ts';
import { t } from '../../../../strings/index.ts';
import { Button } from '../../../../ui/Button.tsx';
import { Notice } from '../../../../ui/Notice.tsx';
import { Options } from '../../../../ui/Options.tsx';
import { Progress } from '../../../../ui/Progress.tsx';
import { Screen } from '../../../../ui/Screen.tsx';
import { Empty, LoadError, Loading } from '../../../../ui/States.tsx';
import { Txt } from '../../../../ui/Txt.tsx';

/** مهمة دوام: سؤال قصير من شغل الوظيفة. الصح يزيد الراتب، والغلط ما ينقصه. */
export default function WorkTaskScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const act = useAct();
  const [round, setRound] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [outcome, setOutcome] = useState<WorkOutcomeDto | null>(null);
  // المهمة المفتوحة نفسها ترجع لو أعيد السؤال، فطلبها آمن للتكرار.
  const query = useQuery({
    queryKey: ['work-task', id, round],
    queryFn: () => api('workTask', { params: { id } }),
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
  });
  const task = query.data;
  const finished = query.isError && hasCode(query.error, 'LIMIT_REACHED');

  const answer = async () => {
    if (task === undefined || picked === null) return;
    const result = await act.run(
      `work:${task.id}`,
      () => api('answerWorkTask', { params: { id: task.id }, body: { option: picked } }),
      { touch: ['career'] },
    );
    if (result === undefined) return;
    if (result.correct) success();
    setOutcome(result);
  };
  const next = () => {
    setOutcome(null);
    setPicked(null);
    setRound((value) => value + 1);
  };
  const more = outcome !== null && outcome.contract.tasksDone < outcome.contract.tasksMax;

  return (
    <Screen
      testID="work-task"
      title={t.jobs.taskTitle}
      fallback="/jobs"
      footer={
        outcome !== null ? (
          <>
            {more ? (
              <Button testID="next-work-task" label={t.jobs.anotherTask} onPress={next} />
            ) : null}
            <Button
              kind={more ? 'quiet' : 'primary'}
              label={t.common.done}
              onPress={() => router.dismissTo('/jobs')}
            />
          </>
        ) : task === undefined ? null : (
          <Button
            testID="send-work-answer"
            label={t.jobs.answer}
            disabled={picked === null}
            hint={t.jobs.pickAnswer}
            busy={act.busy !== null}
            onPress={() => void answer()}
          />
        )
      }
    >
      {finished ? (
        <Empty
          icon="check"
          title={t.jobs.tasksDone}
          action={{ label: t.common.done, onPress: () => router.dismissTo('/jobs') }}
        />
      ) : query.isError ? (
        <LoadError error={query.error} onRetry={() => void query.refetch()} />
      ) : task === undefined ? (
        <Loading />
      ) : (
        <View style={styles.body}>
          <View style={styles.count}>
            <Progress
              label={t.jobs.workTasks(task.done, task.max)}
              value={(outcome?.contract.tasksDone ?? task.done) / task.max}
            />
            <Txt v="label" c="inkSoft">
              {t.jobs.workTasks(outcome?.contract.tasksDone ?? task.done, task.max)}
            </Txt>
          </View>
          <Txt v="heading" w="bold" c="inkStrong">
            {task.question.prompt}
          </Txt>
          {outcome === null ? (
            <>
              <Options
                label={t.jobs.taskTitle}
                testID="answer"
                value={picked}
                onChange={setPicked}
                options={task.question.options.map((label, value) => ({ value, label }))}
              />
              <Notice icon="coins" text={t.jobs.bonus(money(task.bonusMinor, task.currency))} />
            </>
          ) : (
            <>
              <Notice
                testID={outcome.correct ? 'work-correct' : 'work-wrong'}
                tone={outcome.correct ? 'success' : 'warning'}
                text={outcome.correct ? t.jobs.correct : t.jobs.wrong(outcome.answer)}
              />
              <Txt c="inkSoft">
                {`${t.jobs.productivity} ${percent(outcome.contract.productivityPpm)}`}
              </Txt>
            </>
          )}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  count: { gap: 6 },
});
