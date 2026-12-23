import type { HomeDto } from '@sumu/contracts';
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import { queryClient } from './query.ts';

/** اهتزاز خفيف عند نجاح مؤكد، إذا كان مفعّلاً في إعدادات اللاعب (القسم 36). */
export function success(): void {
  if (Platform.OS === 'web') return;
  const enabled = queryClient.getQueryData<HomeDto>(['home'])?.phone.haptics ?? true;
  if (enabled) {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
  }
}

export function tick(): void {
  if (Platform.OS === 'web') return;
  const enabled = queryClient.getQueryData<HomeDto>(['home'])?.phone.haptics ?? true;
  if (enabled) void Haptics.selectionAsync().catch(() => undefined);
}
