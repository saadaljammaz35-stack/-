import type { EntryKind, PlayerEventDto } from '@sumu/contracts';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from './api.ts';
import { reached } from './connection.ts';
import { queryClient } from './query.ts';

/** مفاتيح الاستعلامات في مكان واحد، ليحدّث كل حدث ما يخصه وكل الشاشات تقرأ من نفس المصدر. */
export const keys = {
  home: ['home'],
  bank: ['bank'],
  accounts: ['bank', 'accounts'],
  beneficiaries: ['beneficiaries'],
  transfers: ['transfers'],
  tasks: ['tasks'],
  inbox: ['inbox'],
  blocks: ['blocks'],
  sessions: ['sessions'],
  startOptions: ['start-options'],
} as const;

export function useHome() {
  return useQuery({
    queryKey: keys.home,
    queryFn: async ({ signal }) => {
      const home = await api('home', {}, { signal });
      reached(home.serverTime);
      return home;
    },
  });
}

export function useAccounts() {
  return useQuery({
    queryKey: keys.accounts,
    queryFn: ({ signal }) => api('bankAccounts', {}, { signal }),
  });
}

export interface StatementFilter {
  readonly accountId?: string;
  readonly direction?: 'in' | 'out';
  readonly kind?: EntryKind;
}

export function useRecentEntries(accountId: string | undefined) {
  return useQuery({
    queryKey: ['bank', 'recent', accountId],
    enabled: accountId !== undefined,
    queryFn: ({ signal }) =>
      api('bankTransactions', { query: { accountId, limit: 3 } }, { signal }),
  });
}

export function useStatement(filter: StatementFilter) {
  return useInfiniteQuery({
    queryKey: ['bank', 'statement', filter],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api('bankTransactions', { query: { ...filter, cursor: pageParam, limit: 25 } }, { signal }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
}

export function useEntry(id: string) {
  return useQuery({
    queryKey: ['bank', 'entry', id],
    queryFn: ({ signal }) => api('bankTransaction', { params: { id } }, { signal }),
  });
}

export function useBeneficiaries() {
  return useQuery({
    queryKey: keys.beneficiaries,
    queryFn: ({ signal }) => api('beneficiaries', {}, { signal }),
  });
}

export function useTransfers() {
  return useInfiniteQuery({
    queryKey: keys.transfers,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api('transfers', { query: { cursor: pageParam, limit: 20 } }, { signal }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

export function useTransfer(id: string) {
  return useQuery({
    queryKey: ['transfer', id],
    queryFn: ({ signal }) => api('transfer', { params: { id } }, { signal }),
    // إيصال معتمد لا يتغير.
    staleTime: Infinity,
  });
}

export function useTasks() {
  return useQuery({
    queryKey: keys.tasks,
    queryFn: ({ signal }) => api('tasks', {}, { signal }),
  });
}

export const fetchInbox = (cursor: string | undefined, signal?: AbortSignal) =>
  api('notifications', { query: { cursor, limit: 25 } }, signal ? { signal } : {});

export function useInbox() {
  return useInfiniteQuery({
    queryKey: keys.inbox,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => fetchInbox(pageParam, signal),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

export function usePlayerSearch(q: string) {
  return useQuery({
    queryKey: ['search', q],
    enabled: q.length > 0,
    queryFn: ({ signal }) => api('searchPlayers', { query: { q } }, { signal }),
    placeholderData: keepPreviousData,
    gcTime: 60_000,
  });
}

export function useBlocks() {
  return useQuery({
    queryKey: keys.blocks,
    queryFn: ({ signal }) => api('blocks', {}, { signal }),
  });
}

export function useSessions() {
  return useQuery({
    queryKey: keys.sessions,
    queryFn: ({ signal }) => api('sessions', {}, { signal }),
  });
}

export function useStartOptions() {
  return useQuery({
    queryKey: keys.startOptions,
    queryFn: ({ signal }) => api('startOptions', {}, { signal }),
    staleTime: 600_000,
  });
}

const TOUCHED: Readonly<Record<PlayerEventDto['type'], readonly (readonly string[])[]>> = {
  balance: [keys.home, keys.bank, keys.transfers, keys.beneficiaries],
  notification: [keys.home, keys.inbox],
  task: [keys.home, keys.tasks],
  profile: [keys.home],
  phone: [keys.home],
};

export async function refresh(...types: PlayerEventDto['type'][]): Promise<void> {
  const touched = new Map(
    types.flatMap((type) => TOUCHED[type]).map((queryKey) => [queryKey.join('/'), queryKey]),
  );
  await Promise.all(
    [...touched.values()].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
}
