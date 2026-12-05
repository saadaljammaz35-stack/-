/**
 * Graph search: Dijkstra / A* (static costs), Yen's K-shortest loopless paths,
 * and a time-dependent label-setting search for shade-aware candidates.
 */
import type { RoutingGraph, Traversal, PreparedEdge } from './graph';

export class MinHeap<T> {
  private readonly items: { k: number; v: T }[] = [];
  get size(): number {
    return this.items.length;
  }
  push(k: number, v: T): void {
    const a = this.items;
    a.push({ k, v });
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if ((a[p] as { k: number }).k <= k) break;
      [a[p], a[i]] = [a[i] as { k: number; v: T }, a[p] as { k: number; v: T }];
      i = p;
    }
  }
  pop(): { k: number; v: T } | undefined {
    const a = this.items;
    if (a.length === 0) return undefined;
    const top = a[0];
    const last = a.pop() as { k: number; v: T };
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && (a[l] as { k: number }).k < (a[m] as { k: number }).k) m = l;
        if (r < a.length && (a[r] as { k: number }).k < (a[m] as { k: number }).k) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i] as { k: number; v: T }, a[m] as { k: number; v: T }];
        i = m;
      }
    }
    return top;
  }
}

export interface Path {
  nodes: string[];
  traversals: Traversal[];
  cost: number;
}

export interface SearchOptions {
  /** Static cost of traversing an edge; return null to forbid it. */
  edgeCost: (e: PreparedEdge, reversed: boolean) => number | null;
  /** Admissible lower bound of the remaining cost from a node, or omitted for Dijkstra. */
  heuristic?: (nodeId: string) => number;
  excludedTraversals?: Set<string>;
  excludedNodes?: Set<string>;
}

export const traversalKey = (t: Traversal) => `${t.edgeId}|${t.reversed ? 1 : 0}`;

/** Dijkstra (or A* with `heuristic`). Returns null when the target is unreachable. */
export function shortestPath(graph: RoutingGraph, source: string, target: string, opts: SearchOptions): Path | null {
  const dist = new Map<string, number>([[source, 0]]);
  const prev = new Map<string, { node: string; t: Traversal }>();
  const done = new Set<string>();
  const heap = new MinHeap<string>();
  heap.push(opts.heuristic ? opts.heuristic(source) : 0, source);
  while (heap.size) {
    const top = heap.pop() as { k: number; v: string };
    const u = top.v;
    if (done.has(u)) continue;
    done.add(u);
    if (u === target) break;
    const du = dist.get(u) as number;
    for (const adj of graph.neighbors(u)) {
      if (opts.excludedNodes?.has(adj.to)) continue;
      const t: Traversal = { edgeId: adj.edgeId, reversed: adj.reversed };
      if (opts.excludedTraversals?.has(traversalKey(t))) continue;
      const c = opts.edgeCost(graph.getEdge(adj.edgeId), adj.reversed);
      if (c === null || !Number.isFinite(c)) continue;
      const nd = du + c;
      if (nd < (dist.get(adj.to) ?? Infinity) - 1e-12) {
        dist.set(adj.to, nd);
        prev.set(adj.to, { node: u, t });
        heap.push(nd + (opts.heuristic ? opts.heuristic(adj.to) : 0), adj.to);
      }
    }
  }
  if (!dist.has(target) || !done.has(target)) return null;
  const nodes: string[] = [target];
  const traversals: Traversal[] = [];
  let cur = target;
  while (cur !== source) {
    const p = prev.get(cur);
    if (!p) return null;
    traversals.push(p.t);
    nodes.push(p.node);
    cur = p.node;
  }
  return { nodes: nodes.reverse(), traversals: traversals.reverse(), cost: dist.get(target) as number };
}

function pathCost(graph: RoutingGraph, p: Traversal[], cost: SearchOptions['edgeCost']): number {
  let c = 0;
  for (const t of p) {
    const v = cost(graph.getEdge(t.edgeId), t.reversed);
    if (v === null) return Infinity;
    c += v;
  }
  return c;
}

const pathKey = (p: Path) => p.traversals.map(traversalKey).join('>');

