import { duration } from './format.ts';

/** الباقي حتى موعد بالكلام: «3 ساعات و10 دقائق». */
export const leftUntil = (iso: string, now: Date): string =>
  duration(Math.max(0, (new Date(iso).getTime() - now.getTime()) / 1_000));

export const isPast = (iso: string, now: Date): boolean => new Date(iso).getTime() <= now.getTime();
