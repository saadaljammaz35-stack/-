import { useSyncExternalStore } from 'react';

import { useSettings } from '@/store/settings';

const subscribe = (onChange: () => void) => useSettings.persist.onFinishHydration(onChange);
const snapshot = () => useSettings.persist.hasHydrated();

export function useSettingsHydrated(): boolean {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
