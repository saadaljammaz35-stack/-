import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { prepareGraph, snapToGraph, withVirtualPoints, edgeSpeed, type PreparedEdge } from '@/engines/routing/graph';
import { shortestPath, yenKShortest, MinHeap } from '@/engines/routing/search';
import { buildEdgePolicy, isRestrictionActive, validateRoute } from '@/engines/safety';
import type { Dataset, RouteRestriction } from '@/types/domain';
import { dataset, graph } from '../helpers/synthetic';

const SPEED = 1.2;
const timeCost = (e: PreparedEdge, rev: boolean) => e.lengthMeters / edgeSpeed(e, rev, SPEED);
const distCost = (e: PreparedEdge) => e.lengthMeters;

// a ─(30 m, steps)─ b   and   a ─ c ─ b (2 × 21.2 m, flat)
const stepsGraph = () =>
  prepareGraph(
    dataset(
      graph({ a: [0, 0], b: [30, 0], c: [15, 15] }, [
        { id: 'steps', from: 'a', to: 'b', steps: true },
        { id: 'ac', from: 'a', to: 'c' },
        { id: 'cb', from: 'c', to: 'b' },
      ]),
    ),
  );

describe('MinHeap', () => {
  it('pops in priority order', () => {
    const h = new MinHeap<string>();
    [5, 1, 4, 2, 3].forEach((k) => h.push(k, `v${k}`));
    const out: string[] = [];
    while (h.size) out.push((h.pop() as { v: string }).v);
    expect(out).toEqual(['v1', 'v2', 'v3', 'v4', 'v5']);
  });
});

