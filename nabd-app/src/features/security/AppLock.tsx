import { useEffect, useRef, useState } from 'react';
import { AppState, Platform, StyleSheet, View, type AppStateStatus } from 'react-native';

import { LogoMark } from '@/components/ui';
import { useSession } from '@/store/session';
import { useTheme } from '@/theme/ThemeProvider';

import { LockView } from './LockView';

/** Time in the background after which the PIN is asked for again. */
export const RELOCK_AFTER_MS = 60_000;

/**
 * - Re-locks the app after it has been in the background for a while.
 * - Covers the screen while the app is inactive, so balances never appear in the
 *   app switcher snapshot.
 * - Renders the lock screen on top of the app, keeping navigation state underneath.
 */
export function AppLock() {
  const { colors } = useTheme();
  const status = useSession((s) => s.status);
  const relocked = useSession((s) => s.relocked);
  const relock = useSession((s) => s.relock);
  const [appState, setAppState] = useState<AppStateStatus>((AppState.currentState as AppStateStatus | null) ?? 'active');
  const backgroundedAt = useRef<number | null>(null);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      setAppState(next);
      if (next === 'background') backgroundedAt.current = Date.now();
      if (next === 'active' && backgroundedAt.current !== null) {
        if (Date.now() - backgroundedAt.current >= RELOCK_AFTER_MS) relock();
        backgroundedAt.current = null;
      }
    });
    return () => sub.remove();
  }, [relock]);

  const showCover = Platform.OS !== 'web' && appState !== 'active' && status === 'unlocked';

  return (
    <>
      {status === 'unlocked' && relocked ? (
        <View style={StyleSheet.absoluteFill}>
          <LockView />
        </View>
      ) : null}
      {showCover ? (
        <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: colors.hero }]}>
          <LogoMark size={72} />
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
});
