import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { keys } from './queries.ts';
import { queryClient } from './query.ts';

/**
 * القسم 33: بعد الرجوع من الخلفية نحدّث الوقت والرصيد قبل السماح بتأكيد جديد.
 * يرجع false لين يكتمل التحديث، ولو فشل يبقى التأكيد موقوفاً لين يرجع الاتصال.
 */
export function useFreshAfterResume(online: boolean): boolean {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    const watch = AppState.addEventListener('change', (state) => {
      if (state !== 'active') setStale(true);
    });
    return () => watch.remove();
  }, []);
  useEffect(() => {
    if (!stale || !online) return undefined;
    let current = true;
    const sync = () => {
      if (AppState.currentState !== 'active') return;
      void queryClient
        .refetchQueries({ queryKey: keys.home }, { throwOnError: true })
        .then(() => {
          if (current) setStale(false);
        })
        .catch(() => undefined);
    };
    sync();
    const watch = AppState.addEventListener('change', sync);
    return () => {
      current = false;
      watch.remove();
    };
  }, [stale, online]);
  return !stale;
}
