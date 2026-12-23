import type { ReactNode } from 'react';
import {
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

/** سطح قابل للمس: دور واضح لقارئ الشاشة، وأثر هادئ عند الضغط. */
export function Press({ style, dim = 0.62, disabled, children, ...rest }: PressProps) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      {...rest}
      style={({ pressed }) => [styles.base, style, pressed && !disabled && { opacity: dim }]}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({ base: { minHeight: 44, justifyContent: 'center' } });
