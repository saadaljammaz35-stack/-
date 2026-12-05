import type { Dataset, GraphEdge } from '@/types/domain';
import { prepareGraph, type PreparedGraph } from '@/engines/routing/graph';
import { buildObstacleIndex, DEFAULT_SHADOW_CONFIG, type ObstacleIndex, type ShadowConfig } from '@/engines/shadows/obstacles';

/** Dataset with all spatial indices built once (graph, edge R-tree, obstacle R-tree). */
export interface PreparedDataset {
  dataset: Dataset;
  graph: PreparedGraph;
  index: ObstacleIndex;
  edgesById: Map<string, GraphEdge>;
  preparedAtMs: number;
  preparationTimeMs: number;
}

export function prepareDataset(dataset: Dataset, shadowConfig: ShadowConfig = DEFAULT_SHADOW_CONFIG): PreparedDataset {
  const t = performance.now();
  const graph = prepareGraph(dataset);
  const index = buildObstacleIndex(dataset, shadowConfig);
  return {
    dataset,
    graph,
    index,
    edgesById: new Map(dataset.edges.map((e) => [e.id, e])),
    preparedAtMs: Date.now(),
    preparationTimeMs: performance.now() - t,
  };
}
