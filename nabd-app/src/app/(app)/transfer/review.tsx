import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { api, errorCodeOf, type TransferPurpose } from '@/api';
import { Button, Card, haptic, Icon, Screen, Skeleton, Text, TextField } from '@/components/ui';
import { useBeneficiaries, useCreateTransfer, usePrimaryAccount } from '@/features/queries';
import { PinConfirmSheet } from '@/features/security/PinConfirmSheet';
import { BeneficiaryHeader } from '@/features/transfer/BeneficiaryHeader';
import { useI18n } from '@/i18n';
import { ltr } from '@/lib/bidi';
import { uuid } from '@/lib/id';
import { formatIban } from '@/lib/iban';
import { formatMoney } from '@/lib/money';
import { useTheme } from '@/theme/ThemeProvider';

const PURPOSES: TransferPurpose[] = ['family', 'rent', 'bills', 'gift', 'savings', 'other'];

export default function ReviewScreen() {
  const params = useLocalSearchParams<{ beneficiaryId: string; amountMinor: string }>();
  const amountMinor = Number(params.amountMinor);
  const { t, lang } = useI18n();
  const { colors, spacing, radius } = useTheme();
  const client = useQueryClient();
  const { account } = usePrimaryAccount();
  const beneficiaries = useBeneficiaries();
  const transfer = useCreateTransfer();
  const [purpose, setPurpose] = useState<TransferPurpose | null>(null);
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per review screen: a retry after a timeout can never send the money twice.
  const [idempotencyKey] = useState(uuid);

  const beneficiary = beneficiaries.data?.find((b) => b.id === params.beneficiaryId);
  const valid = Number.isSafeInteger(amountMinor) && amountMinor > 0;
  // Fees come from the server's fee schedule, never from the app.
  const quote = useQuery({
    queryKey: ['quote', account?.id, beneficiary?.id, amountMinor],
    enabled: Boolean(account && beneficiary && valid),
    queryFn: () =>
      api.transfers.quote({ accountId: account!.id, beneficiaryId: beneficiary!.id, amountMinor }),
  });
  const feeMinor = quote.data?.feeMinor;
  const totalMinor = quote.data?.totalMinor ?? amountMinor;

  const send = () => {
    setConfirming(false);
    if (!account || !beneficiary || !purpose || !valid || !quote.data) return;
    setError(null);
    transfer.mutate(
      {
        accountId: account.id,
        beneficiaryId: beneficiary.id,
        amountMinor,
        purpose,
        note: note.trim() || undefined,
        idempotencyKey,
      },
      {
        onSuccess: (result) => {
          haptic('success');
          client.setQueryData(['transfer', result.id], result);
          router.dismissAll();
          router.replace({ pathname: '/transfer/success', params: { id: result.id } });
        },
        onError: (e) => {
          haptic('error');
          setError(t(`errors.${errorCodeOf(e)}`));
        },
      },
    );
  };

  const rows = [
    { label: t('transfer.iban'), value: beneficiary ? ltr(formatIban(beneficiary.iban)) : '' },
    { label: t('transfer.amount'), value: formatMoney(amountMinor, { lang }) },
    {
      label: t('transfer.fee'),
      value: feeMinor === undefined ? '…' : feeMinor === 0 ? t('common.free') : formatMoney(feeMinor, { lang }),
    },
    { label: t('transfer.total'), value: quote.data ? formatMoney(totalMinor, { lang }) : '…', strong: true },
  ] as { label: string; value: string; strong?: boolean }[];

  return (
    <Screen
      scroll
      edges={['bottom']}
      footer={
        <>
          {error || quote.isError ? (
            <Text variant="label" color="danger" align="center" accessibilityLiveRegion="assertive">
              {error ?? t(`errors.${errorCodeOf(quote.error)}`)}
            </Text>
          ) : null}
          <Button
            label={t('transfer.send', { amount: formatMoney(totalMinor, { lang }) })}
            disabled={!beneficiary || !account || !purpose || !valid || !quote.data}
            loading={transfer.isPending}
            onPress={() => setConfirming(true)}
            testID="transfer-send"
          />
        </>
      }
    >
      <View style={{ gap: spacing.xl }}>
        <Card style={{ gap: spacing.md }}>
          <Text variant="label" color="textMuted">
            {t('transfer.to')}
          </Text>
          {beneficiary ? <BeneficiaryHeader beneficiary={beneficiary} /> : <Skeleton height={48} />}
          <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border }} />
          {rows.map((row) => (
            <View key={row.label} style={styles.row}>
              <Text variant="label" color="textMuted">
                {row.label}
              </Text>
              <Text variant={row.strong ? 'bodyStrong' : 'label'} weight={row.strong ? 'bold' : 'semibold'} tabular align="end" style={{ flexShrink: 1 }}>
                {row.value}
              </Text>
            </View>
          ))}
          <View style={[styles.notice, { gap: spacing.sm, backgroundColor: colors.warningSoft, borderRadius: radius.md, padding: spacing.md }]}>
            <Icon name="time-outline" size={16} color="warning" />
            <Text variant="caption" color="text" style={{ flex: 1 }}>
              {t('transfer.pendingNote')}
            </Text>
          </View>
        </Card>

        <View style={{ gap: spacing.sm }}>
          <Text variant="label" color="textMuted">
            {t('transfer.purpose')}
          </Text>
          <View style={[styles.chips, { gap: spacing.sm }]} accessibilityRole="radiogroup">
            {PURPOSES.map((p) => {
              const selected = purpose === p;
              return (
                <Pressable
                  key={p}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  onPress={() => {
                    haptic('light');
                    setPurpose(p);
                  }}
                  style={[
                    styles.chip,
                    {
                      borderRadius: radius.pill,
                      borderColor: selected ? colors.primary : colors.border,
                      backgroundColor: selected ? colors.primarySoft : colors.surface,
                    },
                  ]}
                >
                  <Text variant="label" weight={selected ? 'semibold' : 'medium'} color={selected ? 'primary' : 'text'}>
                    {t(`transfer.purposes.${p}`)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <TextField
          label={`${t('transfer.note')} (${t('common.optional')})`}
          value={note}
          onChangeText={setNote}
          placeholder={t('transfer.notePlaceholder')}
          maxLength={50}
        />
      </View>

      <PinConfirmSheet
        visible={confirming}
        subtitle={
          beneficiary
            ? t('transfer.confirmSubtitle', { amount: formatMoney(totalMinor, { lang }), name: beneficiary.name })
            : undefined
        }
        onCancel={() => setConfirming(false)}
        onConfirmed={send}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  notice: { flexDirection: 'row', alignItems: 'flex-start' },
  chips: { flexDirection: 'row', flexWrap: 'wrap' },
  chip: { borderWidth: 1.5, paddingHorizontal: 14, paddingVertical: 8 },
});
