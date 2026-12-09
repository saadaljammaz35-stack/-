import { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { Button, Icon, Text } from '@/components/ui';
import { useI18n } from '@/i18n';
import { authenticateWithBiometrics } from '@/lib/biometrics';
import { isWeakPin } from '@/lib/pin';
import { useSession } from '@/store/session';
import { useSettings } from '@/store/settings';
import { useTheme } from '@/theme/ThemeProvider';

import { PinPad } from './PinPad';
import { useBiometrics } from './useBiometrics';

type Step = 'current' | 'create' | 'confirm' | 'biometrics';

interface PinSetupProps {
  /** Changing an existing PIN asks for the current one first. */
  requireCurrent?: boolean;
  onDone?: () => void;
}

export function PinSetup({ requireCurrent = false, onDone }: PinSetupProps) {
  const { t } = useI18n();
  const { colors, spacing } = useTheme();
  const createPin = useSession((s) => s.createPin);
  const checkPin = useSession((s) => s.checkPin);
  const setBiometricsEnabled = useSettings((s) => s.setBiometricsEnabled);
  const biometrics = useBiometrics();
  const [step, setStep] = useState<Step>(requireCurrent ? 'current' : 'create');
  const [first, setFirst] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState(0);
  const [busy, setBusy] = useState(false);

  const fail = (message: string) => {
    setError(message);
    setErrorKey((k) => k + 1);
  };

  const finish = async (pin: string, enableBiometrics: boolean) => {
    setBusy(true);
    if (enableBiometrics) setBiometricsEnabled(true);
    await createPin(pin);
    setBusy(false);
    onDone?.();
  };

  const onComplete = async (pin: string) => {
    if (step === 'current') {
      setBusy(true);
      const result = await checkPin(pin);
      setBusy(false);
      if (result.ok) {
        setError(null);
        setStep('create');
      } else if ('lockedOut' in result) {
        Alert.alert(t('pin.lockedOut'));
      } else {
        fail(t('pin.wrong', { remaining: result.remaining }));
      }
      return;
    }
    if (step === 'create') {
      if (isWeakPin(pin)) {
        fail(t('pin.weak'));
        return;
      }
      setFirst(pin);
      setError(null);
      setStep('confirm');
      return;
    }
    if (pin !== first) {
      setFirst('');
      setStep('create');
      fail(t('pin.mismatch'));
      return;
    }
    // Only offer biometrics during first setup; changing the PIN keeps the current choice.
    if (!requireCurrent && biometrics.available) {
      setStep('biometrics');
      return;
    }
    await finish(pin, false);
  };

  if (step === 'biometrics') {
    return (
      <View style={[styles.center, { gap: spacing.xl, padding: spacing.xl }]}>
        <View style={[styles.circle, { backgroundColor: colors.primarySoft }]}>
          <Icon name={biometrics.icon} size={44} color="primary" />
        </View>
        <View style={{ gap: spacing.sm }}>
          <Text variant="title" align="center">
            {t('pin.enableBiometricsTitle')}
          </Text>
          <Text color="textMuted" align="center">
            {t('pin.enableBiometricsBody')}
          </Text>
        </View>
        <View style={{ alignSelf: 'stretch', gap: spacing.sm }}>
          <Button
            label={t('pin.enable')}
            loading={busy}
            onPress={async () => {
              const ok = await authenticateWithBiometrics(t('pin.biometricPrompt'), t('common.cancel'));
              await finish(first, ok);
            }}
          />
          <Button label={t('pin.notNow')} variant="ghost" disabled={busy} onPress={() => void finish(first, false)} />
        </View>
      </View>
    );
  }

  const titles: Record<Exclude<Step, 'biometrics'>, { title: string; subtitle?: string }> = {
    current: { title: t('pin.currentTitle') },
    create: {
      title: requireCurrent ? t('pin.newTitle') : t('pin.createTitle'),
      subtitle: t('pin.createSubtitle'),
    },
    confirm: { title: t('pin.confirmTitle'), subtitle: t('pin.confirmSubtitle') },
  };

  return (
    <PinPad
      key={step}
      title={titles[step].title}
      subtitle={titles[step].subtitle}
      error={error}
      errorKey={errorKey}
      busy={busy}
      onComplete={(pin) => void onComplete(pin)}
    />
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', flex: 1 },
  circle: { width: 96, height: 96, borderRadius: 48, alignItems: 'center', justifyContent: 'center' },
});
