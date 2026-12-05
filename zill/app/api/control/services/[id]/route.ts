import { z } from 'zod';
import { handler, json, enforceRateLimit, readJsonBody, validate, ApiError } from '@/lib/server/http';
import { RATE_LIMITS } from '@/lib/server/rate-limit';
import { servicePatch } from '@/lib/validation/schemas';
import { authorizeControlWrite, updateServiceAvailability } from '@/lib/server/control-store';
import { getDataset } from '@/services/datasets/registry';

export const runtime = 'nodejs';

/** PATCH /api/control/services/:id { datasetId, availability, note } */
export const PATCH = handler(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  enforceRateLimit(req, RATE_LIMITS.control);
  const actor = authorizeControlWrite(req);
  const id = validate(z.string().min(1).max(120), (await ctx.params).id);
  const body = validate(servicePatch, await readJsonBody(req));
  const svc = getDataset(body.datasetId).services.find((s) => s.id === id);
  if (!svc) throw new ApiError('NOT_FOUND', `Unknown service '${id}'`);
  return json({ service: updateServiceAvailability(body.datasetId, svc, body.availability, body.note, actor) });
});
