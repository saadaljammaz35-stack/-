import { handler, json, enforceRateLimit, readJsonBody, validate } from '@/lib/server/http';
import { RATE_LIMITS } from '@/lib/server/rate-limit';
import { routesRequest } from '@/lib/validation/schemas';
import { routesService } from '@/lib/server/app-services';

export const runtime = 'nodejs';

/**
 * POST /api/routes — plan and compare routes.
 * 200 with status OK | NO_ROUTE | ORIGIN_TOO_FAR | DESTINATION_TOO_FAR | SAME_POINT
 * (planning outcomes are data, not transport errors).
 */
export const POST = handler(async (req: Request) => {
  enforceRateLimit(req, RATE_LIMITS.routes);
  const body = validate(routesRequest, await readJsonBody(req));
  return json(await routesService(body));
});
