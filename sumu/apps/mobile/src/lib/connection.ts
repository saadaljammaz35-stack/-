import { createStore } from './store.ts';

/**
 * حالة الاتصال كما نعرفها من آخر طلب فعلي، لا من تخمين الجهاز.
 * `serverOffset` فرق ساعة الخادم عن الجهاز: المواعيد وانتهاء العروض تُحسب عليه (القسم 33).
 */
export interface Connection {
  readonly online: boolean;
  readonly serverOffset: number;
}

export const connection = createStore<Connection>({ online: true, serverOffset: 0 });

export function reached(serverTime?: string): void {
  connection.set((current) => {
    const offset =
      serverTime === undefined ? current.serverOffset : new Date(serverTime).getTime() - Date.now();
    return current.online && offset === current.serverOffset
      ? current
      : { online: true, serverOffset: offset };
  });
}

export function lost(): void {
  connection.set((current) => (current.online ? { ...current, online: false } : current));
}

export function serverNow(): Date {
  return new Date(Date.now() + connection.get().serverOffset);
}