/** Yen's algorithm: up to K loopless shortest paths in increasing cost order. */
export function yenKShortest(graph: RoutingGraph, source: string, target: string, k: number, opts: SearchOptions): Path[] {
  const first = shortestPath(graph, source, target, opts);
  if (!first) return [];
  const A: Path[] = [first];
  const B: Path[] = [];
  const seen = new Set<string>([pathKey(first)]);
  for (let kk = 1; kk < k; kk++) {
    const last = A[kk - 1] as Path;
    for (let i = 0; i < last.nodes.length - 1; i++) {
      const spur = last.nodes[i] as string;
      const rootNodes = last.nodes.slice(0, i + 1);
      const rootTr = last.traversals.slice(0, i);
      const excludedTraversals = new Set(opts.excludedTraversals ?? []);
      for (const p of A) {
        if (p.nodes.length > i && p.nodes.slice(0, i + 1).every((n, j) => n === rootNodes[j])) {
          const t = p.traversals[i];
          if (t) excludedTraversals.add(traversalKey(t));
        }
      }
      const excludedNodes = new Set(opts.excludedNodes ?? []);
      for (const n of rootNodes.slice(0, -1)) excludedNodes.add(n);
      const spurPath = shortestPath(graph, spur, target, { ...opts, excludedTraversals, excludedNodes });
      if (!spurPath) continue;
      const total: Path = {
        nodes: [...rootNodes.slice(0, -1), ...spurPath.nodes],
        traversals: [...rootTr, ...spurPath.traversals],
        cost: 0,
      };
      total.cost = pathCost(graph, total.traversals, opts.edgeCost);
      const key = pathKey(total);
      if (!seen.has(key)) {
        seen.add(key);
        B.push(total);
      }
    }
    if (B.length === 0) break;
    B.sort((a, b) => a.cost - b.cost || pathKey(a).localeCompare(pathKey(b)));
    A.push(B.shift() as Path);
  }
  return A;
}

export interface TimeDependentOptions {
  /** Cost and duration of traversing an edge entered at `entryOffsetSeconds` after departure. */
  edge: (e: PreparedEdge, reversed: boolean, entryOffsetSeconds: number) => { cost: number; durationSeconds: number } | null;
  heuristic?: (nodeId: string) => number;
}

/**
 * Time-dependent label-setting search (one label per node). Edge costs depend on
 * the arrival time at the edge, so this is a HEURISTIC: it is not guaranteed to
 * find the optimum of the time-dependent problem. Its output is only used as a
 * candidate; every candidate is then evaluated exactly by the Exposure Engine.
 */
export function timeDependentSearch(graph: RoutingGraph, source: string, target: string, opts: TimeDependentOptions): Path | null {
  const label = new Map<string, { cost: number; time: number }>([[source, { cost: 0, time: 0 }]]);
  const prev = new Map<string, { node: string; t: Traversal }>();
  const done = new Set<string>();
  const heap = new MinHeap<string>();
  heap.push(opts.heuristic ? opts.heuristic(source) : 0, source);
  while (heap.size) {
    const u = (heap.pop() as { k: number; v: string }).v;
    if (done.has(u)) continue;
    done.add(u);
    if (u === target) break;
    const lu = label.get(u) as { cost: number; time: number };
    for (const adj of graph.neighbors(u)) {
      if (done.has(adj.to)) continue;
      const r = opts.edge(graph.getEdge(adj.edgeId), adj.reversed, lu.time);
      if (!r) continue;
      const nc = lu.cost + r.cost;
      const cur = label.get(adj.to);
      if (!cur || nc < cur.cost - 1e-12) {
        label.set(adj.to, { cost: nc, time: lu.time + r.durationSeconds });
        prev.set(adj.to, { node: u, t: { edgeId: adj.edgeId, reversed: adj.reversed } });
        heap.push(nc + (opts.heuristic ? opts.heuristic(adj.to) : 0), adj.to);
      }
    }
  }
  if (!done.has(target)) return null;
  const nodes = [target];
  const traversals: Traversal[] = [];
  let cur = target;
  while (cur !== source) {
    const p = prev.get(cur);
    if (!p) return null;
    traversals.push(p.t);
    nodes.push(p.node);
    cur = p.node;
  }
  return { nodes: nodes.reverse(), traversals: traversals.reverse(), cost: (label.get(target) as { cost: number }).cost };
}
