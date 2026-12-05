import { handler, json, enforceRateLimit, readJsonBody, validate, ApiError } from '@/lib/server/http';
import { RATE_LIMITS } from '@/lib/server/rate-limit';
import { restrictionCreate } from '@/lib/validation/schemas';
import { authorizeControlWrite, createRestriction } from '@/lib/server/control-store';
import { getDataset } from '@/services/datasets/registry';

export const runtime = 'nodejs';

/** POST /api/control/restrictions — create a closure / restriction (authorised writes only). */
export const POST = handler(async (req: Request) => {
  enforceRateLimit(req, RATE_LIMITS.control);
  const actor = authorizeControlWrite(req);
  const body = validate(restrictionCreate, await readJsonBody(req));
  const ds = getDataset(body.datasetId);
  const known = new Set(ds.edges.map((e) => e.id));
  const unknown = body.edgeIds.filter((id) => !known.has(id));
  if (unknown.length) throw new ApiError('VALIDATION_FAILED', 'Unknown edge ids', unknown.map((id) => ({ path: 'edgeIds', message: id })));
  return json({ restriction: createRestriction(body, actor) }, { status: 201 });
});
