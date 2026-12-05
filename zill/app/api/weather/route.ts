import { handler, json, enforceRateLimit, queryObject, validate } from '@/lib/server/http';
import { RATE_LIMITS } from '@/lib/server/rate-limit';
import { weatherQuery } from '@/lib/validation/schemas';
import { getWeather } from '@/services/open-meteo/client';

export const runtime = 'nodejs';

/** GET /api/weather?lat&lng[&date] — always 200; `available:false` + `error` when the provider fails. */
export const GET = handler(async (req: Request) => {
  enforceRateLimit(req, RATE_LIMITS.weather);
  const q = validate(weatherQuery, queryObject(req));
  return json(await getWeather(q.lat, q.lng, q.date ? new Date(q.date) : new Date()));
});
