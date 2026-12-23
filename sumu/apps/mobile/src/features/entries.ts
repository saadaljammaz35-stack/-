import type { EntryKind, NotificationDto } from '@sumu/contracts';
import type { IconName } from '@sumu/ui';
import { t } from '../strings/index.ts';

const ICONS: Readonly<Record<EntryKind, IconName>> = {
  opening: 'wallet',
  task_reward: 'tasks',
  transfer_in: 'arrowIn',
  transfer_out: 'arrowOut',
  transfer_fee: 'coins',
  salary: 'briefcase',
  rent_income: 'key',
  property_purchase: 'building',
  reversal: 'refresh',
  compensation: 'gift',
};

export const entryIcon = (kind: EntryKind): IconName => ICONS[kind];

export function entryTitle(entry: {
  readonly kind: EntryKind;
  readonly subject: string | null;
}): string {
  return t.statement.kinds[entry.kind](entry.subject);
}

const NOTICE_ICONS: Readonly<Record<NotificationDto['kind'], IconName>> = {
  welcome: 'star',
  task_reward: 'gift',
  transfer_in: 'arrowIn',
  transfer_out: 'arrowOut',
  security: 'shield',
};

export const notificationIcon = (kind: NotificationDto['kind']): IconName => NOTICE_ICONS[kind];
