import { Pressable, StyleSheet, View } from 'react-native';

import { useI18n } from '@/i18n';
import { useTheme } from '@/theme/ThemeProvider';

import { haptic } from './Button';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'backspace' | 'biometric';

interface KeypadProps {
  onKey: (key: KeypadKey) => void;
  /** Bottom-left key: a decimal point for amounts, biometrics for PINs, or nothing. */
  extraKey?: '.' | 'biometric' | null;
  biometricIcon?: IconName;
  disabled?: boolean;
  labels: { backspace: string; biometric?: string };
}

const ROWS: KeypadKey[][] = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
];

export function Keypad({ onKey, extraKey = null, biometricIcon = 'finger-print', disabled, labels }: KeypadProps) {
  const { colors } = useTheme();
  const { isRTL } = useI18n();
  // Number pads keep 1-2-3 from left to right in every language, like the system keypad.
  const rowDirection = isRTL ? 'row-reverse' : 'row';

  const renderKey = (key: KeypadKey | null, index: number) => {
    if (key === null) return <View key={`empty-${index}`} style={styles.key} />;
    const isIcon = key === 'backspace' || key === 'biometric';
    const label =
      key === 'backspace' ? labels.backspace : key === 'biometric' ? (labels.biometric ?? '') : key;
    return (
      <Pressable
        key={key}
        accessibilityRole="keyboardkey"
        accessibilityLabel={label}
        disabled={disabled}
        onPress={() => {
          haptic('light');
          onKey(key);
        }}
        style={({ pressed }) => [styles.key, { backgroundColor: pressed ? colors.surfaceAlt : 'transparent' }]}
      >
        {isIcon ? (
          <Icon
            name={key === 'backspace' ? 'backspace-outline' : biometricIcon}
            size={26}
            color="text"
            directional={key === 'backspace'}
          />
        ) : (
          <Text variant="title" weight="medium" align="center">
            {key}
          </Text>
        )}
      </Pressable>
    );
  };

  return (
    <View style={styles.grid}>
      {ROWS.map((row, i) => (
        <View key={i} style={[styles.row, { flexDirection: rowDirection }]}>
          {row.map(renderKey)}
        </View>
      ))}
      <View style={[styles.row, { flexDirection: rowDirection }]}>
        {renderKey(extraKey, 0)}
        {renderKey('0', 1)}
        {renderKey('backspace', 2)}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { gap: 6, alignSelf: 'stretch', maxWidth: 360, width: '100%', marginHorizontal: 'auto' },
  row: { justifyContent: 'space-between' },
  key: { flex: 1, height: 64, marginHorizontal: 6, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
});
