import type { PhoneSettingsDto, Wallpaper } from '@sumu/contracts';
import { cosmeticOf } from '@sumu/economy';
import { useQuery } from '@tanstack/react-query';
import { homeQuery } from './queries.ts';

type Looks = PhoneSettingsDto['looks'];
const PLAIN: Looks = { card: null, theme: null, icons: null };

/** شكل البطاقة والخلفية والأيقونات اللي لابسها اللاعب. يقرأ المحفوظ بس، فما يطلب شي قبل الدخول. */
export function useLooks(): Looks {
  return useQuery({ ...homeQuery, enabled: false }).data?.phone.looks ?? PLAIN;
}

/** خلفية الجوال اللي اختارها، أو null للشكل الأصلي. */
export function useWallpaper(): Wallpaper | null {
  return useQuery({ ...homeQuery, enabled: false }).data?.phone.wallpaper ?? null;
}

/** لون خلفية الثيم، أو null للشكل الأصلي. */
export function useThemePaper(): string | null {
  const { theme } = useLooks();
  return theme === null ? null : (cosmeticOf(theme)?.colours[0] ?? null);
}
