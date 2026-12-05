/**
 * Web/server build stand-in for `lib/device/transport.ts` (aliased in next.config.ts), so the
 * on-device API, its engines and datasets are not emitted into the web bundle. Never called:
 * `apiTransport` only uses the device transport when NEXT_PUBLIC_ZILL_TARGET=device.
 */
export async function deviceFetch(): Promise<Response> {
  throw new Error('The on-device API exists only in the iOS build');
}
