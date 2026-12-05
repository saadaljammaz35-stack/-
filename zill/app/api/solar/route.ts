import { handler, json, enforceRateLimit, queryObject, validate } from '@/lib/server/http';
import { RATE_LIMITS } from '@/lib/server/rate-limit';
import { solarQuery } from '@/lib/validation/schemas';
import { solarService } from '@/lib/server/app-services';

export const runtime = 'nodejs';

/** GET /api/solar?lat=21.42&lng=39.82&time=2026-12-05T09:00:00Z */
export const GET = handler(async (req: Request) => {
  enforceRateLimit(req, RATE_LIMITS.read);
  const q = validate(solarQuery, queryObject(req));
  return json(solarService(q.lat, q.lng, q.time));
});
