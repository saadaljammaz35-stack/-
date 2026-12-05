'use client';
import { useFetch } from './useFetch';
import type { datasetsSummary, datasetDetail, solarService } from '@/lib/server/app-services';
import type { WeatherSnapshot, ServicePoint } from '@/types/domain';

export type DatasetSummary = ReturnType<typeof datasetsSummary>[number];
export type DatasetDetail = ReturnType<typeof datasetDetail>;
export type SolarInfo = ReturnType<typeof solarService>;
export type ServiceWithDistance = ServicePoint & { straightLineDistanceMeters: number | null };

export function useDatasets() {
  return useFetch<{ datasets: DatasetSummary[] }>('/api/datasets', 5 * 60_000);
}

export function useDatasetSummary(id: string): DatasetSummary | null {
  const { data } = useDatasets();
  return data?.datasets.find((d) => d.id === id) ?? null;
}

export function useDatasetDetail(id: string | null) {
  return useFetch<DatasetDetail>(id ? `/api/datasets/${encodeURIComponent(id)}` : null, 5 * 60_000);
}

export function useWeather(lat: number | null, lng: number | null) {
  return useFetch<WeatherSnapshot>(lat !== null && lng !== null ? `/api/weather?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}` : null, 10 * 60_000);
}

export function useSolar(lat: number | null, lng: number | null, timeIso: string | null) {
  const q = lat !== null && lng !== null ? `/api/solar?lat=${lat}&lng=${lng}${timeIso ? `&time=${encodeURIComponent(timeIso)}` : ''}` : null;
  return useFetch<SolarInfo>(q, 60_000);
}

export function useServices(datasetId: string, type: string | null, pos: { lat: number; lng: number } | null) {
  const params = new URLSearchParams({ datasetId });
  if (type) params.set('type', type);
  if (pos) {
    params.set('lat', pos.lat.toFixed(5));
    params.set('lng', pos.lng.toFixed(5));
  }
  return useFetch<{ datasetId: string; datasetMode: 'real' | 'demo'; services: ServiceWithDistance[]; source: string; attribution: string }>(`/api/services?${params.toString()}`, 30_000);
}
