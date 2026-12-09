import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Keychain (iOS) / Keystore-backed storage (Android), readable only while the device is
 * unlocked and never migrated to another device through backups.
 *
 * The web build exists for previews only: it keeps data in sessionStorage, which is
 * cleared when the tab closes. Do not ship a production web banking client on this.
 */
const options: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

function webStore(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export const secureStorage = {
  async get(key: string): Promise<string | null> {
    if (Platform.OS === 'web') return webStore()?.getItem(key) ?? null;
    return SecureStore.getItemAsync(key, options);
  },
  async set(key: string, value: string): Promise<void> {
    if (Platform.OS === 'web') {
      webStore()?.setItem(key, value);
      return;
    }
    await SecureStore.setItemAsync(key, value, options);
  },
  async remove(key: string): Promise<void> {
    if (Platform.OS === 'web') {
      webStore()?.removeItem(key);
      return;
    }
    await SecureStore.deleteItemAsync(key, options);
  },
};
