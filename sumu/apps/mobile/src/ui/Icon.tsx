import { colors, type IconName, icons, type IconShape } from '@sumu/ui';
import { memo } from 'react';
import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

interface IconProps {
  readonly name: IconName;
  readonly size?: number;
  readonly color?: string;
  readonly weight?: number;
}

/** زخرفة بصرية فقط: معناها في عنوان الزر، فلا يقرؤها قارئ الشاشة. */
export const Icon = memo(function Icon({
  name,
  size = 24,
  color = colors.ink,
  weight = 1.75,
}: IconProps) {
  const shape: IconShape = icons[name];
  return (
    <View
      style={{ width: size, height: size }}
      pointerEvents="none"
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        {shape.stroke === undefined ? null : (
          <Path
            d={shape.stroke}
            stroke={color}
            strokeWidth={weight}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {shape.fill === undefined ? null : <Path d={shape.fill} fill={color} />}
      </Svg>
    </View>
  );
});
