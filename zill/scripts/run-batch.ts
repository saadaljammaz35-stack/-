/**
 * Reproducible research batch: fastest route (baseline) vs the engine's recommendation.
 *
 * Usage:  npm run research:batch -- [datasetId] [YYYY-MM-DD] [maxBaseCases]
 *   defaults: demo-district, 2026-06-21 (summer solstice), 40
 *
 * Writes docs/results/<dataset>_<date>.{csv,json} and a short Markdown summary. Each dataset is
 * summarised on its own — real and demo results are never merged. No ZILL Control restrictions
 * are applied here (only the generated closure cases), so the run is reproducible from the
 * dataset file alone.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Dataset } from '../types/domain';
import { prepareDataset } from '../engines/adaptive/prepared';
import { DEFAULT_RESEARCH_PREFS, generateCases, runCase, summarize, toCsv, withClosureCases } from '../engines/research';

const [datasetId = 'demo-district', date = '2026-06-21', maxArg = '40'] = process.argv.slice(2);
if (!/^[a-z0-9-]{1,64}$/.test(datasetId) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
  console.error('Usage: npm run research:batch -- [datasetId] [YYYY-MM-DD] [maxBaseCases]');
  process.exit(2);
}
const max = Math.max(1, Math.min(500, Number(maxArg) || 40));

const file = ['demo', 'real'].map((d) => join(process.cwd(), 'data', d, `${datasetId}.json`)).find((f) => {
  try {
    readFileSync(f);
    return true;
  } catch {
    return false;
  }
});
if (!file) {
  console.error(`Dataset '${datasetId}' not found in data/demo or data/real`);
  process.exit(2);
}

const dataset = JSON.parse(readFileSync(file, 'utf8')) as Dataset;
const t0 = performance.now();
const prepared = prepareDataset(dataset);
const prepMs = performance.now() - t0;
const prefs = DEFAULT_RESEARCH_PREFS;
const cases = withClosureCases(prepared, generateCases(prepared, date, max), prefs);
const t1 = performance.now();
const results = cases.map((c) => runCase(prepared, c, prefs));
const runMs = performance.now() - t1;
const summary = summarize(results);

const outDir = join(process.cwd(), 'docs', 'results');
mkdirSync(outDir, { recursive: true });
const base = `${datasetId}_${date}`;
const meta = {
  datasetId,
  datasetMode: dataset.metadata.mode,
  datasetVersion: dataset.metadata.version,
  localDate: date,
  generatedAtIso: new Date().toISOString(),
  node: process.version,
  preferences: prefs,
  preparationMs: Math.round(prepMs),
  runMs: Math.round(runMs),
  note:
    dataset.metadata.mode === 'demo'
      ? 'SIMULATED DATA — shows engine behaviour on a synthetic district; not evidence of field performance.'
      : 'OpenStreetMap data with incomplete heights; modelled exposure, not field-measured.',
};
writeFileSync(join(outDir, `${base}.csv`), toCsv(results));
writeFileSync(join(outDir, `${base}.json`), JSON.stringify({ meta, summary, results }, null, 2));

const p = (v: number | null, d = 1) => (v === null ? 'not computable' : `${v.toFixed(d)}%`);
const md = `# Research batch — ${datasetId} — ${date}

> ${meta.note}

- Dataset: \`${datasetId}\` (${dataset.metadata.mode}), version \`${dataset.metadata.version}\`
- Generated: ${meta.generatedAtIso} on Node ${process.version}
- Preferences: mode \`${prefs.routeMode}\`, max time increase ${prefs.maxTimeIncreasePct}%
- Cases: ${summary.cases} (OK ${summary.ok}, NO_ROUTE ${summary.noRoute}, ERROR ${summary.errors}); closure cases ${summary.closureCases}
- Reduction % = (baseline direct sun − recommended direct sun) / baseline × 100; not computable when baseline = 0 (n computable = ${summary.sunReductionComputable})

| Metric | Value |
|---|---|
| Recommendation differs from fastest | ${summary.adaptiveDiffersFromBaseline} / ${summary.ok} |
| Mean direct-sun reduction | ${p(summary.sunReductionMeanPct)} |
| Median direct-sun reduction | ${p(summary.sunReductionMedianPct)} |
| Range | ${p(summary.sunReductionMinPct)} … ${p(summary.sunReductionMaxPct)} |
| Cases with reduction / increase / unchanged | ${summary.casesWithReduction} / ${summary.casesWithIncrease} / ${summary.casesUnchanged} |
| Mean walking-time increase | ${p(summary.timeIncreaseMeanPct)} (max ${p(summary.timeIncreaseMaxPct)}) |
| Mean longest-continuous-sun reduction | ${p(summary.continuousReductionMeanPct)} |
| Mean unknown-exposure share | ${p(summary.unknownShareMeanPct)} |
| Closure cases avoided | ${summary.closureCasesAvoided} / ${summary.closureCases} |
| Mean / max calculation time per case | ${summary.calculationTimeMeanMs?.toFixed(1) ?? '—'} ms / ${summary.calculationTimeMaxMs?.toFixed(1) ?? '—'} ms |

Files: \`${base}.csv\`, \`${base}.json\`. Re-run with \`npm run research:batch -- ${datasetId} ${date} ${max}\`.
`;
writeFileSync(join(outDir, `${base}.md`), md);
console.log(md);
