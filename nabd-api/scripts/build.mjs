// Bundles the API into one self-contained ES module per host:
//   dist/vercel/  api/index.mjs + vercel.json + package.json  (deployed by scripts/deploy-vercel.mjs)
//   dist/neon/    index.mjs + function.zip                     (Neon Functions)
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

import { build } from 'esbuild';

// Bundled CommonJS dependencies (pg) still call require/__dirname.
const banner = [
  "import { createRequire as __nabdRequire } from 'node:module';",
  "import { fileURLToPath as __nabdFileUrl } from 'node:url';",
  "import { dirname as __nabdDirname } from 'node:path';",
  'const require = __nabdRequire(import.meta.url);',
  'const __filename = __nabdFileUrl(import.meta.url);',
  'const __dirname = __nabdDirname(__filename);',
].join('\n');

const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  minify: true,
  sourcemap: false,
  legalComments: 'none',
  external: ['pg-native'],
  banner: { js: banner },
};

rmSync('dist', { recursive: true, force: true });

await build({ ...common, entryPoints: ['src/vercel.ts'], outfile: 'dist/vercel/api/index.mjs' });
writeFileSync('dist/vercel/package.json', JSON.stringify({ private: true, type: 'module' }, null, 2));
writeFileSync(
  'dist/vercel/vercel.json',
  JSON.stringify(
    {
      $schema: 'https://openapi.vercel.sh/vercel.json',
      regions: ['fra1'], // Frankfurt, next to the Neon database (aws-eu-central-1)
      functions: { 'api/index.mjs': { maxDuration: 30 } },
      rewrites: [{ source: '/(.*)', destination: '/api/index' }],
    },
    null,
    2,
  ),
);

await build({ ...common, entryPoints: ['src/index.ts'], outfile: 'dist/neon/index.mjs' });
mkdirSync('dist/neon', { recursive: true });
try {
  execFileSync('zip', ['-j', '-q', 'dist/neon/function.zip', 'dist/neon/index.mjs']);
} catch {
  console.warn('zip not found: dist/neon/function.zip not created');
}
console.log('built dist/vercel and dist/neon');
