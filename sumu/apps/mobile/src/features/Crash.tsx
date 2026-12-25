import { colors, space } from '@sumu/ui';
import type { ErrorBoundaryProps } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { resetCache } from '../lib/query.ts';
import { t } from '../strings/index.ts';
import { Button } from '../ui/Button.tsx';
import { rightToLeft } from '../ui/direction.ts';
import { Icon } from '../ui/Icon.tsx';
import { Txt } from '../ui/Txt.tsx';

/** خلل غير متوقع في شاشة: رسالة مفهومة بلا تفاصيل تقنية، مع مخرج. */
export function Crash({ retry }: ErrorBoundaryProps) {
  return (
    <View style={styles.root} testID="crash" {...rightToLeft}>
      <Icon name="alert" size={40} color={colors.warning} />
      <Txt v="title" w="bold" c="inkStrong" center>
        {t.crash.title}
      </Txt>
      <Txt c="inkSoft" center>
        {t.crash.body}
      </Txt>
      <View style={styles.action}>
        <Button
          testID="crash-retry"
          label={t.common.retry}
          onPress={() => void resetCache().then(retry)}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    direction: 'rtl',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
    padding: space.xl,
    backgroundColor: colors.paper,
  },
  action: { width: '100%', maxWidth: 320, marginTop: space.md },
});
