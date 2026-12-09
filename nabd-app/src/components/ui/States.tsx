import { StyleSheet, View } from 'react-native';

import { errorCodeOf } from '@/api/errors';
import { useI18n } from '@/i18n';
import { useTheme } from '@/theme/ThemeProvider';

import { Button } from './Button';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

export function EmptyState({ icon, title, body }: { icon: IconName; title: string; body?: string }) {
  const { colors, spacing } = useTheme();
  return (
    <View style={[styles.wrap, { gap: spacing.sm, paddingVertical: spacing.xxxl }]}>
      <View style={[styles.circle, { backgroundColor: colors.primarySoft }]}>
        <Icon name={icon} size={28} color="primary" />
      </View>
      <Text variant="bodyStrong" align="center">
        {title}
      </Text>
      {body ? (
        <Text variant="caption" color="textMuted" align="center">
          {body}
        </Text>
      ) : null}
    </View>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useI18n();
  const { colors, spacing } = useTheme();
  return (
    <View style={[styles.wrap, { gap: spacing.sm, paddingVertical: spacing.xxl }]} accessibilityRole="alert">
      <View style={[styles.circle, { backgroundColor: colors.dangerSoft }]}>
        <Icon name="cloud-offline-outline" size={28} color="danger" />
      </View>
      <Text variant="bodyStrong" align="center">
        {t('errors.title')}
      </Text>
      <Text variant="caption" color="textMuted" align="center">
        {t(`errors.${errorCodeOf(error)}`)}
      </Text>
      {onRetry ? <Button label={t('common.retry')} variant="secondary" size="md" onPress={onRetry} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  circle: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
});
