import type { ModuleId } from '@sumu/contracts';
import { colors, radius, space } from '@sumu/ui';
import { type Href, useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { AppGlyph } from '../../features/AppTile.tsx';
import { changePhone } from '../../features/phone.ts';
import { money } from '../../lib/format.ts';
import { useBack } from '../../lib/nav.ts';
import { useHome } from '../../lib/queries.ts';
import { t } from '../../strings/index.ts';
import { Button } from '../../ui/Button.tsx';
import { Icon } from '../../ui/Icon.tsx';
import { Press } from '../../ui/Press.tsx';
import { Screen } from '../../ui/Screen.tsx';
import { Txt } from '../../ui/Txt.tsx';

/** القسم 3: ثلاث وجهات فعلية لأول دخل. */
export default function Start() {
  const router = useRouter();
  const back = useBack();
  const task = useHome().data?.task ?? null;

  const leave = () => {
    void changePhone({ welcomeDone: true });
    back();
  };

  const go = (href: Href) => {
    void changePhone({ welcomeDone: true });
    router.push(href);
  };

  return (
    <Screen
      testID="start"
      back={leave}
      footer={<Button kind="quiet" label={t.start.skip} onPress={leave} testID="start-skip" />}
    >
      <View style={styles.list}>
        <Txt v="title" w="bold" c="inkStrong" accessibilityRole="header">
          {t.start.title}
        </Txt>
        {task === null ? null : (
          <Choice
            testID="start-task"
            icon="tasks"
            title={t.start.task}
            body={
              task.status === 'completed'
                ? t.start.taskDone
                : t.start.taskBody(money(task.rewardMinor, task.currency))
            }
            onPress={() => go({ pathname: '/tasks/[id]', params: { id: task.id } })}
          />
        )}
        <Choice
          testID="start-job"
          icon="jobs"
          title={t.start.job}
          body={t.start.jobBody}
          onPress={() => go('/jobs?tab=open')}
        />
        <Choice
          testID="start-freelance-choice"
          icon="freelance"
          title={t.start.freelance}
          body={t.start.freelanceBody}
          onPress={() => go('/freelance')}
        />
        <Txt v="label" c="inkSoft" center>
          {t.start.again}
        </Txt>
      </View>
    </Screen>
  );
}

function Choice({
  icon,
  title,
  body,
  onPress,
  testID,
}: {
  readonly icon: ModuleId;
  readonly title: string;
  readonly body: string;
  readonly onPress: () => void;
  readonly testID: string;
}) {
  return (
    <Press
      testID={testID}
      onPress={onPress}
      accessibilityLabel={`${title}، ${body}`}
      style={styles.card}
    >
      <View style={styles.row}>
        <AppGlyph id={icon} size={58} />
        <View style={styles.text}>
          <Txt w="bold" c="inkStrong" style={styles.title}>
            {title}
          </Txt>
          <Txt v="label" c="inkSoft">
            {body}
          </Txt>
        </View>
        <Icon name="forward" size={20} color={colors.greenLink} />
      </View>
    </Press>
  );
}

const styles = StyleSheet.create({
  list: { gap: space.lg, paddingTop: space.sm },
  card: {
    borderRadius: radius.tile,
    borderWidth: 1.5,
    borderColor: '#CBE3D4',
    backgroundColor: colors.surface,
    padding: 15,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  text: { flex: 1, gap: 2 },
  title: { fontSize: 17.5, lineHeight: 27 },
});
