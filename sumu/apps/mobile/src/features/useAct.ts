import { useCallback, useState } from 'react';
import { messageOf } from '../lib/api.ts';
import { success } from '../lib/haptics.ts';
import { perform, type Touched } from '../lib/perform.ts';
import { play } from '../lib/sounds.ts';
import { showToast } from '../lib/toast.ts';

/** إجراء يغيّر ملكية أو صفقة. التعديلات العادية بلا صوت. */
const DEALS: ReadonlySet<Touched> = new Set(['market', 'auction', 'property', 'stocks', 'garage']);

interface ActOptions<T> {
  readonly touch?: readonly Touched[];
  /** رسالة النجاح أعلى الشاشة. */
  readonly done?: string | ((result: T) => string);
  /** داخل النافذة السفلية يظهر الخطأ مكانه بدل أعلى الشاشة. */
  readonly inline?: boolean;
}

export interface Act {
  /** اسم الإجراء الجاري، أو null. */
  readonly busy: string | null;
  readonly error: string | null;
  readonly clear: () => void;
  readonly run: <T>(
    name: string,
    work: (options: { readonly idempotencyKey: string }) => Promise<T>,
    options?: ActOptions<T>,
  ) => Promise<T | undefined>;
}

/** إجراء واحد في كل مرة: حالة انتظار، ورسالة نجاح أو سبب الرفض، وتحديث ما تأثر. */
export function useAct(): Act {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback<Act['run']>(async (name, work, { touch = [], done, inline } = {}) => {
    setBusy(name);
    setError(null);
    try {
      const result = await perform(name, work, touch);
      if (done !== undefined) {
        success();
        if (touch.some((part) => DEALS.has(part))) play('deal');
        showToast({ tone: 'success', title: typeof done === 'function' ? done(result) : done });
      }
      return result;
    } catch (cause) {
      const message = messageOf(cause);
      setError(message);
      if (inline !== true) showToast({ tone: 'warning', title: message });
      return undefined;
    } finally {
      setBusy(null);
    }
  }, []);
  const clear = useCallback(() => setError(null), []);
  return { busy, error, clear, run };
}
