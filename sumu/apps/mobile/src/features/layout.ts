import { defaultLayout, type ModuleId, type PhoneLayout } from '@sumu/contracts';

/** ما أزاله اللاعب بنفسه من الترتيب الأصلي. يُحفظ حتى لا يرجع له في التحديث القادم. */
export function removedFrom(worldKind: 'play' | 'demo', layout: PhoneLayout): ModuleId[] {
  const shown = new Set<ModuleId>([...layout.apps, ...layout.other]);
  const base = defaultLayout(worldKind);
  return [...base.apps, ...base.other].filter((id) => !shown.has(id));
}
