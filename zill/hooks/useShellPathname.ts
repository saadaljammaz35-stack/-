'use client';
import { usePathname } from 'next/navigation';
import { DEVICE_BUILD } from '@/lib/client/api-transport';
import { useHydrated } from './useFetch';

/**
 * Pathname for the app shell (active navigation item, full-bleed layout).
 *
 * iOS build: the app's asset handler answers every client route with the HTML of `/`, so while
 * React hydrates that HTML the shell must render as it did for `/`; the real path applies right
 * after hydration (and the home page then hands the URL to the router).
 */
export function useShellPathname(): string {
  const path = usePathname() ?? '/';
  const hydrated = useHydrated();
  return DEVICE_BUILD && !hydrated ? '/' : path;
}
