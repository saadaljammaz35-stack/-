import { ENDPOINTS } from '@/lib/core/endpoints';
import { serve } from '@/lib/server/serve';

export const runtime = 'nodejs';

export const PATCH = serve(ENDPOINTS.patchRestriction);
export const DELETE = serve(ENDPOINTS.deleteRestriction);
