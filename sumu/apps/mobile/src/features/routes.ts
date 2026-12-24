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
  aviation: '/travel',
  booking: '/travel?tab=trips',
  road_transport: '/travel?by=ground',
  rival_airline: '/travel?carrier=OF',
  garage: '/garage',
  government: '/government',
  health: '/perks?kind=health',
  hospitality: '/perks?kind=hospitality',
  telecom: '/perks?kind=telecom',
  courts: '/courts',
  second_bank: '/bank/banks/mada',
  stocks: '/stocks',
  portfolio: '/stocks/portfolio',
  installments: '/bank/finance',
};

export const moduleRoute = (id: ModuleId): Href | undefined => ROUTES[id];

/** وجهة إشارة لمورد داخل قسم: التنبيه يفتح الشيء نفسه لا واجهة القسم. */
export function moduleHref(id: ModuleId, ref?: string): Href | null {
  if (ref !== undefined) {
    if (id === 'main_bank' && ref === 'savings') return '/bank/savings';
    if (id === 'city_market' && ref === 'trading') return '/market?tab=trades';
    if (id === 'main_bank' && ref === 'claims') return '/bank/banks';
    if (id === 'main_bank' && ref.startsWith('bank:')) {
      return { pathname: '/bank/banks/desk/[id]', params: { id: ref.slice(5) } };
    }
    if (id === 'real_estate' && ref.startsWith('project:')) {
      return { pathname: '/projects/[id]', params: { id: ref.slice(8) } };
    }
    if (id === 'real_estate') return { pathname: '/property/[id]', params: { id: ref } };
    if (id === 'auctions') return { pathname: '/auctions/[id]', params: { id: ref } };
    if (id === 'company_hub') return { pathname: '/company/[id]', params: { id: ref } };
    if (id === 'shipments') return { pathname: '/shipments', params: { ref } };
    if (id === 'aviation') return { pathname: '/airline/[id]', params: { id: ref } };
    if (id === 'booking') return { pathname: '/travel/trip/[id]', params: { id: ref } };
    if (id === 'garage') return { pathname: '/garage/[id]', params: { id: ref } };
    if (id === 'government') {
      return ref === 'fines' ? '/government?tab=fines' : '/government?tab=requests';
    }
    if (id === 'courts') {
      return ref === 'reports'
        ? '/courts?tab=reports'
        : { pathname: '/courts/[id]', params: { id: ref } };
    }
    if (id === 'stocks') return { pathname: '/stocks/[id]', params: { id: ref } };
    if (id === 'installments') return { pathname: '/bank/loans/[id]', params: { id: ref } };
  }
  return ROUTES[id] ?? null;
}
