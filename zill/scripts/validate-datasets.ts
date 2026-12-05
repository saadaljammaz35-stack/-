/**
 * Structural validation of every dataset in data/demo and data/real.
 *
 * Usage:  npm run data:validate
 * Exit code 1 when any dataset has an error (warnings do not fail).
 *
 * Checks: unique ids, edge → node references, edge geometry endpoints match their nodes,
 * positive lengths, closed polygon rings, non-negative heights, quality classes, places and
 * services inside the routing bbox, places snap to the network, metadata counts and the content
 * hash (`version`) match the layers, and the network has no unreachable place.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Dataset, LngLat } from '../types/domain';
import { datasetVersion } from '../engines/confidence/metadata';
import { prepareGraph, snapToGraph } from '../engines/routing/graph';

const QUALITY = new Set(['MEASURED', 'SOURCE_REPORTED', 'ESTIMATED', 'SIMULATED', 'UNKNOWN']);

interface Report {
  file: string;
  id: string;
  mode: string;
  errors: string[];
  warnings: string[];
}

function closeEnough(a: LngLat, b: LngLat): boolean {
  return Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;
}

function inBbox(p: LngLat, b: [number, number, number, number]): boolean {
  return p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];
}

function validate(file: string, ds: Dataset): Report {
  const r: Report = { file, id: ds.metadata?.id ?? '?', mode: ds.metadata?.mode ?? '?', errors: [], warnings: [] };
  const err = (m: string) => r.errors.length < 50 && r.errors.push(m);
  const warn = (m: string) => r.warnings.length < 50 && r.warnings.push(m);
  const m = ds.metadata;
  if (!m || (m.mode !== 'demo' && m.mode !== 'real')) err('metadata.mode must be "demo" or "real"');
  if (m.mode === 'real' && !/openstreetmap/i.test(m.attribution)) err('real dataset must carry OpenStreetMap attribution');

  const unique = (name: string, ids: string[]) => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) err(`duplicate ${name} id ${id}`);
      seen.add(id);
    }
  };
  unique('node', ds.nodes.map((n) => n.id));
  unique('edge', ds.edges.map((e) => e.id));
  unique('building', ds.buildings.map((b) => b.id));
  unique('canopy', ds.canopies.map((c) => c.id));
  unique('service', ds.services.map((s) => s.id));
  unique('place', ds.places.map((p) => p.id));

  const nodes = new Map(ds.nodes.map((n) => [n.id, n]));
  for (const e of ds.edges) {
    const a = nodes.get(e.fromNodeId);
    const b = nodes.get(e.toNodeId);
    if (!a || !b) {
      err(`edge ${e.id} references a missing node`);
      continue;
    }
    if (e.geometry.length < 2) err(`edge ${e.id} has fewer than 2 coordinates`);
    else {
      if (!closeEnough(e.geometry[0] as LngLat, [a.lng, a.lat])) err(`edge ${e.id} does not start at node ${a.id}`);
      if (!closeEnough(e.geometry[e.geometry.length - 1] as LngLat, [b.lng, b.lat])) err(`edge ${e.id} does not end at node ${b.id}`);
    }
    if (!(e.distanceMeters > 0)) err(`edge ${e.id} has non-positive length`);
    if (!QUALITY.has(e.dataQuality)) err(`edge ${e.id} has invalid quality ${e.dataQuality}`);
  }

  const rings = (kind: string, id: string, fp: { type: string; coordinates: unknown }) => {
    const polys = (fp.type === 'Polygon' ? [fp.coordinates] : fp.coordinates) as LngLat[][][];
    for (const poly of polys)
      for (const ring of poly) {
        if (ring.length < 4) err(`${kind} ${id} has a ring with < 4 points`);
        else if (!closeEnough(ring[0] as LngLat, ring[ring.length - 1] as LngLat)) err(`${kind} ${id} has an unclosed ring`);
      }
  };
  for (const b of ds.buildings) {
    rings('building', b.id, b.footprint);
    if (b.heightMeters !== null && !(b.heightMeters >= 0)) err(`building ${b.id} has a negative height`);
    if (!QUALITY.has(b.heightQuality)) err(`building ${b.id} has invalid height quality`);
    if (b.heightMeters === null && b.heightQuality !== 'UNKNOWN') warn(`building ${b.id}: null height with quality ${b.heightQuality}`);
  }
  for (const c of ds.canopies) {
    rings('canopy', c.id, c.footprint);
    if (c.heightMeters !== null && !(c.heightMeters >= 0)) err(`canopy ${c.id} has a negative height`);
  }
  for (const s of ds.services) if (!inBbox([s.lng, s.lat], m.shadowBbox)) warn(`service ${s.id} lies outside the shadow bbox`);

  // Metadata counts and content hash.
  const counts: [string, number, number][] = [
    ['buildingCount', m.buildingCount, ds.buildings.length],
    ['canopyCount', m.canopyCount, ds.canopies.length],
    ['pathCount', m.pathCount, ds.edges.length],
    ['nodeCount', m.nodeCount, ds.nodes.length],
    ['serviceCount', m.serviceCount, ds.services.length],
  ];
  for (const [k, a, b] of counts) if (a !== b) err(`metadata.${k} = ${a} but layer has ${b}`);
  const v = datasetVersion(ds);
  if (v !== m.version) err(`metadata.version ${m.version} does not match content hash ${v}`);

  // Places must be inside the routing area and reachable from each other.
  const graph = prepareGraph(ds);
  const proj = graph.projection;
  // Connected components (undirected) of the walkable network.
  const compOf = new Map<string, number>();
  let nc = 0;
  for (const start of graph.nodes.keys()) {
    if (compOf.has(start)) continue;
    const stack = [start];
    compOf.set(start, nc);
    while (stack.length) {
      const v = stack.pop() as string;
      for (const a of graph.adjacency.get(v) ?? []) {
        if (compOf.has(a.to)) continue;
        compOf.set(a.to, nc);
        stack.push(a.to);
      }
    }
    nc++;
  }
  const comp = new Map<string, number>();
  for (const p of ds.places) {
    if (!inBbox([p.lng, p.lat], m.bbox)) err(`place ${p.id} lies outside the routing bbox`);
    const snap = snapToGraph(graph, proj.toLocal([p.lng, p.lat]), 150, () => true);
    if (!snap) err(`place ${p.id} does not snap to the network`);
    else {
      if (snap.distanceMeters > 60) warn(`place ${p.id} is ${snap.distanceMeters.toFixed(0)} m from the network`);
      const e = graph.edges.get(snap.edgeId);
      const c = e ? compOf.get(e.from) : undefined;
      if (c !== undefined) comp.set(p.id, c);
    }
  }
  if (new Set(comp.values()).size > 1) warn(`places are spread over ${new Set(comp.values()).size} disconnected network components`);
  return r;
}

const root = join(process.cwd(), 'data');
const files: string[] = [];
for (const dir of ['demo', 'real']) {
  try {
    for (const f of readdirSync(join(root, dir))) if (f.endsWith('.json') && !f.endsWith('.import-report.json') && !f.endsWith('.raw.json')) files.push(join(dir, f));
  } catch {
    /* directory may not exist */
  }
}

let failed = false;
for (const f of files) {
  let ds: Dataset;
  try {
    ds = JSON.parse(readFileSync(join(root, f), 'utf8')) as Dataset;
  } catch (e) {
    console.log(`✗ ${f}: cannot parse (${e instanceof Error ? e.message : e})`);
    failed = true;
    continue;
  }
  const r = validate(f, ds);
  const ok = r.errors.length === 0;
  failed ||= !ok;
  console.log(`${ok ? '✓' : '✗'} ${f}  [${r.mode}] id=${r.id}  errors=${r.errors.length} warnings=${r.warnings.length}`);
  for (const e of r.errors) console.log(`    ERROR   ${e}`);
  for (const w of r.warnings.slice(0, 15)) console.log(`    warning ${w}`);
  if (r.warnings.length > 15) console.log(`    … ${r.warnings.length - 15} more warnings`);
}
if (!files.length) {
  console.log('No datasets found under data/demo or data/real.');
  failed = true;
}
process.exit(failed ? 1 : 0);
