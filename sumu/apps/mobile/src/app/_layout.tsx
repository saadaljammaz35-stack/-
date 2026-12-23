import { colors } from '@sumu/ui';
import { QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import * as Linking from 'expo-linking';
import { type Href, LocaleProvider, SplashScreen, Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { rememberLink, takeLink } from '../lib/deep-link.ts';
import { queryClient } from '../lib/query.ts';
import { watchConnection } from '../lib/realtime.ts';
import { restoreSession, session, type Stage, stageOf } from '../lib/session.ts';
import { useStore } from '../lib/store.ts';
import { ToastHost } from '../ui/ToastHost.tsx';
import { rightToLeft } from '../ui/direction.ts';

export { Crash as ErrorBoundary } from '../features/Crash.tsx';

void SplashScreen.preventAutoHideAsync();

/** مدخل كل مرحلة. من يفتح شاشة ليست لمرحلته يُنقل لمدخلها في نفس اللحظة. */
const ENTRY: Readonly<Record<Exclude<Stage, 'loading'>, string>> = {
  out: '(auth)',
  code: 'recovery-code',
  connecting: 'connecting',
  character: 'create-character',
  play: '(game)',
};

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    'SumuSans-Regular': require('../../assets/fonts/SumuSans-Regular.ttf'),
    'SumuSans-Medium': require('../../assets/fonts/SumuSans-Medium.ttf'),
    'SumuSans-SemiBold': require('../../assets/fonts/SumuSans-SemiBold.ttf'),
    'SumuSans-Bold': require('../../assets/fonts/SumuSans-Bold.ttf'),
  });
  const stage = useStore(session, stageOf);
  const ready = (fontsLoaded || fontError !== null) && stage !== 'loading';

  useEffect(() => {
    void restoreSession();
    void Linking.getInitialURL().then(rememberLink);
    const links = Linking.addEventListener('url', ({ url }) => rememberLink(url));
    const stop = watchConnection();
    return () => {
      links.remove();
      stop();
    };
  }, []);

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) return null;
  return (
    <GestureHandlerRootView style={styles.root} {...rightToLeft}>
      <SafeAreaProvider>
        <LocaleProvider direction="rtl">
          <QueryClientProvider client={queryClient}>
            <StatusBar style="dark" />
            <Navigator stage={stage} />
            <ToastHost />
          </QueryClientProvider>
        </LocaleProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function Navigator({ stage }: { readonly stage: Exclude<Stage, 'loading'> }) {
  const router = useRouter();
  const entry = ENTRY[stage];

  // من بدأ وهو داخل حسابه فتح له الموجّه رابطه من نفسه. المحفوظ لمن احتاج يدخل أول.
  const inside = useRef(stage === 'play');
  useEffect(() => {
    if (stage !== 'play') {
      inside.current = false;
      return;
    }
    const path = takeLink();
    if (path !== null && !inside.current) router.push(path as Href);
    inside.current = true;
  }, [stage, router]);

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: styles.content,
        animation: 'fade',
        animationDuration: 200,
        gestureEnabled: false,
      }}
    >
      <Stack.Protected guard={stage === 'play'} redirectTo={entry}>
        <Stack.Screen name="(game)" />
      </Stack.Protected>
      <Stack.Protected guard={stage === 'out'} redirectTo={entry}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
      <Stack.Protected guard={stage === 'code'} redirectTo={entry}>
        <Stack.Screen name="recovery-code" />
      </Stack.Protected>
      <Stack.Protected guard={stage === 'connecting'} redirectTo={entry}>
        <Stack.Screen name="connecting" />
      </Stack.Protected>
      <Stack.Protected guard={stage === 'character'} redirectTo={entry}>
        <Stack.Screen name="create-character" />
      </Stack.Protected>
    </Stack>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, direction: 'rtl', backgroundColor: colors.paper },
  content: { backgroundColor: colors.paper },
});
