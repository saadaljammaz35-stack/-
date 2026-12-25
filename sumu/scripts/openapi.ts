/**
 * يكتب docs/openapi.json من جدول المسارات، وبصمة العقود اللي يعرف منها الجوال إن المحفوظ عنده
 * من نسخة ثانية. مع --check يفشل إذا كان واحد منهم قديماً.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildOpenApi } from '@sumu/contracts/openapi';
import { ROOT } from './postgres.ts';

const file = join(ROOT, 'docs/openapi.json');
const { version } = JSON.parse(readFileSync(join(ROOT, 'apps/api/package.json'), 'utf8')) as {
  version: string;
};
const text = `${JSON.stringify(buildOpenApi(version), null, 2)}\n`;
const stampFile = join(ROOT, 'packages/contracts/src/stamp.ts');
const hash = createHash('sha256').update(text).digest('hex').slice(0, 12);
const stamp = `/** يكتبه \`pnpm openapi\`: يتغير مع أي تغيير في العقود. */\nexport const CONTRACT_STAMP = '${hash}';\n`;
if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8') !== text || readFileSync(stampFile, 'utf8') !== stamp)
    throw new Error('docs/openapi.json أو بصمة العقود قديمة. شغّل: pnpm openapi');
} else {
  writeFileSync(file, text);
  writeFileSync(stampFile, stamp);
  console.log('كُتب docs/openapi.json وبصمة العقود');
}
