import { colors, motion } from '@sumu/ui';
import { useEffect, useRef } from 'react';
import { Animated, StyleSheet } from 'react-native';
import { useReducedMotion } from './Sheet.tsx';

const WIDTH = 50;
const KNOB = 24;
const INSET = 3;
const TRAVEL = WIDTH - KNOB - INSET * 2;

/** مفتاح تشغيل برسم واحد على كل الأجهزة. الدور والحالة يقرؤهما قارئ الشاشة من الصف الحاوي. */
export function Toggle({ value }: { readonly value: boolean }) {
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(value ? 1 : 0)).current;
  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: value ? 1 : 0,
      duration: reduced ? 0 : motion.quick,
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [value, reduced, progress]);
  return (
    <Animated.View
      style={[
        styles.track,
        {
          backgroundColor: progress.interpolate({
            inputRange: [0, 1],
            outputRange: ['#BAC7C2', colors.green],
          }),
        },
      ]}
    >
      <Animated.View
        style={[
          styles.knob,
          {
            transform: [
              // المطفأ يميناً والمشغّل يساراً، كما في أجهزة باللغة العربية.
              {
                translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [0, -TRAVEL] }),
              },
            ],
          },
        ]}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  track: {
    width: WIDTH,
    height: KNOB + INSET * 2,
    borderRadius: KNOB,
    padding: INSET,
    alignItems: 'flex-start',
  },
  knob: {
    width: KNOB,
    height: KNOB,
    borderRadius: KNOB / 2,
    backgroundColor: colors.surface,
    boxShadow: '0px 1px 3px rgba(12, 40, 34, 0.28)',
  },
});
