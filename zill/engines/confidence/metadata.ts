/**
 * Build-time dataset metadata (import and generation scripts, validation): content hash and
 * counted fields. Uses Node's crypto, so it is kept out of the runtime engines that also run
 * inside the iOS app.
 */
import { createHash } from 'node:crypto';
import type { Dataset, DatasetMetadata } from '@/types/domain';
import { assessDataset, type QualityReport } from './index';

/** Deterministic content hash of the dataset layers (metadata excluded). */
export function datasetVersion(ds: Pick<Dataset, 'buildings' | 'canopies' | 'edges' | 'nodes' | 'services' | 'places'>): string {
  const h = createHash('sha256');
  h.update(JSON.stringify([ds.buildings, ds.canopies, ds.edges, ds.nodes, ds.services, ds.places]));
  return h.digest('hex').slice(0, 16);
}

/** Fill the counted fields of a metadata object from the data itself. */
export function withComputedMetadata(meta: Omit<DatasetMetadata, keyof QualityReport | 'version' | 'coverage'> & Partial<DatasetMetadata>, ds: Omit<Dataset, 'metadata'>): DatasetMetadata {
  const q = assessDataset(ds);
  return {
    ...(meta as DatasetMetadata),
    buildingCount: q.buildingCount,
    canopyCount: q.canopyCount,
    pathCount: q.pathCount,
    nodeCount: q.nodeCount,
    serviceCount: q.serviceCount,
    knownHeightsCount: q.knownHeightsCount,
    estimatedHeightsCount: q.estimatedHeightsCount,
    unknownHeightsCount: q.unknownHeightsCount,
    coverage: q.coverage,
    version: datasetVersion(ds),
  };
}
