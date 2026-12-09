import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import type { Lang } from '@/lib/money';

export type ThemePreference = 'system' | 'light' | 'dark';

interface SettingsState {
  /** null until the user picks one: follow the device language. */
  language: Lang | null;
  theme: ThemePreference;
  biometricsEnabled: boolean;
  hideBalance: boolean;
  setLanguage: (language: Lang) => void;
  setTheme: (theme: ThemePreference) => void;
  setBiometricsEnabled: (enabled: boolean) => void;
  setHideBalance: (hidden: boolean) => void;
}

/** Non-sensitive preferences only. Tokens and PIN material live in the secure store. */
export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      language: null,
      theme: 'system',
      biometricsEnabled: false,
      hideBalance: false,
      setLanguage: (language) => set({ language }),
      setTheme: (theme) => set({ theme }),
      setBiometricsEnabled: (biometricsEnabled) => set({ biometricsEnabled }),
      setHideBalance: (hideBalance) => set({ hideBalance }),
    }),
    {
      name: 'nabd.settings',
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: ({ language, theme, biometricsEnabled, hideBalance }) => ({
        language,
        theme,
        biometricsEnabled,
        hideBalance,
      }),
    },
  ),
);
