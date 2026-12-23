import type { CurrencyCode } from '@sumu/economy';
import { colors, fonts } from '@sumu/ui';
import { type ComponentRef, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { symbol } from '../lib/format.ts';
import { t } from '../strings/index.ts';
import { useLayout } from '../ui/layout.ts';
import { fitNumber, numberWidth } from '../ui/numbers.ts';
import { Txt } from '../ui/Txt.tsx';

interface AmountFieldProps {
  readonly value: string;
  readonly currency: CurrencyCode;
  readonly invalid: boolean;
  readonly hint: string | null;
  readonly onChange: (text: string) => void;
  readonly onBlur: () => void;
  readonly label?: string;
  readonly testID?: string;
}

/**
 * حقل المبلغ (الصورة 05): الرقم في الوسط والعملة يساره مباشرة، والضغط في أي مكان يفتح الكتابة.
 * عرض الحقل يُحسب من عروض محارف الخط حتى تبقى العملة ملاصقة للرقم مهما طال.
 */
export function AmountField({
  value,
  currency,
  invalid,
  hint,
  onChange,
  onBlur,
  label = t.transfer.amount,
  testID = 'amount',
}: AmountFieldProps) {
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);
  const { width, margin } = useLayout();
  const text = value === '' ? t.transfer.amountPlaceholder : value;
  const room = width - margin * 2 - 96;
  const fontSize = fitNumber(text, room, 32, 17);
  const inputWidth = Math.min(room, numberWidth(text, fontSize)) + 10;
  return (
    <Pressable
      accessible={false}
      onPress={() => input.current?.focus()}
      style={[
        styles.box,
        { borderColor: invalid ? colors.danger : focused ? colors.greenDeep : colors.fieldBorder },
        focused && styles.focused,
      ]}
    >
      <View style={styles.row}>
        <View style={{ direction: 'ltr', width: inputWidth }}>
          <TextInput
            ref={input}
            testID={testID}
            value={value}
            onChangeText={onChange}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              setFocused(false);
              onBlur();
            }}
            placeholder={t.transfer.amountPlaceholder}
            placeholderTextColor={colors.inkFaint}
            keyboardType="decimal-pad"
            inputMode="decimal"
            returnKeyType="done"
            maxLength={24}
            allowFontScaling={false}
            selectionColor={colors.green}
            accessibilityLabel={`${label}، ${symbol(currency)}`}
            accessibilityHint={hint ?? undefined}
            aria-invalid={invalid ? true : undefined}
            {...(Platform.OS === 'web' ? { dir: 'ltr' } : null)}
            style={[styles.input, { fontSize, width: inputWidth }]}
          />
        </View>
        <Txt w="bold" c="inkStrong" allowFontScaling={false} style={styles.currency} aria-hidden>
          {symbol(currency)}
        </Txt>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: {
    minHeight: 60,
    borderWidth: 1,
    borderRadius: 12,
    backgroundColor: colors.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  focused: { borderWidth: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  input: {
    height: 54,
    padding: 0,
    textAlign: 'center',
    fontFamily: fonts.bold,
    color: colors.inkStrong,
    includeFontPadding: false,
  },
  currency: { fontSize: 19, lineHeight: 30 },
});
