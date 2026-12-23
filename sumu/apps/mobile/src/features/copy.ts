import * as Clipboard from 'expo-clipboard';
import { showToast } from '../lib/toast.ts';
import { t } from '../strings/index.ts';

export async function copyText(text: string, message: string = t.common.copied): Promise<void> {
  await Clipboard.setStringAsync(text);
  showToast({ tone: 'success', title: message });
}
