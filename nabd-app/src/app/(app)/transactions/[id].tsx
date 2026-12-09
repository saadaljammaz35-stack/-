import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Badge, Card, ErrorState, haptic, Icon, Screen, Skeleton, Text } from '@/components/ui';
import { useTransaction } from '@/features/queries';
import { useI18n } from '@/i18n';
import { ltr } from '@/lib/bidi';
import { formatDateTime } from '@/lib/date';
import { formatIban } from '@/lib/iban';
import { formatMoney } from '@/lib/money';
import { useTheme } from '@/theme/ThemeProvider';

const STATUS_TONE = { completed: 'success', pending: 'warning', failed: 'danger', reversed: 'neutral' } as const;

export default function TransactionDetails() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, lang } = useI18n();
  const { colors, spacing } = useTheme();
  const query = useTransaction(id);
  const [copied, setCopied] = useState(false);
  const tx = query.data;

  if (query.isError && !tx) {
    return (
      <Screen edges={['bottom']}>
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </Screen>
    );
  }

  if (!tx) {
    return (
      <Screen edges={['bottom']}>
        <View style={{ gap: spacing.lg, alignItems: 'center' }}>
          <Skeleton width={64} height={64} radius={32} />
          <Skeleton width={180} height={36} />
          <Skeleton height={220} radius={20} />
        </View>
      </Screen>
    );
  }

  const credit = tx.direction === 'credit';
  const rows: { label: string; value: string; copy?: boolean }[] = [
    ...(tx.title ? [{ label: credit ? t('tx.from') : t('tx.to'), value: tx.title }] : []),
    ...(tx.counterpartyIban ? [{ label: t('transfer.iban'), value: ltr(formatIban(tx.counterpartyIban)) }] : []),
    { label: t('tx.type'), value: t(`tx.categories.${tx.category}`) },
    { label: t('tx.dateTime'), value: formatDateTime(tx.createdAt, lang) },
    ...(tx.note ? [{ label: t('tx.note'), value: tx.note }] : []),
    { label: t('tx.reference'), value: tx.reference, copy: true },
  ];

  return (
    <Screen scroll edges={['bottom']}>
      <View style={{ gap: spacing.xxl }}>
        <View style={{ alignItems: 'center', gap: spacing.sm }}>
          <View style={[styles.icon, { backgroundColor: credit ? colors.successSoft : colors.surfaceAlt }]}>
            <Icon name={credit ? 'arrow-down' : 'arrow-up'} size={28} color={credit ? 'success' : 'text'} />
          </View>
          <Text variant="display" color={credit ? 'success' : 'text'} tabular align="center">
            {formatMoney(credit ? tx.amountMinor : -tx.amountMinor, { lang, signed: true })}
          </Text>
          <Badge label={t(`tx.statuses.${tx.status}`)} tone={STATUS_TONE[tx.status]} />
        </View>

        <Card padded={false} style={{ paddingHorizontal: spacing.lg }}>
          {rows.map((row, index) => (
            <View
              key={row.label}
              style={[
                styles.row,
                { paddingVertical: spacing.md, gap: spacing.md },
                index < rows.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
              ]}
            >
              <Text variant="label" color="textMuted">
                {row.label}
              </Text>
              <View style={[styles.value, { gap: spacing.xs }]}>
                <Text variant="label" weight="semibold" align="end" style={{ flexShrink: 1 }} selectable>
                  {row.value}
                </Text>
                {row.copy ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('common.copy')}
                    hitSlop={10}
                    onPress={async () => {
                      await Clipboard.setStringAsync(tx.reference);
                      haptic('success');
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    }}
                  >
                    <Icon name={copied ? 'checkmark' : 'copy-outline'} size={16} color="primary" />
                  </Pressable>
                ) : null}
              </View>
            </View>
          ))}
        </Card>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  icon: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  value: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
});
