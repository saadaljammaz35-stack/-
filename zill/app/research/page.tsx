'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Download, FlaskConical, Play } from 'lucide-react';
import { useApp } from '@/stores/app-store';
import { useI18n } from '@/lib/localization/i18n';
import { useDatasetSummary } from '@/hooks/useData';
import { HttpError, apiFetch, useMountSnapshot } from '@/hooks/useFetch';
import { makkahDate } from '@/lib/client/trip';
import { Alert, Badge, Button, Card, CardTitle, Kpi, PageHeader, Spinner, cx, inputClass } from '@/components/ui/primitives';
import type { researchService } from '@/lib/server/app-services';

type Run = ReturnType<typeof researchService>;

function download(name: string, mime: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ResearchPage() {
  const { t, f, locale } = useI18n();
  const datasetId = useApp((s) => s.datasetId);
  const prefs = useApp((s) => s.preferences);
  const ds = useDatasetSummary(datasetId);
  const now = useMountSnapshot(() => new Date().toISOString());
  const [picked, setDate] = useState<string | null>(null);
  const date = picked ?? (now ? makkahDate(now) : '');
  const [maxCases, setMaxCases] = useState(40);
  const [lastRun, setRun] = useState<Run | null>(null);
  // A run belongs to one dataset: never show results of another mode after switching.
  const run = lastRun && lastRun.datasetId === datasetId ? lastRun : null;
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);


  const start = async () => {
    setLoading(true);
    setErr(null);
    try {
      const body = { datasetId, date, maxCases, preferences: { routeMode: prefs.routeMode, maxTimeIncreasePct: prefs.maxTimeIncreasePct, wheelchair: prefs.wheelchair, avoidSteps: prefs.avoidSteps } };
      setRun(await apiFetch<Run>('/api/research/run', { method: 'POST', body: JSON.stringify(body) }));
    } catch (e) {
      setErr(e instanceof HttpError ? `${e.status} ${e.code}: ${e.message}` : String(e));
    } finally {
      setLoading(false);
    }
  };

  const pctOrNa = (v: number | null, d = 1) => (v === null ? t('research.notComputable') : `${f.num(v, d)}%`);
  const s = run?.summary;
  const fileBase = run ? `zill-research-${run.datasetId}-${run.localDate}-${run.datasetVersion}` : 'zill-research';

  return (
    <div className="space-y-6">
      <PageHeader title={t('research.title')} subtitle={t('research.subtitle')} icon={<FlaskConical className="size-6" />} />

      <Card>
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <p className="mb-1 text-sm font-medium text-fg">{t('mode.switch')}</p>
            {ds ? (
              <p className="flex items-center gap-2 text-sm">
                <Badge tone={ds.mode === 'demo' ? 'gold' : 'primary'}>{t(ds.mode === 'demo' ? 'mode.demo' : 'mode.real')}</Badge>
                {locale === 'en' ? ds.name.en : ds.name.ar}
              </p>
            ) : null}
          </div>
          <div>
            <label htmlFor="rs-date" className="mb-1 block text-sm font-medium text-fg">
              {t('research.date')}
            </label>
            <input id="rs-date" type="date" className={cx(inputClass, 'w-44 ltr-nums')} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} data-testid="research-date" />
          </div>
          <div>
            <label htmlFor="rs-n" className="mb-1 block text-sm font-medium text-fg">
              {t('research.cases')}
            </label>
            <input id="rs-n" type="number" min={1} max={120} className={cx(inputClass, 'w-28 ltr-nums')} value={maxCases} onChange={(e) => setMaxCases(Math.max(1, Math.min(120, Number(e.target.value) || 1)))} />
          </div>
          <Button onClick={start} loading={loading} disabled={!date} data-testid="research-run">
            <Play className="size-4" aria-hidden />
            {loading ? t('research.running') : t('research.run')}
          </Button>
        </div>
        <p className="mt-3 text-xs text-muted">{t('research.casesNote')}</p>
        <p className="mt-1 text-xs text-muted">{t('research.prefsNote')}</p>
      </Card>

      <Alert tone="info">{t('research.formula')}</Alert>
      <Alert tone="info">{t('research.separate')}</Alert>
      {err ? <Alert tone="danger">{err}</Alert> : null}
      {loading && !run ? <Spinner label={t('research.running')} /> : null}
      {!run && !loading ? <p className="text-sm text-muted">{t('research.noRun')}</p> : null}

      {run && s ? (
        <>
          {run.datasetMode === 'demo' ? <Alert tone="warning">{t('research.demoWarning')}</Alert> : null}
          <Card>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="mb-0">{t('research.summary')}</CardTitle>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => download(`${fileBase}.csv`, 'text/csv;charset=utf-8', run.csv)} data-testid="export-csv">
                  <Download className="size-4" aria-hidden />
                  {t('research.exportCsv')}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => download(`${fileBase}.json`, 'application/json', JSON.stringify({ ...run, csv: undefined }, null, 2))} data-testid="export-json">
                  <Download className="size-4" aria-hidden />
                  {t('research.exportJson')}
                </Button>
              </div>
            </div>
            <p className="mb-3 text-xs text-muted ltr-nums">
              {run.datasetId} · v{run.datasetVersion} · {run.localDate} · {f.dateTime(run.generatedAtIso)} · {f.num(run.totalMs)} ms
            </p>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="research-summary">
              <Kpi label={t('research.kpi.cases')} value={f.num(s.cases)} hint={`${t('research.kpi.ok')}: ${f.num(s.ok)} · NO_ROUTE: ${f.num(s.noRoute)} · ERROR: ${f.num(s.errors)}`} />
              <Kpi label={t('research.kpi.differs')} value={f.num(s.adaptiveDiffersFromBaseline)} />
              <Kpi label={t('research.kpi.meanReduction')} value={pctOrNa(s.sunReductionMeanPct)} tone="shade" hint={`n = ${f.num(s.sunReductionComputable)}`} />
              <Kpi label={t('research.kpi.medianReduction')} value={pctOrNa(s.sunReductionMedianPct)} hint={`${t('research.kpi.range')}: ${pctOrNa(s.sunReductionMinPct)} … ${pctOrNa(s.sunReductionMaxPct)}`} />
              <Kpi label={t('research.kpi.withReduction')} value={f.num(s.casesWithReduction)} hint={`${t('research.kpi.withIncrease')}: ${f.num(s.casesWithIncrease)} · ${t('research.kpi.unchanged')}: ${f.num(s.casesUnchanged)}`} />
              <Kpi label={t('research.kpi.timeIncrease')} value={pctOrNa(s.timeIncreaseMeanPct)} tone="sun" hint={`max ${pctOrNa(s.timeIncreaseMaxPct)}`} />
              <Kpi label={t('research.kpi.continuous')} value={pctOrNa(s.continuousReductionMeanPct)} />
              <Kpi label={t('research.kpi.closures')} value={`${f.num(s.closureCasesAvoided)} / ${f.num(s.closureCases)}`} hint={`${t('research.kpi.calcTime')}: ${s.calculationTimeMeanMs === null ? '—' : `${f.num(s.calculationTimeMeanMs, 1)} ms`}`} />
            </div>
            <p className="mt-3 text-xs text-muted">
              {t('research.kpi.unknownShare')}: {pctOrNa(s.unknownShareMeanPct)}
            </p>
          </Card>

          <Card>
            <CardTitle>{t('research.results')}</CardTitle>
            <div className="max-h-[560px] overflow-auto">
              <table className="w-full min-w-[760px] text-xs" data-testid="research-table">
                <thead className="sticky top-0 bg-surface">
                  <tr className="border-b border-line text-muted">
                    <th scope="col" className="py-2 text-start font-medium">{t('research.col.case')}</th>
                    <th scope="col" className="py-2 text-start font-medium">{t('research.col.baseSun')}</th>
                    <th scope="col" className="py-2 text-start font-medium">{t('research.col.adaptSun')}</th>
                    <th scope="col" className="py-2 text-start font-medium">{t('research.col.reduction')}</th>
                    <th scope="col" className="py-2 text-start font-medium">{t('research.col.time')}</th>
                    <th scope="col" className="py-2 text-start font-medium">{t('research.col.unknown')}</th>
                    <th scope="col" className="py-2 text-start font-medium">{t('research.col.closure')}</th>
                    <th scope="col" className="py-2 text-start font-medium">{t('control.statusLabel')}</th>
                  </tr>
                </thead>
                <tbody>
                  {run.results.map((r) => (
                    <tr key={r.caseId} className="border-b border-line/50">
                      <th scope="row" className="py-1.5 text-start font-medium text-fg">
                        <span className="ltr-nums">{r.caseId}</span>
                        <span className="block font-normal text-muted">{r.label}</span>
                      </th>
                      <td className="py-1.5 ltr-nums">{r.baseline ? f.num(r.baseline.directSunSeconds) : '—'}</td>
                      <td className="py-1.5 ltr-nums">{r.adaptive ? f.num(r.adaptive.directSunSeconds) : '—'}</td>
                      <td className={cx('py-1.5 ltr-nums', r.sunReductionPct !== null && r.sunReductionPct < 0 && 'text-danger')}>{pctOrNa(r.sunReductionPct)}</td>
                      <td className="py-1.5 ltr-nums">{r.timeIncreasePct === null ? '—' : `${f.num(r.timeIncreasePct, 1)}%`}</td>
                      <td className="py-1.5 ltr-nums">{r.adaptive ? f.num(r.adaptive.unknownSeconds) : '—'}</td>
                      <td className="py-1.5">{r.closedEdgeIds.length ? (r.closedEdgesAvoided ? t('research.avoided') : t('research.notAvoided')) : '—'}</td>
                      <td className="py-1.5 ltr-nums">{r.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      ) : null}

      <Card>
        <CardTitle>{t('research.single')}</CardTitle>
        <p className="text-sm text-muted">{t('research.singleNote')}</p>
        <Link href="/routes" className="mt-3 inline-flex h-9 items-center rounded-xl border border-line px-3 text-sm font-medium text-fg hover:bg-surface-2">
          {t('routes.title')}
        </Link>
      </Card>
    </div>
  );
}
