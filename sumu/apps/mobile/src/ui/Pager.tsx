import { colors } from '@sumu/ui';
import { type ReactNode, useMemo, useRef } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import { Press } from './Press.tsx';

const SWIPE = 42;

/**
 * تصفح أفقي شيئاً شيئاً بالسحب أو بالنقاط. الترتيب عربي: التالي يجي من اليسار،
 * فسحب الإصبع لليمين يجيبه، وما نعتمد على موضع التمرير لأنه يختلف بين الأنظمة.
 */
export function Pager({
  count,
  index,
  onIndex,
  label,
  children,
}: {
  readonly count: number;
  readonly index: number;
  readonly onIndex: (index: number) => void;
  readonly label: (at: number) => string;
  readonly children: ReactNode;
}) {
  const state = useRef({ count, index, onIndex });
  state.current = { count, index, onIndex };
  const pan = useMemo(() => {
    const go = (step: number) => {
      const { count: all, index: at, onIndex: move } = state.current;
      const next = Math.max(0, Math.min(all - 1, at + step));
      if (next !== at) move(next);
    };
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, { dx, dy }) =>
        Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.6,
      onPanResponderRelease: (_, { dx }) => {
        if (Math.abs(dx) >= SWIPE) go(dx > 0 ? 1 : -1);
      },
    });
  }, []);
  return (
    <View
      {...pan.panHandlers}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={({ nativeEvent }) => {
        const next = index + (nativeEvent.actionName === 'increment' ? 1 : -1);
        if (next >= 0 && next < count) onIndex(next);
      }}
      style={styles.root}
    >
      {children}
      {count < 2 ? null : (
        <View style={styles.dots}>
          {Array.from({ length: count }, (_, at) => (
            <Press
              key={at}
              testID={`page-${at}`}
              accessibilityRole="tab"
              accessibilityState={{ selected: at === index }}
              accessibilityLabel={label(at)}
              onPress={() => onIndex(at)}
              style={styles.touch}
            >
              <View style={[styles.dot, at === index && styles.active]} />
            </Press>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { alignItems: 'center' },
  dots: { flexDirection: 'row', justifyContent: 'center' },
  touch: { width: 30, height: 44, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#C9D6CF' },
  active: { width: 20, backgroundColor: colors.greenDeep },
});
