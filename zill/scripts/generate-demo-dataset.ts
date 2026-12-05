/**
 * Generates the Research Demo Mode dataset: a SYNTHETIC pedestrian district used
 * to exercise the engines without any external service.
 *
 * - Geometry is defined in local metres and placed at Makkah's coordinates ONLY so
 *   that the solar geometry (latitude/longitude) is realistic. It is rendered
 *   without a base map and is labelled "simulated" everywhere; it does not depict
 *   any real place.
 * - Deterministic: no randomness; running twice yields identical output.
 *
 * Usage: npm run data:demo
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Building, Canopy, Dataset, GeoFootprint, GraphEdge, GraphNode, LngLat, Place, ServicePoint } from '../types/domain';
import { createLocalProjection, type XY } from '../lib/projections/local';
import { withComputedMetadata } from '../engines/confidence/metadata';
import { REFERENCE_WALKING_SPEED_MPS, METERS_PER_LEVEL } from '../lib/constants/engine';

const ORIGIN: LngLat = [39.8262, 21.4225];
const proj = createLocalProjection(ORIGIN);
const ll = (p: XY): LngLat => {
  const c = proj.toLngLat(p);
  return [Math.round(c[0] * 1e8) / 1e8, Math.round(c[1] * 1e8) / 1e8];
};
const SRC = 'ZILL Research Demo (synthetic)';

// ---------------------------------------------------------------------------
// Streets: [id, name EN, name AR, fixed coordinate, from, to, width]
// ---------------------------------------------------------------------------
interface Street {
  id: string;
  en: string;
  ar: string;
  axis: 'x' | 'y'; // 'y' = east-west street at fixed y
  at: number;
  from: number;
  to: number;
  width: number;
}

const STREETS: Street[] = [
  { id: 'S2', en: 'South Street (demo)', ar: 'الشارع الجنوبي (تجريبي)', axis: 'y', at: -210, from: -320, to: 320, width: 14 },
  { id: 'S1', en: 'Canopy Promenade (demo)', ar: 'ممشى المظلات (تجريبي)', axis: 'y', at: -105, from: -320, to: 320, width: 30 },
  { id: 'B0', en: 'Grand Boulevard (demo)', ar: 'الجادة الرئيسية (تجريبي)', axis: 'y', at: 0, from: -320, to: 320, width: 40 },
  { id: 'N1', en: 'Narrow Lane (demo)', ar: 'الزقاق الضيق (تجريبي)', axis: 'y', at: 100, from: -320, to: 320, width: 9 },
  { id: 'N2', en: 'North Street (demo)', ar: 'الشارع الشمالي (تجريبي)', axis: 'y', at: 205, from: -320, to: 320, width: 14 },
  { id: 'W3', en: 'West Avenue (demo)', ar: 'الطريق الغربي (تجريبي)', axis: 'x', at: -320, from: -210, to: 205, width: 14 },
  { id: 'W2', en: 'Market Street (demo)', ar: 'شارع السوق (تجريبي)', axis: 'x', at: -200, from: -210, to: 205, width: 12 },
  { id: 'W1', en: 'Stair Street (demo)', ar: 'شارع الدرج (تجريبي)', axis: 'x', at: -80, from: -210, to: 205, width: 12 },
  { id: 'E1', en: 'Central Street (demo)', ar: 'الشارع الأوسط (تجريبي)', axis: 'x', at: 40, from: -210, to: 205, width: 18 },
  { id: 'E2', en: 'East Lane (demo)', ar: 'الممر الشرقي (تجريبي)', axis: 'x', at: 160, from: -210, to: 205, width: 12 },
  { id: 'E3', en: 'Gate Avenue (demo)', ar: 'طريق البوابة (تجريبي)', axis: 'x', at: 320, from: -210, to: 205, width: 14 },
  // Footbridge over the boulevard (layer 1): NOT connected to B0 at the crossing.
  { id: 'FB', en: 'Footbridge (demo)', ar: 'جسر المشاة (تجريبي)', axis: 'x', at: 100, from: -105, to: 100, width: 6 },
];

const XS = [-320, -200, -80, 40, 160, 320];
const YS = [-210, -105, 0, 100, 205];
/** Street pieces that do not exist (to create detours). */
const MISSING = new Set(['E2:-105:0']);
/** Covered arcade (simulated). */
const COVERED = new Set(['N2:-200:-80']);
/** Stairs. */
const STEPS = new Set(['W1:0:100']);
/** Wheelchair status unknown on purpose (to exercise "unverified"). */
const WHEEL_UNKNOWN = new Set(['W2:-105:0', 'N1:-80:40', 'N1:40:100']);

