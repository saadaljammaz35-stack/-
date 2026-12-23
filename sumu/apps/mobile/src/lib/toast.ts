import type { Href } from 'expo-router';
import { createStore } from './store.ts';

export interface Toast {
  readonly id: number;
  readonly tone: 'info' | 'success' | 'warning';
  readonly title: string;
  readonly body?: string;
  readonly href?: Href | null;
}

/** تنبيه واحد في كل مرة. الجديد يحل محل القديم بدل أن يتكدس فوقه. */
export const toast = createStore<Toast | null>(null);
let lastId = 0;

export function showToast(next: Omit<Toast, 'id'>): void {
  lastId += 1;
  toast.set({ ...next, id: lastId });
}

export function hideToast(id: number): void {
  toast.set((current) => (current?.id === id ? null : current));
}
