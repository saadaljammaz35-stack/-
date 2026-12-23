import { colors, type IconName } from '@sumu/ui';
import { StyleSheet, View } from 'react-native';
import { Icon } from './Icon.tsx';
import { Press } from './Press.tsx';

interface IconButtonProps {
  readonly icon: IconName;
  readonly label: string;
  readonly onPress: () => void;
  readonly color?: string;
  readonly size?: number;
  readonly weight?: number;
  /** نقطة ذهبية: فيه جديد. */
  readonly dot?: boolean;
  readonly disabled?: boolean;
  readonly testID?: string;
}

export function IconButton({
  icon,
  label,
  onPress,
  color = colors.greenDarker,
  size = 26,
  weight = 1.8,
  dot = false,
  disabled = false,
  testID,
}: IconButtonProps) {
  return (
    <Press
      testID={testID}
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled}
      hitSlop={4}
      style={styles.box}
    >
      <Icon name={icon} size={size} color={color} weight={weight} />
      {dot ? <View style={styles.dot} /> : null}
    </Press>
  );
}

const styles = StyleSheet.create({
  box: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  dot: {
    position: 'absolute',
    top: 9,
    // يمين الجرس كما في الصورة 03.
    start: 9,
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: colors.gold,
    borderWidth: 1.5,
    borderColor: colors.paper,
  },
});
