import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { api, errorCodeOf } from '@/api';
import { Button, Screen, Text, TextField } from '@/components/ui';
import { useI18n } from '@/i18n';
import { ltr } from '@/lib/bidi';
import { onlyDigits } from '@/lib/digits';
import { normalizeSaudiMobile } from '@/lib/phone';
import { useTheme } from '@/theme/ThemeProvider';

export default function PhoneScreen() {
  const { t } = useI18n();
  const { spacing } = useTheme();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const phone = normalizeSaudiMobile(value);

  const submit = async () => {
    if (!phone) {
      setError(t('phone.invalid'));
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const challenge = await api.auth.requestOtp(phone);
      router.push({
        pathname: '/otp',
        params: {
          challengeId: challenge.challengeId,
          phone: challenge.phone,
          resendAfter: String(challenge.resendAfter),
          ...(challenge.demoCode ? { demoCode: challenge.demoCode } : {}),
        },
      });
    } catch (e) {
      setError(t(`errors.${errorCodeOf(e)}`));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen
      scroll
      edges={['bottom']}
      footer={
        <>
          <Text variant="caption" color="textSubtle" align="center">
            {t('phone.terms')}
          </Text>
          <Button label={t('common.continue')} onPress={submit} loading={loading} disabled={value.length === 0} testID="phone-continue" />
        </>
      }
    >
      <View style={{ gap: spacing.xxl }}>
        <View style={{ gap: spacing.xs }}>
          <Text variant="title">{t('phone.title')}</Text>
          <Text color="textMuted">{t('phone.subtitle')}</Text>
        </View>
        <TextField
          label={t('phone.label')}
          value={value}
          onChangeText={(text) => {
            setValue(onlyDigits(text).slice(0, 10));
            setError(null);
          }}
          placeholder={t('phone.placeholder')}
          keyboardType="phone-pad"
          textContentType="telephoneNumber"
          autoComplete="tel"
          autoFocus
          maxLength={10}
          returnKeyType="done"
          onSubmitEditing={submit}
          error={error}
          leading={
            <Text variant="bodyStrong" color="textMuted">
              {ltr('+966')}
            </Text>
          }
          testID="phone-input"
        />
      </View>
    </Screen>
  );
}
