import app from './index.js';

// Vercel Node.js function with the Web signature: every method goes to the Hono app.
// vercel.json rewrites every path here, and the request keeps its original URL.
const handle = (request: Request) => app.fetch(request);

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
