import { useQueryClient } from '@tanstack/react-query';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Animated, Share, StyleSheet, View } from 'react-native';

import type { Transfer } from '@/api';
import { Button, Card, Icon, Screen, Text } from '@/components/ui';
import { useI18n } from '@/i18n';
import { ltr } from '@/lib/bidi';
import { formatDateTime } from '@/lib/date';
import { formatIban } from '@/lib/iban';
import { formatMoney } from '@/lib/money';
import { useTheme } from '@/theme/ThemeProvider';

export default function TransferSuccess() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, lang } = useI18n();
  const { colors, spacing } = useTheme();
  const transfer = useQueryClient().getQueryData<Transfer>(['transfer', id]);
  const [scale] = useState(() => new Animated.Value(0.4));

  useEffect(() => {
    Animated.spring(scale, { toValue: 1, friction: 5, tension: 120, useNativeDriver: true }).start();
  }, [scale]);

  // Reloading this screen directly (web refresh, deep link) has nothing to show.
  if (!transfer) return <Redirect href="/" />;

  const amount = formatMoney(transfer.amountMinor, { lang });
  const date = formatDateTime(transfer.createdAt, lang);
  const pending = transfer.status === 'pending';
  const failed = transfer.status === 'failed';
  const statusLabel = t(`tx.statuses.${transfer.status}`);

  const share = () =>
    Share.share({
      message: t('transfer.receipt', {
        amount,
        name: transfer.beneficiary.name,
        iban: formatIban(transfer.beneficiary.iban),
        status: statusLabel,
        reference: transfer.reference,
        date,
      }),
    });

  return (
    <Screen
      footer={
        <>
          <Button label={t('transfer.shareReceipt')} variant="secondary" icon="share-outline" onPress={() => void share()} />
          <Button label={t('transfer.backHome')} onPress={() => router.replace('/')} testID="success-done" />
        </>
      }
    >
      <View style={[styles.center, { gap: spacing.xl }]}>
        <Animated.View
          style={[
            styles.check,
            { backgroundColor: failed ? colors.danger : pending ? colors.warning : colors.success, transform: [{ scale }] },
          ]}
        >
          <Icon name={failed ? 'close' : pending ? 'time-outline' : 'checkmark'} size={48} color="onPrimary" />
        </Animated.View>
        <View style={{ gap: spacing.xs }}>
          <Text variant="title" align="center">
            {t(failed ? 'transfer.failedTitle' : pending ? 'transfer.pendingTitle' : 'transfer.successTitle')}
          </Text>
          <Text color="textMuted" align="center">
            {failed
              ? t('transfer.failedBody', { amount })
              : t(pending ? 'transfer.pendingBody' : 'transfer.successBody', { amount, name: transfer.beneficiary.name })}
          </Text>
        </View>
        <Card style={{ alignSelf: 'stretch', gap: spacing.md }}>
          {[
            { label: t('transfer.status'), value: statusLabel },
            { label: t('transfer.iban'), value: ltr(formatIban(transfer.beneficiary.iban)) },
            { label: t('tx.reference'), value: transfer.reference },
            { label: t('tx.dateTime'), value: date },
          ].map((row) => (
            <View key={row.label} style={styles.row}>
              <Text variant="label" color="textMuted">
                {row.label}
              </Text>
              <Text variant="label" weight="semibold" align="end" style={{ flexShrink: 1 }} selectable>
                {row.value}
              </Text>
            </View>
          ))}
        </Card>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  check: { width: 96, height: 96, borderRadius: 48, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
});
