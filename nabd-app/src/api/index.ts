import { createHttpApi } from './http';
import { createMockApi } from './mock/server';
import { sessionBridge } from './session-bridge';
import type { NabdApi } from './types';

export * from './types';
export { ApiError, errorCodeOf, type ApiErrorCode } from './errors';

function createApi(): NabdApi {
  const mode = process.env.EXPO_PUBLIC_API_MODE === 'http' ? 'http' : 'mock';
  if (mode === 'mock') return createMockApi();
  const url = process.env.EXPO_PUBLIC_API_URL;
  if (!url || !/^https:\/\//.test(url)) {
    throw new Error('EXPO_PUBLIC_API_URL must be an https:// URL when EXPO_PUBLIC_API_MODE=http');
  }
  return createHttpApi(url, sessionBridge);
}

export const api: NabdApi = createApi();
