import { colors } from '@sumu/ui';
import { type Href, Stack, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { LockScreen } from '../../features/LockScreen.tsx';
import { PreviewSheet } from '../../features/PreviewSheet.tsx';
import { useHome } from '../../lib/queries.ts';
import { startRealtime } from '../../lib/realtime.ts';
import { session } from '../../lib/session.ts';
import { useStore } from '../../lib/store.ts';
import { resumeTransfer } from '../../lib/transfer.ts';
import { LoadError, Loading } from '../../ui/States.tsx';
import { Screen } from '../../ui/Screen.tsx';

export const unstable_settings = { initialRouteName: 'index' };

export default function GameLayout() {
  const router = useRouter();
  const home = useHome();
  const me = useStore(session, (state) => (state.status === 'in' ? state.me : null));
  const characterId = me?.character?.id;
  const userId = me?.user.id;

  useEffect(() => {
    if (characterId === undefined) return undefined;
    return startRealtime(characterId);
  }, [characterId]);

  // حوالة أُغلق التطبيق قبل ظهور نتيجتها: نفتح متابعتها ونسأل عنها بنفس المرجع.
  const ready = home.data !== undefined;
  useEffect(() => {
    if (userId === undefined || !ready) return;
    void resumeTransfer(userId).then((pending) => {
      if (pending) router.push('/transfer/status' as Href);
    });
  }, [userId, ready, router]);

  if (home.data === undefined) {
    return (
      <Screen back={false} showOffline={false}>
        {home.isError ? (
          <LoadError error={home.error} onRetry={() => void home.refetch()} />
        ) : (
          <Loading />
        )}
      </Screen>
    );
  }

  return (
    <>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.paper },
          ...(Platform.OS === 'android' ? { animation: 'slide_from_left' as const } : {}),
        }}
      />
      <PreviewSheet />
      <LockScreen home={home.data} />
    </>
  );
}
