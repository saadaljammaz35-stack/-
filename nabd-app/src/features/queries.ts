import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';

import {
  api,
  type Card,
  type CardSettings,
  type NewBeneficiary,
  type Page,
  type Transaction,
  type TransferRequest,
  type TxDirection,
} from '@/api';

export const keys = {
  me: ['me'] as const,
  accounts: ['accounts'] as const,
  transactions: (accountId: string, direction?: TxDirection) =>
    ['transactions', accountId, direction ?? 'all'] as const,
  transactionsAll: ['transactions'] as const,
  transaction: (id: string) => ['transaction', id] as const,
  beneficiaries: ['beneficiaries'] as const,
  cards: ['cards'] as const,
};

export function useAccounts() {
  return useQuery({ queryKey: keys.accounts, queryFn: () => api.accounts.list() });
}

export function usePrimaryAccount() {
  const query = useAccounts();
  return { ...query, account: query.data?.[0] };
}

export function useTransactions(accountId: string | undefined, direction?: TxDirection, limit = 20) {
  return useInfiniteQuery({
    queryKey: keys.transactions(accountId ?? '', direction),
    enabled: Boolean(accountId),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.transactions.list({ accountId: accountId!, cursor: pageParam, limit, direction }),
    getNextPageParam: (last: Page<Transaction>) => last.nextCursor,
  });
}

export function flattenPages(data: InfiniteData<Page<Transaction>> | undefined): Transaction[] {
  return data?.pages.flatMap((p) => p.items) ?? [];
}

export function useTransaction(id: string) {
  const client = useQueryClient();
  return useQuery({
    queryKey: keys.transaction(id),
    queryFn: () => api.transactions.get(id),
    // Show the row we already have from the list instantly, then confirm with the server.
    placeholderData: () => {
      for (const [, data] of client.getQueriesData<InfiniteData<Page<Transaction>>>({
        queryKey: keys.transactionsAll,
      })) {
        const found = data?.pages.flatMap((p) => p.items).find((t) => t.id === id);
        if (found) return found;
      }
      return undefined;
    },
  });
}

export function useBeneficiaries() {
  return useQuery({ queryKey: keys.beneficiaries, queryFn: () => api.beneficiaries.list() });
}

export function useCreateBeneficiary() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: NewBeneficiary) => api.beneficiaries.create(input),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.beneficiaries }),
  });
}

export function useRemoveBeneficiary() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.beneficiaries.remove(id),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.beneficiaries }),
  });
}

export function useCreateTransfer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: TransferRequest) => api.transfers.create(input),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: keys.accounts }),
        client.invalidateQueries({ queryKey: keys.transactionsAll }),
      ]),
  });
}

export function useCards() {
  return useQuery({ queryKey: keys.cards, queryFn: () => api.cards.list() });
}

function replaceCard(cards: Card[] | undefined, next: Card): Card[] | undefined {
  return cards?.map((c) => (c.id === next.id ? next : c));
}

/** Optimistic: the switch flips immediately and rolls back if the server refuses. */
export function useUpdateCard() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id: string; status?: Card['status']; settings?: Partial<CardSettings> }) => {
      if (input.status) return api.cards.setStatus(input.id, input.status);
      return api.cards.updateSettings(input.id, input.settings ?? {});
    },
    onMutate: async (input) => {
      await client.cancelQueries({ queryKey: keys.cards });
      const previous = client.getQueryData<Card[]>(keys.cards);
      client.setQueryData<Card[]>(keys.cards, (cards) =>
        cards?.map((c) =>
          c.id === input.id
            ? {
                ...c,
                status: input.status ?? c.status,
                settings: { ...c.settings, ...input.settings },
              }
            : c,
        ),
      );
      return { previous };
    },
    onError: (_error, _input, context) => {
      if (context?.previous) client.setQueryData(keys.cards, context.previous);
    },
    onSuccess: (card) => client.setQueryData<Card[]>(keys.cards, (cards) => replaceCard(cards, card)),
  });
}
