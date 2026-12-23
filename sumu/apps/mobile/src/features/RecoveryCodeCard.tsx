import { colors, radius, space } from '@sumu/ui';
import { StyleSheet, View } from 'react-native';
import { t } from '../strings/index.ts';
import { Button } from '../ui/Button.tsx';
import { Txt } from '../ui/Txt.tsx';
import { copyText } from './copy.ts';

export function RecoveryCodeCard({ code }: { readonly code: string }) {
  return (
    <View style={styles.wrap}>
      <View style={styles.box}>
        <Txt
          testID="recovery-code-value"
          w="bold"
          c="greenDarker"
          center
          latin
          selectable
          accessibilityLabel={code.split('').join(' ')}
          style={styles.code}
        >
          {code}
        </Txt>
      </View>
      <Button
        kind="secondary"
        icon="copy"
        label={t.common.copy}
        onPress={() => void copyText(code, t.auth.codeCopied)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.md },
  box: {
    borderRadius: radius.tile,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.gold,
    backgroundColor: colors.surface,
    paddingVertical: 24,
    paddingHorizontal: 14,
  },
  code: { fontSize: 21, lineHeight: 34 },
});
