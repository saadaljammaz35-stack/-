import type { ReactNode } from 'react';
import {
  Platform,
  Pressable,
  type PressableProps,
  type StyleProp,
  StyleSheet,
  type ViewStyle,
} from 'react-native';

export interface PressProps extends Omit<PressableProps, 'style' | 'children'> {
  readonly style?: StyleProp<ViewStyle>;
  /** تعتيم خفيف عند اللمس. */
  readonly dim?: number;
  readonly children?: ReactNode;
}

/** المتصفح يقرأ الحالة من سمات aria وحدها، و«محدد» عنده للتبويبات فقط. الجوال يقرأ accessibilityState. */
function ariaState({ accessibilityRole: role, accessibilityState: state }: PressableProps) {
  if (Platform.OS !== 'web' || state === undefined) return null;
  const { checked, selected, busy } = state;
  return {
    'aria-busy': busy,
    ...(role === 'radio' || role === 'switch' ? { 'aria-checked': checked ?? false } : {}),
    ...(role === 'tab' ? { 'aria-selected': selected ?? false } : {}),
    ...(role === undefined || role === 'button' ? { 'aria-pressed': selected } : {}),
  };
}

/** سطح قابل للمس: دور واضح لقارئ الشاشة، وأثر هادئ عند الضغط. */
export function Press({ style, dim = 0.62, disabled, children, ...rest }: PressProps) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      {...rest}
      {...ariaState(rest)}
      style={({ pressed }) => [styles.base, style, pressed && !disabled && { opacity: dim }]}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({ base: { minHeight: 44, justifyContent: 'center' } });
