import type { BankAccountDto } from '@sumu/contracts';
import { useAccounts } from '../lib/queries.ts';
import { createStore, useStore } from '../lib/store.ts';

/** الحساب المعروض في البنك. تبديله يحدّث البطاقة والراتب والعمليات من مصدر واحد (القسم 7). */
const chosen = createStore<string | null>(null);

export function useSelectedAccount(): {
  readonly accounts: readonly BankAccountDto[];
  readonly account: BankAccountDto | undefined;
  readonly query: ReturnType<typeof useAccounts>;
  readonly choose: (id: string) => void;
} {
  const query = useAccounts();
  const id = useStore(chosen);
  const accounts = query.data?.accounts ?? [];
  const account =
    accounts.find((item) => item.id === id) ?? accounts.find((item) => item.primary) ?? accounts[0];
  return { accounts, account, query, choose: chosen.set };
}
