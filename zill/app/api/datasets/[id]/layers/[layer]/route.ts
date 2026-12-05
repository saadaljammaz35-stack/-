import { z } from 'zod';
import { handler, json, enforceRateLimit, validate } from '@/lib/server/http';
import { RATE_LIMITS } from '@/lib/server/rate-limit';
import { datasetId } from '@/lib/validation/schemas';
import { LAYERS, layerService } from '@/lib/server/app-services';

export const runtime = 'nodejs';

/** GET /api/datasets/:id/layers/:layer → GeoJSON FeatureCollection. */
export const GET = handler(async (req: Request, ctx: { params: Promise<{ id: string; layer: string }> }) => {
  enforceRateLimit(req, RATE_LIMITS.read);
  const p = await ctx.params;
  const id = validate(datasetId, p.id);
  const layer = validate(z.enum(LAYERS), p.layer);
  return json(layerService(id, layer));
});
