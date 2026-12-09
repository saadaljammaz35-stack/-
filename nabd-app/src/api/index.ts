import { createHttpApi } from './http';
import { sessionBridge } from './session-bridge';
import type { NabdApi } from './types';

export * from './types';
export { ApiError, errorCodeOf, type ApiErrorCode } from './errors';

/** The production API. Point a build elsewhere with EXPO_PUBLIC_API_URL (https only). */
export const DEFAULT_API_URL = 'https://nabd-api-roan.vercel.app';

function apiUrl(): string {
  const url = process.env.EXPO_PUBLIC_API_URL || DEFAULT_API_URL;
  if (!/^https:\/\//.test(url)) throw new Error('EXPO_PUBLIC_API_URL must be an https:// URL');
  return url;
}

export const api: NabdApi = createHttpApi(apiUrl(), sessionBridge);
