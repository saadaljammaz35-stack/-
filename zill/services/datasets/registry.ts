/**
 * Server-side dataset registry. Datasets are versioned JSON files under `data/`:
 *   data/demo/*.json  → Research Demo Mode (simulated)
 *   data/real/*.json  → Real Data Mode (OpenStreetMap imports)
 * Import reports (`*.import-report.json`) and raw extracts (`raw/`) are not datasets.
 *
 * Prepared datasets (projection, graph, obstacle index) are cached per process.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import type { Dataset, DatasetMetadata, DatasetMode } from '@/types/domain';
import { prepareDataset, type PreparedDataset } from '@/engines/adaptive/prepared';
import { ApiError } from '@/lib/server/http';

export const DATA_DIR = path.join(process.cwd(), 'data');

interface Entry {
  id: string;
  mode: DatasetMode;
  file: string;
}

const g = globalThis as unknown as {
  __zillDatasets?: { entries: Entry[] | null; raw: Map<string, Dataset>; prepared: Map<string, PreparedDataset> };
};
const state = (g.__zillDatasets ??= { entries: null, raw: new Map(), prepared: new Map() });

function scan(): Entry[] {
  if (state.entries) return state.entries;
  const out: Entry[] = [];
  for (const mode of ['demo', 'real'] as const) {
    const dir = path.join(DATA_DIR, mode);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).sort()) {
      if (!f.endsWith('.json') || f.endsWith('.import-report.json')) continue;
      out.push({ id: f.replace(/\.json$/, ''), mode, file: path.join(dir, f) });
    }
  }
  state.entries = out;
  return out;
}

export function listDatasetIds(): { id: string; mode: DatasetMode }[] {
  return scan().map(({ id, mode }) => ({ id, mode }));
}

export function getDataset(id: string): Dataset {
  const cached = state.raw.get(id);
  if (cached) return cached;
  const entry = scan().find((e) => e.id === id);
  if (!entry) throw new ApiError('NOT_FOUND', `Unknown dataset '${id}'`);
  const ds = JSON.parse(readFileSync(entry.file, 'utf8')) as Dataset;
  if (ds.metadata.id !== id || ds.metadata.mode !== entry.mode) {
    throw new Error(`Dataset file ${entry.file} declares id=${ds.metadata.id} mode=${ds.metadata.mode}`);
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
  return scan().map((e) => getDataset(e.id).metadata);
}

export function defaultDatasetId(mode: DatasetMode = 'demo'): string {
  const e = scan().find((x) => x.mode === mode) ?? scan()[0];
  if (!e) throw new ApiError('NOT_FOUND', 'No dataset installed');
  return e.id;
}
