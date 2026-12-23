/** يفحص أنواع كل الحزم معاً، ويطبع أخطاء كل حزمة تحت اسمها. */
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const projects = ['packages', 'apps']
  .flatMap((group) => readdirSync(join(root, group)).map((name) => join(group, name)))
  .concat('.')
  .filter((dir) => existsSync(join(root, dir, 'tsconfig.json')));

const results = await Promise.all(
  projects.map(
    (dir) =>
      new Promise<boolean>((resolve) => {
        const child = spawn(process.execPath, [
          join(root, 'node_modules/typescript/bin/tsc'),
          '--noEmit',
          '-p',
          join(root, dir),
          '--pretty',
          'false',
        ]);
        let output = '';
        child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
        child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
        child.on('close', (code) => {
          console.log(`${code === 0 ? '✓' : '✗'} ${dir === '.' ? 'scripts وtests' : dir}`);
          if (code !== 0) console.log(output);
          resolve(code === 0);
        });
      }),
  ),
);
process.exit(results.every(Boolean) ? 0 : 1);
