import { ENDPOINTS } from '@/lib/core/endpoints';
import { serve } from '@/lib/server/serve';

export const runtime = 'nodejs';
export const maxDuration = 60;

export const POST = serve(ENDPOINTS.research);
