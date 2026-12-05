import { handler, json, enforceRateLimit, validate } from '@/lib/server/http';
import { RATE_LIMITS } from '@/lib/server/rate-limit';
import { datasetId } from '@/lib/validation/schemas';
import { datasetDetail } from '@/lib/server/app-services';

export const runtime = 'nodejs';

export const GET = handler(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  enforceRateLimit(req, RATE_LIMITS.read);
  const id = validate(datasetId, (await ctx.params).id);
  return json(datasetDetail(id));
});
