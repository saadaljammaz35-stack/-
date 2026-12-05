import { handler, json, enforceRateLimit } from '@/lib/server/http';
import { RATE_LIMITS } from '@/lib/server/rate-limit';
import { healthService } from '@/lib/server/app-services';

export const runtime = 'nodejs';

export const GET = handler(async (req: Request) => {
  enforceRateLimit(req, RATE_LIMITS.read);
  const h = healthService();
  return json(h, { status: h.status === 'ok' ? 200 : 503 });
});
