import { colors } from '@sumu/ui';
import { StyleSheet, View } from 'react-native';
import { t } from '../strings/index.ts';
import { Icon } from './Icon.tsx';
import { Press } from './Press.tsx';
import { Txt } from './Txt.tsx';

/** عدد صحيح بزيادة ونقص. يوقف عند حدوده ولا يقبل كسوراً. */
export function Stepper({
  label,
  value,
  min = 1,
  max,
  step = 1,
  onChange,
  format = String,
  testID = 'stepper',
}: {
  readonly label: string;
  readonly value: number;
  readonly min?: number;
  readonly max: number;
  readonly step?: number;
  readonly onChange: (value: number) => void;
  readonly format?: (value: number) => string;
  readonly testID?: string;
}) {
  const set = (next: number) => onChange(Math.max(min, Math.min(max, next)));
  return (
    <View style={styles.row}>
      <Txt w="semibold" c="inkStrong" style={styles.label}>
        {label}
      </Txt>
      <Press
        testID={`${testID}-more`}
        accessibilityLabel={`${label}، ${t.common.more}`}
        disabled={value >= max}
        onPress={() => set(value + step)}
        style={[styles.button, value >= max && styles.off]}
      >
        <Icon name="plus" size={20} color={colors.greenDarker} weight={2.2} />
      </Press>
      <Txt
        testID={`${testID}-value`}
        w="bold"
        c="inkStrong"
        center
        accessibilityLabel={`${label}، ${format(value)}`}
        style={styles.value}
      >
        {format(value)}
      </Txt>
      <Press
        testID={`${testID}-less`}
        accessibilityLabel={`${label}، ${t.common.less}`}
        disabled={value <= min}
        onPress={() => set(value - step)}
        style={[styles.button, value <= min && styles.off]}
      >
        <Icon name="minus" size={20} color={colors.greenDarker} weight={2.2} />
      </Press>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  label: { flex: 1 },
  button: {
    width: 46,
    height: 46,
    borderRadius: 14,
    alignItems: 'center',
    backgroundColor: colors.mintTile,
  },
  off: { opacity: 0.4 },
  value: { minWidth: 62, fontSize: 18, lineHeight: 28 },
});
