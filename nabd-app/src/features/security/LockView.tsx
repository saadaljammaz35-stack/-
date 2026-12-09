import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Avatar, Text } from '@/components/ui';
import { useI18n } from '@/i18n';
import { firstName } from '@/lib/name';
import { authenticateWithBiometrics } from '@/lib/biometrics';
import { useSession } from '@/store/session';
import { useSettings } from '@/store/settings';
import { useTheme } from '@/theme/ThemeProvider';

import { PinPad } from './PinPad';
import { useBiometrics } from './useBiometrics';

/** Used both as the cold-start lock route and as the overlay after time in the background. */
export function LockView() {
  const { t } = useI18n();
  const { colors, spacing } = useTheme();
  const user = useSession((s) => s.user);
  const checkPin = useSession((s) => s.checkPin);
  const unlock = useSession((s) => s.unlock);
  const signOut = useSession((s) => s.signOut);
  const biometricsEnabled = useSettings((s) => s.biometricsEnabled);
  const biometrics = useBiometrics();
  const [error, setError] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const prompted = useRef(false);

  const useBio = biometricsEnabled && biometrics.available;

  const tryBiometrics = useCallback(async () => {
    const ok = await authenticateWithBiometrics(t('pin.biometricPrompt'), t('common.cancel'));
    if (ok) unlock();
  }, [t, unlock]);

  useEffect(() => {
    if (useBio && !prompted.current) {
      prompted.current = true;
      void tryBiometrics();
    }
  }, [useBio, tryBiometrics]);

  const onComplete = async (pin: string) => {
    setBusy(true);
    const result = await checkPin(pin);
    setBusy(false);
    if (result.ok) {
      unlock();
      return;
    }
    setErrorKey((k) => k + 1);
    if ('lockedOut' in result) {
      Alert.alert(t('pin.lockedOut'));
      return;
    }
    setError(t('pin.wrong', { remaining: result.remaining }));
  };

  const forgot = () => {
    const go = () => void signOut();
    if (Platform.OS === 'web') {
      if (window.confirm(`${t('pin.forgotTitle')}\n${t('pin.forgotBody')}`)) go();
      return;
    }
    Alert.alert(t('pin.forgotTitle'), t('pin.forgotBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('lock.signOut'), style: 'destructive', onPress: go },
    ]);
  };

  const name = firstName(user?.fullName);

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: colors.background }]}>
      <View style={[styles.flex, styles.center, { padding: spacing.xl, gap: spacing.xl }]}>
        <View style={{ alignItems: 'center', gap: spacing.sm }}>
          <Avatar name={user?.fullName ?? ''} size={64} />
          <Text variant="heading" align="center">
            {t('lock.greeting', { name })}
          </Text>
        </View>
        <PinPad
          title={t('pin.enterTitle')}
          error={error}
          errorKey={errorKey}
          busy={busy}
          onComplete={onComplete}
          biometric={useBio ? { icon: biometrics.icon, onPress: () => void tryBiometrics() } : null}
        />
        <Pressable accessibilityRole="button" onPress={forgot} hitSlop={12}>
          <Text variant="label" color="primary" weight="semibold">
            {t('pin.forgot')}
          </Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
});
