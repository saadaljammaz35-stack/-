import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Button, ErrorState, Keypad, Screen, Skeleton, Text } from '@/components/ui';
import { usePrimaryAccount, useBeneficiaries } from '@/features/queries';
import { BeneficiaryHeader } from '@/features/transfer/BeneficiaryHeader';
import { useI18n } from '@/i18n';
import { applyAmountKey, currencySymbol, formatMoney, formatTypedAmount, parseAmount } from '@/lib/money';
import { useTheme } from '@/theme/ThemeProvider';

export default function AmountScreen() {
  const { beneficiaryId } = useLocalSearchParams<{ beneficiaryId: string }>();
  const { t, lang } = useI18n();
  const { spacing } = useTheme();
  const beneficiaries = useBeneficiaries();
  const { account, isError, error, refetch } = usePrimaryAccount();
  const [text, setText] = useState('');

  const beneficiary = beneficiaries.data?.find((b) => b.id === beneficiaryId);
  const amount = parseAmount(text) ?? 0;
  const overBalance = account ? amount > account.availableMinor : false;
  const overLimit = account ? amount > account.dailyTransferRemainingMinor : false;
  const tooMuch = overBalance || overLimit;

  if (isError) {
    return (
      <Screen edges={['bottom']}>
        <ErrorState error={error} onRetry={() => void refetch()} />
      </Screen>
    );
  }

  return (
    <Screen
      edges={['bottom']}
      footer={
        <Button
          label={t('common.continue')}
          disabled={!account || !beneficiary || amount <= 0 || tooMuch}
          onPress={() =>
            router.push({ pathname: '/transfer/review', params: { beneficiaryId, amountMinor: String(amount) } })
          }
          testID="amount-continue"
        />
      }
    >
      <View style={{ flex: 1, justifyContent: 'space-between', gap: spacing.lg }}>
        {beneficiary ? <BeneficiaryHeader beneficiary={beneficiary} /> : <Skeleton height={48} />}

        <View style={{ alignItems: 'center', gap: spacing.sm }}>
          <Text variant="label" color="textMuted">
            {t('transfer.amountTitle')}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm }} accessibilityLiveRegion="polite">
            <Text
              variant="display"
              tabular
              align="center"
              color={text ? (tooMuch ? 'danger' : 'text') : 'textSubtle'}
              style={{ fontSize: 48, lineHeight: 64 }}
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              {formatTypedAmount(text)}
            </Text>
            <Text variant="heading" color="textMuted">
              {currencySymbol(lang)}
            </Text>
          </View>
          <Text variant="label" color={tooMuch ? 'danger' : 'textMuted'} tabular>
            {overBalance
              ? t('transfer.exceedsBalance')
              : overLimit && account
                ? t('transfer.exceedsLimit', { amount: formatMoney(account.dailyTransferRemainingMinor, { lang }) })
                : account
                ? t('transfer.available', { amount: formatMoney(account.availableMinor, { lang }) })
                : ' '}
          </Text>
        </View>

        <Keypad
          extraKey="."
          onKey={(key) => setText((current) => applyAmountKey(current, key))}
          labels={{ backspace: t('common.delete') }}
        />
      </View>
    </Screen>
  );
}
