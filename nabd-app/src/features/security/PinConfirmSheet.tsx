import { useEffect, useRef, useState } from 'react';
import { Alert, Modal, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text } from '@/components/ui';
import { useI18n } from '@/i18n';
import { authenticateWithBiometrics } from '@/lib/biometrics';
import { useSession } from '@/store/session';
import { useSettings } from '@/store/settings';
import { useTheme } from '@/theme/ThemeProvider';

import { PinPad } from './PinPad';
import { useBiometrics } from './useBiometrics';

interface PinConfirmSheetProps {
  visible: boolean;
  title?: string;
  subtitle?: string;
  onConfirmed: () => void;
  onCancel: () => void;
}

/** Step-up authentication before sensitive actions: biometrics first if enabled, PIN otherwise. */
export function PinConfirmSheet({ visible, onCancel, ...rest }: PinConfirmSheetProps) {
  const { colors } = useTheme();
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onCancel}>
      <SafeAreaView style={[styles.flex, { backgroundColor: colors.background }]}>
        {/* Mounted only while open, so every opening starts from a clean state. */}
        {visible ? <PinConfirmBody onCancel={onCancel} {...rest} /> : null}
      </SafeAreaView>
    </Modal>
  );
}

function PinConfirmBody({ title, subtitle, onConfirmed, onCancel }: Omit<PinConfirmSheetProps, 'visible'>) {
  const { t } = useI18n();
  const { spacing } = useTheme();
  const checkPin = useSession((s) => s.checkPin);
  const biometricsEnabled = useSettings((s) => s.biometricsEnabled);
  const biometrics = useBiometrics();
  const [error, setError] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const prompted = useRef(false);
  const useBio = biometricsEnabled && biometrics.available;

  const askBiometrics = async () => {
    if (await authenticateWithBiometrics(t('pin.confirmPrompt'), t('common.cancel'))) onConfirmed();
  };

  useEffect(() => {
    if (!useBio || prompted.current) return;
    prompted.current = true;
    void authenticateWithBiometrics(t('pin.confirmPrompt'), t('common.cancel')).then((ok) => {
      if (ok) onConfirmed();
    });
  }, [useBio, t, onConfirmed]);

  const onComplete = async (pin: string) => {
    setBusy(true);
    const result = await checkPin(pin);
    setBusy(false);
    if (result.ok) {
      onConfirmed();
      return;
    }
    setErrorKey((k) => k + 1);
    if ('lockedOut' in result) {
      onCancel();
      Alert.alert(t('pin.lockedOut'));
      return;
    }
    setError(t('pin.wrong', { remaining: result.remaining }));
  };

  return (
    <>
      <View style={[styles.header, { padding: spacing.lg }]}>
        <Pressable accessibilityRole="button" onPress={onCancel} hitSlop={12}>
          <Text variant="label" color="primary" weight="semibold">
            {t('common.cancel')}
          </Text>
        </Pressable>
      </View>
      <View style={[styles.flex, styles.center, { padding: spacing.xl }]}>
        <PinPad
          title={title ?? t('pin.enterTitle')}
          subtitle={subtitle}
          error={error}
          errorKey={errorKey}
          busy={busy}
          onComplete={(pin) => void onComplete(pin)}
          biometric={useBio ? { icon: biometrics.icon, onPress: () => void askBiometrics() } : null}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row' },
});
