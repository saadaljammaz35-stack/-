/**
 * Datasets bundled into the iOS build. The same JSON files as the server reads from `data/`
 * (a unit test checks this list against the files on disk). Loaded lazily as separate chunks.
 */
import type { Dataset, DatasetMode } from '@/types/domain';

export interface BundledDataset {
  id: string;
  mode: DatasetMode;
  load(): Promise<Dataset>;
}

const asDataset = (m: { default: unknown }): Dataset => m.default as Dataset;

export const BUNDLED_DATASETS: BundledDataset[] = [
  { id: 'demo-district', mode: 'demo', load: () => import('@/data/demo/demo-district.json').then(asDataset) },
  { id: 'makkah-haram-south', mode: 'real', load: () => import('@/data/real/makkah-haram-south.json').then(asDataset) },
];
