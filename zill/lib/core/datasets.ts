/**
 * Dataset registry (platform-neutral). Where the dataset files come from is a pluggable
 * source installed by the platform:
 *   - server: `services/datasets/registry.ts` reads `data/demo/*.json` and `data/real/*.json` from disk;
 *   - device (iOS build): `lib/device/datasets.ts` loads the same files bundled into the app.
 *
 * Prepared datasets (projection, graph, obstacle index) are cached per process / worker.
 */
import type { Dataset, DatasetMetadata, DatasetMode } from '@/types/domain';
import { prepareDataset, type PreparedDataset } from '@/engines/adaptive/prepared';
import { ApiError } from './errors';

export interface DatasetEntry {
  id: string;
  mode: DatasetMode;
}

export interface DatasetSource {
  /** Installed datasets, in a stable order (demo first, then real; by id). */
  entries(): DatasetEntry[];
  /** Synchronous read of one installed dataset. */
  read(id: string): Dataset;
}

const g = globalThis as unknown as {
  __zillDatasets?: { source: DatasetSource | null; raw: Map<string, Dataset>; prepared: Map<string, PreparedDataset> };
};
const state = (g.__zillDatasets ??= { source: null, raw: new Map(), prepared: new Map() });

/** Install the platform's dataset source (once per process; a later call replaces it and clears caches). */
export function installDatasetSource(source: DatasetSource): void {
  if (state.source === source) return;
  state.source = source;
  state.raw.clear();
  state.prepared.clear();
}

function source(): DatasetSource {
  if (!state.source) throw new Error('No dataset source installed');
  return state.source;
}

export function listDatasetIds(): DatasetEntry[] {
  return source()
    .entries()
    .map(({ id, mode }) => ({ id, mode }));
}

export function getDataset(id: string): Dataset {
  const cached = state.raw.get(id);
  if (cached) return cached;
  const entry = source()
    .entries()
    .find((e) => e.id === id);
  if (!entry) throw new ApiError('NOT_FOUND', `Unknown dataset '${id}'`);
  const ds = source().read(id);
  if (ds.metadata.id !== id || ds.metadata.mode !== entry.mode) {
    throw new Error(`Dataset '${id}' declares id=${ds.metadata.id} mode=${ds.metadata.mode}`);
  }
  state.raw.set(id, ds);
  return ds;
}

export function getPrepared(id: string): PreparedDataset {
  const hit = state.prepared.get(id);
  if (hit) return hit;
  const p = prepareDataset(getDataset(id));
  state.prepared.set(id, p);
  return p;
}

export function listMetadata(): DatasetMetadata[] {
  return listDatasetIds().map((e) => getDataset(e.id).metadata);
}

export function defaultDatasetId(mode: DatasetMode = 'demo'): string {
  const all = listDatasetIds();
  const e = all.find((x) => x.mode === mode) ?? all[0];
  if (!e) throw new ApiError('NOT_FOUND', 'No dataset installed');
  return e.id;
}
