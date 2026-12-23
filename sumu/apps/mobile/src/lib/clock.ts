import { useEffect, useState } from 'react';
import { serverNow } from './connection.ts';

/** ساعة الخادم بتحديث دوري، للعبارات مثل «بعد 5 دقائق» وانتهاء العروض. */
export function useServerNow(everyMs = 30_000): Date {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const timer = setInterval(() => setNow(serverNow()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}
