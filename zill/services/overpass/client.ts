/**
 * Minimal Overpass API client for the OFFLINE import script only. The web app
 * never queries Overpass at runtime (no query per map movement).
 */
export interface OverpassResponse {
  version: number;
  generator: string;
  osm3s: { timestamp_osm_base: string; copyright: string };
  elements: OverpassElement[];
}

export type OverpassElement =
  | { type: 'node'; id: number; lat: number; lon: number; tags?: Record<string, string> }
  | { type: 'way'; id: number; nodes: number[]; tags?: Record<string, string> }
  | { type: 'relation'; id: number; members: { type: 'node' | 'way' | 'relation'; ref: number; role: string }[]; tags?: Record<string, string> };

export interface StudyArea {
  id: string;
  name: { ar: string; en: string };
  description: { ar: string; en: string };
  /** Routing / study area: [west, south, east, north]. */
  bbox: [number, number, number, number];
  /** Extra margin (m) around the study area within which shadow casters are imported. */
  shadowBufferMeters: number;
  origin: [number, number];
}

export function bufferBbox(b: [number, number, number, number], meters: number): [number, number, number, number] {
  const lat = (b[1] + b[3]) / 2;
  const dLat = meters / 111_320;
  const dLng = meters / (111_320 * Math.cos((lat * Math.PI) / 180));
  return [b[0] - dLng, b[1] - dLat, b[2] + dLng, b[3] + dLat];
}

export function buildQuery(shadowBbox: [number, number, number, number]): string {
  const [w, s, e, n] = shadowBbox;
  const bb = `${s.toFixed(6)},${w.toFixed(6)},${n.toFixed(6)},${e.toFixed(6)}`;
  return `[out:json][timeout:180][bbox:${bb}];
(
  way["building"];
  relation["building"]["type"="multipolygon"];
  way["building:part"];
  relation["building:part"]["type"="multipolygon"];
  way["man_made"="canopy"];
  way["amenity"="shelter"];
  way["highway"];
  node["amenity"~"^(drinking_water|water_point|toilets|shelter|bench|clinic|hospital|doctors|first_aid)$"];
  node["emergency"~"^(first_aid|first_aid_kit)$"];
  way["amenity"~"^(drinking_water|toilets|shelter|clinic|hospital|doctors)$"];
  node["entrance"]["name"];
  node["tourism"="hotel"]["name"];
  way["tourism"="hotel"]["name"];
);
out body;
>;
out skel qt;`;
}

export async function fetchOverpass(query: string, endpoints: string[], opts: { retries?: number; userAgent?: string } = {}): Promise<{ data: OverpassResponse; endpoint: string }> {
  const retries = opts.retries ?? 2;
  const errors: string[] = [];
  for (const endpoint of endpoints) {
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': opts.userAgent ?? 'ZILL-research-import/1.0' },
          body: new URLSearchParams({ data: query }).toString(),
          signal: AbortSignal.timeout(200_000),
        });
        if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
        const data = (await res.json()) as OverpassResponse;
        if (!Array.isArray(data.elements)) throw new Error('malformed Overpass response');
        return { data, endpoint };
      } catch (e) {
        errors.push(`${endpoint} (attempt ${attempt + 1}): ${(e as Error).message}`);
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
      }
    }
  }
  throw new Error(`All Overpass endpoints failed:\n${errors.join('\n')}`);
}
