import { useEffect, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

interface PinDotsProps {
  length: number;
  filled: number;
  /** Increment to play the "wrong PIN" shake. */
  errorKey?: number;
}

export function PinDots({ length, filled, errorKey = 0 }: PinDotsProps) {
  const { colors } = useTheme();
  const [shake] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (errorKey === 0) return;
    shake.setValue(0);
    Animated.sequence(
      [10, -10, 8, -8, 4, 0].map((toValue) =>
        Animated.timing(shake, { toValue, duration: 50, useNativeDriver: true }),
      ),
    ).start();
  }, [errorKey, shake]);

  return (
    <Animated.View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: length, now: filled }}
      style={[styles.row, { transform: [{ translateX: shake }] }]}
    >
      {Array.from({ length }, (_, i) => (
        <View
          key={i}
          style={[
            styles.dot,
            {
              backgroundColor: i < filled ? colors.primary : 'transparent',
              borderColor: errorKey && filled === 0 ? colors.danger : i < filled ? colors.primary : colors.textSubtle,
            },
          ]}
        />
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 16, justifyContent: 'center' },
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: 2 },
});
