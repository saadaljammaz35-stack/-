import { colors, motion, radius, space } from '@sumu/ui';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '../strings/index.ts';
import { rightToLeft } from './direction.ts';
import { IconButton } from './IconButton.tsx';
import { useKeyboardTop } from './keyboard.ts';
import { MAX_WIDTH } from './layout.ts';
import { Txt } from './Txt.tsx';

/** يحترم «تقليل الحركة» في إعدادات الجهاز (القسم 36). */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (mounted) setReduced(value);
    });
    const change = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      mounted = false;
      change.remove();
    };
  }, []);
  return reduced;
}

interface SheetProps {
  readonly open: boolean;
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
  readonly testID?: string;
}

/** نافذة سفلية واحدة. لا تُفتح فوق نافذة ثانية، وتُغلق من الخلفية أو الزر أو رجوع النظام. */
export function Sheet({ open, title, onClose, children, testID }: SheetProps) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const keyboardTop = useKeyboardTop();
  const reduced = useReducedMotion();
  const [mounted, setMounted] = useState(open);
  const progress = useRef(new Animated.Value(open ? 1 : 0)).current;

  useEffect(() => {
    if (open) setMounted(true);
    const animation = Animated.timing(progress, {
      toValue: open ? 1 : 0,
      duration: reduced ? 0 : open ? motion.calm : motion.quick,
      easing: open ? Easing.out(Easing.cubic) : Easing.in(Easing.quad),
      useNativeDriver: Platform.OS !== 'web',
    });
    animation.start(({ finished }) => {
      if (finished && !open) setMounted(false);
    });
    return () => animation.stop();
  }, [open, reduced, progress]);

  if (!mounted) return null;
  return (
    <Modal
      transparent
      visible
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.root} testID={testID} {...rightToLeft}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.scrim, { opacity: progress }]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            accessibilityLabel={t.common.close}
            accessibilityRole="button"
            onPress={onClose}
          />
        </Animated.View>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'web' ? undefined : 'padding'}
          pointerEvents="box-none"
        >
          <Animated.View
            accessibilityViewIsModal
            aria-modal
            style={[
              styles.sheet,
              {
                // فوق لوحة المفاتيح وتحت شريط الحالة، والباقي ينزل بالتمرير.
                maxHeight: Math.min(height * 0.88, (keyboardTop ?? height) - insets.top - space.sm),
                paddingBottom: keyboardTop === null ? Math.max(insets.bottom, space.lg) : space.sm,
                transform: [
                  {
                    translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [420, 0] }),
                  },
                ],
              },
            ]}
          >
            <View style={styles.head}>
              <Txt
                v="heading"
                w="bold"
                c="inkStrong"
                accessibilityRole="header"
                style={styles.title}
              >
                {title}
              </Txt>
              <IconButton icon="close" label={t.common.close} onPress={onClose} size={22} />
            </View>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.body}
              showsVerticalScrollIndicator={false}
            >
              {children}
            </ScrollView>
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end', direction: 'rtl' },
  scrim: { backgroundColor: colors.scrim },
  sheet: {
    width: '100%',
    maxWidth: MAX_WIDTH,
    alignSelf: 'center',
    backgroundColor: colors.paper,
    borderTopStartRadius: radius.sheet,
    borderTopEndRadius: radius.sheet,
    paddingTop: space.md,
  },
  head: { flexDirection: 'row', alignItems: 'center', paddingStart: 20, paddingEnd: 10 },
  title: { flex: 1 },
  body: { paddingHorizontal: 20, paddingTop: space.sm, paddingBottom: space.sm, gap: space.lg },
});
