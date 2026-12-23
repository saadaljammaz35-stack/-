import type { NotificationDto } from '@sumu/contracts';
import type { Href } from 'expo-router';
import { moduleHref } from '../features/routes.ts';

/** وجهة التنبيه: الإشعار يفتح العملية أو الشاشة المقصودة نفسها (القسم 6). */
export function hrefOf(link: NotificationDto['link']): Href | null {
  switch (link?.type) {
    case 'entry':
      return { pathname: '/bank/transactions/[id]', params: { id: link.id } };
    case 'transfer':
      return { pathname: '/transfers/[id]', params: { id: link.id } };
    case 'tasks':
      return '/tasks';
    case 'sessions':
      return '/settings/devices';
    case 'module':
      return moduleHref(link.id, link.ref);
    case undefined:
      return null;
  }
}
