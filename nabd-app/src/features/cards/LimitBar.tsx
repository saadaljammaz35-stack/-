import { View } from 'react-native';

import { Text } from '@/components/ui';
import { useI18n } from '@/i18n';
import { formatMoney, type Minor } from '@/lib/money';
import { useTheme } from '@/theme/ThemeProvider';

export function LimitBar({ label, spent, limit }: { label: string; spent: Minor; limit: Minor }) {
  const { t, lang } = useI18n();
  const { colors, radius, spacing } = useTheme();
  const ratio = limit > 0 ? Math.min(spent / limit, 1) : 0;
  const color = ratio > 0.9 ? colors.danger : ratio > 0.7 ? colors.warning : colors.primary;
  return (
    <View style={{ gap: spacing.xs }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text variant="label">{label}</Text>
        <Text variant="caption" color="textMuted" tabular>
          {t('cards.spentOf', {
            spent: formatMoney(spent, { lang, bare: true, trimZeroFraction: true }),
            limit: formatMoney(limit, { lang, trimZeroFraction: true }),
          })}
        </Text>
      </View>
      <View
        accessibilityRole="progressbar"
        accessibilityValue={{ min: 0, max: 100, now: Math.round(ratio * 100) }}
        style={{ height: 8, borderRadius: radius.pill, backgroundColor: colors.surfaceAlt, overflow: 'hidden' }}
      >
        <View style={{ width: `${ratio * 100}%`, height: '100%', borderRadius: radius.pill, backgroundColor: color }} />
      </View>
    </View>
  );
}
