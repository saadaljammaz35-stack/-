import { View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

import { Text } from './Text';

type Tone = 'success' | 'warning' | 'danger' | 'neutral' | 'primary';

export function Badge({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  const { colors, radius } = useTheme();
  const map = {
    success: { bg: colors.successSoft, fg: 'success' as const },
    warning: { bg: colors.warningSoft, fg: 'warning' as const },
    danger: { bg: colors.dangerSoft, fg: 'danger' as const },
    primary: { bg: colors.primarySoft, fg: 'primary' as const },
    neutral: { bg: colors.surfaceAlt, fg: 'textMuted' as const },
  }[tone];
  return (
    <View style={{ alignSelf: 'flex-start', backgroundColor: map.bg, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 2 }}>
      <Text variant="caption" weight="semibold" color={map.fg}>
        {label}
      </Text>
    </View>
  );
}
