'use client';

import Link from 'next/link';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useI18n } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useCan } from '@/lib/session';
import { DateRange, useAllowedBranches } from '@/components/filters';
import { AddCameraModal, CameraPrivacyNotice, ConnectionBadge, offlineReasonText, WaitText } from '@/components/cameras';
import { Alert, Button, Card, EndHead, Empty, ErrorState, Field, Input, Loading, Num, PageHeader, Stat, Table, Td, TestBadge } from '@/components/ui';
import { addDays, riyadhToday, type CameraCompare, type CameraList, type CameraListItem, type CameraSettings } from '@/lib/cameras';

export default function CamerasPage() {
  const { t, number } = useI18n();
  const can = useCan();
  const qc = useQueryClient();
  const branches = useAllowedBranches();
  const [adding, setAdding] = useState(false);
  // الحالة تتحدث كل ٣٠ ثانية حتى يظهر الانقطاع بدون تحديث الصفحة
  const q = useQuery<CameraList>({ queryKey: ['cameras'], queryFn: () => api('/cameras'), refetchInterval: 30_000 });
  const canManage = can('cameras.manage');

  const d = q.data;
  const live = d?.cameras.filter((c) => c.status !== 'REVOKED') ?? [];
  const room = d ? d.quota.limit - d.quota.used : 0;
  const entriesToday = live.some((c) => c.today.entries !== null) ? live.reduce((s, c) => s + (c.today.entries ?? 0), 0) : null;

  return (
    <>
      <PageHeader
        title={t('الكاميرات', 'Cameras')}
        subtitle={t('عدّ الزوار والطابور ووقت الانتظار من كاميرات فروعك — أرقام مجمعة لكل دقيقة بدون صور.', 'Visitors, queue and wait time from your branch cameras — per-minute totals, no images.')}
        actions={
          canManage &&
          d &&
          room > 0 &&
          branches.length > 0 && (
            <Button onClick={() => setAdding(true)} data-testid="camera-add">
              {t('إضافة كاميرا', 'Add camera')}
            </Button>
          )
        }
      />

      <div className="mb-5">
        <CameraPrivacyNotice />
      </div>

      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className="space-y-6">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              label={t('الكاميرات في اشتراكك', 'Cameras in your plan')}
              value={
                <span data-testid="camera-quota">
                  <Num>{number(d!.quota.used)}</Num> / <Num>{number(d!.quota.limit)}</Num>
                </span>
              }
              hint={t('المفكوك ربطها ما تُحسب', 'Unlinked cameras do not count')}
            />
            <Stat label={t('متصلة الآن', 'Online now')} value={<Num>{number(live.filter((c) => c.connection === 'ONLINE').length)}</Num>} />
            <Stat label={t('غير متصلة', 'Offline')} value={<Num>{number(live.filter((c) => c.connection === 'OFFLINE').length)}</Num>} />
            <Stat
              label={t('الداخلون اليوم', 'Entries today')}
              value={entriesToday === null ? '—' : <Num>{number(entriesToday)}</Num>}
              hint={entriesToday === null ? t('يحتاج خط دخول ودقائق مرصودة', 'Needs an entry line and observed minutes') : t('من الدقائق المرصودة فقط', 'Observed minutes only')}
            />
          </div>

          {d!.quota.limit === 0 && (
            <Alert tone="info" title={t('اشتراكك ما يشمل كاميرات', 'Your plan has no cameras')}>
              {t(
                'عدد الكاميرات يُختار عند الاشتراك (١٩٩ ريال سنويًا لكل كاميرا). إضافتها لاشتراك قائم غير متاحة من اللوحة حاليًا.',
                'Cameras are chosen when subscribing (199 SAR per camera per year). Adding them to an active subscription is not available from the dashboard yet.',
              )}
            </Alert>
          )}
          {d!.quota.limit > 0 && room <= 0 && canManage && (
            <Alert tone="warning">{t('كل الكاميرات في اشتراكك مستخدمة. فك ربط كاميرا حتى تضيف غيرها.', 'All cameras in your plan are in use. Unlink one to add another.')}</Alert>
          )}

          {d!.cameras.length === 0 ? (
            <Empty title={t('ما أضفت كاميرات للحين', 'No cameras yet')}>
              {canManage && room > 0 ? t('اضغط «إضافة كاميرا» واربطها بخدمة التحليل برمز الربط.', 'Press “Add camera” and pair it with the analysis service using the pairing code.') : null}
            </Empty>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {d!.cameras.map((c) => (
                <CameraCard key={c.id} c={c} />
              ))}
            </div>
          )}

          {canManage && <SettingsCard settings={d!.settings} onSaved={() => void qc.invalidateQueries({ queryKey: ['cameras'] })} />}

          {d!.cameras.length > 0 && <CompareCard today={d!.date} />}
        </div>
      )}

      {adding && <AddCameraModal branches={branches} onClose={() => setAdding(false)} onCreated={() => void qc.invalidateQueries({ queryKey: ['cameras'] })} />}
    </>
  );
}

