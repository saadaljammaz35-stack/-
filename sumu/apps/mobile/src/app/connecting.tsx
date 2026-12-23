import { colors, space } from '@sumu/ui';
import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { refreshMe, signOut } from '../lib/session.ts';
import { t } from '../strings/index.ts';
import { Button } from '../ui/Button.tsx';
import { Logo } from '../ui/Logo.tsx';
import { Screen } from '../ui/Screen.tsx';
import { Txt } from '../ui/Txt.tsx';

/** عندنا جلسة محفوظة وما عرفنا صاحبها بعد: نحاول بهدوء بدل ما نخرجه من حسابه. */
export default function Connecting() {
  useEffect(() => {
    const timer = setInterval(() => void refreshMe(), 4_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <Screen back={false} scroll={false} showOffline={false} testID="connecting">
      <View style={styles.center}>
        <Logo width={150} />
        <ActivityIndicator size="large" color={colors.green} />
        <Txt v="heading" w="bold" c="inkStrong" center>
          {t.connecting.title}
        </Txt>
        <Txt c="inkSoft" center>
          {t.connecting.body}
        </Txt>
        <Button kind="quiet" label={t.connecting.signOut} onPress={() => void signOut()} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.lg },
});
