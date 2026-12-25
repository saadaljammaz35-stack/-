/**
 * تقرير القبول من نتائج تشغيل فعلية، مو من ادعاء: يقرأ مخرجات vitest وPlaywright ويكتب docs/qa/REPORT.md.
 * pnpm qa:report يشغّل اختبارات الخادم والوحدات ثم يكتبه. نتائج المتصفح تنقرأ من آخر pnpm test:e2e.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ROOT } from './postgres.ts';

interface VitestReport {
  readonly startTime: number;
  readonly testResults: readonly {
    readonly name: string;
    readonly assertionResults: readonly {
      readonly ancestorTitles: readonly string[];
      readonly title: string;
      readonly status: string;
    }[];
  }[];
}
interface PlaywrightSuite {
  readonly title: string;
  readonly suites?: readonly PlaywrightSuite[];
  readonly specs?: readonly { readonly title: string; readonly ok: boolean }[];
}
interface PlaywrightReport {
  readonly suites: readonly PlaywrightSuite[];
  readonly stats: { readonly startTime: string };
}
interface Result {
  readonly area: string;
  readonly file: string;
  readonly title: string;
  readonly ok: boolean;
}
interface AcceptanceCase {
  readonly id: string;
  readonly given: string;
  readonly when: string;
  readonly then: string;
}

const dir = join(ROOT, 'test-results');
const read = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;
const files = existsSync(dir)
  ? readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .map((name) => join(dir, name))
      .sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs)
  : [];

// نفس الاختبار بأكثر من تشغيل: يُعتمد الأخير.
const results = new Map<string, Result>();
const add = (result: Result) => results.set(`${result.file}|${result.title}`, result);

for (const file of files) {
  if (/vitest.*\.json$/.test(file)) {
    for (const { name, assertionResults } of read<VitestReport>(file).testResults) {
      const path = relative(ROOT, name);
      // الملحقات الخاصة خارج المستودع، فما تدخل تقريره.
      if (path.startsWith('private')) continue;
      const unit = !path.includes('packages/server') && !path.includes('acceptance');
      for (const { ancestorTitles, title, status } of assertionResults) {
        if (status !== 'passed' && status !== 'failed') continue;
        add({
          area: unit ? 'الوحدات' : 'الخادم وقاعدة البيانات',
          file: path,
          title: [...ancestorTitles, title].filter(Boolean).join(' › '),
          ok: status === 'passed',
        });
      }
    }
  }
  if (/e2e.*\.json$/.test(file)) {
    const walk = (suite: PlaywrightSuite, spec: string) => {
      for (const { title, ok } of suite.specs ?? [])
        add({ area: 'التطبيق بالمتصفح', file: `tests/e2e/${spec}`, title, ok });
      for (const inner of suite.suites ?? []) walk(inner, spec);
    };
    for (const suite of read<PlaywrightReport>(file).suites) walk(suite, suite.title);
  }
}
if (results.size === 0) throw new Error('ما فيه نتائج في test-results. شغّل pnpm qa:report');

const all = [...results.values()];
const cell = (text: string) => text.replaceAll('|', '/').replaceAll('\n', ' ');
const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT })
  .toString()
  .trim();
const lines = [
  '# تقرير القبول',
  '',
  'يكتبه `pnpm qa:report` من نتائج تشغيل فعلية. لا تعدّله بيدك.',
  '',
  `آخر تشغيل: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC، على الإصدار \`${commit}\`.`,
  '',
  '| المجموعة | نجح | فشل |',
  '| --- | --- | --- |',
];
for (const area of [...new Set(all.map((item) => item.area))]) {
  const group = all.filter((item) => item.area === area);
  const good = group.filter(({ ok }) => ok).length;
  lines.push(`| ${area} | ${good} | ${group.length - good} |`);
}

const { cases } = read<{ readonly cases: readonly AcceptanceCase[] }>(
  join(ROOT, 'docs/spec/qa/acceptance.json'),
);
lines.push(
  '',
  '## حالات القبول من ملف المشروع',
  '',
  '| الحالة | المعطى | الحدث | المتوقع | النتيجة |',
  '| --- | --- | --- | --- | --- |',
);
let missing = 0;
for (const item of cases) {
  const run = all.find(({ title }) => title.includes(`› ${item.id}: `));
  if (run === undefined || !run.ok) missing += 1;
  const outcome = run === undefined ? 'ما اشتغلت' : run.ok ? 'ناجحة' : 'فاشلة';
  lines.push(`| ${[item.id, item.given, item.when, item.then, outcome].map(cell).join(' | ')} |`);
}

const failed = all.filter(({ ok }) => !ok);
lines.push('', '## الاختبارات الفاشلة', '');
if (failed.length === 0) lines.push('ما فيه.');
for (const { file, title } of failed) lines.push(`- \`${file}\`: ${title}`);

lines.push('', '## الاختبارات حسب الملف', '', '| الملف | العدد |', '| --- | --- |');
const perFile = new Map<string, number>();
for (const { file } of all) perFile.set(file, (perFile.get(file) ?? 0) + 1);
for (const [file, count] of [...perFile].sort(([a], [b]) => a.localeCompare(b)))
  lines.push(`| \`${file}\` | ${count} |`);

mkdirSync(join(ROOT, 'docs/qa'), { recursive: true });
writeFileSync(join(ROOT, 'docs/qa/REPORT.md'), `${lines.join('\n')}\n`);
console.log(
  `كُتب docs/qa/REPORT.md: ${all.length} اختبار، ${failed.length} فاشل، و${cases.length - missing} من ${cases.length} حالة قبول ناجحة.`,
);
if (failed.length > 0 || missing > 0) process.exitCode = 1;
