import { colors, type IconName, size } from '@sumu/ui';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { t } from '../strings/index.ts';
import { Icon } from './Icon.tsx';
import { Press } from './Press.tsx';
import { Txt } from './Txt.tsx';

type Kind = 'primary' | 'secondary' | 'danger' | 'quiet' | 'light';

export interface ButtonProps {
  readonly label: string;
  readonly onPress: () => void;
  readonly kind?: Kind;
  readonly icon?: IconName;
  readonly disabled?: boolean;
  readonly busy?: boolean;
  /** سبب التعطيل، يسمعه مستخدم قارئ الشاشة مع الزر. */
  readonly hint?: string | undefined;
  readonly testID?: string;
}

const LOOK: Readonly<Record<Kind, { back: string; text: string; border?: string }>> = {
  primary: { back: colors.greenDeep, text: colors.surface },
  secondary: { back: colors.surface, text: colors.greenDeep, border: colors.greenDeep },
  danger: { back: colors.danger, text: colors.surface },
  quiet: { back: 'transparent', text: colors.greenLink },
  /** فوق البطاقة الخضراء. */
  light: { back: colors.offWhite, text: colors.greenDeep },
};

export function Button({
  label,
  onPress,
  kind = 'primary',
  icon,
  disabled = false,
  busy = false,
  hint,
  testID,
}: ButtonProps) {
  const look = LOOK[kind];
  const off = disabled && !busy;
  const filled = kind === 'primary' || kind === 'danger';
  const text = off && filled ? colors.inkSoft : look.text;
  return (
    <Press
      testID={testID}
      onPress={onPress}
      disabled={disabled || busy}
      dim={0.85}
      accessibilityLabel={busy ? `${label}، ${t.common.loading}` : label}
      accessibilityHint={hint}
      accessibilityState={{ disabled: disabled || busy, busy }}
      style={[
        styles.button,
        { backgroundColor: off && filled ? DISABLED : look.back },
        look.border === undefined ? null : { borderWidth: 1.5, borderColor: look.border },
        off && !filled && styles.faded,
      ]}
    >
      <View style={styles.row}>
        {busy ? (
          <ActivityIndicator color={look.text} />
        ) : icon === undefined ? null : (
          <Icon name={icon} size={22} color={text} />
        )}
        <Txt w="bold" center style={[styles.label, { color: text }]}>
          {label}
        </Txt>
      </View>
    </Press>
  );
}

const DISABLED = '#D5E0DB';

const styles = StyleSheet.create({
  button: {
    minHeight: size.button,
    borderRadius: 17,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  label: { fontSize: 18.5, lineHeight: 28, flexShrink: 1 },
  faded: { opacity: 0.45 },
});