function CameraCard({ c }: { c: CameraListItem }) {
  const { t, number, date } = useI18n();
  const synthetic = c.today.synthetic || c.source === 'SYNTHETIC';
  return (
    <Link
      href={`/app/cameras/${c.id}`}
      className="block rounded-2xl border border-border bg-surface p-4 transition hover:border-primary/40 hover:bg-surface-2/40"
      data-testid="camera-card"
      data-connection={c.connection}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-bold" data-testid="camera-card-name">
            {c.name}
          </p>
          <p className="text-xs text-muted">{c.branchName}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {synthetic && <TestBadge />}
          <ConnectionBadge connection={c.connection} />
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
        <div>
          <p className="text-xs text-muted">{t('الآن', 'Now')}</p>
          {c.current ? (
            <p data-testid="camera-now">
              <Num className="text-lg font-bold">{number(c.current.people)}</Num> {t('شخص', 'people')}
              {c.current.queue !== null && (
                <span className="text-muted">
                  {' '}
                  · {t('الطابور', 'queue')} <Num>{number(c.current.queue)}</Num>
                </span>
              )}
            </p>
          ) : (
            <p className="text-muted" data-testid="camera-now-empty">
              —
            </p>
          )}
        </div>
        <div>
          <p className="text-xs text-muted">{t('اليوم', 'Today')}</p>
          {c.today.minutes > 0 ? (
            <p>
              {c.today.entries !== null ? (
                <>
                  <Num className="font-semibold">{number(c.today.entries)}</Num> {t('داخل', 'entries')}
                </>
              ) : (
                <>
                  {t('الأعلى', 'Peak')} <Num className="font-semibold">{number(c.today.peopleMax ?? 0)}</Num>
                </>
              )}
            </p>
          ) : (
            <p className="text-muted">{t('لا بيانات', 'No data')}</p>
          )}
        </div>
      </div>

      <p className="mt-3 text-xs text-muted">
        {c.connection === 'OFFLINE' && (
          <>
            {offlineReasonText(c.offlineReason, t)} · {t('آخر اتصال', 'Last seen')} {date(c.lastSeenAt, true)}
          </>
        )}
        {c.connection === 'NEVER' &&
          (c.pairingExpiresAt ? t('بانتظار الربط برمز الربط', 'Waiting to pair with the pairing code') : t('اطلب رمز ربط جديد من صفحة الكاميرا', 'Request a new pairing code from the camera page'))}
        {c.connection === 'PAUSED' && t('ما نقرأ البث ولا نستقبل أرقامًا لين تستأنف التحليل', 'The stream is not read and no numbers are accepted until you resume')}
        {c.connection === 'ONLINE' && !c.current && t('متصلة — أول أرقام توصل بعد اكتمال الدقيقة', 'Online — first numbers arrive once a minute completes')}
        {c.connection === 'ONLINE' && c.current && (
          <>
            {t('آخر دقيقة', 'Last minute')} {date(new Date(c.current.at), true)}
          </>
        )}
        {c.connection === 'REVOKED' && t('مفكوك ربطها — أرقامها السابقة باقية للتقارير', 'Unlinked — past numbers stay in reports')}
      </p>
    </Link>
  );
}

