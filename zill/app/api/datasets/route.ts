import { handler, json, enforceRateLimit } from '@/lib/server/http';
import { RATE_LIMITS } from '@/lib/server/rate-limit';
import { datasetsSummary } from '@/lib/server/app-services';

export const runtime = 'nodejs';

export const GET = handler(async (req: Request) => {
  enforceRateLimit(req, RATE_LIMITS.read);
  return json({ datasets: datasetsSummary() });
});
