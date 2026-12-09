import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';

import { useI18n } from '@/i18n';
import { useTheme } from '@/theme/ThemeProvider';
import type { ThemeColors } from '@/theme/tokens';

export type IconName = ComponentProps<typeof Ionicons>['name'];

interface IconProps {
  name: IconName;
  size?: number;
  color?: keyof ThemeColors;
  /** Arrows and chevrons that point "forward" must mirror in right-to-left layouts. */
  directional?: boolean;
}

export function Icon({ name, size = 22, color = 'text', directional }: IconProps) {
  const { colors } = useTheme();
  const { isRTL } = useI18n();
  return (
    <Ionicons
      name={name}
      size={size}
      color={colors[color]}
      style={directional && isRTL ? { transform: [{ scaleX: -1 }] } : undefined}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}
