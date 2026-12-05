import { handler, json, enforceRateLimit, readJsonBody, validate } from '@/lib/server/http';
import { RATE_LIMITS } from '@/lib/server/rate-limit';
import { shadowsRequest } from '@/lib/validation/schemas';
import { shadowsService } from '@/lib/server/app-services';

export const runtime = 'nodejs';

/** POST /api/shadows { datasetId, timeIso, bbox? } → GeoJSON shadow + uncertain polygons. */
export const POST = handler(async (req: Request) => {
  enforceRateLimit(req, RATE_LIMITS.shadows);
  const body = validate(shadowsRequest, await readJsonBody(req));
  return json(shadowsService(body.datasetId, body.timeIso, body.bbox));
});
