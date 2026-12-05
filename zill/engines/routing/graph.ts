/**
 * Pedestrian graph preparation, snapping and request-level virtual edges.
 *
 * Topology comes ONLY from shared node ids: two ways that cross visually (e.g. a
 * bridge over a road) are not connected unless the source data shares a node.
 */
import RBush from 'rbush';
import type { Dataset, GraphEdge, GraphNode } from '@/types/domain';
import { createLocalProjection, type LocalProjection, type XY } from '@/lib/projections/local';
import { bboxOfRings, closestOnPolyline, polylineLength, slicePolyline, type BBox } from '@/lib/geo/planar';
import { EXPOSURE, STEPS_SPEED_FACTOR } from '@/lib/constants/engine';

export interface EdgeSample {
  /** Distance of the sample centre from the edge start (from-node side). */
  along: number;
  xy: XY;
}

export interface PreparedEdge {
  id: string;
  /** Id of the dataset edge this (possibly virtual, partial) edge belongs to. */
  parentEdgeId: string;
  edge: GraphEdge;
  from: string;
  to: string;
  line: XY[];
  lengthMeters: number;
  bbox: BBox;
  /** Sample centres at ≤ spacing intervals; each sample covers lengthMeters / n. */
  samples: EdgeSample[];
  sampleLength: number;
  virtual: boolean;
  /** true = can only be traversed from→to. */
  directed: boolean;
}

export interface Traversal {
  edgeId: string;
  reversed: boolean;
}

export interface Adjacent {
  edgeId: string;
  reversed: boolean;
  to: string;
}

export interface RoutingGraph {
  projection: LocalProjection;
  getEdge(id: string): PreparedEdge;
  hasEdge(id: string): boolean;
  neighbors(nodeId: string): Adjacent[];
  nodeXY(nodeId: string): XY;
  hasNode(nodeId: string): boolean;
}

export interface PreparedGraph extends RoutingGraph {
  nodes: Map<string, { node: GraphNode; xy: XY }>;
  edges: Map<string, PreparedEdge>;
  adjacency: Map<string, Adjacent[]>;
  edgeTree: RBush<BBox & { edgeId: string }>;
}

export function sampleLine(line: XY[], length: number, spacing: number): { samples: EdgeSample[]; sampleLength: number } {
  const n = Math.max(1, Math.ceil(length / spacing));
  const step = length / n;
  const samples: EdgeSample[] = [];
  let acc = 0;
  let seg = 0;
  // Walk the polyline once.
  const segLens: number[] = [];
  for (let i = 1; i < line.length; i++) segLens.push(Math.hypot((line[i] as XY)[0] - (line[i - 1] as XY)[0], (line[i] as XY)[1] - (line[i - 1] as XY)[1]));
  for (let k = 0; k < n; k++) {
    const d = (k + 0.5) * step;
    while (seg < segLens.length - 1 && acc + (segLens[seg] as number) < d) {
      acc += segLens[seg] as number;
      seg++;
    }
    const a = line[seg] as XY;
    const b = (line[seg + 1] ?? a) as XY;
    const sl = segLens[seg] ?? 0;
    const t = sl === 0 ? 0 : Math.min(1, Math.max(0, (d - acc) / sl));
    samples.push({ along: d, xy: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] });
  }
  return { samples, sampleLength: step };
}

function prepareEdge(
  id: string,
  parent: GraphEdge,
  from: string,
  to: string,
  line: XY[],
  virtual: boolean,
  directed: boolean,
  spacing: number,
): PreparedEdge {
  const lengthMeters = Math.max(polylineLength(line), 0.01);
  const { samples, sampleLength } = sampleLine(line, lengthMeters, spacing);
  return {
    id,
    parentEdgeId: parent.id,
    edge: parent,
    from,
    to,
    line,
    lengthMeters,
    bbox: bboxOfRings([line]),
    samples,
    sampleLength,
    virtual,
    directed,
  };
}

export function prepareGraph(dataset: Dataset, spacing: number = EXPOSURE.sampleSpacingMeters): PreparedGraph {
  const projection = createLocalProjection(dataset.metadata.origin);
  const nodes = new Map<string, { node: GraphNode; xy: XY }>();
  for (const n of dataset.nodes) nodes.set(n.id, { node: n, xy: projection.toLocal([n.lng, n.lat]) });
  const edges = new Map<string, PreparedEdge>();
  const adjacency = new Map<string, Adjacent[]>();
  const push = (k: string, a: Adjacent) => {
    const l = adjacency.get(k);
    if (l) l.push(a);
    else adjacency.set(k, [a]);
  };
  for (const e of dataset.edges) {
    if (!nodes.has(e.fromNodeId) || !nodes.has(e.toNodeId)) continue;
    const line = e.geometry.map((c) => projection.toLocal(c));
    const pe = prepareEdge(e.id, e, e.fromNodeId, e.toNodeId, line, false, e.onewayForPedestrians, spacing);
    edges.set(e.id, pe);
    push(e.fromNodeId, { edgeId: e.id, reversed: false, to: e.toNodeId });
    if (!e.onewayForPedestrians) push(e.toNodeId, { edgeId: e.id, reversed: true, to: e.fromNodeId });
  }
  const edgeTree = new RBush<BBox & { edgeId: string }>();
  edgeTree.load([...edges.values()].map((e) => ({ ...e.bbox, edgeId: e.id })));
  return {
    projection,
    nodes,
    edges,
    adjacency,
    edgeTree,
    getEdge(id) {
      const e = edges.get(id);
      if (!e) throw new Error(`unknown edge ${id}`);
      return e;
    },
    hasEdge: (id) => edges.has(id),
    neighbors: (id) => adjacency.get(id) ?? [],
    nodeXY(id) {
      const n = nodes.get(id);
      if (!n) throw new Error(`unknown node ${id}`);
      return n.xy;
    },
    hasNode: (id) => nodes.has(id),
  };
}

