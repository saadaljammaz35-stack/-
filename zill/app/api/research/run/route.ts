import { handler, json, enforceRateLimit, readJsonBody, validate } from '@/lib/server/http';
import { RATE_LIMITS } from '@/lib/server/rate-limit';
import { researchRunRequest } from '@/lib/validation/schemas';
import { researchService } from '@/lib/server/app-services';

export const runtime = 'nodejs';
export const maxDuration = 60;

/** POST /api/research/run { datasetId, date, maxCases?, preferences? } — deterministic batch comparison. */
export const POST = handler(async (req: Request) => {
  enforceRateLimit(req, RATE_LIMITS.research);
  const body = validate(researchRunRequest, await readJsonBody(req));
  return json(researchService(body.datasetId, body.date, body.maxCases, body.preferences));
});
