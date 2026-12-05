'use client';
/**
 * Client state. Preferences live in localStorage ON THE DEVICE ONLY; the current
 * trip plan lives in sessionStorage. A position obtained from the device's
 * geolocation is never persisted.
 */
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { LngLat, UserPreferences } from '@/types/domain';
import type { Locale } from '@/locales/ar-najdi';
import type { RoutesResponse } from '@/lib/core/services';

export type PointSelection =
  | { kind: 'place'; placeId: string; name: { ar: string; en: string }; lngLat: LngLat }
  | { kind: 'myLocation'; lngLat: LngLat; accuracyMeters: number | null }
  | { kind: 'mapPick'; lngLat: LngLat };

export type Departure = { kind: 'now' } | { kind: 'at'; iso: string };
export type Theme = 'light' | 'dark';

export const DEFAULT_PREFERENCES: UserPreferences = {
  walkingSpeedPreset: 'normal',
  walkingSpeedMetersPerSecond: 1.2,
  routeMode: 'adaptive',
  maxTimeIncreasePct: 20,
  wheelchair: false,
  avoidSteps: false,
  avoidSteepSlopes: false,
  includeRestStop: false,
  restDwellMinutes: 3,
};

/** The iOS app opens on the real OpenStreetMap study area; the web build on the demo district. */
const APP_BUILD = process.env.NEXT_PUBLIC_ZILL_TARGET === 'device';
export const DEFAULT_DATASET_ID = APP_BUILD ? 'makkah-haram-south' : 'demo-district';

interface AppState {
  hydrated: boolean;
  locale: Locale;
  theme: Theme;
  datasetId: string;
  preferences: UserPreferences;
  origin: PointSelection | null;
  destination: PointSelection | null;
  departure: Departure;
  setLocale: (l: Locale) => void;
  setTheme: (t: Theme) => void;
  setDataset: (id: string) => void;
  setPreferences: (p: Partial<UserPreferences>) => void;
  resetPreferences: () => void;
  setOrigin: (p: PointSelection | null) => void;
  setDestination: (p: PointSelection | null) => void;
  swap: () => void;
  setDeparture: (d: Departure) => void;
}

export const useApp = create<AppState>()(
  persist(
    (set) => ({
      hydrated: false,
      locale: 'ar',
      theme: 'light',
      datasetId: DEFAULT_DATASET_ID,
      preferences: DEFAULT_PREFERENCES,
      origin: null,
      destination: null,
      departure: { kind: 'now' },
      setLocale: (locale) => set({ locale }),
      setTheme: (theme) => set({ theme }),
      // Switching dataset clears the trip: places of one dataset never leak into another mode.
      setDataset: (datasetId) => set({ datasetId, origin: null, destination: null }),
      setPreferences: (p) => set((s) => ({ preferences: { ...s.preferences, ...p } })),
      resetPreferences: () => set({ preferences: DEFAULT_PREFERENCES }),
      setOrigin: (origin) => set({ origin }),
      setDestination: (destination) => set({ destination }),
      swap: () => set((s) => ({ origin: s.destination, destination: s.origin })),
      setDeparture: (departure) => set({ departure }),
    }),
    {
      name: 'zill.preferences.v1',
      version: 2,
      // v2: in the iOS app, a stored demo dataset was v1's default; move it to the real data (and
      // clear the trip, whose places belong to the demo district). The web build keeps its choice.
      migrate: (persisted, version) => {
        const s = (persisted ?? {}) as Partial<AppState>;
        if (version < 2 && APP_BUILD && s.datasetId === 'demo-district') return { ...s, datasetId: DEFAULT_DATASET_ID, origin: null, destination: null };
        return s;
      },
      storage: createJSONStorage(() => localStorage),
      skipHydration: true,
      partialize: (s) => ({
        locale: s.locale,
        theme: s.theme,
        datasetId: s.datasetId,
        preferences: s.preferences,
        departure: s.departure,
        // Device positions are never persisted.
        origin: s.origin?.kind === 'myLocation' ? null : s.origin,
        destination: s.destination?.kind === 'myLocation' ? null : s.destination,
      }),
      onRehydrateStorage: () => () => {
        useApp.setState({ hydrated: true });
      },
    },
  ),
);

interface PlanState {
  plan: RoutesResponse | null;
  planKey: string | null;
  selectedRouteId: string | null;
  setPlan: (plan: RoutesResponse | null, key: string | null) => void;
  selectRoute: (id: string | null) => void;
}

export const usePlan = create<PlanState>()(
  persist(
    (set) => ({
      plan: null,
      planKey: null,
      selectedRouteId: null,
      setPlan: (plan, planKey) => set({ plan, planKey, selectedRouteId: plan?.recommendedRouteId ?? null }),
      selectRoute: (selectedRouteId) => set({ selectedRouteId }),
    }),
    { name: 'zill.plan.v1', storage: createJSONStorage(() => sessionStorage), skipHydration: true },
  ),
);
