import { QueryClient } from '@tanstack/react-query';

import { ApiError } from './errors';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      retry: (failures, error) => error instanceof ApiError && error.isTransient && failures < 2,
    },
    mutations: {
      // Never auto-retry writes. Transfers are retried by the user with the same idempotency key.
      retry: false,
    },
  },
});
