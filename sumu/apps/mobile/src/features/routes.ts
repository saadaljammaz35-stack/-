import type { ModuleId } from '@sumu/contracts';
import type { Href } from 'expo-router';

/** شاشة كل قسم مبني. قسم بلا سطر هنا ما له زر في عالم اللعب. */
const ROUTES: Partial<Readonly<Record<ModuleId, Href>>> = {
  main_bank: '/bank',
  identity: '/profile',
  tasks: '/tasks',
  transactions: '/bank/transactions',
  notifications: '/inbox',
  settings: '/settings',
  freelance: '/freelance',
  jobs: '/jobs',
  study: '/study',
  contracts: '/contracts',
  documents: '/documents',
  extra_account: '/bank/new-account',
};

export const moduleRoute = (id: ModuleId): Href | undefined => ROUTES[id];

/** وجهة إشارة لمورد داخل قسم: التنبيه يفتح الشيء نفسه لا واجهة القسم. */
export function moduleHref(id: ModuleId, ref?: string): Href | null {
  if (id === 'main_bank' && ref === 'savings') return '/bank/savings';
  return ROUTES[id] ?? null;
}
