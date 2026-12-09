import { Platform, Text as RNText, type TextProps as RNTextProps, type TextStyle } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { fonts, typography, type FontWeight, type ThemeColors, type TypographyVariant } from '@/theme/tokens';

export interface TextProps extends RNTextProps {
  variant?: TypographyVariant;
  color?: keyof ThemeColors;
  weight?: FontWeight;
  align?: 'start' | 'center' | 'end';
  /** Equal-width digits so amounts don't jiggle as they change. */
  tabular?: boolean;
}

/**
 * React Native's `textAlign: 'left'` already means "start" under an RTL layout on native,
 * but react-native-web needs the CSS logical values.
 */
function resolveAlign(align: NonNullable<TextProps['align']>): TextStyle['textAlign'] {
  if (align === 'center') return 'center';
  if (Platform.OS === 'web') return align as TextStyle['textAlign'];
  return align === 'start' ? 'left' : 'right';
}

export function Text({
  variant = 'body',
  color = 'text',
  weight,
  align = 'start',
  tabular,
  style,
  ...rest
}: TextProps) {
  const { colors } = useTheme();
  const spec = typography[variant];
  return (
    <RNText
      {...rest}
      style={[
        {
          fontFamily: fonts[weight ?? spec.weight],
          fontSize: spec.fontSize,
          lineHeight: spec.lineHeight,
          color: colors[color],
          textAlign: resolveAlign(align),
          fontVariant: tabular ? ['tabular-nums'] : undefined,
        },
        style,
      ]}
    />
  );
}
