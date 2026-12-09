// Deploys dist/vercel to the Vercel project as production.
// Usage: VERCEL_TOKEN=... [VERCEL_TEAM_ID=...] [VERCEL_PROJECT=nabd-api] npm run deploy:vercel
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const token = process.env.VERCEL_TOKEN;
const teamId = process.env.VERCEL_TEAM_ID;
const project = process.env.VERCEL_PROJECT ?? 'nabd-api';
if (!token) throw new Error('VERCEL_TOKEN is not set');

const root = 'dist/vercel';
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else files.push({ file: relative(root, path), data: readFileSync(path).toString('base64'), encoding: 'base64' });
  }
})(root);

const query = teamId ? `?teamId=${encodeURIComponent(teamId)}` : '';
const response = await fetch(`https://api.vercel.com/v13/deployments${query}`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    name: project,
    project,
    target: 'production',
    files,
    projectSettings: { framework: null, buildCommand: '', installCommand: '', outputDirectory: null },
  }),
});
const body = await response.json();
if (!response.ok) {
  console.error(JSON.stringify(body.error ?? body));
  process.exit(1);
}
console.log(JSON.stringify({ id: body.id, url: `https://${body.url}`, readyState: body.readyState }));
