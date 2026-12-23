import type { TaskDto } from '@sumu/contracts';
import { colors, radius, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { AppGlyph } from '../../../features/AppTile.tsx';
import { money } from '../../../lib/format.ts';
import { useTasks } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Icon } from '../../../ui/Icon.tsx';
import { Press } from '../../../ui/Press.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Empty, LoadError, Loading } from '../../../ui/States.tsx';
import { Txt } from '../../../ui/Txt.tsx';

export default function Tasks() {
  const query = useTasks();
  const tasks = query.data?.tasks ?? [];
  return (
    <Screen
      testID="tasks"
      title={t.tasks.title}
      fallback="/"
      onRefresh={() => void query.refetch()}
      refreshing={query.isRefetching}
    >
      {query.data === undefined ? (
        query.isError ? (
          <LoadError error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <Loading />
        )
      ) : tasks.length === 0 ? (
        <Empty icon="tasks" title={t.tasks.empty} />
      ) : (
        <View style={styles.list}>
          {tasks.map((task) => (
            <TaskCard key={task.id} task={task} />
          ))}
        </View>
      )}
    </Screen>
  );
}

function TaskCard({ task }: { readonly task: TaskDto }) {
  const router = useRouter();
  const done = task.status === 'completed';
  return (
    <Press
      testID={`task-${task.code}`}
      onPress={() => router.push({ pathname: '/tasks/[id]', params: { id: task.id } })}
      style={styles.card}
    >
      <View style={styles.row}>
        <AppGlyph id="tasks" size={54} />
        <View style={styles.text}>
          <Txt w="bold" c="inkStrong" style={styles.title}>
            {task.title}
          </Txt>
          <Txt v="label" c="inkSoft">
            {`${t.tasks.reward} ${money(task.rewardMinor, task.currency)}`}
          </Txt>
          <Txt v="label" w="semibold" c={done ? 'positive' : 'greenLink'}>
            {done
              ? t.tasks.completed
              : task.status === 'accepted'
                ? t.tasks.accepted
                : t.tasks.available}
          </Txt>
        </View>
        <Icon
          name={done ? 'check' : 'forward'}
          size={20}
          color={done ? colors.positive : colors.greenLink}
        />
      </View>
    </Press>
  );
}

const styles = StyleSheet.create({
  list: { gap: space.md, paddingTop: space.sm },
  card: {
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    padding: 15,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  text: { flex: 1, gap: 1 },
  title: { fontSize: 17 },
});
