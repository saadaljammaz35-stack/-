'use client';

import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api';

/**
 * شاشات الأجهزة (المطبخ، الاستلام) تعمل برمز جهاز دائم وليس بجلسة مستخدم.
 * الرمز يُحفظ في هذا المتصفح فقط ويُرسل في ترويسة Authorization (لا يظهر في الروابط).
 */
const KEY = 'tsn_device';

export interface DeviceIdentity {
  deviceId: string;
  token: string;
  kind: 'KDS' | 'PICKUP_DISPLAY' | string;
  name: string;
  branchId: string;
  branchName: string;
}

export function loadDevice(): DeviceIdentity | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as DeviceIdentity) : null;
  } catch {
    return null;
  }
}

export function saveDevice(d: DeviceIdentity) {
  localStorage.setItem(KEY, JSON.stringify(d));
}

export function forgetDevice() {
  localStorage.removeItem(KEY);
}

export function deviceApi<T>(path: string, opts: { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; body?: unknown } = {}): Promise<T> {
  const d = loadDevice();
  if (!d) return Promise.reject(new ApiError(401, 'DEVICE_NOT_PAIRED', 'الجهاز غير مربوط', 'Device is not paired', null, undefined));
  return api<T>(path, { ...opts, deviceToken: d.token });
}

/** الصفحة الافتراضية لكل نوع جهاز */
export function devicePath(kind: string) {
  return kind === 'KDS' ? '/device/kds' : kind === 'PICKUP_DISPLAY' ? '/device/pickup' : '/device';
}

/**
 * يستمع لأحداث البث الحي (SSE عبر fetch حتى نرسل الترويسة). أي حدث = أعد الجلب.
 * إذا انقطع البث نعيد المحاولة بتأخير متزايد، والشاشة تجلب أيضًا كل فترة كاحتياط.
 */
export function useRealtime(onEvent: () => void) {
  const cb = useRef(onEvent);
  cb.current = onEvent;
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const d = loadDevice();
    if (!d) return;
    let stopped = false;
    let ctrl: AbortController | null = null;
    let retry = 1000;

    async function run() {
      while (!stopped) {
        ctrl = new AbortController();
        try {
          const res = await fetch('/api/realtime/stream', {
            headers: { authorization: `Device ${d!.token}`, 'x-requested-with': 'tasanad', accept: 'text/event-stream' },
            signal: ctrl.signal,
            cache: 'no-store',
          });
          if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
          setConnected(true);
          retry = 1000;
          const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
          let buf = '';
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += value;
            let idx;
            while ((idx = buf.indexOf('\n\n')) >= 0) {
              const block = buf.slice(0, idx);
              buf = buf.slice(idx + 2);
              const ev = /^event: ?(.*)$/m.exec(block)?.[1]?.trim();
              if (ev && ev !== 'ping') cb.current();
            }
          }
        } catch {
          // نعيد المحاولة أدناه
        }
        setConnected(false);
        if (stopped) break;
        await new Promise((r) => setTimeout(r, retry));
        retry = Math.min(retry * 2, 30_000);
        cb.current();
      }
    }
    void run();
    return () => {
      stopped = true;
      ctrl?.abort();
    };
  }, []);

  return connected;
}

/** ساعة تتحدث كل فترة لعرض المدة المنقضية */
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}
