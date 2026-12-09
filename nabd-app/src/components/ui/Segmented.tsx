import { Pressable, StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

import { haptic } from './Button';
import { Text } from './Text';

interface SegmentedProps<T extends string> {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}

export function Segmented<T extends string>({ options, value, onChange }: SegmentedProps<T>) {
  const { colors, radius } = useTheme();
  return (
    <View accessibilityRole="tablist" style={[styles.track, { backgroundColor: colors.surfaceAlt, borderRadius: radius.md }]}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => {
              if (!selected) {
                haptic('light');
                onChange(option.value);
              }
            }}
            style={[
              styles.segment,
              { borderRadius: radius.sm, backgroundColor: selected ? colors.surface : 'transparent' },
              selected && styles.shadow,
            ]}
          >
            <Text variant="label" weight={selected ? 'semibold' : 'medium'} color={selected ? 'text' : 'textMuted'} align="center">
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', padding: 4, gap: 4 },
  segment: { flex: 1, paddingVertical: 8, alignItems: 'center' },
  shadow: { boxShadow: '0 1px 3px rgba(0,0,0,0.12)' },
});
