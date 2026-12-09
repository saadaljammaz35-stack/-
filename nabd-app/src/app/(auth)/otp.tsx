import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';

import { api, ApiError, errorCodeOf } from '@/api';
import { haptic, OtpInput, Screen, Text } from '@/components/ui';
import { useI18n } from '@/i18n';
import { ltr } from '@/lib/bidi';
import { formatSaudiMobile } from '@/lib/phone';
import { useSession } from '@/store/session';
import { useTheme } from '@/theme/ThemeProvider';

const CODE_LENGTH = 6;

export default function OtpScreen() {
  const params = useLocalSearchParams<{ challengeId: string; phone: string; resendAfter?: string; demoCode?: string }>();
  const { t } = useI18n();
  const { spacing, colors, radius } = useTheme();
  const completeSignIn = useSession((s) => s.completeSignIn);
  const [challengeId, setChallengeId] = useState(params.challengeId);
  const [demoCode, setDemoCode] = useState(params.demoCode);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(Number(params.resendAfter ?? 30));
  const submitted = useRef('');

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [secondsLeft]);

  useEffect(() => {
    if (code.length !== CODE_LENGTH || submitted.current === code || !challengeId) return;
    submitted.current = code;
    (async () => {
      setVerifying(true);
      setError(null);
      try {
        const { tokens, user } = await api.auth.verifyOtp(challengeId, code);
        haptic('success');
        await completeSignIn(tokens, user); // the root navigator moves on to PIN creation
      } catch (e) {
        haptic('error');
        const codeName = errorCodeOf(e);
        const remaining = e instanceof ApiError ? e.details?.remaining : undefined;
        setError(
          codeName === 'INVALID_OTP' && typeof remaining === 'number'
            ? t('otp.wrong', { remaining })
            : t(`errors.${codeName}`),
        );
        setCode('');
        submitted.current = '';
      } finally {
        setVerifying(false);
      }
    })();
  }, [code, challengeId, completeSignIn, t]);

  const resend = async () => {
    setError(null);
    try {
      const challenge = await api.auth.requestOtp(params.phone);
      setChallengeId(challenge.challengeId);
      setDemoCode(challenge.demoCode);
      setSecondsLeft(challenge.resendAfter);
      setNotice(t('otp.resent'));
      setCode('');
      submitted.current = '';
    } catch (e) {
      setError(t(`errors.${errorCodeOf(e)}`));
    }
  };

  return (
    <Screen scroll edges={['bottom']}>
      <View style={{ gap: spacing.xxl }}>
        <View style={{ gap: spacing.xs }}>
          <Text variant="title">{t('otp.title')}</Text>
          <Text color="textMuted">{t('otp.subtitle')}</Text>
          <Text variant="bodyStrong" tabular>
            {ltr(formatSaudiMobile(params.phone ?? ''))}
          </Text>
        </View>

        {demoCode ? (
          <View style={{ backgroundColor: colors.warningSoft, borderRadius: radius.md, padding: spacing.md }}>
            <Text variant="label" color="warning" align="center">
              {t('otp.demoHint', { code: ltr(demoCode) })}
            </Text>
          </View>
        ) : null}

        <OtpInput
          value={code}
          onChange={(next) => {
            setCode(next);
            setNotice(null);
            if (next.length > 0) setError(null);
          }}
          error={Boolean(error)}
          disabled={verifying}
          accessibilityLabel={t('otp.title')}
        />

        <View style={{ minHeight: 24, alignItems: 'center' }}>
          {verifying ? (
            <ActivityIndicator color={colors.primary} />
          ) : error ? (
            <Text variant="label" color="danger" align="center" accessibilityLiveRegion="assertive">
              {error}
            </Text>
          ) : notice ? (
            <Text variant="label" color="success" align="center">
              {notice}
            </Text>
          ) : null}
        </View>

        <View style={{ alignItems: 'center', gap: spacing.lg }}>
          {secondsLeft > 0 ? (
            <Text variant="label" color="textMuted" tabular>
              {t('otp.resendIn', { seconds: secondsLeft })}
            </Text>
          ) : (
            <Pressable accessibilityRole="button" onPress={resend} hitSlop={12}>
              <Text variant="label" color="primary" weight="semibold">
                {t('otp.resend')}
              </Text>
            </Pressable>
          )}
          <Pressable accessibilityRole="button" onPress={() => router.back()} hitSlop={12}>
            <Text variant="label" color="textMuted">
              {t('otp.changeNumber')}
            </Text>
          </Pressable>
        </View>
      </View>
    </Screen>
  );
}
