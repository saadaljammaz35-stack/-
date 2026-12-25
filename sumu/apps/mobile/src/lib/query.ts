import { CONTRACT_STAMP, NetworkError } from '@sumu/contracts';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { QueryClient } from '@tanstack/react-query';
import {
  type PersistedClient,
  persistQueryClientRestore,
  persistQueryClientSubscribe,
} from '@tanstack/react-query-persist-client';

const DAY = 86_400_000;

/** بيانات أقدم من هذا الوقت جت من نسخة العرض المحفوظة، مو من الخادم في هذه الفتحة. */
export const OPENED_AT = Date.now();

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // حالة الاتصال نعرفها من طلباتنا، فلا نوقف الاستعلام بتخمين الجهاز.
      networkMode: 'always',
      staleTime: 20_000,
      gcTime: 7 * DAY,
      retry: (count, error) => error instanceof NetworkError && count < 2,
      retryDelay: (attempt) => Math.min(4_000, 700 * 2 ** attempt),
      refetchOnWindowFocus: false,
    },
    mutations: { networkMode: 'always', retry: false },
  },
});

/** ما يُحفظ للعرض بلا اتصال. البقية تُطلب كل مرة. */
const KEPT = new Set(['home', 'bank', 'beneficiaries', 'transfers', 'transfer', 'tasks', 'inbox']);

interface Pages {
  readonly pages: readonly unknown[];
  readonly pageParams: readonly unknown[];
}

function firstPageOnly(data: unknown): unknown {
  const pages = data as Partial<Pages> | null;
  if (!Array.isArray(pages?.pages) || !Array.isArray(pages.pageParams)) return data;
  return { pages: pages.pages.slice(0, 1), pageParams: pages.pageParams.slice(0, 1) };
}

function serialize(client: PersistedClient): string {
  return JSON.stringify({
    ...client,
    clientState: {
      ...client.clientState,
      queries: client.clientState.queries.map((query) => ({
        ...query,
        state: { ...query.state, data: firstPageOnly(query.state.data) },
      })),
    },
  });
}

const cacheKey = (userId: string) => `sumu.cache.${userId}`;
let owner: string | null = null;
let stopSaving: (() => void) | null = null;

/** يفتح نسخة العرض المحفوظة لهذا اللاعب قبل أن تظهر أي شاشة، ثم يواصل حفظها. */
export async function openCache(userId: string): Promise<void> {
  if (owner === userId) return;
  stopSaving?.();
  owner = userId;
  const options = {
    queryClient,
    persister: createAsyncStoragePersister({
      storage: {
        getItem: AsyncStorage.getItem,
        removeItem: AsyncStorage.removeItem,
        // حفظ مؤجل من لاعب خرج ما ينكتب بعد خروجه.
        setItem: (key: string, value: string) =>
          owner === userId ? AsyncStorage.setItem(key, value) : Promise.resolve(),
      },
      key: cacheKey(userId),
      throttleTime: 1_500,
      serialize,
    }),
    maxAge: 7 * DAY,
    // المحفوظ من نسخة عقودها غير هذي ينمسح: شاشة جديدة ما تقرأ شكل قديم.
    buster: CONTRACT_STAMP,
    dehydrateOptions: {
      shouldDehydrateQuery: (query: { queryKey: readonly unknown[]; state: { status: string } }) =>
        query.state.status === 'success' && KEPT.has(String(query.queryKey[0])),
    },
  };
  await persistQueryClientRestore(options).catch(() => undefined);
  stopSaving = persistQueryClientSubscribe(options);
}

/** بعد خلل في شاشة: ينسى المحفوظ ويخلي الشاشات تطلب من الخادم من جديد. */
export async function resetCache(): Promise<void> {
  queryClient.clear();
  if (owner !== null) await AsyncStorage.removeItem(cacheKey(owner));
}

export async function dropCache(userId: string): Promise<void> {
  stopSaving?.();
  stopSaving = null;
  owner = null;
  queryClient.clear();
  await AsyncStorage.removeItem(cacheKey(userId));
}