const nodeId = (x: number, y: number) => `n${x}_${y}`;
const nodes = new Map<string, GraphNode>();
const node = (x: number, y: number): string => {
  const id = nodeId(x, y);
  if (!nodes.has(id)) {
    const [lng, lat] = ll([x, y]);
    nodes.set(id, { id, lng, lat });
  }
  return id;
};

const edges: GraphEdge[] = [];
for (const s of STREETS) {
  // Cut points: grid lines crossing this street (+ footbridge ends on S1/N1).
  const cuts = new Set<number>([s.from, s.to]);
  if (s.id !== 'FB') {
    for (const c of s.axis === 'y' ? XS : YS) if (c > s.from && c < s.to) cuts.add(c);
    if (s.axis === 'y' && (s.id === 'S1' || s.id === 'N1')) cuts.add(100);
  }
  const sorted = [...cuts].sort((a, b) => a - b);
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i] as number;
    const b = sorted[i + 1] as number;
    const key = `${s.id}:${a}:${b}`;
    if (MISSING.has(key)) continue;
    const pa: XY = s.axis === 'y' ? [a, s.at] : [s.at, a];
    const pb: XY = s.axis === 'y' ? [b, s.at] : [s.at, b];
    const from = node(pa[0], pa[1]);
    const to = node(pb[0], pb[1]);
    const len = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
    const steps = STEPS.has(key);
    edges.push({
      id: key,
      fromNodeId: from,
      toNodeId: to,
      geometry: [ll(pa), ll(pb)],
      distanceMeters: Math.round(len * 100) / 100,
      accessStatus: 'OPEN',
      wheelchairStatus: steps ? 'NO' : WHEEL_UNKNOWN.has(key) ? 'UNKNOWN' : 'YES',
      surface: steps ? 'concrete' : 'paving_stones',
      slopePercent: steps ? 25 : null,
      coveredStatus: COVERED.has(key) ? 'COVERED' : 'OPEN_AIR',
      isSteps: steps,
      highway: s.id === 'FB' ? 'footway' : steps ? 'steps' : 'pedestrian',
      name: s.en,
      nameAr: s.ar,
      layer: s.id === 'FB' ? 1 : 0,
      onewayForPedestrians: false,
      estimatedWalkingTimeSeconds: Math.round((len / REFERENCE_WALKING_SPEED_MPS) * 10) / 10,
      dataSource: SRC,
      dataQuality: 'SIMULATED',
    });
  }
}

// ---------------------------------------------------------------------------
// Buildings: one per block, inset from the bounding streets.
// ---------------------------------------------------------------------------
const widthOf = (axis: 'x' | 'y', at: number): number => {
  const s = STREETS.find((st) => st.axis === axis && st.at === at && st.id !== 'FB');
  return s ? s.width : 14;
};
const COLS = [-400, ...XS, 400];
const ROWS = [-290, ...YS, 290];

/** Height table [col][row] (m). null = deliberately unknown; negative = levels (estimated). */
const HEIGHTS: (number | null)[][] = [
  // rows:  -290..-210, -210..-105, -105..0, 0..100, 100..205, 205..290
  [12, 18, 15, 24, 15, 12], // col -400..-320
  [15, 30, 22, 36, 20, 16], // col -320..-200
  [18, 24, 28, 40, 26, 14], // col -200..-80
  [20, 36, 32, 60, 30, 18], // col -80..40
  [16, 28, 20, 45, null, 16], // col 40..160 (split by footbridge in rows -105..100)
  [14, 22, -8, -8, 24, 12], // col 160..320 (-8 = 8 levels, height estimated)
  [12, 16, 12, 18, 14, 10], // col 320..400
];

const buildings: Building[] = [];
const rect = (x0: number, y0: number, x1: number, y1: number): XY[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
  [x0, y0],
];
const footprint = (rings: XY[][]): GeoFootprint => ({ type: 'Polygon', coordinates: rings.map((r) => r.map(ll)) });

const addBuilding = (id: string, rings: XY[][], h: number | null, name?: string) => {
  let heightMeters: number | null = h;
  let heightQuality: Building['heightQuality'] = 'SIMULATED';
  let heightSource = 'demo:height';
  let levels: number | null = null;
  if (h === null) {
    heightQuality = 'UNKNOWN';
    heightSource = 'demo:missing (simulated data gap)';
  } else if (h < 0) {
    levels = -h;
    heightMeters = levels * METERS_PER_LEVEL;
    heightQuality = 'ESTIMATED';
    heightSource = `demo:levels×${METERS_PER_LEVEL}m`;
  }
  buildings.push({ id, footprint: footprint(rings), heightMeters, heightQuality, heightSource, levels, minHeightMeters: 0, name });
};

