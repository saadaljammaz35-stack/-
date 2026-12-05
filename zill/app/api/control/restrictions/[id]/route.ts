import { z } from 'zod';
import { handler, json, enforceRateLimit, readJsonBody, validate } from '@/lib/server/http';
import { RATE_LIMITS } from '@/lib/server/rate-limit';
import { restrictionPatch } from '@/lib/validation/schemas';
import { authorizeControlWrite, removeRestriction, updateRestriction } from '@/lib/server/control-store';

export const runtime = 'nodejs';

const idSchema = z.string().uuid();

export const PATCH = handler(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  enforceRateLimit(req, RATE_LIMITS.control);
  const actor = authorizeControlWrite(req);
  const id = validate(idSchema, (await ctx.params).id);
  const patch = validate(restrictionPatch, await readJsonBody(req));
  return json({ restriction: updateRestriction(id, patch, actor) });
});

export const DELETE = handler(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  enforceRateLimit(req, RATE_LIMITS.control);
  const actor = authorizeControlWrite(req);
  const id = validate(idSchema, (await ctx.params).id);
  removeRestriction(id, actor);
  return json({ removed: id });
});
