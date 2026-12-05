'use client';
import { useEffect, useState } from 'react';
import { Activity, CheckCircle2, RefreshCw, XCircle } from 'lucide-react';
import { useI18n } from '@/lib/localization/i18n';
import { Alert, Badge, Button, Card, CardTitle, PageHeader, Spinner } from '@/components/ui/primitives';
import { DatasetFacts } from '@/components/info/InfoCards';
import { useDatasets } from '@/hooks/useData';
import { apiTransport, DEVICE_BUILD } from '@/lib/client/api-transport';
import type { healthService } from '@/lib/core/services';

type Health = ReturnType<typeof healthService>;

/** 503 (degraded) still carries the check results in its body. */
async function fetchHealth(): Promise<{ health: Health | null; err: boolean }> {
  try {
    const r = await apiTransport('/api/health', { cache: 'no-store' });
    return { health: (await r.json()) as Health, err: false };
  } catch {
    return { health: null, err: true };
  }
}

export default function StatusPage() {
  const { t, f } = useI18n();
  const [state, setState] = useState<{ health: Health | null; err: boolean } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [nonce, setNonce] = useState(0);
  const { data: datasets } = useDatasets();
  const health = state?.health ?? null;
  const err = state?.err ?? false;

  useEffect(() => {
    let alive = true;
    void fetchHealth().then((r) => {
      if (!alive) return;
      setState(r);
      setRefreshing(false);
    });
    return () => {
      alive = false;
    };
  }, [nonce]);

  const load = () => {
    setRefreshing(true);
    setNonce((n) => n + 1);
  };
  const loading = refreshing || state === null;

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <PageHeader
        title={t('statusPage.title')}
        subtitle={t(DEVICE_BUILD ? 'statusPage.subtitleDevice' : 'statusPage.subtitle')}
        icon={<Activity className="size-6" />}
        actions={
          <Button variant="secondary" size="sm" onClick={load} loading={loading}>
            <RefreshCw className="size-4" aria-hidden />
            {t('statusPage.refresh')}
          </Button>
        }
      />
      {err ? <Alert tone="danger">{t('statusPage.unreachable')}</Alert> : null}
      {!health && !err ? <Spinner label={t('common.loading')} /> : null}
      {health ? (
        <Card>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Badge tone={health.status === 'ok' ? 'success' : 'warning'}>{t(health.status === 'ok' ? 'statusPage.ok' : 'statusPage.degraded')}</Badge>
            <span className="text-sm text-muted">
              {t('statusPage.version')}: <span className="ltr-nums">{health.version}</span> · {t('statusPage.uptime')}: {f.durationPrecise(health.uptimeSeconds)} · {t('statusPage.checked')}: <span className="ltr-nums">{f.dateTime(health.timeIso)}</span> · {t('statusPage.runtime')}:{' '}
              <span data-testid="health-runtime">{t(health.runtime.platform === 'device' ? 'statusPage.runtime.device' : 'statusPage.runtime.server')}</span>
            </span>
          </div>
          <CardTitle as="h2">{t('statusPage.checks')}</CardTitle>
          <ul className="divide-y divide-line" data-testid="health-checks">
            {Object.entries(health.checks).map(([name, c]) => (
              <li key={name} className="flex items-start gap-3 py-2.5">
                {c.ok ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-shade" aria-label="OK" /> : <XCircle className="mt-0.5 size-5 shrink-0 text-danger" aria-label="FAIL" />}
                <div className="min-w-0">
                  <p className="font-semibold text-fg ltr-nums">{name}</p>
                  <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-surface-2 p-2 text-xs text-muted" dir="ltr">
                    {JSON.stringify(c.detail, null, 1)}
                  </pre>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <h2 className="text-lg font-bold text-fg">{t('statusPage.datasets')}</h2>
      <div className="grid gap-4 md:grid-cols-2">
        {datasets?.datasets.map((d) => (
          <Card key={d.id}>
            <Badge tone={d.mode === 'demo' ? 'gold' : 'primary'} className="mb-2">
              {t(d.mode === 'demo' ? 'mode.demo' : 'mode.real')}
            </Badge>
            <DatasetFacts ds={d} />
            <p className="mt-2 text-xs text-muted">
              {t('data.version')}: <span className="ltr-nums">{d.version}</span>
            </p>
          </Card>
        ))}
      </div>
    </div>
  );
}
