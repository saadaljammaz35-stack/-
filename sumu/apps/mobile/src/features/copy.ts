import * as Clipboard from 'expo-clipboard';
import { Platform, Share } from 'react-native';
import { showToast } from '../lib/toast.ts';
import { t } from '../strings/index.ts';

export async function copyText(text: string, message: string = t.common.copied): Promise<void> {
  await Clipboard.setStringAsync(text);
  showToast({ tone: 'success', title: message });
}

/** مشاركة الجوال نفسها، وفي المتصفح نسخ. */
export async function shareText(text: string): Promise<void> {
  if (Platform.OS === 'web') await copyText(text);
  else await Share.share({ message: text });
}