for (let ci = 0; ci < COLS.length - 1; ci++) {
  for (let ri = 0; ri < ROWS.length - 1; ri++) {
    const cx0 = COLS[ci] as number;
    const cx1 = COLS[ci + 1] as number;
    const ry0 = ROWS[ri] as number;
    const ry1 = ROWS[ri + 1] as number;
    const row = HEIGHTS[ci] as (number | null)[];
    // Keep deliberate `null` (unknown height) — only a MISSING table cell defaults to 12 m.
    const h = ri < row.length ? (row[ri] as number | null) : 12;
    const inset = (axis: 'x' | 'y', at: number, outer: boolean) => (outer ? 4 : widthOf(axis, at) / 2 + 2);
    const x0 = cx0 + inset('x', cx0, ci === 0);
    const x1 = cx1 - inset('x', cx1, ci === COLS.length - 2);
    const y0 = ry0 + inset('y', ry0, ri === 0);
    const y1 = ry1 - inset('y', ry1, ri === ROWS.length - 2);
    const id = `blk_${ci}_${ri}`;
    // Footbridge corridor splits the 40..160 blocks between S1 and N1.
    if (cx0 === 40 && ry0 >= -105 && ry1 <= 100) {
      addBuilding(`${id}_w`, [rect(x0, y0, 100 - 5, y1)], h);
      addBuilding(`${id}_e`, [rect(100 + 5, y0, x1, y1)], h);
      continue;
    }
    if (cx0 === -320 && ry0 === 0) {
      // L-shaped (concave) building.
      const mx = (x0 + x1) / 2;
      const my = (y0 + y1) / 2;
      addBuilding(id, [
        [
          [x0, y0],
          [x1, y0],
          [x1, my],
          [mx, my],
          [mx, y1],
          [x0, y1],
          [x0, y0],
        ],
      ], h, 'L-shaped block (demo)');
      continue;
    }
    if (cx0 === -200 && ry0 === -210) {
      // Courtyard building (polygon with a hole).
      addBuilding(id, [rect(x0, y0, x1, y1), rect(x0 + 25, y0 + 20, x1 - 25, y1 - 20).reverse()], h, 'Courtyard block (demo)');
      continue;
    }
    addBuilding(id, [rect(x0, y0, x1, y1)], h);
  }
}

// ---------------------------------------------------------------------------
// Canopies: umbrellas along the Canopy Promenade (S1), height 9 m (simulated).
// ---------------------------------------------------------------------------
const canopies: Canopy[] = [];
for (let x = -188, i = 0; x <= 136; x += 24, i++) {
  canopies.push({
    id: `umb_${i}`,
    kind: 'umbrella',
    name: `Umbrella ${i + 1} (demo)`,
    footprint: footprint([rect(x - 8, -105 - 8, x + 8, -105 + 8)]),
    heightMeters: 9,
    heightQuality: 'SIMULATED',
    heightSource: 'demo:height',
  });
}
// A tensile shade structure with UNKNOWN height over part of East Lane.
canopies.push({
  id: 'shade_e2',
  kind: 'shade-structure',
  name: 'Shade sail, height not recorded (demo)',
  footprint: footprint([rect(152, 120, 168, 190)]),
  heightMeters: null,
  heightQuality: 'UNKNOWN',
  heightSource: 'demo:missing (simulated data gap)',
});

// ---------------------------------------------------------------------------
// Services and places (all simulated).
// ---------------------------------------------------------------------------
const svc = (id: string, type: ServicePoint['type'], en: string, ar: string, p: XY, covered: boolean | null): ServicePoint => {
  const [lng, lat] = ll(p);
  return { id, type, name: en, nameAr: ar, lng, lat, source: SRC, quality: 'SIMULATED', availability: 'AVAILABLE', lastVerifiedIso: null, covered };
};
const services: ServicePoint[] = [
  svc('w1', 'water', 'Water point — Market St (demo)', 'نقطة مياه — شارع السوق (تجريبي)', [-200, -105], false),
  svc('w2', 'water', 'Water point — Central (demo)', 'نقطة مياه — الوسط (تجريبي)', [40, 3], false),
  svc('w3', 'water', 'Water point — North (demo)', 'نقطة مياه — الشمال (تجريبي)', [160, 205], false),
  svc('w4', 'water', 'Water point — Lane (demo)', 'نقطة مياه — الزقاق (تجريبي)', [-80, 100], false),
  svc('r1', 'rest', 'Shaded rest hall (demo)', 'استراحة مظللة (تجريبي)', [40, -105], true),
  svc('r2', 'rest', 'Benches — West Ave (demo)', 'مقاعد — الطريق الغربي (تجريبي)', [-320, 100], false),
  svc('r3', 'rest', 'Rest area, cover unknown (demo)', 'منطقة استراحة — التغطية غير معروفة (تجريبي)', [160, 0], null),
  svc('m1', 'medical', 'First-aid point (demo)', 'نقطة إسعافات أولية (تجريبي)', [320, -105], true),
  svc('t1', 'toilets', 'Toilets (demo)', 'دورات مياه (تجريبي)', [-80, -210], true),
];

