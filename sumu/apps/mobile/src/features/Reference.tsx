import { colors } from '@sumu/ui';
import { StyleSheet, View } from 'react-native';
import { t } from '../strings/index.ts';
import { Icon } from '../ui/Icon.tsx';
import { Press } from '../ui/Press.tsx';
import { Txt } from '../ui/Txt.tsx';
import { copyText } from './copy.ts';

/** المرجع ينتسخ بضغطة: هو اللي يحتاجه الدعم عند أي اعتراض. */
export function Reference({ value }: { readonly value: string }) {
  return (
    <Press
      testID="copy-reference"
      accessibilityLabel={`${t.statement.reference}، ${value}، ${t.common.copy}`}
      onPress={() => void copyText(value, t.statement.copiedReference)}
      style={styles.reference}
    >
      <Txt c="inkSoft" style={styles.referenceLabel}>
        {t.statement.reference}
      </Txt>
      <View style={styles.referenceRow}>
        <Txt testID="reference" w="semibold" c="inkStrong" latin>
          {value}
        </Txt>
        <Icon name="copy" size={19} color={colors.greenLink} />
      </View>
    </Press>
  );
}

const styles = StyleSheet.create({
  reference: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    alignContent: 'center',
    columnGap: 12,
    minHeight: 50,
    paddingVertical: 9,
  },
  referenceLabel: { fontSize: 15 },
  referenceRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
});
