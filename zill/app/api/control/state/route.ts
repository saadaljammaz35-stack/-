import { handler, json, enforceRateLimit, queryObject, validate } from '@/lib/server/http';
import { RATE_LIMITS } from '@/lib/server/rate-limit';
import { z } from 'zod';
import { datasetId } from '@/lib/validation/schemas';
import { controlStateService } from '@/lib/server/app-services';
import { listAudit } from '@/lib/server/control-store';

export const runtime = 'nodejs';

/** GET /api/control/state?datasetId=… — read access is public (no personal data is held). */
export const GET = handler(async (req: Request) => {
  enforceRateLimit(req, RATE_LIMITS.read);
  const q = validate(z.object({ datasetId }), queryObject(req));
  return json({ ...controlStateService(q.datasetId), audit: listAudit(q.datasetId, 100) });
});