const place = (id: string, en: string, ar: string, p: XY, kind: Place['kind']): Place => {
  const [lng, lat] = ll(p);
  return { id, name: { en, ar }, lng, lat, kind, source: SRC };
};
const places: Place[] = [
  place('demo-west-a', 'West residences A (demo)', 'سكن غربي أ (تجريبي)', [-320, 150], 'origin'),
  place('demo-west-b', 'West residences B (demo)', 'سكن غربي ب (تجريبي)', [-320, -160], 'origin'),
  place('demo-east-gate', 'East Gate (demo)', 'البوابة الشرقية (تجريبي)', [320, 0], 'destination'),
  place('demo-ne-plaza', 'North-east plaza (demo)', 'الساحة الشمالية الشرقية (تجريبي)', [320, 160], 'destination'),
  place('demo-south-market', 'South market (demo)', 'السوق الجنوبي (تجريبي)', [0, -210], 'both'),
  place('demo-central', 'Central square (demo)', 'الساحة الوسطى (تجريبي)', [40, 100], 'both'),
];

const half = { x: 0.0045, y: 0.0028 };
const layers: Omit<Dataset, 'metadata'> = { buildings, canopies, nodes: [...nodes.values()], edges, services, places };
const metadata = withComputedMetadata(
  {
    id: 'demo-district',
    mode: 'demo',
    name: { en: 'Research Demo District (synthetic)', ar: 'الحي التجريبي البحثي (بيانات محاكاة)' },
    description: {
      en: 'A synthetic 640 m × 415 m district with streets of different widths, buildings with simulated heights, umbrella canopies, a covered arcade, stairs, a footbridge and deliberate data gaps. Placed at Makkah coordinates only for realistic solar geometry; it does not depict any real place.',
      ar: 'حي اصطناعي بمساحة 640 × 415 مترًا يضم شوارع بعروض مختلفة ومباني بارتفاعات محاكاة ومظلات وممرًا مسقوفًا ودرجًا وجسر مشاة وفجوات بيانات مقصودة. وُضع عند إحداثيات مكة المكرمة لغرض هندسة الشمس فقط، ولا يمثل أي مكان حقيقي.',
    },
    source: SRC,
    sourceUrl: null,
    license: 'Synthetic data generated by scripts/generate-demo-dataset.ts (project-owned)',
    attribution: 'ZILL synthetic research data',
    importedAtIso: '2026-12-05T00:00:00.000Z',
    sourceTimestampIso: null,
    bbox: [ll([-330, -220])[0], ll([-330, -220])[1], ll([330, 215])[0], ll([330, 215])[1]],
    shadowBbox: [ORIGIN[0] - half.x, ORIGIN[1] - half.y, ORIGIN[0] + half.x, ORIGIN[1] + half.y],
    origin: ORIGIN,
    metersPerLevel: METERS_PER_LEVEL,
    limitations: {
      en: [
        'Synthetic environment: not a field guidance source.',
        'Flat ground assumed; no terrain shadows.',
        'One building and one shade sail have deliberately unknown heights to demonstrate uncertainty handling.',
        'Two buildings have heights estimated from levels (8 levels × 3 m).',
        'Walking lanes run along street centre lines.',
      ],
      ar: [
        'بيئة اصطناعية: ليست مصدرًا للإرشاد الميداني.',
        'يُفترض أن الأرض مستوية؛ لا تُحسب ظلال التضاريس.',
        'مبنى واحد ومظلة شراعية واحدة بلا ارتفاع معروف عمدًا لإظهار طريقة التعامل مع عدم اليقين.',
        'مبنيان قُدّر ارتفاعهما من عدد الطوابق (8 طوابق × 3 أمتار).',
        'تسير ممرات المشي على محاور الشوارع.',
      ],
    },
  },
  layers,
);

const out = join(process.cwd(), 'data/demo/demo-district.json');
mkdirSync(join(process.cwd(), 'data/demo'), { recursive: true });
writeFileSync(out, JSON.stringify({ metadata, ...layers }));
console.log(`demo dataset → ${out}`);
console.log(`  buildings=${metadata.buildingCount} canopies=${metadata.canopyCount} nodes=${metadata.nodeCount} edges=${metadata.pathCount} services=${metadata.serviceCount} version=${metadata.version}`);
