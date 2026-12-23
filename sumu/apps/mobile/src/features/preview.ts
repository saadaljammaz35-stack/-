import { MODULES, type ModuleId } from '@sumu/contracts';
import type { Href } from 'expo-router';
import { createStore } from '../lib/store.ts';

export interface PreviewInfo {
  readonly title: string;
  readonly body: string;
}

/** نافذة صادقة للأقسام المعتمدة تصميماً وغير المبنية بعد. تظهر في عالم العرض فقط. */
export const preview = createStore<PreviewInfo | null>(null);

const ROUTES: Partial<Readonly<Record<ModuleId, Href>>> = {
  main_bank: '/bank',
  identity: '/profile',
  tasks: '/tasks',
  transactions: '/bank/transactions',
  notifications: '/inbox',
  settings: '/settings',
};

export const moduleRoute = (id: ModuleId): Href | undefined => ROUTES[id];

export const moduleOf = (id: ModuleId) => {
  const found = MODULES.find((module) => module.id === id);
  if (found === undefined) throw new Error(`unknown module ${id}`);
  return found;
};
