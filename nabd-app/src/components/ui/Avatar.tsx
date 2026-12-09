import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

import { Text } from './Text';

const TINTS = ['#0B8A78', '#3E6FD8', '#B4572E', '#7A4FC4', '#1F8A4C', '#B23A6E', '#5E7480'];

function hash(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i++) h = (h * 31 + value.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** First letter of the first two words; Arabic names drop the "ال" article. */
export function initials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.replace(/^ال(?=\S{2,})/, ''));
  return words
    .slice(0, 2)
    .map((w) => w[0] ?? '')
    .join(' ')
    .toUpperCase();
}

export function Avatar({ name, size = 44 }: { name: string; size?: number }) {
  const { scheme } = useTheme();
  const tint = TINTS[hash(name) % TINTS.length]!;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={[
        styles.base,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: `${tint}${scheme === 'dark' ? '40' : '1F'}` },
      ]}
    >
      <Text variant="label" weight="bold" style={{ color: scheme === 'dark' ? '#FFFFFF' : tint, fontSize: size * 0.34 }}>
        {initials(name)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  base: { alignItems: 'center', justifyContent: 'center' },
});
