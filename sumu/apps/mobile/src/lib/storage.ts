import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * القسم 29: تفضيلات الواجهة وذاكرة العرض في التخزين العادي، ورمز الجلسة في مخزن المفاتيح.
 * نسخة الويب للتجربة فقط، والمتصفح ما عنده مخزن مفاتيح، فيبقى الرمز في تخزين الصفحة.
 */
export async function readJson<T>(key: string): Promise<T | null> {
  try {
    const text = await AsyncStorage.getItem(key);
    return text === null ? null : (JSON.parse(text) as T);
  } catch {
    return null;
  }
}

export async function writeJson(key: string, value: unknown): Promise<void> {
  await AsyncStorage.setItem(key, JSON.stringify(value));
}

export async function forget(...keys: string[]): Promise<void> {
  await Promise.all(keys.map((key) => AsyncStorage.removeItem(key)));
}

const secure =
  Platform.OS === 'web'
    ? {
        get: (key: string) => AsyncStorage.getItem(key),
        set: (key: string, value: string) => AsyncStorage.setItem(key, value),
        remove: (key: string) => AsyncStorage.removeItem(key),
      }
    : {
        get: (key: string) => SecureStore.getItemAsync(key),
        set: (key: string, value: string) =>
          SecureStore.setItemAsync(key, value, {
            keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
          }),
        remove: (key: string) => SecureStore.deleteItemAsync(key),
      };

export async function readSecret(key: string): Promise<string | null> {
  try {
    return await secure.get(key);
  } catch {
    // مفتاح تالف بعد نقل الجهاز مثلاً: نعامله كأنه غير موجود ليسجل اللاعب دخوله من جديد.
    return null;
  }
}

export const writeSecret = secure.set;
export const forgetSecret = secure.remove;