function SettingsCard({ settings, onSaved }: { settings: CameraSettings; onSaved: () => void }) {
  const { t, locale } = useI18n();
  const [alert, setAlert] = useState(settings.queueAlertLength === null ? '' : String(settings.queueAlertLength));
  const [rate, setRate] = useState(settings.servicePerStaffHour === null ? '' : String(settings.servicePerStaffHour));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  useEffect(() => {
    setAlert(settings.queueAlertLength === null ? '' : String(settings.queueAlertLength));
    setRate(settings.servicePerStaffHour === null ? '' : String(settings.servicePerStaffHour));
  }, [settings.queueAlertLength, settings.servicePerStaffHour]);

  const parse = (v: string, min: number, max: number): number | null | undefined => {
    const s = v.trim();
    if (!s) return null;
    if (!/^\d+$/.test(s)) return undefined;
    const n = Number(s);
    return n >= min && n <= max ? n : undefined;
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const a = parse(alert, 2, 100);
    const r = parse(rate, 1, 500);
    if (a === undefined || r === undefined) {
      setMsg({ tone: 'danger', text: t('حد التنبيه من ٢ إلى ١٠٠، والخدمة بالساعة من ١ إلى ٥٠٠ (أو اتركها فاضية).', 'Alert length 2–100 and service rate 1–500 (or leave empty).') });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      await api('/cameras/settings', { method: 'PUT', body: { queueAlertLength: a, servicePerStaffHour: r } });
      setMsg({ tone: 'success', text: t('انحفظت الإعدادات', 'Settings saved') });
      onSaved();
    } catch (err) {
      setMsg({ tone: 'danger', text: err instanceof ApiError ? err.text(locale) : t('ما انحفظت', 'Not saved') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title={t('التنبيهات واقتراح الموظفين', 'Alerts and staffing')}>
      <form onSubmit={save} className="grid gap-4 md:grid-cols-[1fr_1fr_auto] md:items-end" noValidate>
        <Field
          label={t('نبهني إذا الطابور وصل', 'Alert me when the queue reaches')}
          htmlFor="cam-alert"
          hint={t('ثلاث دقائق متتالية، ورسالة وحدة كل نص ساعة كحد أعلى. فاضي = بدون تنبيه.', 'Three minutes in a row, at most one message per 30 minutes. Empty = off.')}
        >
          <Input id="cam-alert" dir="ltr" inputMode="numeric" value={alert} onChange={(e) => setAlert(e.target.value)} data-testid="camera-alert-length" />
        </Field>
        <Field
          label={t('كم عميل يخدم الموظف بالساعة', 'Customers one staff member serves per hour')}
          htmlFor="cam-rate"
          hint={t('نستخدمه لاقتراح عدد الموظفين لكل ساعة من معدل الداخلين. فاضي = بدون اقتراح.', 'Used to suggest staff per hour from the arrival rate. Empty = no suggestion.')}
        >
          <Input id="cam-rate" dir="ltr" inputMode="numeric" value={rate} onChange={(e) => setRate(e.target.value)} data-testid="camera-service-rate" />
        </Field>
        <Button type="submit" loading={busy} data-testid="camera-settings-save">
          {t('احفظ', 'Save')}
        </Button>
      </form>
      {msg && (
        <div className="mt-3">
          <Alert tone={msg.tone}>{msg.text}</Alert>
        </div>
      )}
    </Card>
  );
}

function CompareCard({ today }: { today: string }) {
  const { t, number } = useI18n();
  const [range, setRange] = useState({ from: addDays(today, -6), to: today });
  const valid = range.from && range.to && range.from <= range.to;
  const q = useQuery<CameraCompare>({
    queryKey: ['cameras-compare', range.from, range.to],
    queryFn: () => api(`/cameras/compare?from=${range.from}&to=${range.to}`),
    enabled: !!valid,
    placeholderData: keepPreviousData,
  });
  return (
    <Card title={t('مقارنة الفروع', 'Branch comparison')} actions={<DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />}>
      {!valid ? (
        <Alert tone="warning">{t('اختر فترة صحيحة: تاريخ البداية قبل النهاية.', 'Pick a valid range: the start date must be before the end.')}</Alert>
      ) : q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <Table
            head={[
              t('الفرع', 'Branch'),
              <EndHead key="c">{t('الكاميرات', 'Cameras')}</EndHead>,
              <EndHead key="m">{t('ساعات مرصودة', 'Observed hours')}</EndHead>,
              <EndHead key="e">{t('الداخلون', 'Entries')}</EndHead>,
              <EndHead key="p">{t('أعلى عدد', 'Peak people')}</EndHead>,
              <EndHead key="q">{t('أطول طابور', 'Longest queue')}</EndHead>,
              <EndHead key="w">{t('متوسط الانتظار', 'Avg wait')}</EndHead>,
            ]}
          >
            {q.data.branches.map((b) => (
              <tr key={b.branchId} className="border-t border-border" data-testid="camera-compare-row">
                <Td>
                  <span className="font-semibold">{b.branchName}</span> {b.synthetic && <TestBadge />}
                </Td>
                <Td className="text-end">
                  <Num>{number(b.cameras)}</Num>
                </Td>
                <Td className="text-end">{b.minutes ? <Num>{number(Math.round((b.minutes / 60) * 10) / 10)}</Num> : <span className="text-muted">{t('لا بيانات', 'No data')}</span>}</Td>
                <Td className="text-end">{b.entries === null ? '—' : <Num>{number(b.entries)}</Num>}</Td>
                <Td className="text-end">{b.peopleMax === null ? '—' : <Num>{number(b.peopleMax)}</Num>}</Td>
                <Td className="text-end">{b.queueMax === null ? '—' : <Num>{number(b.queueMax)}</Num>}</Td>
                <Td className="text-end">
                  <WaitText seconds={b.waitSeconds} />
                </Td>
              </tr>
            ))}
          </Table>
          <p className="mt-2 text-xs text-muted">
            {t(
              'الداخلون مجموع كل كاميرات الفرع (كل باب بكاميرته). الساعات المرصودة = الدقائق اللي وصلت أرقامها فعلًا؛ وقت الانقطاع ما يُحسب.',
              'Entries sum all cameras in a branch (one camera per door). Observed hours count only minutes whose numbers arrived; outages are excluded.',
            )}
          </p>
        </>
      )}
    </Card>
  );
}
