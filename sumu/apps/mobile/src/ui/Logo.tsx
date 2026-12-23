import { colors, LOGO_ACCENT, LOGO_BODY, LOGO_RATIO, LOGO_VIEW_BOX } from '@sumu/ui';
import { memo } from 'react';
import Svg, { Path } from 'react-native-svg';

interface LogoProps {
  readonly width: number;
  /** الأخضر والذهبي على الفاتح، والأبيض والذهبي على الأخضر (القسم 4). */
  readonly on?: 'light' | 'green';
}

export const Logo = memo(function Logo({ width, on = 'light' }: LogoProps) {
  return (
    <Svg width={width} height={width / LOGO_RATIO} viewBox={LOGO_VIEW_BOX}>
      <Path
        d={LOGO_BODY}
        fillRule="evenodd"
        fill={on === 'light' ? colors.green : colors.offWhite}
      />
      <Path d={LOGO_ACCENT} fill={on === 'light' ? colors.gold : colors.goldBright} />
    </Svg>
  );
});
