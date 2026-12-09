import { forwardRef, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { fonts } from '@/theme/tokens';

import { Text } from './Text';

interface TextFieldProps extends Omit<TextInputProps, 'style'> {
  label: string;
  error?: string | null;
  helper?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
}

export const TextField = forwardRef<TextInputInstance, TextFieldProps>(function TextField(
  { label, error, helper, leading, trailing, onFocus, onBlur, ...rest },
  ref,
) {
  const { colors, radius, spacing } = useTheme();
  const [focused, setFocused] = useState(false);
  const borderColor = error ? colors.danger : focused ? colors.primary : colors.border;

  return (
    <View style={{ gap: spacing.xs }}>
      <Text variant="label" color="textMuted">
        {label}
      </Text>
      <View
        style={[
          styles.box,
          { borderColor, borderRadius: radius.lg, backgroundColor: colors.surface, paddingHorizontal: spacing.lg, gap: spacing.sm },
        ]}
      >
        {leading}
        <TextInput
          ref={ref}
          placeholderTextColor={colors.textSubtle}
          selectionColor={colors.primary}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          accessibilityLabel={label}
          {...rest}
          style={[
            styles.input,
            {
              color: colors.text,
              fontFamily: fonts.medium,
              // "left" is the start edge under an RTL layout on native; web follows dir="rtl".
              textAlign: Platform.OS === 'web' ? undefined : 'left',
            },
            // The box border already shows focus; drop the browser's own outline on web.
            Platform.OS === 'web' ? styles.noOutline : null,
          ]}
        />
        {trailing}
      </View>
      {error ? (
        <Text variant="caption" color="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : helper ? (
        <Text variant="caption" color="textSubtle">
          {helper}
        </Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, minHeight: 54 },
  input: { flex: 1, fontSize: 16, paddingVertical: 12, minWidth: 0 },
  noOutline: { outlineWidth: 0, outlineStyle: 'solid' }, // 'auto' would still draw Chrome's ring
});
