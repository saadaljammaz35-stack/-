/** يكتب docs/openapi.json من جدول المسارات. مع --check يفشل إذا كان الملف قديماً. */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildOpenApi } from '@sumu/contracts/openapi';
import { ROOT } from './postgres.ts';

const file = join(ROOT, 'docs/openapi.json');
const { version } = JSON.parse(readFileSync(join(ROOT, 'apps/api/package.json'), 'utf8')) as {
  version: string;
};
const text = `${JSON.stringify(buildOpenApi(version), null, 2)}\n`;
if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8') !== text)
    throw new Error('docs/openapi.json قديم. شغّل: pnpm openapi');
} else {
  writeFileSync(file, text);
  console.log('كُتب docs/openapi.json');
}
