import { handler, json, enforceRateLimit, queryObject, validate } from '@/lib/server/http';
import { RATE_LIMITS } from '@/lib/server/rate-limit';
import { servicesQuery } from '@/lib/validation/schemas';
import { activeServices } from '@/lib/server/app-services';
import { getDataset } from '@/services/datasets/registry';

export const runtime = 'nodejs';

const R = 6371008.8;
function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toR = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * toR) / 2) ** 2 + Math.cos(lat1 * toR) * Math.cos(lat2 * toR) * Math.sin(((lng2 - lng1) * toR) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** GET /api/services?datasetId=…[&type=water][&lat&lng] — straight-line distance only when a position is given. */
export const GET = handler(async (req: Request) => {
  enforceRateLimit(req, RATE_LIMITS.read);
  const q = validate(servicesQuery, queryObject(req));
  const ds = getDataset(q.datasetId);
  const list = activeServices(q.datasetId).filter((s) => !q.type || s.type === q.type);
  const withDist = list.map((s) => ({ ...s, straightLineDistanceMeters: q.lat !== undefined && q.lng !== undefined ? Math.round(haversine(q.lat, q.lng, s.lat, s.lng)) : null }));
  if (q.lat !== undefined) withDist.sort((a, b) => (a.straightLineDistanceMeters ?? 0) - (b.straightLineDistanceMeters ?? 0));
  return json({ datasetId: q.datasetId, datasetMode: ds.metadata.mode, services: withDist, source: ds.metadata.source, attribution: ds.metadata.attribution });
});
