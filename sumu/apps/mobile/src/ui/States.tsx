import { colors, type IconName, motion, radius, space } from '@sumu/ui';
import { type ReactNode, useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  type DimensionValue,
  Easing,
  Platform,
  StyleSheet,
  View,
} from 'react-native';
import { isOffline, messageOf } from '../lib/api.ts';
import { t } from '../strings/index.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';
import { useReducedMotion } from './Sheet.tsx';
import { Txt } from './Txt.tsx';

interface EmptyProps {
  readonly icon: IconName;
  readonly title: string;
  readonly body?: string;
  readonly action?: { readonly label: string; readonly onPress: () => void };
  readonly children?: ReactNode;
  readonly testID?: string;
}

/** الحالة الفارغة تشرح أول خطوة مفيدة، بلا بيانات مختلقة (القسم 36). */
export function Empty({ icon, title, body, action, children, testID }: EmptyProps) {
  return (
    <View style={styles.empty} testID={testID}>
      <View style={styles.disc}>
        <Icon name={icon} size={30} color={colors.greenDarker} />
      </View>
      <Txt v="heading" w="bold" c="inkStrong" center accessibilityRole="header">
        {title}
      </Txt>
      {body === undefined ? null : (
        <Txt c="inkSoft" center style={styles.narrow}>
          {body}
        </Txt>
      )}
      {children}
      {action === undefined ? null : (
        <View style={styles.action}>
          <Button kind="secondary" label={action.label} onPress={action.onPress} />
        </View>
      )}
    </View>
  );
}

export function LoadError({
  error,
  onRetry,
}: {
  readonly error: unknown;
  readonly onRetry: () => void;
}) {
  return (
    <Empty
      testID="load-error"
      icon={isOffline(error) ? 'offline' : 'alert'}
      title={t.common.loadFailed}
      body={messageOf(error)}
      action={{ label: t.common.retry, onPress: onRetry }}
    />
  );
}

export function Loading({ label = t.common.loading }: { readonly label?: string }) {
  return (
    <View
      style={styles.loading}
      accessible
      accessibilityLabel={label}
      accessibilityState={{ busy: true }}
    >
      <ActivityIndicator size="large" color={colors.green} />
    </View>
  );
}

/** مكان محجوز بمقاس المحتوى القادم، فلا تقفز الشاشة عند وصوله. */
export function Skeleton({
  width = '100%',
  height,
  round = radius.sm,
}: {
  readonly width?: DimensionValue;
  readonly height: number;
  readonly round?: number;
}) {
  const reduced = useReducedMotion();
  const pulse = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced) return undefined;
    const step = (toValue: number) =>
      Animated.timing(pulse, {
        toValue,
        duration: motion.calm * 3,
        easing: Easing.inOut(Easing.quad),
        useNativeDriver: Platform.OS !== 'web',
      });
    const loop = Animated.loop(Animated.sequence([step(0.5), step(1)]));
    loop.start();
    return () => loop.stop();
  }, [pulse, reduced]);
  return (
    <Animated.View
      aria-hidden
      importantForAccessibility="no-hide-descendants"
      style={{ width, height, borderRadius: round, backgroundColor: '#E9EFEB', opacity: pulse }}
    />
  );
}

const styles = StyleSheet.create({
  empty: { alignItems: 'center', gap: space.sm, paddingVertical: 44 },
  disc: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: colors.mint,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.xs,
  },
  narrow: { maxWidth: 330 },
  action: { marginTop: space.md, minWidth: 210 },
  loading: { flex: 1, minHeight: 220, alignItems: 'center', justifyContent: 'center' },
});
