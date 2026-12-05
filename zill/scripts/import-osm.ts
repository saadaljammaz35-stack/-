/**
 * Imports a small OpenStreetMap extract for a study area and stores it locally.
 * The web application never queries Overpass at runtime.
 *
 * Usage:  npm run data:import -- [studyAreaId]
 * Behind an HTTPS proxy on Node 22: NODE_USE_ENV_PROXY=1 npm run data:import
 *
 * Writes:
 *   data/real/<id>.json                    ZILL dataset (layers + metadata)
 *   data/real/raw/<id>.overpass.json       raw Overpass response (provenance)
 *   data/real/<id>.import-report.json      parser statistics
 * Data © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Dataset, Place } from '../types/domain';
import { buildQuery, bufferBbox, fetchOverpass, type OverpassResponse, type StudyArea } from '../services/overpass/client';
import { parseOverpass } from '../services/osm/parse';
import { assessDataset } from '../engines/confidence';
import { withComputedMetadata } from '../engines/confidence/metadata';
import { prepareGraph, snapToGraph } from '../engines/routing/graph';
import { METERS_PER_LEVEL, ROUTING } from '../lib/constants/engine';

async function main() {
  const areas = JSON.parse(readFileSync(join(process.cwd(), 'data/metadata/study-areas.json'), 'utf8')) as StudyArea[];
  const args = process.argv.slice(2);
  const fromRaw = args.includes('--from-raw');
  const id = args.find((a) => !a.startsWith('--')) ?? areas[0]?.id;
  const area = areas.find((a) => a.id === id);
  if (!area) throw new Error(`unknown study area ${id}`);
  const shadowBbox = bufferBbox(area.bbox, area.shadowBufferMeters);
  const endpoints = (process.env.ZILL_OVERPASS_ENDPOINTS ?? 'https://overpass-api.de/api/interpreter,https://maps.mail.ru/osm/tools/overpass/api/interpreter')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const rawPath = join(process.cwd(), `data/real/raw/${area.id}.overpass.json`);
  let data: OverpassResponse;
  let endpoint: string;
  let importedAtIso: string;
  if (fromRaw) {
    // Re-parse the stored raw extract (no network); keep the original import time.
    data = JSON.parse(readFileSync(rawPath, 'utf8')) as OverpassResponse;
    const prev = JSON.parse(readFileSync(join(process.cwd(), `data/real/${area.id}.import-report.json`), 'utf8')) as { endpoint: string; importedAtIso: string };
    endpoint = prev.endpoint;
    importedAtIso = prev.importedAtIso;
    console.log(`[import] ${area.id}: re-parsing stored raw extract ${rawPath}`);
  } else {
    console.log(`[import] ${area.id}: querying Overpass (${endpoints.length} endpoint(s))…`);
    const query = buildQuery(shadowBbox);
    ({ data, endpoint } = await fetchOverpass(query, endpoints));
    importedAtIso = new Date().toISOString();
  }
  console.log(`[import] ${data.elements.length} elements from ${endpoint} (OSM base ${data.osm3s?.timestamp_osm_base})`);

  mkdirSync(join(process.cwd(), 'data/real/raw'), { recursive: true });
  if (!fromRaw) writeFileSync(rawPath, JSON.stringify(data));

  const parsed = parseOverpass(data, { metersPerLevel: METERS_PER_LEVEL, routingBbox: area.bbox, edgeMarginMeters: 60 });
  const { stats, ...layersRaw } = parsed;

  // Keep only places that snap to the pedestrian network.
  const tmpMeta = { origin: area.origin } as Dataset['metadata'];
  const graph = prepareGraph({ metadata: tmpMeta, ...layersRaw } as Dataset);
  const seen = new Set<string>();
  const places: Place[] = layersRaw.places
    .filter((p) => !!snapToGraph(graph, graph.projection.toLocal([p.lng, p.lat]), ROUTING.maxSnapDistanceMeters, () => true))
    .filter((p) => {
      const k = p.name.ar + '|' + p.name.en;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => (a.kind === b.kind ? a.id.localeCompare(b.id) : a.kind === 'destination' ? -1 : 1))
    .slice(0, 14);
  const layers = { ...layersRaw, places };
  const q = assessDataset(layers);
  const pct = (r: number) => `${Math.round(r * 100)}%`;
  const metadata = withComputedMetadata(
    {
      id: area.id,
      mode: 'real',
      name: area.name,
      description: area.description,
      source: 'OpenStreetMap via Overpass API',
      sourceUrl: 'https://www.openstreetmap.org/',
      license: 'Open Database License (ODbL) 1.0',
      attribution: '© OpenStreetMap contributors',
      importedAtIso,
      sourceTimestampIso: data.osm3s?.timestamp_osm_base ?? null,
      bbox: area.bbox,
      shadowBbox,
      origin: area.origin,
      metersPerLevel: METERS_PER_LEVEL,
      limitations: {
        en: [
          `Building heights: ${pct(q.coverage.buildingHeightKnownRatio)} source-reported, ${pct(q.coverage.buildingHeightEstimatedRatio)} estimated from levels (×${METERS_PER_LEVEL} m), ${pct(q.coverage.buildingHeightUnknownRatio)} unknown. Unknown heights are treated as an interval (3–60 m), producing UNKNOWN exposure where it matters.`,
          'OpenStreetMap completeness in this area has not been field-verified: unmapped buildings, canopies or walls may exist.',
          'Paths without a covered/tunnel tag are assumed open-air for the shadow model.',
          'No official crowd-management, closure or pilgrim-scheduling (tafweej) data is used. Regulatory restrictions are UNVERIFIED.',
          'Flat ground assumed; shadows of mountains and terrain are not modelled.',
          `Wheelchair suitability known for ${pct(q.coverage.wheelchairKnownLengthRatio)} of network length only.`,
          `Pedestrian network: ${stats.edgesDroppedDisconnected} edges in ${stats.disconnectedComponents} disconnected fragments were dropped.`,
        ],
        ar: [
          `ارتفاعات المباني: ${pct(q.coverage.buildingHeightKnownRatio)} منشورة في المصدر، و${pct(q.coverage.buildingHeightEstimatedRatio)} مقدّرة من عدد الطوابق (×${METERS_PER_LEVEL} م)، و${pct(q.coverage.buildingHeightUnknownRatio)} غير معروفة. تُعامل الارتفاعات المجهولة كنطاق (3–60 م) فينتج عنها تعرض «غير معروف» حيث يؤثر ذلك.`,
          'لم يُتحقق ميدانيًا من اكتمال بيانات OpenStreetMap في هذا النطاق: قد توجد مبانٍ أو مظلات أو جدران غير مرسومة.',
          'تُعامل الممرات غير الموسومة بأنها مسقوفة أو أنفاق على أنها مكشوفة في نموذج الظل.',
          'لا تُستخدم أي بيانات رسمية لإدارة الحشود أو الإغلاقات أو التفويج. القيود التنظيمية غير متحققة.',
          'يُفترض أن الأرض مستوية؛ لا تُحسب ظلال الجبال والتضاريس.',
          `صلاحية الكراسي المتحركة معروفة لـ ${pct(q.coverage.wheelchairKnownLengthRatio)} فقط من أطوال الشبكة.`,
          `شبكة المشاة: حُذف ${stats.edgesDroppedDisconnected} جزءًا في ${stats.disconnectedComponents} أجزاء منفصلة غير متصلة.`,
        ],
      },
    },
    layers,
  );
  const dataset: Dataset = { metadata, ...layers };
  writeFileSync(join(process.cwd(), `data/real/${area.id}.json`), JSON.stringify(dataset));
  writeFileSync(
    join(process.cwd(), `data/real/${area.id}.import-report.json`),
    JSON.stringify({ studyArea: area, shadowBbox, endpoint, importedAtIso, osmBase: data.osm3s?.timestamp_osm_base, elements: data.elements.length, parser: stats, quality: q }, null, 2),
  );
  console.log(`[import] buildings=${metadata.buildingCount} (known ${metadata.knownHeightsCount}, est ${metadata.estimatedHeightsCount}, unknown ${metadata.unknownHeightsCount}) canopies=${metadata.canopyCount}`);
  console.log(`[import] edges=${metadata.pathCount} nodes=${metadata.nodeCount} services=${metadata.serviceCount} places=${places.length}`);
  console.log(`[import] parser`, stats);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
