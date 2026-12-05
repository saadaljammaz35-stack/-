'use client';
import { useCallback, useMemo, useState } from 'react';
import { AlertTriangle, BellRing, ClipboardList, KeyRound, LayoutDashboard, Lock, Plus, ShieldCheck, Trash2, Unlock, Wrench } from 'lucide-react';
import { useApp, usePlan } from '@/stores/app-store';
import { useI18n } from '@/lib/localization/i18n';
import { useDatasetSummary } from '@/hooks/useData';
import { HttpError, apiFetch, invalidate, useFetch, useMountSnapshot } from '@/hooks/useFetch';
import { ZillMap, type MapFeatureInfo } from '@/components/maps/ZillMap';
import { ForecastChart } from '@/components/charts/ForecastChart';
import { Alert, Badge, Button, Card, CardTitle, Kpi, PageHeader, Spinner, cx, inputClass } from '@/components/ui/primitives';
import { fromMakkahLocalInput, makkahDate } from '@/lib/client/trip';
import type { controlStateService, forecastService } from '@/lib/core/services';
import type { AuditLogEntry, Availability, RestrictionStatus } from '@/types/domain';
import type { MessageKey } from '@/locales/ar';

type ControlState = ReturnType<typeof controlStateService> & { audit: AuditLogEntry[] };
type Forecast = ReturnType<typeof forecastService>;
type NetFC = { features: { properties: { id: string; name: string | null; nameAr: string | null; lengthMeters: number } }[] };

const TOKEN_KEY = 'zill.control.token';
const STATUSES: RestrictionStatus[] = ['CLOSED', 'RESTRICTED', 'UNVERIFIED', 'OPEN'];

