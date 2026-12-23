import { type MouseEvent, useSyncExternalStore } from 'react';

const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};
addEventListener('popstate', notify);

const read = () => location.pathname.slice(BASE.length).replace(/\/+$/, '') || '/';

export function navigate(path: string): void {
  if (path === read()) return;
  history.pushState(null, '', BASE + path);
  scrollTo(0, 0);
  notify();
}

export function usePath(): string {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, read);
}

/** رابط حقيقي: يفتح في تبويب جديد بالنقرة المعتادة، ويتنقل بلا إعادة تحميل في غيرها. */
export function linkTo(path: string) {
  return {
    href: BASE + path,
    onClick: (event: MouseEvent) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
      event.preventDefault();
      navigate(path);
    },
  };
}
