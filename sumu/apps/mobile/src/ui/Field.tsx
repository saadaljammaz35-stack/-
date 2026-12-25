import { colors, fonts, type IconName, radius, size } from '@sumu/ui';
import { type ComponentRef, type ReactNode, type Ref, useId, useState } from 'react';
import { Platform, StyleSheet, TextInput, type TextInputProps, View } from 'react-native';
import { Icon } from './Icon.tsx';
import { browserText } from './layout.ts';
import { Txt } from './Txt.tsx';

export interface FieldProps extends Omit<TextInputProps, 'style'> {
  readonly label: string;
  /** العنوان مسموع فقط، عندما تكفي العبارة داخل الحقل للعين. */
  readonly labelHidden?: boolean;
  readonly hint?: string | undefined;
  readonly error?: string | null | undefined;
  readonly icon?: IconName;
  /** كتابة من اليسار: اسم مستخدم أو رمز أو عنوان. */
  readonly latin?: boolean;
  /** صفحة كتابة: يبدأ النص من فوق والمساحة كبيرة. */
  readonly tall?: boolean;
  readonly trailing?: ReactNode;
  readonly inputRef?: Ref<ComponentRef<typeof TextInput>> | undefined;
}

export function Field({
  label,
  labelHidden = false,
  hint,
  error,
  icon,
  latin = false,
  tall = false,
  trailing,
  inputRef,
  onFocus,
  onBlur,
  ...input
}: FieldProps) {
  const [focused, setFocused] = useState(false);
  const id = useId();
  const note = error ?? hint;
  return (
    <View style={styles.group}>
      {labelHidden ? null : (
        <Txt v="label" w="semibold" c="ink" nativeID={`${id}-label`}>
          {label}
        </Txt>
      )}
      <View
        style={[
          styles.box,
          { borderColor: error ? colors.danger : focused ? colors.greenDeep : colors.fieldBorder },
          focused && styles.focused,
        ]}
      >
        {icon === undefined ? null : <Icon name={icon} size={25} color={colors.greenDarker} />}
        <View style={[styles.inputWrap, latin && styles.latin]}>
          <TextInput
            ref={inputRef}
            accessibilityLabel={label}
            accessibilityHint={note ?? undefined}
            aria-invalid={error ? true : undefined}
            placeholderTextColor={colors.inkFaint}
            selectionColor={colors.green}
            maxFontSizeMultiplier={1.6}
            {...(Platform.OS === 'web' ? { dir: latin ? 'ltr' : 'rtl' } : null)}
            {...input}
            onFocus={(event) => {
              setFocused(true);
              onFocus?.(event);
            }}
            onBlur={(event) => {
              setFocused(false);
              onBlur?.(event);
            }}
            style={[styles.input, browserText(styles.input, 1.6), tall && styles.tall]}
          />
        </View>
        {trailing}
      </View>
      {note ? (
        <Txt
          v="label"
          c={error ? 'danger' : 'inkSoft'}
          w={error ? 'medium' : 'regular'}
          accessibilityLiveRegion={error ? 'polite' : 'none'}
        >
          {note}
        </Txt>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 7 },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: size.field,
    borderWidth: 1,
    borderRadius: radius.field,
    paddingHorizontal: 14,
    backgroundColor: colors.field,
  },
  focused: { borderWidth: 1.5, paddingHorizontal: 13.5 },
  inputWrap: { flex: 1 },
  latin: { direction: 'ltr' },
  input: {
    minHeight: size.field - 4,
    paddingVertical: 8,
    paddingHorizontal: 0,
    fontFamily: fonts.medium,
    fontSize: 16.5,
    color: colors.inkStrong,
    includeFontPadding: false,
  },
  tall: { minHeight: 280, paddingVertical: 14, lineHeight: 28, textAlignVertical: 'top' },
});