export default function ControlPage() {
  const { t, f, locale } = useI18n();
  const datasetId = useApp((s) => s.datasetId);
  const ds = useDatasetSummary(datasetId);
  const stateUrl = `/api/control/state?datasetId=${encodeURIComponent(datasetId)}`;
  const { data: state, error, reload } = useFetch<ControlState>(stateUrl, 0);
  const storedToken = useMountSnapshot(() => sessionStorage.getItem(TOKEN_KEY) ?? '');
  const [typedToken, setToken] = useState<string | null>(null);
  const token = typedToken ?? storedToken ?? '';
  const [netVersion, setNetVersion] = useState(0);
  const [writeErr, setWriteErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);


  const authMode = state?.auth.authMode;
  const canWrite = authMode === 'local' || authMode === 'device' || (authMode === 'token' && token.length >= 16);

  const write = useCallback(
    async (url: string, method: string, body?: unknown) => {
      setBusy(true);
      setWriteErr(null);
      try {
        await apiFetch(url, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: authMode === 'token' && token ? { authorization: `Bearer ${token}` } : undefined });
        invalidate('/api/control');
        invalidate(`/api/datasets/${datasetId}`);
        // The trip planner must not reuse plans computed before this change.
        usePlan.getState().setPlan(null, null);
        reload();
        setNetVersion((v) => v + 1);
        return true;
      } catch (e) {
        setWriteErr(e instanceof HttpError ? `${e.status} ${e.code}: ${e.message}` : String(e));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [authMode, token, datasetId, reload],
  );

  return (
    <div className="space-y-6">
      <PageHeader title={t('control.title')} subtitle={t('control.subtitle')} icon={<LayoutDashboard className="size-6" />} />
      {error ? <Alert tone="danger">{t('common.error')}: {error.message}</Alert> : null}
      {!state ? <Spinner label={t('common.loading')} /> : null}
      {state ? (
        <>
          <Card className="flex flex-wrap items-center gap-3" data-testid="control-auth">
            {authMode === 'read-only' ? <Lock className="size-5 text-muted" aria-hidden /> : authMode === 'token' ? <ShieldCheck className="size-5 text-shade" aria-hidden /> : <Unlock className="size-5 text-warning-fg" aria-hidden />}
            <span className="font-medium text-fg">{t(`control.auth.${authMode}` as MessageKey)}</span>
            <Badge tone={state.datasetMode === 'demo' ? 'gold' : 'primary'}>{t(state.datasetMode === 'demo' ? 'mode.demo' : 'mode.real')}</Badge>
            <span className="text-sm text-muted">{locale === 'en' ? state.datasetName.en : state.datasetName.ar}</span>
            {authMode === 'token' ? (
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:ms-auto">
                <label htmlFor="ctl-token" className="flex items-center gap-1 text-sm text-fg">
                  <KeyRound className="size-4" aria-hidden />
                  {t('control.tokenLabel')}
                </label>
                <input
                  id="ctl-token"
                  type="password"
                  autoComplete="off"
                  className={cx(inputClass, 'h-9 w-56')}
                  value={token}
                  onChange={(e) => {
                    setToken(e.target.value);
                    sessionStorage.setItem(TOKEN_KEY, e.target.value);
                  }}
                />
                <span className="text-xs text-muted">{t('control.tokenNote')}</span>
              </div>
            ) : null}
            {authMode === 'device' ? (
              <p className="w-full text-sm text-muted" data-testid="control-device-note">
                {t('control.deviceNote')}
              </p>
            ) : null}
            {state.auth.warnings.map((w) => (
              <Alert key={w} tone="warning" className="w-full">
                {w}
              </Alert>
            ))}
          </Card>

          <section aria-label={t('control.kpis')} className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Kpi label={t('control.kpi.network')} value={f.distance(state.counts.networkLengthMeters)} hint={`${f.num(state.counts.edges)} ${t('control.kpi.segments')}`} />
            <Kpi label={t('control.kpi.closedNow')} value={f.num(state.counts.closedSegmentsNow)} tone={state.counts.closedSegmentsNow ? 'danger' : 'default'} hint={`${t('control.kpi.restrictions')}: ${f.num(state.counts.restrictionsActiveNow)}`} />
            <Kpi label={t('control.kpi.services')} value={`${f.num(state.counts.servicesAvailable)} / ${f.num(state.counts.services)}`} />
            <Kpi
              label={state.exposureNow.isDaylight ? t('control.kpi.shadeNow') : t('sun.night')}
              value={state.exposureNow.isDaylight ? f.pct(state.exposureNow.shadedRatio) : '—'}
              tone="shade"
              hint={state.exposureNow.isDaylight ? `${t('control.kpi.sunNow')} ${f.pct(state.exposureNow.directSunRatio)} · ${t('control.kpi.unknownNow')} ${f.pct(state.exposureNow.unknownRatio)}` : undefined}
            />
          </section>

          <Card>
            <CardTitle icon={<BellRing className="size-5" />}>{t('control.alerts')}</CardTitle>
            {state.alerts.length === 0 ? (
              <p className="text-sm text-muted">{t('control.noAlerts')}</p>
            ) : (
              <ul className="space-y-2" data-testid="control-alerts">
                {state.alerts.map((a) => (
                  <li key={a.code}>
                    <Alert tone={a.severity === 'danger' ? 'danger' : a.severity === 'warning' ? 'warning' : 'info'}>
                      <span data-code={a.code}>{t(`control.alert.${a.code}` as MessageKey, a.values)}</span>
                    </Alert>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {writeErr ? (
            <Alert tone="danger" title={t('control.writeFailed')}>
              <span className="ltr-nums">{writeErr}</span>
            </Alert>
          ) : null}

          {ds ? <RestrictionsPanel state={state} bbox={ds.bbox} datasetId={datasetId} canWrite={canWrite} busy={busy} write={write} netVersion={netVersion} realMode={ds.mode === 'real'} /> : null}
          <ServicesPanel state={state} datasetId={datasetId} canWrite={canWrite} busy={busy} write={write} />
          <ForecastPanel datasetId={datasetId} />
          <AuditPanel audit={state.audit} />
        </>
      ) : null}
    </div>
  );
}

type WriteFn = (url: string, method: string, body?: unknown) => Promise<boolean>;

function RestrictionsPanel({ state, bbox, datasetId, canWrite, busy, write, netVersion, realMode }: { state: ControlState; bbox: [number, number, number, number]; datasetId: string; canWrite: boolean; busy: boolean; write: WriteFn; netVersion: number; realMode: boolean }) {
  const { t, f, locale } = useI18n();
  const { data: net } = useFetch<NetFC>(`/api/datasets/${encodeURIComponent(datasetId)}/layers/network`, 60_000);
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<RestrictionStatus>('CLOSED');
  const [reason, setReason] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

  const edges = useMemo(() => net?.features.map((x) => x.properties) ?? [], [net]);
  const nameOf = (id: string) => {
    const e = edges.find((x) => x.id === id);
    const n = e ? (locale === 'en' ? e.name : (e.nameAr ?? e.name)) : null;
    return n ? `${n} (${id})` : id;
  };
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return edges.filter((e) => e.id.toLowerCase().includes(q) || (e.name ?? '').toLowerCase().includes(q) || (e.nameAr ?? '').includes(query.trim())).slice(0, 8);
  }, [edges, query]);

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id].slice(0, 100)));
  const onFeature = (fi: MapFeatureInfo) => {
    if (fi.kind === 'edge' && typeof fi.properties.id === 'string') toggle(fi.properties.id);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    if (!selected.length) return setFormErr(t('control.selectSegment'));
    if (reason.trim().length < 3) return setFormErr(t('control.reasonRequired'));
    const validFromIso = from ? fromMakkahLocalInput(from) : null;
    const validToIso = to ? fromMakkahLocalInput(to) : null;
    if (validFromIso && validToIso && Date.parse(validFromIso) >= Date.parse(validToIso)) return setFormErr(t('control.periodInvalid'));
    const ok = await write('/api/control/restrictions', 'POST', { datasetId, edgeIds: selected, status, reason: reason.trim(), validFromIso, validToIso });
    if (ok) {
      setSelected([]);
      setReason('');
      setFrom('');
      setTo('');
    }
  };

  return (
    <Card>
      <CardTitle icon={<Wrench className="size-5" />}>{t('control.restrictions')}</CardTitle>
      <p className="mb-4 text-sm text-muted">{t('control.affectsRouting')}</p>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="overflow-hidden rounded-xl border border-line">
          <ZillMap
            datasetId={datasetId}
            bbox={bbox}
            ariaLabel={t('control.mapLabel')}
            className="h-[380px]"
            networkVersion={netVersion}
            highlightEdgeIds={selected}
            onFeatureClick={canWrite ? onFeature : undefined}
            visible={{ basemap: realMode, shadows: false, uncertain: false, places: false, routes: false, canopies: false }}
          />
          <p className="border-t border-line bg-surface-2 px-3 py-2 text-xs text-muted">{t('control.mapHint')}</p>
        </div>

        <div className="space-y-5">
          {canWrite ? (
            <form onSubmit={submit} className="space-y-3 rounded-xl border border-line p-3" noValidate data-testid="restriction-form">
              <h3 className="flex items-center gap-2 font-semibold text-fg">
                <Plus className="size-4" aria-hidden />
                {t('control.newRestriction')}
              </h3>
              <div>
                <label htmlFor="seg-search" className="mb-1 block text-sm font-medium text-fg">
                  {t('control.segment')}
                </label>
                <input id="seg-search" className={inputClass} placeholder={t('control.searchSegment')} value={query} onChange={(e) => setQuery(e.target.value)} data-testid="segment-search" />
                {matches.length ? (
                  <ul className="mt-1 max-h-48 overflow-auto rounded-lg border border-line" role="listbox" aria-label={t('control.segment')}>
                    {matches.map((m) => (
                      <li key={m.id}>
                        <button type="button" role="option" aria-selected={selected.includes(m.id)} onClick={() => toggle(m.id)} className={cx('flex w-full justify-between gap-2 px-3 py-2 text-start text-sm hover:bg-surface-2', selected.includes(m.id) && 'bg-accent-soft')}>
                          <span className="truncate">{(locale === 'en' ? m.name : (m.nameAr ?? m.name)) ?? t('navigate.unnamed')}</span>
                          <span className="shrink-0 text-xs text-muted ltr-nums">
                            {m.id} · {f.distance(m.lengthMeters)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {selected.length ? (
                  <ul className="mt-2 flex flex-wrap gap-1.5" aria-label={t('control.selectedSegments')}>
                    {selected.map((id) => (
                      <li key={id}>
                        <button type="button" onClick={() => toggle(id)} className="rounded-full border border-zill-gold bg-accent-soft px-2.5 py-0.5 text-xs text-fg" aria-label={`${t('control.remove')} ${id}`}>
                          {nameOf(id)} ×
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-xs text-muted">{t('control.selectSegment')}</p>
                )}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="r-status" className="mb-1 block text-sm font-medium text-fg">
                    {t('control.statusLabel')}
                  </label>
                  <select id="r-status" className={inputClass} value={status} onChange={(e) => setStatus(e.target.value as RestrictionStatus)} data-testid="restriction-status">
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {t(`control.status.${s}` as MessageKey)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="r-reason" className="mb-1 block text-sm font-medium text-fg">
                    {t('control.reason')}
                  </label>
                  <input id="r-reason" className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} required data-testid="restriction-reason" />
                </div>
                <div>
                  <label htmlFor="r-from" className="mb-1 block text-sm font-medium text-fg">
                    {t('control.validFrom')} <span className="text-xs font-normal text-muted">({t('sun.localTime')})</span>
                  </label>
                  <input id="r-from" type="datetime-local" className={cx(inputClass, 'ltr-nums')} value={from} onChange={(e) => setFrom(e.target.value)} />
                </div>
                <div>
                  <label htmlFor="r-to" className="mb-1 block text-sm font-medium text-fg">
                    {t('control.validTo')}
                  </label>
                  <input id="r-to" type="datetime-local" className={cx(inputClass, 'ltr-nums')} value={to} onChange={(e) => setTo(e.target.value)} />
                </div>
              </div>
              <p className="text-xs text-muted">{t('control.periodNote')}</p>
              {formErr ? <p className="text-sm text-danger" role="alert">{formErr}</p> : null}
              <Button type="submit" loading={busy} data-testid="restriction-save">
                {t('control.save')}
              </Button>
            </form>
          ) : (
            <Alert tone="info">{t('control.readOnlyNote')}</Alert>
          )}

          <div>
            <h3 className="mb-2 font-semibold text-fg">{t('control.currentRestrictions')}</h3>
            {state.restrictions.length === 0 ? (
              <p className="text-sm text-muted">{t('control.noRestrictions')}</p>
            ) : (
              <ul className="space-y-2" data-testid="restriction-list">
                {state.restrictions.map((r) => (
                  <li key={r.id} className="rounded-xl border border-line p-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={r.status === 'CLOSED' ? 'danger' : r.status === 'OPEN' ? 'success' : 'warning'}>{t(`control.status.${r.status}` as MessageKey)}</Badge>
                      <span className="font-medium text-fg">{r.reason}</span>
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      {r.edgeIds.map(nameOf).join('، ')}
                    </p>
                    <p className="mt-1 text-xs text-muted ltr-nums">
                      {r.validFromIso ? f.dateTime(r.validFromIso) : '—'} → {r.validToIso ? f.dateTime(r.validToIso) : t('control.openEnded')}
                    </p>
                    {canWrite ? (
                      <div className="mt-2 flex gap-2">
                        {r.status !== 'OPEN' ? (
                          <Button size="sm" variant="secondary" disabled={busy} onClick={() => write(`/api/control/restrictions/${r.id}`, 'PATCH', { status: 'OPEN' })}>
                            <Unlock className="size-4" aria-hidden />
                            {t('control.reopen')}
                          </Button>
                        ) : null}
                        <Button size="sm" variant="danger" disabled={busy} onClick={() => write(`/api/control/restrictions/${r.id}`, 'DELETE')} data-testid="restriction-delete">
                          <Trash2 className="size-4" aria-hidden />
                          {t('control.remove')}
                        </Button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}

function ServicesPanel({ state, datasetId, canWrite, busy, write }: { state: ControlState; datasetId: string; canWrite: boolean; busy: boolean; write: WriteFn }) {
  const { t, locale } = useI18n();
  const [notes, setNotes] = useState<Record<string, string>>({});
  return (
    <Card>
      <CardTitle icon={<ClipboardList className="size-5" />}>{t('control.servicesTitle')}</CardTitle>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm" data-testid="services-table">
          <thead>
            <tr className="border-b border-line text-xs text-muted">
              <th scope="col" className="py-2 text-start font-medium">{t('map.edge.name')}</th>
              <th scope="col" className="py-2 text-start font-medium">{t('map.service.type')}</th>
              <th scope="col" className="py-2 text-start font-medium">{t('control.statusLabel')}</th>
              <th scope="col" className="py-2 text-start font-medium">{t('control.note')}</th>
              <th scope="col" className="py-2 text-start font-medium">{t('services.lastVerified')}</th>
            </tr>
          </thead>
          <tbody>
            {state.services.map((s) => (
              <tr key={s.id} className="border-b border-line/60">
                <th scope="row" className="py-2 text-start font-medium text-fg">
                  {locale === 'en' ? s.name : (s.nameAr ?? s.name)}
                </th>
                <td className="py-2">{t(`service.${s.type}` as MessageKey)}</td>
                <td className="py-2">
                  {canWrite ? (
                    <select
                      aria-label={`${t('control.statusLabel')} — ${s.nameAr ?? s.name}`}
                      className={cx(inputClass, 'h-9 w-36')}
                      value={s.availability}
                      disabled={busy}
                      onChange={(e) => write(`/api/control/services/${encodeURIComponent(s.id)}`, 'PATCH', { datasetId, availability: e.target.value as Availability, note: notes[s.id]?.trim() || null })}
                      data-testid={`service-status-${s.id}`}
                    >
                      <option value="AVAILABLE">{t('services.available')}</option>
                      <option value="UNAVAILABLE">{t('services.unavailable')}</option>
                      <option value="UNKNOWN">{t('services.unknown')}</option>
                    </select>
                  ) : (
                    <Badge tone={s.availability === 'AVAILABLE' ? 'success' : s.availability === 'UNAVAILABLE' ? 'danger' : 'unknown'}>{t(s.availability === 'AVAILABLE' ? 'services.available' : s.availability === 'UNAVAILABLE' ? 'services.unavailable' : 'services.unknown')}</Badge>
                  )}
                </td>
                <td className="py-2">
                  {canWrite ? (
                    <input aria-label={`${t('control.note')} — ${s.nameAr ?? s.name}`} className={cx(inputClass, 'h-9')} maxLength={300} value={notes[s.id] ?? s.controlNote ?? ''} onChange={(e) => setNotes((n) => ({ ...n, [s.id]: e.target.value }))} />
                  ) : (
                    <span className="text-muted">{s.controlNote ?? '—'}</span>
                  )}
                </td>
                <td className="py-2 text-xs text-muted">{s.availabilitySource === 'ZILL_CONTROL' ? t('services.statusFromControl') : t('services.statusFromDataset')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canWrite ? <p className="mt-2 text-xs text-muted">{t('control.serviceNoteHint')}</p> : null}
    </Card>
  );
}

function ForecastPanel({ datasetId }: { datasetId: string }) {
  const { t } = useI18n();
  const now = useMountSnapshot(() => new Date().toISOString());
  const [picked, setDate] = useState<string | null>(null);
  const date = picked ?? (now ? makkahDate(now) : '');
  const { data, loading, error } = useFetch<Forecast>(date ? `/api/control/forecast?datasetId=${encodeURIComponent(datasetId)}&date=${date}` : null, 5 * 60_000);
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <CardTitle className="mb-0" icon={<AlertTriangle className="size-5" />}>
          {t('control.forecast')}
        </CardTitle>
        <div className="flex items-center gap-2">
          <label htmlFor="fc-date" className="text-sm text-muted">
            {t('map.date')}
          </label>
          <input id="fc-date" type="date" className={cx(inputClass, 'h-9 w-44 ltr-nums')} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </div>
      </div>
      <p className="mb-3 text-sm text-muted">{t('control.forecastNote')}</p>
      {loading && !data ? <Spinner label={t('common.loading')} /> : null}
      {error ? <Alert tone="danger">{error.message}</Alert> : null}
      {data ? <ForecastChart points={data.points} /> : null}
    </Card>
  );
}

function AuditPanel({ audit }: { audit: AuditLogEntry[] }) {
  const { t, f } = useI18n();
  return (
    <Card>
      <CardTitle icon={<ClipboardList className="size-5" />}>{t('control.audit')}</CardTitle>
      {audit.length === 0 ? (
        <p className="text-sm text-muted">{t('control.noAudit')}</p>
      ) : (
        <ol className="divide-y divide-line text-sm" data-testid="audit-log">
          {audit.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <span className="text-xs text-muted ltr-nums">{f.dateTime(a.atIso)}</span>
              <Badge tone="neutral">{t(`control.audit.${a.action}` as MessageKey)}</Badge>
              <span className="text-xs text-muted ltr-nums">{a.targetId}</span>
              <span className="text-xs text-muted">
                {t('control.actor')}: {a.actor}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

