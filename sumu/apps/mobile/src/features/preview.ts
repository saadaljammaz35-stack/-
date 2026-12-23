import { MODULES, type ModuleId } from '@sumu/contracts';
import { createStore } from '../lib/store.ts';

export interface PreviewInfo {
  readonly title: string;
  readonly body: string;
}

/** نافذة صادقة للأقسام المعتمدة تصميماً وغير المبنية بعد. تظهر في عالم العرض فقط. */
export const preview = createStore<PreviewInfo | null>(null);

export const moduleOf = (id: ModuleId) => {
  const found = MODULES.find((module) => module.id === id);
  if (found === undefined) throw new Error(`unknown module ${id}`);
  return found;
};
