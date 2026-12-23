/** يبني نسختي المتصفح معاً: التطبيق ولوحة الإدارة. الاختبارات الكاملة تعمل على هذا البناء. */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { ROOT } from './postgres.ts';

const builds = [
  ['apps/mobile', 'expo', 'export', '--platform', 'web', '--output-dir', 'dist'],
  ['apps/admin', 'vite', 'build'],
] as const;

const results = await Promise.all(
  builds.map(
    ([dir, command, ...args]) =>
      new Promise<boolean>((resolve) => {
        let output = '';
        const child = spawn('pnpm', ['exec', command, ...args], {
          cwd: join(ROOT, dir),
          env: { ...process.env, CI: '1' },
        });
        for (const stream of [child.stdout, child.stderr])
          stream.on('data', (chunk: Buffer) => (output += chunk.toString()));
        child.on('exit', (code) => {
          console.log(code === 0 ? `تم ${dir}` : `فشل ${dir}\n${output}`);
          resolve(code === 0);
        });
      }),
  ),
);
process.exit(results.every(Boolean) ? 0 : 1);
