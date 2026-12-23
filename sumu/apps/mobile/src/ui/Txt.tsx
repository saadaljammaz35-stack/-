import { colors, fonts, type as sizes } from '@sumu/ui';
import type { ComponentRef, ReactNode, Ref } from 'react';
import {
  Platform,
  type StyleProp,
  StyleSheet,
  Text,
  type TextProps,
  type TextStyle,
} from 'react-native';
import { browserText } from './layout.ts';

export type Variant = keyof typeof sizes;
export type Weight = keyof typeof fonts;
export type Color = keyof typeof colors;

export interface TxtProps extends Omit<TextProps, 'style'> {
  readonly v?: Variant;
  readonly w?: Weight;
  readonly c?: Color;
  readonly center?: boolean;
  /** اتجاه النص من اليسار: رقم أو مرجع أو اسم مستخدم. */
  readonly latin?: boolean;
  readonly style?: StyleProp<TextStyle>;
  readonly children?: ReactNode;
  readonly ref?: Ref<ComponentRef<typeof Text>>;
}

/** نص بخط سُمُوّ. الخط يكبر مع إعداد الجهاز، وكل حاوية نص مبنية لتتسع له. */
export function Txt({
  v = 'body',
  w = 'regular',
  c = 'ink',
  center = false,
  latin = false,
  allowFontScaling = true,
  maxFontSizeMultiplier = 2,
  style,
  ref,
  ...rest
}: TxtProps) {
  const look: StyleProp<TextStyle> = [
    styles.base,
    sizes[v],
    { fontFamily: fonts[w], color: colors[c] },
    center && styles.center,
    latin && styles.latin,
    latin && !center && styles.latinStart,
    style,
  ];
  return (
    <Text
      ref={ref}
      allowFontScaling={allowFontScaling}
      maxFontSizeMultiplier={maxFontSizeMultiplier}
      {...(Platform.OS === 'web' ? { dir: latin ? 'ltr' : 'rtl' } : null)}
      {...rest}
      style={allowFontScaling ? [look, browserText(look, maxFontSizeMultiplier)] : look}
    />
  );
}

const styles = StyleSheet.create({
  base: { includeFontPadding: false },
  center: { textAlign: 'center' },
  latin: { writingDirection: 'ltr' },
  // يمين الشاشة مع بقية العمود: الجوال يعكس «يسار» في الوضع العربي والمتصفح لا.
  latinStart: { textAlign: Platform.OS === 'web' ? 'right' : 'left' },
});
