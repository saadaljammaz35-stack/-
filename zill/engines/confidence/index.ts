/**
 * ZILL Data Quality Engine.
 *
 * Every number here is COUNTED from the dataset. There is no "confidence score":
 * the system reports how complete the inputs are (e.g. share of buildings with a
 * source-reported height), never an invented accuracy percentage.
 */
import { createHash } from 'node:crypto';
import type { DataCoverage, DataQualityClass, Dataset, DatasetMetadata } from '@/types/domain';

export interface QualityReport {
  coverage: DataCoverage;
  buildingCount: number;
  canopyCount: number;
  pathCount: number;
  nodeCount: number;
  serviceCount: number;
  knownHeightsCount: number;
  estimatedHeightsCount: number;
  unknownHeightsCount: number;
  qualityHistogram: { buildings: Record<DataQualityClass, number>; edges: Record<DataQualityClass, number>; services: Record<DataQualityClass, number> };
  issues: { code: string; count: number }[];
}

const zero = (): Record<DataQualityClass, number> => ({ MEASURED: 0, SOURCE_REPORTED: 0, ESTIMATED: 0, SIMULATED: 0, UNKNOWN: 0 });

export function assessDataset(ds: Pick<Dataset, 'buildings' | 'canopies' | 'edges' | 'nodes' | 'services'>): QualityReport {
  const hb = zero();
  const he = zero();
  const hs = zero();
  let known = 0;
  let estimated = 0;
  let unknown = 0;
  for (const b of ds.buildings) {
    hb[b.heightMeters === null ? 'UNKNOWN' : b.heightQuality]++;
    if (b.heightMeters === null) unknown++;
    else if (b.heightQuality === 'ESTIMATED') estimated++;
    else known++;
  }
  let total = 0;
  let wheel = 0;
  let surf = 0;
  let cov = 0;
  for (const e of ds.edges) {
    he[e.dataQuality]++;
    total += e.distanceMeters;
    if (e.wheelchairStatus !== 'UNKNOWN') wheel += e.distanceMeters;
    if (e.surface) surf += e.distanceMeters;
    if (e.coveredStatus !== 'UNKNOWN') cov += e.distanceMeters;
  }
  for (const s of ds.services) hs[s.quality]++;
  const n = Math.max(1, ds.buildings.length);
  const issues: QualityReport['issues'] = [];
  if (unknown > 0) issues.push({ code: 'BUILDING_HEIGHT_UNKNOWN', count: unknown });
  if (estimated > 0) issues.push({ code: 'BUILDING_HEIGHT_ESTIMATED_FROM_LEVELS', count: estimated });
  const unknownCanopies = ds.canopies.filter((c) => c.heightMeters === null).length;
  if (unknownCanopies > 0) issues.push({ code: 'CANOPY_HEIGHT_UNKNOWN', count: unknownCanopies });
  const wheelUnknownEdges = ds.edges.filter((e) => e.wheelchairStatus === 'UNKNOWN').length;
  if (wheelUnknownEdges > 0) issues.push({ code: 'WHEELCHAIR_STATUS_UNKNOWN', count: wheelUnknownEdges });
  return {
    coverage: {
      buildingHeightKnownRatio: ds.buildings.length ? known / n : 0,
      buildingHeightEstimatedRatio: ds.buildings.length ? estimated / n : 0,
      buildingHeightUnknownRatio: ds.buildings.length ? unknown / n : 0,
      networkLengthMeters: Math.round(total),
      wheelchairKnownLengthRatio: total ? wheel / total : 0,
      surfaceKnownLengthRatio: total ? surf / total : 0,
      coveredKnownLengthRatio: total ? cov / total : 0,
    },
    buildingCount: ds.buildings.length,
    canopyCount: ds.canopies.length,
    pathCount: ds.edges.length,
    nodeCount: ds.nodes.length,
    serviceCount: ds.services.length,
    knownHeightsCount: known,
    estimatedHeightsCount: estimated,
    unknownHeightsCount: unknown,
    qualityHistogram: { buildings: hb, edges: he, services: hs },
    issues,
  };
}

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
