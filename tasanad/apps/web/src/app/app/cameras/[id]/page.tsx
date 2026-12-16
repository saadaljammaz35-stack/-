'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useCan } from '@/lib/session';
import { ChartCard, ColumnChart, type Datum } from '@/components/charts';
import { CameraFrame, CameraPrivacyNotice, ConnectionBadge, offlineReasonText, PairingCodePanel, RenameCameraModal, WaitText, ZoneEditor } from '@/components/cameras';
import { Alert, Button, Card, cx, ErrorState, Input, Loading, Modal, Num, PageHeader, Stat, TestBadge } from '@/components/ui';
import { EVENT_LABELS, formatWait, hourLabel, riyadhToday, type CameraDetail, type CameraHour, type CameraInsights, type CameraView, type PairingCode } from '@/lib/cameras';

type Metric = 'people' | 'entries' | 'queue' | 'wait';
const round1 = (v: number) => Math.round(v * 10) / 10;

export default function CameraPage() {
  const { id } = useParams<{ id: string }>();
  const { t, date, number, locale } = useI18n();
  const can = useCan();
  const qc = useQueryClient();
  const today = riyadhToday();
  const [day, setDay] = useState(today);
  const isToday = day === today;
  const q = useQuery<CameraDetail>({
    queryKey: ['camera', id, day],
    queryFn: () => api(`/cameras/${id}?date=${day}`),
    refetchInterval: isToday ? 30_000 : false,
    placeholderData: keepPreviousData,
  });
  const [busy, setBusy] = useState<'pause' | 'resume' | 'pair' | 'revoke' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pairing, setPairing] = useState<PairingCode | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const canManage = can('cameras.manage');

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['camera', id] });
    void qc.invalidateQueries({ queryKey: ['cameras'] });
  };
  const onSaved = (c: CameraView) => {
    qc.setQueryData<CameraDetail>(['camera', id, day], (d) => (d ? { ...d, camera: c } : d));
    refresh();
  };

  async function act(kind: 'pause' | 'resume' | 'pair' | 'revoke') {
    setBusy(kind);
    setActionError(null);
    try {
      if (kind === 'pair') setPairing(await api<PairingCode>(`/cameras/${id}/pairing-code`, { method: 'POST' }));
      else if (kind === 'revoke') {
        await api(`/cameras/${id}`, { method: 'DELETE' });
        setConfirmRevoke(false);
      } else await api(`/cameras/${id}/${kind}`, { method: 'POST' });
      refresh();
    } catch (e) {
      setActionError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Something went wrong'));
    } finally {
      setBusy(null);
    }
  }

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const c = d.camera;
  const revoked = c.status === 'REVOKED';

  return (
    <>
      <p className="mb-2 text-sm">
        <Link href="/app/cameras" className="text-muted hover:underline">
          {t('← الكاميرات', '← Cameras')}
        </Link>
      </p>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span data-testid="camera-title">{c.name}</span>
            <ConnectionBadge connection={c.connection} />
            {(d.synthetic || c.source === 'SYNTHETIC') && <TestBadge />}
          </span>
        }
        subtitle={c.branchName}
        actions={
          canManage &&
          !revoked && (
            <>
              {c.status === 'ACTIVE' ? (
                <Button variant="secondary" loading={busy === 'pause'} onClick={() => act('pause')} data-testid="camera-pause">
                  {t('أوقف التحليل', 'Pause analysis')}
                </Button>
              ) : (
                <Button variant="secondary" loading={busy === 'resume'} onClick={() => act('resume')} data-testid="camera-resume">
                  {t('استأنف التحليل', 'Resume analysis')}
                </Button>
              )}
              <Button variant="secondary" loading={busy === 'pair'} onClick={() => act('pair')} data-testid="camera-new-code">
                {t('رمز ربط جديد', 'New pairing code')}
              </Button>
              <Button variant="ghost" onClick={() => setRenaming(true)}>
                {t('تعديل الاسم', 'Rename')}
              </Button>
              <Button variant="danger" onClick={() => setConfirmRevoke(true)} data-testid="camera-revoke">
                {t('فك الربط', 'Unlink')}
              </Button>
            </>
          )
        }
      />

      <div className="space-y-5">
        {actionError && <Alert tone="danger">{actionError}</Alert>}
        <StatusAlert c={c} />

        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="date"
            dir="ltr"
            aria-label={t('اليوم', 'Day')}
            className="h-10 w-44"
            value={day}
            max={today}
            onChange={(e) => e.target.value && setDay(e.target.value)}
            data-testid="camera-day"
          />
          {!isToday && (
            <Button size="sm" variant="ghost" onClick={() => setDay(today)}>
              {t('اليوم', 'Today')}
            </Button>
          )}
          {q.isFetching && <span className="text-xs text-muted">{t('يتحدث…', 'Updating…')}</span>}
        </div>

        <div className={cx('grid grid-cols-2 gap-3', isToday ? 'lg:grid-cols-3' : 'lg:grid-cols-4')}>
          {isToday && (
            <Stat
              label={t('الموجودون الآن', 'People now')}
              value={d.current ? <Num>{number(d.current.people)}</Num> : <span data-testid="camera-detail-now-empty">—</span>}
              hint={
                d.current
                  ? `${t('آخر دقيقة', 'Last minute')} ${date(new Date(d.current.at), true)}`
                  : c.connection === 'ONLINE'
                    ? t('بانتظار اكتمال أول دقيقة', 'Waiting for the first full minute')
                    : t('ما نعرض رقمًا لكاميرا غير متصلة', 'No number is shown for a camera that is not connected')
              }
            />
          )}
          {isToday && (
            <Stat
              label={t('الطابور الآن', 'Queue now')}
              value={d.current && d.current.queue !== null ? <Num>{number(d.current.queue)}</Num> : '—'}
              hint={c.queueZone ? undefined : t('حدد منطقة الطابور', 'Set a queue zone')}
            />
          )}
          <Stat
            label={t('الداخلون', 'Entries')}
            value={d.summary.entries === null ? '—' : <Num>{number(d.summary.entries)}</Num>}
            hint={c.entryLine ? t('من الدقائق المرصودة فقط', 'Observed minutes only') : t('حدد خط الدخول', 'Set an entry line')}
          />
          <Stat label={t('أعلى عدد', 'Peak people')} value={d.summary.peopleMax === null ? '—' : <Num>{number(d.summary.peopleMax)}</Num>} />
          <Stat
            label={t('متوسط الانتظار', 'Average wait')}
            value={<WaitText seconds={d.summary.waitSeconds} />}
            hint={t('تقدير من طول الطابور ومعدل الخروج منه', 'Estimated from queue length and exit rate')}
          />
          <Stat
            label={t('الدقائق المرصودة', 'Observed minutes')}
            value={
              <span data-testid="camera-minutes">
                <Num>{number(d.summary.minutes)}</Num>
              </span>
            }
            hint={t('الدقائق اللي وصلت أرقامها. الانقطاع ما يُعوّض بأرقام.', 'Minutes whose numbers arrived. Outages are never filled in.')}
          />
        </div>

        <HourlyChart hours={d.hours} day={day} isToday={isToday} />

        <Insights id={id} />

        <Card title={t('منطقة الطابور وخط الدخول', 'Queue zone and entry line')}>
          {canManage && !revoked ? (
            <ZoneEditor key={c.id} camera={c} onSaved={onSaved} />
          ) : (
            <div className="max-w-md">
              <CameraFrame zone={c.queueZone} line={c.entryLine} />
            </div>
          )}
        </Card>

        <div className="grid gap-5 lg:grid-cols-2">
          <Card title={t('سجل اليوم', 'Day log')}>
            {d.events.length === 0 ? (
              <p className="text-sm text-muted">{t('ما فيه أحداث في هذا اليوم', 'No events on this day')}</p>
            ) : (
              <ul className="divide-y divide-border text-sm" data-testid="camera-events">
                {d.events.map((e, i) => {
                  const [ar, en] = EVENT_LABELS[e.kind] ?? [e.kind, e.kind];
                  const data = e.data as { queue?: number; threshold?: number } | null;
                  return (
                    <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-2" data-kind={e.kind}>
                      <span>
                        {t(ar, en)}
                        {e.kind === 'QUEUE_ALERT' && data?.queue !== undefined && (
                          <span className="text-muted">
                            {' '}
                            · {t('الطابور', 'queue')} <Num>{number(data.queue)}</Num> / {t('الحد', 'limit')} <Num>{number(data.threshold ?? 0)}</Num>
                          </span>
                        )}
                      </span>
                      <span className="text-xs text-muted">{date(e.at, true)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
          <Card title={t('صحة الاتصال', 'Connection health')}>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <dt className="text-muted">{t('آخر اتصال', 'Last seen')}</dt>
              <dd>{c.lastSeenAt ? date(c.lastSeenAt, true) : '—'}</dd>
              <dt className="text-muted">{t('إطارات بالثانية', 'Frames per second')}</dt>
              <dd>{c.metrics.fps === null ? '—' : <Num>{number(round1(c.metrics.fps))}</Num>}</dd>
              <dt className="text-muted">{t('زمن الإرسال', 'Upload latency')}</dt>
              <dd>{c.metrics.latencyMs === null ? '—' : <Num>{`${number(c.metrics.latencyMs)} ms`}</Num>}</dd>
              <dt className="text-muted">{t('إطارات فاقدة', 'Dropped frames')}</dt>
              <dd>
                <Num>{number(c.metrics.droppedFrames)}</Num>
              </dd>
              <dt className="text-muted">{t('إعادة اتصال', 'Reconnects')}</dt>
              <dd>
                <Num>{number(c.metrics.reconnects)}</Num>
              </dd>
              <dt className="text-muted">{t('أول ربط', 'First paired')}</dt>
              <dd>{c.firstPairedAt ? date(c.firstPairedAt, true) : '—'}</dd>
            </dl>
          </Card>
        </div>

        <CameraPrivacyNotice />
      </div>

      {pairing && (
        <Modal open onClose={() => setPairing(null)} title={t('رمز ربط جديد', 'New pairing code')}>
          <div className="space-y-4">
            <PairingCodePanel pairing={pairing} />
            <p className="text-xs text-muted">
              {t('الربط بالرمز الجديد يلغي الرمز الدائم القديم، فجهاز التحليل القديم يتوقف.', 'Pairing with the new code replaces the old permanent token, so the old analysis machine stops.')}
            </p>
            <div className="flex justify-end">
              <Button onClick={() => setPairing(null)}>{t('تم', 'Done')}</Button>
            </div>
          </div>
        </Modal>
      )}
      {renaming && <RenameCameraModal camera={c} onClose={() => setRenaming(false)} onSaved={onSaved} />}
      {confirmRevoke && (
        <Modal open onClose={() => setConfirmRevoke(false)} title={t('فك ربط الكاميرا؟', 'Unlink this camera?')}>
          <div className="space-y-4 text-sm">
            <p>
              {t(
                'يتوقف التحليل فورًا ويتحرر مكانها في اشتراكك. الأرقام السابقة تبقى في التقارير. ما يمكن التراجع: لإعادة ربطها أضفها من جديد.',
                'Analysis stops immediately and its slot in your plan is freed. Past numbers stay in reports. This cannot be undone: add it again to re-link.',
              )}
            </p>
            {actionError && <Alert tone="danger">{actionError}</Alert>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirmRevoke(false)}>
                {t('إلغاء', 'Cancel')}
              </Button>
              <Button variant="danger" loading={busy === 'revoke'} onClick={() => act('revoke')} data-testid="camera-revoke-confirm">
                {t('فك الربط', 'Unlink')}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

function StatusAlert({ c }: { c: CameraView }) {
  const { t, date } = useI18n();
  if (c.connection === 'OFFLINE') {
    return (
      <div data-testid="camera-offline">
        <Alert tone="danger" title={t('الكاميرا غير متصلة', 'The camera is offline')}>
          {offlineReasonText(c.offlineReason, t)}. {t('آخر اتصال', 'Last seen')} {date(c.lastSeenAt, true)}.{' '}
          {t('ما نعرض أرقامًا لفترة الانقطاع: تظهر في الرسم «لا بيانات».', 'No numbers are shown for the outage: it appears as “No data” in the chart.')}
        </Alert>
      </div>
    );
  }
  if (c.connection === 'NEVER') {
    return (
      <Alert tone="info" title={t('بانتظار الاتصال', 'Waiting to connect')}>
        {c.pairingExpiresAt
          ? `${t('ما وصلت إشارة من خدمة التحليل. رمز الربط الحالي صالح حتى', 'No signal from the analysis service yet. The current pairing code is valid until')} ${date(c.pairingExpiresAt, true)}.`
          : c.paired
            ? t('الكاميرا مربوطة وما وصلت إشارة من خدمة التحليل للحين. شغّلها بالرمز الدائم.', 'Paired, but no signal from the analysis service yet. Start it with its permanent token.')
            : t('ما وصلت إشارة من خدمة التحليل. اطلب رمز ربط جديد واربطها به.', 'No signal from the analysis service. Request a new pairing code and pair with it.')}
      </Alert>
    );
  }
  if (c.connection === 'PAUSED') {
    return (
      <Alert tone="warning" title={t('التحليل موقوف', 'Analysis paused')}>
        {t('منذ', 'Since')} {date(c.pausedAt, true)}.{' '}
        {t('خدمة التحليل ما تقرأ البث وما نستقبل أرقامًا لين تستأنفه.', 'The analysis service does not read the stream and no numbers are accepted until you resume.')}
      </Alert>
    );
  }
  if (c.connection === 'REVOKED') {
    return (
      <Alert tone="info" title={t('مفكوك ربطها', 'Unlinked')}>
        {date(c.revokedAt, true)} · {t('الأرقام السابقة باقية للتقارير.', 'Past numbers stay in reports.')}
      </Alert>
    );
  }
  return null;
}

function HourlyChart({ hours, day, isToday }: { hours: CameraHour[]; day: string; isToday: boolean }) {
  const { t, number, locale, date } = useI18n();
  const [metric, setMetric] = useState<Metric>('people');
  const nowHour = new Date(Date.now() + 3 * 3_600_000).getUTCHours();
  const shown = isToday ? hours.filter((h) => h.hour <= nowHour) : hours;
  const value = (h: CameraHour): number | null =>
    metric === 'people'
      ? h.peopleAvg === null
        ? null
        : round1(h.peopleAvg)
      : metric === 'entries'
        ? h.entries
        : metric === 'queue'
          ? h.queueAvg === null
            ? null
            : round1(h.queueAvg)
          : h.waitSeconds === null
            ? null
            : round1(h.waitSeconds / 60);
  // الانتظار بالدقائق كرقم فقط (الوحدة في اسم المقياس) حتى ما تنقلب الوحدة العربية داخل الرقم المعزول
  const fmt = (v: number) => number(v);
  const data: Datum[] = shown.map((h) => {
    const v = h.minutes > 0 ? value(h) : null;
    return {
      key: String(h.hour),
      label: hourLabel(h.hour),
      axisLabel: String(h.hour),
      value: v ?? 0,
      missing: v === null,
      detail: h.minutes > 0 ? `${number(h.minutes)} / 60 ${t('دقيقة مرصودة', 'observed minutes')}` : t('ما وصلت أرقام', 'No numbers arrived'),
    };
  });
  const options: [Metric, string, string][] = [
    ['people', 'متوسط الموجودين', 'Avg people'],
    ['entries', 'الداخلون', 'Entries'],
    ['queue', 'متوسط الطابور', 'Avg queue'],
    ['wait', 'الانتظار (دقيقة)', 'Wait (min)'],
  ];
  const missingCount = data.filter((x) => x.missing).length;
  return (
    <ChartCard
      testId="camera-hourly"
      title={t('حسب الساعة', 'By hour')}
      subtitle={`${date(`${day}T12:00:00Z`)} · ${t('بتوقيت الرياض', 'Riyadh time')}${missingCount ? ` · ${t('الشرطة المتقطعة = لا بيانات (انقطاع أو قبل الربط)، مو صفر', 'Dashed mark = no data (outage or before pairing), not zero')}` : ''}`}
      table={{
        head: [
          t('الساعة', 'Hour'),
          t('دقائق مرصودة', 'Observed min'),
          t('متوسط الموجودين', 'Avg people'),
          t('الأعلى', 'Peak'),
          t('متوسط الطابور', 'Avg queue'),
          t('الداخلون', 'Entries'),
          t('الانتظار', 'Wait'),
        ],
        rows: shown.map((h) =>
          h.minutes === 0
            ? [hourLabel(h.hour), '0', t('لا بيانات', 'No data'), '—', '—', '—', '—']
            : [
                hourLabel(h.hour),
                number(h.minutes),
                h.peopleAvg === null ? '—' : number(round1(h.peopleAvg)),
                h.peopleMax === null ? '—' : number(h.peopleMax),
                h.queueAvg === null ? '—' : number(round1(h.queueAvg)),
                h.entries === null ? '—' : number(h.entries),
                formatWait(h.waitSeconds, locale),
              ],
        ),
      }}
    >
      <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label={t('المقياس', 'Metric')}>
        {options.map(([k, ar, en]) => (
          <button
            key={k}
            type="button"
            aria-pressed={metric === k}
            onClick={() => setMetric(k)}
            className={cx('rounded-lg border px-2.5 py-1 text-xs font-semibold', metric === k ? 'border-primary bg-primary text-on-primary' : 'border-border hover:bg-surface-2')}
          >
            {t(ar, en)}
          </button>
        ))}
      </div>
      {shown.every((h) => h.minutes === 0) ? (
        <p className="py-8 text-center text-sm text-muted" data-testid="camera-no-data">
          {t('ما وصلت أرقام لهذا اليوم.', 'No numbers arrived for this day.')}
        </p>
      ) : (
        <>
          <ColumnChart data={data} format={fmt} axisFormat={fmt} ariaLabel={t('الأرقام حسب الساعة', 'Numbers by hour')} />
          {data.every((x) => x.missing || x.value === 0) && (
            <p className="mt-2 text-xs text-muted">
              {t('القيمة صفر في كل الساعات المرصودة (أرقام وصلت فعلًا، مو انقطاع).', 'The value is zero in every observed hour (numbers did arrive; this is not an outage).')}
            </p>
          )}
        </>
      )}
    </ChartCard>
  );
}

function Insights({ id }: { id: string }) {
  const { t, number } = useI18n();
  const [days, setDays] = useState<7 | 14 | 28>(7);
  const q = useQuery<CameraInsights>({ queryKey: ['camera-insights', id, days], queryFn: () => api(`/cameras/${id}/insights?days=${days}`), placeholderData: keepPreviousData });
  const picker = (
    <div className="flex gap-1.5" role="group" aria-label={t('الفترة', 'Period')}>
      {([7, 14, 28] as const).map((n) => (
        <button
          key={n}
          type="button"
          aria-pressed={days === n}
          onClick={() => setDays(n)}
          className={cx('rounded-lg border px-2.5 py-1 text-xs font-semibold', days === n ? 'border-primary bg-primary text-on-primary' : 'border-border hover:bg-surface-2')}
        >
          {t(`آخر ${n} يوم`, `Last ${n} days`)}
        </button>
      ))}
    </div>
  );
  if (q.isPending)
    return (
      <Card title={t('الذروة واقتراح الموظفين', 'Peaks and staffing')}>
        <Loading />
      </Card>
    );
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const profile: Datum[] = d.profile.map((p) => ({
    key: String(p.hour),
    label: hourLabel(p.hour),
    axisLabel: String(p.hour),
    value: p.peopleAvg === null ? 0 : round1(p.peopleAvg),
    missing: p.peopleAvg === null || p.minutes < 30,
    detail: `${number(p.days)} ${t('يوم', 'days')} · ${number(p.minutes)} ${t('دقيقة', 'min')}`,
  }));
  // الساعات اللي فيها داخلون فقط؛ الساعة بلا داخلين ما تحتاج اقتراح (تظهر في جدول الرسم)
  const staffing = d.staffing?.filter((s) => s.staff !== null && (s.arrivalsPerHour ?? 0) > 0) ?? [];
  return (
    <div className="space-y-5" data-testid="camera-insights">
      <ChartCard
        title={
          <span className="flex flex-wrap items-center gap-2">
            {t('متوسط الموجودين حسب ساعة اليوم', 'Average people by hour of day')} {d.synthetic && <TestBadge />}
          </span>
        }
        subtitle={t('من الدقائق المرصودة فقط؛ الساعة اللي تغطيتها أقل من نص ساعة ما تُحسب.', 'Observed minutes only; hours with under 30 minutes of coverage are left out.')}
        fetching={q.isFetching}
        table={{
          head: [t('الساعة', 'Hour'), t('متوسط الموجودين', 'Avg people'), t('الداخلون بالساعة', 'Entries per hour'), t('أيام', 'Days'), t('دقائق', 'Minutes')],
          rows: d.profile.map((p) => [
            hourLabel(p.hour),
            p.peopleAvg === null || p.minutes < 30 ? t('لا بيانات', 'No data') : number(round1(p.peopleAvg)),
            p.arrivalsPerHour === null ? '—' : number(round1(p.arrivalsPerHour)),
            number(p.days),
            number(p.minutes),
          ]),
        }}
      >
        <div className="mb-3">{picker}</div>
        {d.minutes === 0 ? (
          <p className="py-8 text-center text-sm text-muted">{t('ما فيه أرقام في هذي الفترة.', 'No numbers in this period.')}</p>
        ) : (
          <ColumnChart data={profile} format={(v) => number(v)} axisFormat={(v) => number(v)} ariaLabel={t('متوسط الموجودين حسب الساعة', 'Average people by hour')} />
        )}
      </ChartCard>
      <Card title={t('الذروة واقتراح الموظفين', 'Peaks and staffing')}>
        <div className="grid gap-5 text-sm md:grid-cols-[minmax(0,13rem)_1fr]">
          <div>
            <p className="mb-1 text-xs font-semibold text-muted">{t('ساعات الذروة', 'Peak hours')}</p>
            {d.peaks.length === 0 ? (
              <p className="text-muted">{t('ما فيه أرقام كافية', 'Not enough data')}</p>
            ) : (
              <ol className="space-y-1" data-testid="camera-peaks">
                {d.peaks.map((p) => (
                  <li key={p.hour}>
                    <Num className="font-semibold">{hourLabel(p.hour)}</Num> · {t('متوسط', 'avg')} <Num>{number(round1(p.peopleAvg))}</Num> {t('شخص', 'people')}
                  </li>
                ))}
              </ol>
            )}
          </div>
          <div>
            <p className="mb-1 text-xs font-semibold text-muted">{t('اقتراح عدد الموظفين', 'Suggested staff')}</p>
            {d.servicePerStaffHour === null ? (
              <p className="text-muted">
                {t('حدد كم عميل يخدم الموظف بالساعة في ', 'Set how many customers one staff member serves per hour on the ')}
                <Link href="/app/cameras" className="underline">
                  {t('صفحة الكاميرات', 'cameras page')}
                </Link>
                {t(' حتى نقترح عدد الموظفين لكل ساعة.', ' to get a staffing suggestion per hour.')}
              </p>
            ) : staffing.length === 0 ? (
              <p className="text-muted">{t('يحتاج خط دخول وأرقام كافية لكل ساعة.', 'Needs an entry line and enough data per hour.')}</p>
            ) : (
              <>
                <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4" data-testid="camera-staffing">
                  {staffing.map((s) => (
                    <li key={s.hour} className="rounded-xl border border-border px-3 py-2">
                      <p className="flex items-baseline justify-between gap-2">
                        <Num className="font-semibold">{hourLabel(s.hour)}</Num>
                        <span>
                          <Num className="text-lg font-bold">{number(s.staff ?? 0)}</Num> <span className="text-xs text-muted">{t('موظف', 'staff')}</span>
                        </span>
                      </p>
                      <p className="text-xs text-muted">
                        <Num>{number(round1(s.arrivalsPerHour ?? 0))}</Num> {t('داخل بالساعة', 'entries/hour')}
                      </p>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-muted">
                  {t('الداخلون بالساعة ÷', 'Entries per hour ÷')} <Num>{number(d.servicePerStaffHour)}</Num>{' '}
                  {t(
                    'عميل لكل موظف، مقربًا للأعلى. الساعات بلا داخلين ما تظهر. اقتراح فقط: القرار لك.',
                    'customers per staff member, rounded up. Hours without entries are not listed. A suggestion only: the decision is yours.',
                  )}
                </p>
              </>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}
