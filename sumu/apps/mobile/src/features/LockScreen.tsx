import type { HomeDto } from '@sumu/contracts';
import { colors, space } from '@sumu/ui';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, Image, Modal, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '../strings/index.ts';
import { wallpaperArt } from '../theme/art.ts';
import { Button } from '../ui/Button.tsx';
import { rightToLeft } from '../ui/direction.ts';
import { Face } from '../ui/Face.tsx';
import { Icon } from '../ui/Icon.tsx';
import { MAX_WIDTH } from '../ui/layout.ts';
import { Logo } from '../ui/Logo.tsx';
import { Txt } from '../ui/Txt.tsx';

/** غياب أقصر من كذا ما يقفل الشاشة: رد على رسالة ورجع. */
const AWAY_MS = 60_000;

/** فتحها اللاعب في هذا التشغيل، أو كانت مقفلة من الإعدادات. تبقى حتى لو أعيد بناء شاشات اللعبة. */
let passed = false;

/**
 * شاشة قفل اللعبة: شكل اختياري مثل جوال اللاعب. ما فيها ساعة ولا رصيد ولا نص التنبيه (القسم 7)،
 * وما هي حماية حساب: الحماية بقفل الجهاز وكلمة المرور.
 */
export function LockScreen({ home }: { readonly home: HomeDto }) {
  const { lockScreen, wallpaper } = home.phone;
  const insets = useSafeAreaInsets();
  const [locked, setLocked] = useState(() => lockScreen && !passed);
  const leftAt = useRef<number | null>(null);

  useEffect(() => {
    if (!lockScreen) {
      passed = true;
      setLocked(false);
      return undefined;
    }
    const watch = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        leftAt.current = Date.now();
      } else if (state === 'active') {
        const away = leftAt.current === null ? 0 : Date.now() - leftAt.current;
        leftAt.current = null;
        if (away >= AWAY_MS) setLocked(true);
      }
    });
    return () => watch.remove();
  }, [lockScreen]);

  if (!locked) return null;
  const news = home.unreadNotifications + home.unreadMessages > 0;
  return (
    <Modal
      visible
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={() => BackHandler.exitApp()}
    >
      <StatusBar style="light" />
      <View
        testID="lock-screen"
        accessibilityViewIsModal
        aria-modal
        style={[
          styles.root,
          { paddingTop: insets.top + 56, paddingBottom: Math.max(insets.bottom, space.lg) + 20 },
        ]}
        {...rightToLeft}
      >
        <Image
          source={wallpaperArt[wallpaper ?? 'riyadh'].deep}
          resizeMode="cover"
          style={styles.back}
          accessible={false}
          aria-hidden
          fadeDuration={0}
        />
        <View style={styles.top}>
          <Logo width={150} on="green" />
          <Face player={home.character} size={86} />
          <Txt v="title" w="bold" center style={styles.light}>
            {t.lock.of(home.character.displayName)}
          </Txt>
          <View style={styles.alert} testID="lock-alerts">
            <Icon name={news ? 'bell' : 'check'} size={19} color={colors.offWhite} />
            <Txt w="semibold" style={styles.light}>
              {news ? t.lock.alerts : t.lock.quiet}
            </Txt>
          </View>
        </View>
        <View style={styles.bottom}>
          <Button
            testID="unlock"
            kind="light"
            label={t.lock.open}
            onPress={() => {
              passed = true;
              setLocked(false);
            }}
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    direction: 'rtl',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 28,
    backgroundColor: '#04332A',
  },
  back: { ...StyleSheet.absoluteFill, width: '100%', height: '100%' },
  top: { alignItems: 'center', gap: space.lg, maxWidth: MAX_WIDTH },
  light: { color: colors.offWhite },
  alert: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderRadius: 22,
    paddingHorizontal: 18,
    paddingVertical: 10,
    backgroundColor: 'rgba(2, 30, 24, 0.58)',
  },
  bottom: { width: '100%', maxWidth: 320 },
});
