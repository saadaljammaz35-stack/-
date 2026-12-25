import { colors, type IconName, radius, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { bestOf } from '../../../features/cashier.ts';
import { usePractice } from '../../../features/contests.tsx';
import { useHome, useRead } from '../../../lib/queries.ts';
import { t } from '../../../strings/index.ts';
import { Button } from '../../../ui/Button.tsx';
import { Icon } from '../../../ui/Icon.tsx';
import { Screen } from '../../../ui/Screen.tsx';
import { Txt } from '../../../ui/Txt.tsx';

/** ألعاب قصيرة للتسلية والتدريب. ما لها جوائز، فما تدخل في الاقتصاد ولا في الصدارة. */
export default function Games() {
  const router = useRouter();
  const contests = useRead('contests', {});
  const { practise, busy } = usePractice();
  const no = useHome().data?.character.publicNo ?? '';
  const [best, setBest] = useState(0);
  useEffect(() => {
    void bestOf(no).then(setBest);
  }, [no]);
  const running = contests.data?.practice ?? null;
  return (
    <Screen testID="games" title={t.games.title}>
      <View style={styles.body}>
        <Txt c="inkSoft">{t.games.note}</Txt>
        <Game icon="receipt" title={t.games.cashier} body={t.games.cashierBody}>
          {best === 0 ? null : (
            <Txt v="label" w="semibold" c="greenDarker">
              {t.games.best(best)}
            </Txt>
          )}
          <Button
            testID="open-cashier"
            label={t.games.start}
            onPress={() => router.push('/games/cashier')}
          />
        </Game>
        <Game icon="trophy" title={t.games.deal} body={t.games.dealBody}>
          <Button
            testID="open-practice"
            kind="secondary"
            label={running?.status === 'live' ? t.games.dealContinue : t.games.start}
            busy={busy}
            disabled={contests.data === undefined}
            onPress={() => void practise(running)}
          />
        </Game>
      </View>
    </Screen>
  );
}

function Game({
  icon,
  title,
  body,
  children,
}: {
  readonly icon: IconName;
  readonly title: string;
  readonly body: string;
  readonly children: React.ReactNode;
}) {
  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <View style={styles.disc}>
          <Icon name={icon} size={26} color={colors.greenDarker} />
        </View>
        <View style={styles.text}>
          <Txt v="heading" w="bold" c="inkStrong" accessibilityRole="header">
            {title}
          </Txt>
          <Txt c="inkSoft">{body}</Txt>
        </View>
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg, paddingTop: space.sm },
  card: {
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    padding: 16,
    gap: space.md,
  },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 13 },
  disc: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.mintCircle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1, gap: 2 },
});