describe('Graph routing', () => {
  it('shortest (distance) takes the stairs, fastest (time) avoids them', () => {
    const g = stepsGraph();
    const s = shortestPath(g, 'a', 'b', { edgeCost: distCost });
    const f = shortestPath(g, 'a', 'b', { edgeCost: timeCost });
    expect(s?.traversals.map((t) => t.edgeId)).toEqual(['steps']);
    expect(f?.traversals.map((t) => t.edgeId)).toEqual(['ac', 'cb']);
    expect(f?.cost).toBeCloseTo((2 * Math.hypot(15, 15)) / SPEED, 6);
  });

  it('A* with an admissible heuristic returns the same cost as Dijkstra', () => {
    const ds = JSON.parse(readFileSync('data/demo/demo-district.json', 'utf8')) as Dataset;
    const g = prepareGraph(ds);
    const ids = [...g.adjacency.keys()].sort();
    for (let i = 0; i < ids.length; i += 5)
      for (let j = 1; j < ids.length; j += 7) {
        const s = ids[i] as string;
        const t = ids[j] as string;
        const target = g.nodeXY(t);
        const h = (n: string) => {
          const p = g.nodeXY(n);
          return Math.hypot(p[0] - target[0], p[1] - target[1]) / (SPEED * 1.2);
        };
        const d = shortestPath(g, s, t, { edgeCost: timeCost });
        const a = shortestPath(g, s, t, { edgeCost: timeCost, heuristic: h });
        expect(a === null).toBe(d === null);
        if (a && d) expect(a.cost).toBeCloseTo(d.cost, 6);
      }
  });

  it('closed edges are never used', () => {
    const g = stepsGraph();
    const policy = buildEdgePolicy(
      [...g.edges.values()].map((e) => e.edge),
      [restriction(['ac'], 'CLOSED')],
      new Date('2026-12-05T09:00:00Z'),
      { wheelchair: false, avoidSteps: false, avoidSteepSlopes: false },
    );
    const f = shortestPath(g, 'a', 'b', { edgeCost: (e, r) => (policy.isAllowed(e.parentEdgeId) ? timeCost(e, r) : null) });
    expect(f?.traversals.map((t) => t.edgeId)).toEqual(['steps']);
  });

  it('returns null when no path exists', () => {
    const g = prepareGraph(dataset(graph({ a: [0, 0], b: [10, 0], c: [100, 0], d: [110, 0] }, [
      { id: 'ab', from: 'a', to: 'b' },
      { id: 'cd', from: 'c', to: 'd' },
    ])));
    expect(shortestPath(g, 'a', 'd', { edgeCost: distCost })).toBeNull();
  });

  it('respects pedestrian one-way edges', () => {
    const g = prepareGraph(dataset(graph({ a: [0, 0], b: [50, 0] }, [{ id: 'ab', from: 'a', to: 'b', oneway: true }])));
    expect(shortestPath(g, 'a', 'b', { edgeCost: distCost })).not.toBeNull();
    expect(shortestPath(g, 'b', 'a', { edgeCost: distCost })).toBeNull();
  });

  it("Yen's K-shortest returns distinct loopless paths in non-decreasing cost", () => {
    const ds = JSON.parse(readFileSync('data/demo/demo-district.json', 'utf8')) as Dataset;
    const g = prepareGraph(ds);
    const paths = yenKShortest(g, 'n-320_0', 'n320_0', 6, { edgeCost: timeCost });
    expect(paths.length).toBe(6);
    const sigs = new Set<string>();
    for (let i = 0; i < paths.length; i++) {
      const p = paths[i];
      if (!p) throw new Error('missing');
      expect(new Set(p.nodes).size).toBe(p.nodes.length); // loopless
      sigs.add(p.traversals.map((t) => t.edgeId).join('>'));
      if (i > 0) expect(p.cost).toBeGreaterThanOrEqual((paths[i - 1] as typeof p).cost - 1e-9);
    }
    expect(sigs.size).toBe(6);
  });

  it('snap-to-graph rejects points too far from the network', () => {
    const g = stepsGraph();
    expect(snapToGraph(g, [15, -5], 75, () => true)?.edgeId).toBe('steps');
    expect(snapToGraph(g, [15, -500], 75, () => true)).toBeNull();
    // A disallowed edge is skipped for snapping.
    expect(snapToGraph(g, [15, -5], 75, (id) => id !== 'steps')?.edgeId).not.toBe('steps');
  });

  it('virtual origin/destination on the same edge are connected directly', () => {
    const g = prepareGraph(dataset(graph({ a: [0, 0], b: [100, 0] }, [{ id: 'ab', from: 'a', to: 'b' }])));
    const o = snapToGraph(g, [20, 3], 75, () => true);
    const d = snapToGraph(g, [70, -3], 75, () => true);
    if (!o || !d) throw new Error('snap failed');
    const vg = withVirtualPoints(g, [
      { id: '@o', snap: o },
      { id: '@d', snap: d },
    ]);
    const p = shortestPath(vg, '@o', '@d', { edgeCost: distCost });
    expect(p?.cost).toBeCloseTo(50, 6);
    const back = shortestPath(vg, '@d', '@o', { edgeCost: distCost });
    expect(back?.cost).toBeCloseTo(50, 6);
  });

  it('does not connect a footbridge to the street it crosses (no shared node)', () => {
    const ds = JSON.parse(readFileSync('data/demo/demo-district.json', 'utf8')) as Dataset;
    const fbNodes = new Set(ds.edges.filter((e) => e.id.startsWith('FB')).flatMap((e) => [e.fromNodeId, e.toNodeId]));
    const b0Nodes = new Set(ds.edges.filter((e) => e.id.startsWith('B0')).flatMap((e) => [e.fromNodeId, e.toNodeId]));
    for (const n of fbNodes) expect(b0Nodes.has(n)).toBe(false);
    // Walking from the bridge deck to the boulevard right below must use the bridge ends.
    const g = prepareGraph(ds);
    const o = snapToGraph(g, [100, -20], 75, () => true);
    const d = snapToGraph(g, [110, 1], 75, () => true);
    if (!o || !d) throw new Error('snap failed');
    expect(o.edgeId.startsWith('FB')).toBe(true);
    expect(d.edgeId.startsWith('B0')).toBe(true);
    const vg = withVirtualPoints(g, [
      { id: '@o', snap: o },
      { id: '@d', snap: d },
    ]);
    const p = shortestPath(vg, '@o', '@d', { edgeCost: distCost });
    expect(p).not.toBeNull();
    expect(p?.cost).toBeGreaterThan(150);
  });

  it('every route edge follows the street network (no shortcut through buildings)', () => {
    const ds = JSON.parse(readFileSync('data/demo/demo-district.json', 'utf8')) as Dataset;
    const g = prepareGraph(ds);
    const p = shortestPath(g, 'n-320_-210', 'n320_205', { edgeCost: distCost });
    if (!p) throw new Error('no path');
    // Consecutive traversals share nodes: the path is a connected chain of dataset edges.
    let node = 'n-320_-210';
    for (const t of p.traversals) {
      const e = g.getEdge(t.edgeId);
      expect(t.reversed ? e.to : e.from).toBe(node);
      node = t.reversed ? e.from : e.to;
    }
    expect(node).toBe('n320_205');
  });
});

