'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { LngLat } from '@/types/domain';

export type GeoStatus = 'idle' | 'requesting' | 'ok' | 'denied' | 'unavailable';

/** Device geolocation — requested only on an explicit user action; never sent anywhere by this hook. */
export function useGeolocation() {
  const [status, setStatus] = useState<GeoStatus>('idle');
  const [position, setPosition] = useState<{ lngLat: LngLat; accuracy: number | null } | null>(null);
  const watchId = useRef<number | null>(null);

  const request = useCallback(
    () =>
      new Promise<{ lngLat: LngLat; accuracy: number | null } | null>((resolve) => {
        if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
          setStatus('unavailable');
          resolve(null);
          return;
        }
        setStatus('requesting');
        navigator.geolocation.getCurrentPosition(
          (p) => {
            const v = { lngLat: [p.coords.longitude, p.coords.latitude] as LngLat, accuracy: Number.isFinite(p.coords.accuracy) ? p.coords.accuracy : null };
            setPosition(v);
            setStatus('ok');
            resolve(v);
          },
          (err) => {
            setStatus(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable');
            resolve(null);
          },
          { enableHighAccuracy: true, timeout: 12_000, maximumAge: 30_000 },
        );
      }),
    [],
  );

  const watch = useCallback(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setStatus('unavailable');
      return;
    }
    setStatus('requesting');
    watchId.current = navigator.geolocation.watchPosition(
      (p) => {
        setPosition({ lngLat: [p.coords.longitude, p.coords.latitude], accuracy: p.coords.accuracy });
        setStatus('ok');
      },
      (err) => setStatus(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { enableHighAccuracy: true, maximumAge: 5_000 },
    );
  }, []);

  const stop = useCallback(() => {
    if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = null;
    setStatus('idle');
    setPosition(null);
  }, []);

  useEffect(() => () => {
    if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current);
  }, []);

  return { status, position, request, watch, stop };
}
