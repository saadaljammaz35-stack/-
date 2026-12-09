import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Keypad, PinDots, Text, type IconName, type KeypadKey } from '@/components/ui';
import { useI18n } from '@/i18n';
import { PIN_LENGTH } from '@/lib/pin';
import { useTheme } from '@/theme/ThemeProvider';

interface PinPadProps {
  title: string;
  subtitle?: string;
  error?: string | null;
  /** Increment to shake the dots after a wrong PIN. */
  errorKey?: number;
  busy?: boolean;
  /** Called with all six digits; the pad clears itself afterwards. */
  onComplete: (pin: string) => void;
  biometric?: { icon: IconName; onPress: () => void } | null;
}

export function PinPad({ title, subtitle, error, errorKey, busy, onComplete, biometric }: PinPadProps) {
  const { t } = useI18n();
  const { spacing } = useTheme();
  const [value, setValue] = useState('');

  const onKey = (key: KeypadKey) => {
    if (busy) return;
    if (key === 'biometric') {
      biometric?.onPress();
      return;
    }
    if (key === 'backspace') {
      setValue((v) => v.slice(0, -1));
      return;
    }
    if (key === '.') return;
    const next = value + key;
    if (next.length < PIN_LENGTH) {
      setValue(next);
      return;
    }
    setValue('');
    onComplete(next);
  };

  return (
    <View style={[styles.wrap, { gap: spacing.xl }]}>
      <View style={{ gap: spacing.xs, alignItems: 'center' }}>
        <Text variant="title" align="center">
          {title}
        </Text>
        {subtitle ? (
          <Text color="textMuted" align="center">
            {subtitle}
          </Text>
        ) : null}
      </View>
      <View style={{ height: 22, justifyContent: 'center' }}>
        {busy ? <ActivityIndicator /> : <PinDots length={PIN_LENGTH} filled={value.length} errorKey={errorKey} />}
      </View>
      <View style={{ minHeight: 40, justifyContent: 'center' }}>
        {error ? (
          <Text variant="label" color="danger" align="center" accessibilityLiveRegion="assertive">
            {error}
          </Text>
        ) : null}
      </View>
      <Keypad
        onKey={onKey}
        disabled={busy}
        extraKey={biometric ? 'biometric' : null}
        biometricIcon={biometric?.icon}
        labels={{ backspace: t('common.delete'), biometric: t('pin.biometricPrompt') }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', width: '100%' },
});