describe('Safety Engine', () => {
  const g = stepsGraph();
  const edges = [...g.edges.values()].map((e) => e.edge);
  const dep = new Date('2026-12-05T09:00:00Z');

  it('wheelchair / avoid-steps excludes steps', () => {
    expect(buildEdgePolicy(edges, [], dep, { wheelchair: true, avoidSteps: false, avoidSteepSlopes: false }).isAllowed('steps')).toBe(false);
    expect(buildEdgePolicy(edges, [], dep, { wheelchair: false, avoidSteps: true, avoidSteepSlopes: false }).isAllowed('steps')).toBe(false);
    expect(buildEdgePolicy(edges, [], dep, { wheelchair: false, avoidSteps: false, avoidSteepSlopes: false }).isAllowed('steps')).toBe(true);
  });

  it('restriction activity follows its validity window and the trip horizon', () => {
    const r = restriction(['ac'], 'CLOSED', '2026-12-05T10:00:00Z', '2026-12-05T11:00:00Z');
    expect(isRestrictionActive(r, new Date('2026-12-05T09:30:00Z'))).toBe(true); // starts during the trip horizon
    expect(isRestrictionActive(r, new Date('2026-12-05T11:30:00Z'))).toBe(false); // expired
    expect(isRestrictionActive(r, new Date('2026-12-05T05:00:00Z'))).toBe(false); // too far ahead
    expect(isRestrictionActive(restriction(['ac'], 'CLOSED'), new Date('2030-01-01T00:00:00Z'))).toBe(true); // open-ended
  });

  it('RESTRICTED edges are excluded, UNVERIFIED are allowed but reported', () => {
    const p = buildEdgePolicy(edges, [restriction(['ac'], 'RESTRICTED'), restriction(['cb'], 'UNVERIFIED')], dep, { wheelchair: false, avoidSteps: false, avoidSteepSlopes: false });
    expect(p.isAllowed('ac')).toBe(false);
    expect(p.isAllowed('cb')).toBe(true);
    const v = validateRoute(['cb'], new Map(edges.map((e) => [e.id, e])), p, { wheelchair: false, avoidSteps: false, avoidSteepSlopes: false }, 'demo');
    expect(v.valid).toBe(true);
    expect(v.warnings).toContain('RESTRICTION_UNVERIFIED_ON_ROUTE');
    expect(v.warnings).toContain('SIMULATION_ONLY');
    expect(v.warnings).toContain('OFFICIAL_INSTRUCTIONS_PREVAIL');
  });

  it('re-validation catches a route that uses an excluded edge', () => {
    const p = buildEdgePolicy(edges, [restriction(['steps'], 'CLOSED')], dep, { wheelchair: false, avoidSteps: false, avoidSteepSlopes: false });
    const v = validateRoute(['steps'], new Map(edges.map((e) => [e.id, e])), p, { wheelchair: false, avoidSteps: false, avoidSteepSlopes: false }, 'real');
    expect(v.valid).toBe(false);
    expect(v.violations[0]?.reasons).toContain('RESTRICTION_CLOSED');
    expect(v.warnings).toContain('REGULATORY_UNVERIFIED');
  });

  it('unknown wheelchair status is never reported as accessible', () => {
    const g2 = prepareGraph(dataset(graph({ a: [0, 0], b: [50, 0] }, [{ id: 'ab', from: 'a', to: 'b', wheelchair: 'UNKNOWN' }])));
    const e2 = [...g2.edges.values()].map((e) => e.edge);
    const needs = { wheelchair: true, avoidSteps: false, avoidSteepSlopes: false };
    const p = buildEdgePolicy(e2, [], dep, needs);
    expect(p.isAllowed('ab')).toBe(true);
    expect(validateRoute(['ab'], new Map(e2.map((e) => [e.id, e])), p, needs, 'demo').warnings).toContain('WHEELCHAIR_UNVERIFIED');
  });
});

function restriction(edgeIds: string[], status: RouteRestriction['status'], from: string | null = null, to: string | null = null): RouteRestriction {
  return {
    id: `r-${edgeIds.join('-')}-${status}`,
    datasetId: 'test-demo',
    edgeIds,
    status,
    reason: 'test',
    validFromIso: from,
    validToIso: to,
    source: 'ZILL_CONTROL_DEMO',
    createdAtIso: '2026-01-01T00:00:00Z',
    updatedAtIso: '2026-01-01T00:00:00Z',
  };
}
