import type { PlayerEventDto } from '@sumu/contracts';
import * as Crypto from 'expo-crypto';
import { isOffline } from './api.ts';
import { refresh } from './queries.ts';

export type Touched = PlayerEventDto['type'];

/** مفاتيح الطلبات اللي ما وصل ردها: الإعادة ترسل المفتاح نفسه، فالعملية تتنفذ مرة واحدة. */
const unanswered = new Map<string, string>();

/**
 * ينفذ كتابة باسم يميزها ومفتاح منع تكرار، ثم يحدّث الموارد المتأثرة.
 * رد الخادم بالرفض جواب نهائي ينهي المفتاح، والانقطاع يبقيه للإعادة.
 */
export async function perform<T>(
  name: string,
  work: (options: { readonly idempotencyKey: string }) => Promise<T>,
  touched: readonly Touched[] = [],
): Promise<T> {
  const idempotencyKey = unanswered.get(name) ?? Crypto.randomUUID();
  unanswered.set(name, idempotencyKey);
  try {
    const result = await work({ idempotencyKey });
    unanswered.delete(name);
    await refresh(...touched);
    return result;
  } catch (error) {
    if (!isOffline(error)) {
      unanswered.delete(name);
      // الرفض غالباً لأن الشاشة قديمة: سعر تغيّر أو مقعد راح. نحدّثها مع الرسالة.
      void refresh(...touched);
    }
    throw error;
  }
}
