import { colors, type IconName, motion, radius, space } from '@sumu/ui';
import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useStore } from '../lib/store.ts';
import { hideToast, toast, type Toast } from '../lib/toast.ts';
import { Icon } from './Icon.tsx';
import { MAX_WIDTH } from './layout.ts';
import { Press } from './Press.tsx';
import { useReducedMotion } from './Sheet.tsx';
import { Txt } from './Txt.tsx';

const LOOK: Readonly<Record<Toast['tone'], { icon: IconName; color: string }>> = {
  info: { icon: 'info', color: colors.greenDarker },
  success: { icon: 'check', color: colors.green },
  warning: { icon: 'alert', color: colors.warning },
};

/** تنبيه واحد أعلى الشاشة. الضغط يفتح وجهته، ويختفي لحاله. */
export function ToastHost() {
  const current = useStore(toast);
  return current === null ? null : <ToastCard key={current.id} item={current} />;
}

function ToastCard({ item }: { readonly item: Toast }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(0)).current;
  const look = LOOK[item.tone];
  const { id, href, title, body } = item;

  useEffect(() => {
    const animate = (toValue: number, done?: () => void) =>
      Animated.timing(progress, {
        toValue,
        duration: reduced ? 0 : motion.normal,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: Platform.OS !== 'web',
      }).start(done);
    animate(1);
    AccessibilityInfo.announceForAccessibility([title, body].filter(Boolean).join('، '));
    const timer = setTimeout(() => animate(0, () => hideToast(id)), href ? 6_000 : 3_600);
    return () => clearTimeout(timer);
  }, [progress, reduced, id, href, title, body]);

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[
        styles.wrap,
        {
          top: insets.top + 6,
          opacity: progress,
          transform: [
            { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [-18, 0] }) },
          ],
        },
      ]}
    >
      <Press
        testID="toast"
        dim={0.9}
        accessibilityRole={href ? 'button' : 'alert'}
        accessibilityLabel={[title, body].filter(Boolean).join('، ')}
        onPress={() => {
          hideToast(id);
          if (href) router.push(href);
        }}
        style={styles.card}
      >
        <View style={styles.row}>
          <View style={styles.disc}>
            <Icon name={look.icon} size={20} color={look.color} weight={2.1} />
          </View>
          <View style={styles.text}>
            <Txt w="bold" c="inkStrong" style={styles.title}>
              {title}
            </Txt>
            {body === undefined ? null : (
              <Txt v="label" w="semibold" c="inkSoft">
                {body}
              </Txt>
            )}
          </View>
          {href ? <Icon name="forward" size={18} color={colors.inkFaint} /> : null}
        </View>
      </Press>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    start: 0,
    end: 0,
    alignItems: 'center',
    paddingHorizontal: space.md,
    zIndex: 50,
  },
  card: {
    width: '100%',
    maxWidth: MAX_WIDTH - 40,
    borderRadius: radius.tile,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 14,
    paddingVertical: 11,
    boxShadow: '0px 6px 22px rgba(12, 40, 34, 0.14)',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  disc: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.mint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1 },
  title: { fontSize: 15.5 },
});
