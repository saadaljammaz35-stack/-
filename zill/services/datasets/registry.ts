/**
 * Server-side dataset source. Datasets are versioned JSON files under `data/`:
 *   data/demo/*.json  → Research Demo Mode (simulated)
 *   data/real/*.json  → Real Data Mode (OpenStreetMap imports)
 * Import reports (`*.import-report.json`) and raw extracts (`raw/`) are not datasets.
 *
 * Importing this module installs the file-system source into the neutral registry
 * (`lib/core/datasets.ts`) and re-exports it.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import type { Dataset, DatasetMode } from '@/types/domain';
import { installDatasetSource, type DatasetSource } from '@/lib/core/datasets';

export { listDatasetIds, getDataset, getPrepared, listMetadata, defaultDatasetId } from '@/lib/core/datasets';

export const DATA_DIR = path.join(process.cwd(), 'data');

interface FileEntry {
  id: string;
  mode: DatasetMode;
  file: string;
}

/** List dataset files on disk (also used to check the device bundle lists the same datasets). */
export function scanDatasetFiles(): FileEntry[] {
  const out: FileEntry[] = [];
  for (const mode of ['demo', 'real'] as const) {
    const dir = path.join(process.cwd(), 'data', mode);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).sort()) {
      if (!f.endsWith('.json') || f.endsWith('.import-report.json')) continue;
      out.push({ id: f.replace(/\.json$/, ''), mode, file: path.join(dir, f) });
    }
  }
  return out;
}

let entries: FileEntry[] | null = null;
const files = (): FileEntry[] => (entries ??= scanDatasetFiles());

export const fileDatasetSource: DatasetSource = {
  entries: files,
  read(id) {
    const e = files().find((x) => x.id === id);
    if (!e) throw new Error(`No dataset file for '${id}'`);
    return JSON.parse(readFileSync(e.file, 'utf8')) as Dataset;
  },
};

installDatasetSource(fileDatasetSource);
