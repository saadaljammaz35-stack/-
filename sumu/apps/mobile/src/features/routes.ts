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
  city_market: '/market',
  groceries: '/market?category=food',
  real_estate: '/property',
  auctions: '/auctions',
  company_hub: '/company',
  storefront: '/company/store',
  shipments: '/shipments',
  delivery: '/shipments',
};

export const moduleRoute = (id: ModuleId): Href | undefined => ROUTES[id];

/** وجهة إشارة لمورد داخل قسم: التنبيه يفتح الشيء نفسه لا واجهة القسم. */
export function moduleHref(id: ModuleId, ref?: string): Href | null {
  if (ref !== undefined) {
    if (id === 'main_bank' && ref === 'savings') return '/bank/savings';
    if (id === 'city_market' && ref === 'trading') return '/market?tab=trades';
    if (id === 'real_estate') return { pathname: '/property/[id]', params: { id: ref } };
    if (id === 'auctions') return { pathname: '/auctions/[id]', params: { id: ref } };
    if (id === 'company_hub') return { pathname: '/company/[id]', params: { id: ref } };
    if (id === 'shipments') return { pathname: '/shipments', params: { ref } };
  }
  return ROUTES[id] ?? null;
}
