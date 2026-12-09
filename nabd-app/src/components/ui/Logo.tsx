import { View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

import { palette } from '@/theme/tokens';

import { Text } from './Text';

/** The heartbeat trace that gives نبض ("pulse") its mark. */
export const PULSE_PATH = 'M4 26 H18 L23 14 L30 38 L37 8 L43 30 L47 26 H60';

export function LogoMark({ size = 56 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64" accessibilityLabel="Nabd">
      <Rect x={0} y={0} width={64} height={64} rx={18} fill={palette.ink} />
      <Path
        d={PULSE_PATH}
        transform="translate(0 6)"
        stroke={palette.pulse}
        strokeWidth={4.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </Svg>
  );
}

export function PulseLine({ width = 220, height = 48, color = palette.pulse, opacity = 1 }: { width?: number; height?: number; color?: string; opacity?: number }) {
  return (
    <Svg width={width} height={height} viewBox="0 0 64 48" preserveAspectRatio="none" style={{ opacity }}>
      <Path d={PULSE_PATH} transform="translate(0 0)" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Svg>
  );
}

export function Wordmark({ color = 'text' as const, size = 34 }: { color?: 'text' | 'onHero'; size?: number }) {
  return (
    <View>
      <Text variant="display" weight="bold" color={color} style={{ fontSize: size, lineHeight: size * 1.35 }}>
        نَبض
      </Text>
    </View>
  );
}
