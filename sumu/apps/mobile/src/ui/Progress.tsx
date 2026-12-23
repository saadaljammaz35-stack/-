import { colors } from '@sumu/ui';
import { StyleSheet, View } from 'react-native';

/** شريط تقدّم من اليمين. قيمته تُقرأ لقارئ الشاشة، والنص المجاور يشرحها. */
export function Progress({
  value,
  label,
  color = colors.green,
  track = '#DCE8E1',
  height = 8,
}: {
  /** من 0 إلى 1. */
  readonly value: number;
  readonly label: string;
  readonly color?: string;
  readonly track?: string;
  readonly height?: number;
}) {
  const share = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  const now = Math.round(share * 100);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now }}
      aria-valuenow={now}
      style={[styles.track, { height, borderRadius: height / 2, backgroundColor: track }]}
    >
      <View
        style={{
          width: `${share * 100}%`,
          minWidth: share > 0 ? height : 0,
          height,
          borderRadius: height / 2,
          backgroundColor: color,
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({ track: { width: '100%', overflow: 'hidden' } });
