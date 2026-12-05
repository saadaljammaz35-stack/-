/**
 * Where `/api/…` requests go. Web build: the Next.js server (same origin). iOS build
 * (`NEXT_PUBLIC_ZILL_TARGET=device`): the on-device API in a Web Worker — no server exists.
 */
export const DEVICE_BUILD = process.env.NEXT_PUBLIC_ZILL_TARGET === 'device';

export async function apiTransport(url: string, init?: RequestInit): Promise<Response> {
  if (DEVICE_BUILD && url.startsWith('/api/')) {
    const { deviceFetch } = await import('@/lib/device/transport');
    return deviceFetch(url, init);
  }
  return fetch(url, init);
}
