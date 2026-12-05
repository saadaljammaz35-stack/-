import { handler, json, enforceRateLimit, queryObject, validate } from '@/lib/server/http';
import { RATE_LIMITS } from '@/lib/server/rate-limit';
import { forecastQuery } from '@/lib/validation/schemas';
import { forecastService } from '@/lib/server/app-services';

export const runtime = 'nodejs';

/** GET /api/control/forecast?datasetId&date=YYYY-MM-DD — modelled network shade by half-hour (local time). */
export const GET = handler(async (req: Request) => {
  enforceRateLimit(req, RATE_LIMITS.shadows);
  const q = validate(forecastQuery, queryObject(req));
  return json(forecastService(q.datasetId, q.date));
});
