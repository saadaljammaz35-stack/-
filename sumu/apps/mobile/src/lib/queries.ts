import type {
  EntryKind,
  PlayerEventDto,
  RouteInput,
  RouteName,
  RouteOutput,
  routes,
} from '@sumu/contracts';
import { keepPreviousData, queryOptions, useInfiniteQuery, useQuery } from '@tanstack/react-query';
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

type ReadName = {
  [N in RouteName]: (typeof routes)[N]['method'] extends 'GET' ? N : never;
}[RouteName];

/** قراءة أي مورد باسم مساره. المفتاح هو الاسم نفسه، فتحديثه من جدول الأحداث بالأسفل. */
export function useRead<N extends ReadName>(
  name: N,
  input: RouteInput<N>,
  options: { readonly enabled?: boolean; readonly every?: number } = {},
) {
  return useQuery<RouteOutput<N>>({
    queryKey: [name, input],
    enabled: options.enabled ?? true,
    refetchInterval: options.every ?? false,
    queryFn: ({ signal }) => api(name, input, { signal }),
  });
}

type PreviewName = 'previewRoute' | 'previewOrder' | 'previewOffer' | 'previewPay';

/** معاينة أثر قبل التأكيد: مسار POST ما يغيّر شيئاً، ونتيجته تبقى ظاهرة لين توصل الجديدة. */
export function usePreview<N extends Extract<PreviewName, RouteName>>(
  name: N,
  input: RouteInput<N>,
  enabled = true,
) {
  return useQuery<RouteOutput<N>>({
    queryKey: [name, input],
    enabled,
    retry: false,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => api(name, input, { signal }),
  });
}

export const homeQuery = queryOptions({
  queryKey: keys.home,
  queryFn: async ({ signal }) => {
    const home = await api('home', {}, { signal });
    reached(home.serverTime);
    return home;
  },
});

export function useHome() {
  return useQuery(homeQuery);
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

/** كل إشارة من الخادم والموارد اللي تتأثر بها. اسم المسار هو مفتاح قراءته. */
const names = (...list: readonly RouteName[]): (readonly string[])[] => list.map((name) => [name]);
const TOUCHED: Readonly<Record<PlayerEventDto['type'], readonly (readonly string[])[]>> = {
  balance: [
    keys.home,
    keys.bank,
    keys.transfers,
    keys.beneficiaries,
    ...names(
      'finance',
      'savings',
      'cards',
      'cardCharges',
      'company',
      'companies',
      'financing',
      'fxRates',
      'transferSchedules',
      'paymentRequests',
      'paymentRequest',
      'companyPayments',
    ),
  ],
  notification: [keys.home, keys.inbox],
  task: [keys.home, keys.tasks],
  profile: [keys.home],
  phone: [keys.home],
  freelance: [keys.home, ...names('freelance')],
  career: [keys.home, ...names('careers', 'contract', 'payslips', 'employeeFile', 'companyPeople')],
  study: names('study', 'careers'),
  cards: names('cards', 'cardCharges'),
  savings: names('savings', 'finance'),
  membership: [keys.home, ...names('membership', 'freelance', 'store', 'finance', 'playerPage')],
  market: names(
    'cityMarket',
    'marketGood',
    'belongings',
    'listings',
    'listing',
    'trading',
    'wantedList',
    'wanted',
    'shipments',
  ),
  company: [
    keys.home,
    ...names(
      'companies',
      'company',
      'companyPeople',
      'employeeFile',
      'branch',
      'premises',
      'branchForecast',
      'supplyQuotes',
      'shipments',
      'belongings',
      'airlines',
      'airline',
      'portfolio',
    ),
  ],
  property: names(
    'properties',
    'property',
    'myProperties',
    'propertyMarket',
    'freelance',
    'premises',
    'projects',
    'project',
    'buildOptions',
  ),
  auction: names('auctions', 'auction'),
  banking: [
    keys.home,
    keys.bank,
    ...names('banks', 'bank', 'bankDesk', 'credit', 'financing', 'loan', 'depositClaims'),
  ],
  stocks: names(
    'exchanges',
    'stocks',
    'stock',
    'stockChart',
    'portfolio',
    'stockNews',
    'stockOffers',
  ),
  travel: [keys.home, ...names('travel', 'travelOptions', 'trip', 'airlines', 'airline')],
  garage: names('garage', 'vehicle', 'vehicleMarket', 'airline'),
  government: names('government', 'perks', 'travel', 'travelOptions'),
  court: names('justice', 'courtCase', 'caseRecords', 'caseGround', 'government'),
  contest: [
    keys.home,
    ...names(
      'contests',
      'contest',
      'contestRound',
      'contestReview',
      'contestResults',
      'leaders',
      'leaderStanding',
    ),
  ],
  social: names(
    'feed',
    'trends',
    'post',
    'playerPage',
    'companyPage',
    'pagePosts',
    'people',
    'studio',
    'socialSettings',
    'attachables',
  ),
  message: [keys.home, ...names('threads', 'thread')],
  club: [
    keys.home,
    ...names(
      'clubs',
      'club',
      'team',
      'clubList',
      'clubRanking',
      'clubMarket',
      'tournaments',
      'tournament',
      'match',
    ),
  ],
  store: [
    keys.home,
    ...names('store', 'gems', 'goals', 'referral', 'membership', 'playerPage', 'finance'),
  ],
};

export async function refresh(...types: PlayerEventDto['type'][]): Promise<void> {
  const touched = new Map(
    types.flatMap((type) => TOUCHED[type]).map((queryKey) => [queryKey.join('/'), queryKey]),
  );
  await Promise.all(
    [...touched.values()].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
}
