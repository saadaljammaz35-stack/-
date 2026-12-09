import { Pressable, StyleSheet } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import type { ThemeColors } from '@/theme/tokens';

import { haptic } from './Button';
import { Icon, type IconName } from './Icon';

interface IconButtonProps {
  icon: IconName;
  label: string;
  onPress: () => void;
  color?: keyof ThemeColors;
  background?: keyof ThemeColors;
  size?: number;
  directional?: boolean;
}

export function IconButton({
  icon,
  label,
  onPress,
  color = 'text',
  background = 'surfaceAlt',
  size = 40,
  directional,
}: IconButtonProps) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      onPress={() => {
        haptic('light');
        onPress();
      }}
      style={({ pressed }) => [
        styles.base,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: colors[background], opacity: pressed ? 0.7 : 1 },
      ]}
    >
      <Icon name={icon} size={Math.round(size * 0.5)} color={color} directional={directional} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { alignItems: 'center', justifyContent: 'center' },
});
