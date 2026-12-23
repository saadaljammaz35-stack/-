import Constants from 'expo-constants';
import { Platform } from 'react-native';

/** اسم يعرف منه اللاعب جهازه في قائمة الأجهزة. لا نرسل معرّف جهاز ولا رقماً تسلسلياً. */
export function thisDevice(): { name: string; platform: 'ios' | 'android' | 'web' | 'unknown' } {
  if (Platform.OS === 'web') return { name: 'متصفح', platform: 'web' };
  const platform = Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'unknown';
  const fallback = platform === 'ios' ? 'آيفون' : 'جوال أندرويد';
  return { name: (Constants.deviceName ?? fallback).slice(0, 60), platform };
}
