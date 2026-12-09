import {
  IBMPlexSansArabic_400Regular,
  IBMPlexSansArabic_500Medium,
  IBMPlexSansArabic_600SemiBold,
  IBMPlexSansArabic_700Bold,
  useFonts,
} from '@expo-google-fonts/ibm-plex-sans-arabic';
import { QueryClientProvider } from '@tanstack/react-query';
import { Stack, ThemeProvider as NavigationThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, type PropsWithChildren } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { queryClient } from '@/api/query-client';
import { DirectionRoot } from '@/features/app/DirectionRoot';
import { useLayoutDirection } from '@/features/app/useLayoutDirection';
import { useNavigationTheme } from '@/features/app/useNavigationTheme';
import { useSettingsHydrated } from '@/features/app/useSettingsHydrated';
import { AppLock } from '@/features/security/AppLock';
import { useSession } from '@/store/session';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';

void SplashScreen.preventAutoHideAsync();

export { ErrorBoundary } from 'expo-router';

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    IBMPlexSansArabic_400Regular,
    IBMPlexSansArabic_500Medium,
    IBMPlexSansArabic_600SemiBold,
    IBMPlexSansArabic_700Bold,
  });
  const status = useSession((s) => s.status);
  const settingsReady = useSettingsHydrated();
  const ready = (fontsLoaded || Boolean(fontError)) && settingsReady && status !== 'loading';

  useEffect(() => {
    void useSession.getState().bootstrap();
  }, []);

  useLayoutDirection(settingsReady);

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) return null;

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <DirectionRoot>
            <Navigation />
          </DirectionRoot>
        </ThemeProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

function ThemedNavigation({ children }: PropsWithChildren) {
  const navigationTheme = useNavigationTheme();
  const { scheme } = useTheme();
  return (
    <NavigationThemeProvider value={navigationTheme}>
      {children}
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </NavigationThemeProvider>
  );
}

function Navigation() {
  const status = useSession((s) => s.status);
  return (
    <ThemedNavigation>
      <Stack screenOptions={{ headerShown: false, animation: 'fade' }}>
        <Stack.Protected guard={status === 'signedOut'}>
          <Stack.Screen name="(auth)" />
        </Stack.Protected>
        <Stack.Protected guard={status === 'needsProfile'}>
          <Stack.Screen name="profile" />
        </Stack.Protected>
        <Stack.Protected guard={status === 'needsPin'}>
          <Stack.Screen name="create-pin" />
        </Stack.Protected>
        <Stack.Protected guard={status === 'locked'}>
          <Stack.Screen name="lock" />
        </Stack.Protected>
        <Stack.Protected guard={status === 'unlocked'}>
          <Stack.Screen name="(app)" />
        </Stack.Protected>
      </Stack>
      <AppLock />
    </ThemedNavigation>
  );
}
