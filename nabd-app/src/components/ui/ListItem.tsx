import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import type { ThemeColors } from '@/theme/tokens';

import { Icon, type IconName } from './Icon';
import { Text } from './Text';

interface ListItemProps {
  title: string;
  subtitle?: string;
  leading?: ReactNode;
  icon?: IconName;
  iconColor?: keyof ThemeColors;
  trailing?: ReactNode;
  chevron?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  destructive?: boolean;
  divider?: boolean;
  accessibilityLabel?: string;
}

export function ListItem({
  title,
  subtitle,
  leading,
  icon,
  iconColor = 'primary',
  trailing,
  chevron,
  onPress,
  onLongPress,
  destructive,
  divider,
  accessibilityLabel,
}: ListItemProps) {
  const { colors, spacing, radius } = useTheme();
  const content = (
    <View style={[styles.row, { paddingVertical: spacing.md, gap: spacing.md }]}>
      {leading ??
        (icon ? (
          <View style={[styles.iconWrap, { backgroundColor: destructive ? colors.dangerSoft : colors.primarySoft, borderRadius: radius.md }]}>
            <Icon name={icon} size={20} color={destructive ? 'danger' : iconColor} />
          </View>
        ) : null)}
      <View style={styles.body}>
        <Text variant="bodyStrong" color={destructive ? 'danger' : 'text'} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="caption" color="textMuted" numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {trailing}
      {chevron ? <Icon name="chevron-forward" size={18} color="textSubtle" directional /> : null}
    </View>
  );

  return (
    <View style={divider ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border } : undefined}>
      {onPress || onLongPress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel ?? title}
          onPress={onPress}
          onLongPress={onLongPress}
          style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
        >
          {content}
        </Pressable>
      ) : (
        content
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  body: { flex: 1, minWidth: 0 },
  iconWrap: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
});
