/**
 * Serves one endpoint of the shared API table (`lib/core/endpoints.ts`) as a Next.js Route
 * Handler: rate limit, body parsing with the size limit, server-side write authorisation,
 * uniform JSON responses and errors.
 */
import './app-services';
import type { Endpoint } from '@/lib/core/endpoints';
import { authorizeControlWrite } from './control-store';
import { enforceRateLimit, handler, json, queryObject, readJsonBody } from './http';
import { RATE_LIMITS } from './rate-limit';

type RouteContext = { params: Promise<Record<string, string>> };

export function serve(endpoint: Endpoint): (req: Request, ctx?: RouteContext) => Promise<Response> {
  return handler(async (req: Request, ctx?: RouteContext) => {
    enforceRateLimit(req, RATE_LIMITS[endpoint.rate]);
    const result = await endpoint.run({
      query: queryObject(req),
      params: ctx ? await ctx.params : {},
      readBody: () => readJsonBody(req),
      authorizeWrite: () => authorizeControlWrite(req),
    });
    return json(result.body, { status: result.status });
  });
}
