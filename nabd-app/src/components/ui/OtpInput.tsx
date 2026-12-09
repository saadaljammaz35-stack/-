import { useRef } from 'react';
import { Pressable, StyleSheet, TextInput, View, type TextInputInstance } from 'react-native';

import { useI18n } from '@/i18n';
import { onlyDigits } from '@/lib/digits';
import { useTheme } from '@/theme/ThemeProvider';

import { Text } from './Text';

interface OtpInputProps {
  value: string;
  onChange: (value: string) => void;
  length?: number;
  error?: boolean;
  disabled?: boolean;
  accessibilityLabel: string;
}

/** One hidden input drives the boxes, so SMS autofill and paste fill every box at once. */
export function OtpInput({ value, onChange, length = 6, error, disabled, accessibilityLabel }: OtpInputProps) {
  const { colors, radius } = useTheme();
  const { isRTL } = useI18n();
  const input = useRef<TextInputInstance>(null);

  return (
    <Pressable onPress={() => input.current?.focus()} accessible={false}>
      <View style={[styles.row, { flexDirection: isRTL ? 'row-reverse' : 'row' }]}>
        {Array.from({ length }, (_, i) => {
          const active = i === value.length && !disabled;
          return (
            <View
              key={i}
              style={[
                styles.box,
                {
                  borderRadius: radius.md,
                  backgroundColor: colors.surface,
                  borderColor: error ? colors.danger : active ? colors.primary : colors.border,
                },
              ]}
            >
              <Text variant="title" align="center" tabular>
                {value[i] ?? ''}
              </Text>
            </View>
          );
        })}
      </View>
      <TextInput
        ref={input}
        value={value}
        onChangeText={(text) => onChange(onlyDigits(text).slice(0, length))}
        maxLength={length}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        autoFocus
        editable={!disabled}
        accessibilityLabel={accessibilityLabel}
        caretHidden
        style={styles.hidden}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { justifyContent: 'center', gap: 8 },
  box: { width: 48, height: 58, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  hidden: { position: 'absolute', opacity: 0, width: 1, height: 1 },
});