export function traversalLine(e: PreparedEdge, reversed: boolean): XY[] {
  return reversed ? [...e.line].reverse() : e.line;
}

/** Speed on an edge in the direction of travel. Tobler-style factor only where slope is known. */
export function edgeSpeed(e: PreparedEdge, reversed: boolean, baseSpeed: number): number {
  let v = baseSpeed;
  if (e.edge.isSteps) v *= STEPS_SPEED_FACTOR;
  if (e.edge.slopePercent !== null && !e.edge.isSteps) {
    const s = ((reversed ? -1 : 1) * e.edge.slopePercent) / 100;
    v *= Math.exp(-3.5 * Math.abs(s + 0.05)) / Math.exp(-3.5 * 0.05);
  }
  return Math.max(0.05, v);
}

export interface SnapResult {
  edgeId: string;
  along: number;
  point: XY;
  distanceMeters: number;
}

export function snapToGraph(graph: PreparedGraph, xy: XY, maxDistance: number, isAllowed: (edgeId: string) => boolean): SnapResult | null {
  const hits = graph.edgeTree.search({ minX: xy[0] - maxDistance, minY: xy[1] - maxDistance, maxX: xy[0] + maxDistance, maxY: xy[1] + maxDistance });
  let best: SnapResult | null = null;
  for (const h of hits) {
    if (!isAllowed(h.edgeId)) continue;
    const e = graph.getEdge(h.edgeId);
    const c = closestOnPolyline(xy, e.line);
    if (c.distance <= maxDistance && (!best || c.distance < best.distanceMeters - 1e-9 || (Math.abs(c.distance - best.distanceMeters) < 1e-9 && e.id < best.edgeId)))
      best = { edgeId: e.id, along: c.along, point: c.point, distanceMeters: c.distance };
  }
  return best;
}

export const ORIGIN_NODE = '@origin';
export const DESTINATION_NODE = '@destination';

export interface VirtualPoint {
  id: string;
  snap: SnapResult;
}

/**
 * Overlay that adds snapped points (origin, destination, rest stop…) as virtual
 * nodes, connected in both directions through partial copies of the edge they
 * were snapped to. The base graph is never mutated.
 */
export function withVirtualPoints(base: PreparedGraph, points: VirtualPoint[], spacing: number = EXPOSURE.sampleSpacingMeters): RoutingGraph {
  const vEdges = new Map<string, PreparedEdge>();
  const vAdj = new Map<string, Adjacent[]>();
  const vNodes = new Map<string, XY>(points.map((p) => [p.id, p.snap.point]));
  const add = (id: string, parent: PreparedEdge, from: string, to: string, line: XY[]) => {
    if (line.length < 2 || from === to) return;
    const pe = prepareEdge(id, parent.edge, from, to, line, true, true, spacing);
    vEdges.set(id, pe);
    const adj: Adjacent = { edgeId: id, reversed: false, to };
    const l = vAdj.get(from);
    if (l) l.push(adj);
    else vAdj.set(from, [adj]);
  };
  for (const p of points) {
    const e = base.getEdge(p.snap.edgeId);
    const d = p.snap.along;
    add(`${e.id}#${p.id}>to`, e, p.id, e.to, slicePolyline(e.line, d, e.lengthMeters));
    add(`${e.id}#from>${p.id}`, e, e.from, p.id, slicePolyline(e.line, 0, d));
    if (!e.directed) {
      add(`${e.id}#${p.id}>from`, e, p.id, e.from, slicePolyline(e.line, 0, d).reverse());
      add(`${e.id}#to>${p.id}`, e, e.to, p.id, slicePolyline(e.line, d, e.lengthMeters).reverse());
    }
  }
  for (const p of points)
    for (const q of points) {
      if (p === q || p.snap.edgeId !== q.snap.edgeId) continue;
      const e = base.getEdge(p.snap.edgeId);
      if (q.snap.along >= p.snap.along) add(`${e.id}#${p.id}>${q.id}`, e, p.id, q.id, slicePolyline(e.line, p.snap.along, q.snap.along));
      else if (!e.directed) add(`${e.id}#${p.id}>${q.id}`, e, p.id, q.id, slicePolyline(e.line, q.snap.along, p.snap.along).reverse());
    }

  return {
    projection: base.projection,
    getEdge(id) {
      return vEdges.get(id) ?? base.getEdge(id);
    },
    hasEdge: (id) => vEdges.has(id) || base.hasEdge(id),
    neighbors(nodeId) {
      const extra = vAdj.get(nodeId);
      const b = base.adjacency.get(nodeId) ?? [];
      return extra ? [...b, ...extra] : b;
    },
    nodeXY(id) {
      return vNodes.get(id) ?? base.nodeXY(id);
    },
    hasNode: (id) => vNodes.has(id) || base.hasNode(id),
  };
}
