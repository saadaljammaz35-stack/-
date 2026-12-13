'use client';

import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { ApiError } from '@/lib/api';
import { deviceApi, loadDevice, useNow, useRealtime, type DeviceIdentity } from '@/lib/device';
import { Alert, Badge, Button, cx, Loading } from '@/components/ui';
import { Prefs } from '@/components/prefs';

interface Ticket {
  id: string;
  orderId: string;
  status: 'NEW' | 'PREPARING' | 'READY';
  items: { nameAr: string; variantAr: string | null; quantity: number; modifiers: string[]; notes: string | null }[];
  createdAt: string;
  startedAt: string | null;
  readyAt: string | null;
  dailySeq: number;
  channel: string;
  fulfillment: string;
  notes: string | null;
  carInfo: { plate?: string; color?: string; model?: string } | null;
  arrivedAt: string | null;
  scheduledFor: string | null;
  paymentStatus: string;
  customerName: string | null;
}

const NEXT: Record<Ticket['status'], 'PREPARING' | 'READY' | 'SERVED'> = { NEW: 'PREPARING', PREPARING: 'READY', READY: 'SERVED' };

export default function KdsPage() {
  const { t, locale } = useI18n();
  const label = useLabel();
  const qc = useQueryClient();
  const [device, setDevice] = useState<DeviceIdentity | null | undefined>(undefined);
  useEffect(() => setDevice(loadDevice()), []);
  const now = useNow();

  const q = useQuery<Ticket[]>({
    queryKey: ['kds'],
    queryFn: () => deviceApi('/kitchen/board'),
    enabled: !!device,
    refetchInterval: 15_000,
    retry: false,
  });
  const live = useRealtime(() => void qc.invalidateQueries({ queryKey: ['kds'] }));
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function advance(tk: Ticket) {
    setBusyId(tk.id);
    setError(null);
    try {
      await deviceApi(`/kitchen/tickets/${tk.id}`, { body: { status: NEXT[tk.status] } });
      await qc.invalidateQueries({ queryKey: ['kds'] });
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
    } finally {
      setBusyId(null);
    }
  }

  if (device === undefined) return <Loading />;
  if (!device || (q.error instanceof ApiError && (q.error.status === 401 || q.error.status === 403))) {
    return (
      <main className="mx-auto max-w-md p-8">
        <Alert tone="warning">{t('الجهاز غير مربوط أو تم إلغاء ربطه.', 'This device is not paired or was revoked.')}</Alert>
        <Link href="/device" className="mt-4 inline-block font-semibold underline">
          {t('اربط الجهاز', 'Pair device')}
        </Link>
      </main>
    );
  }

  const cols: { status: Ticket['status']; title: string }[] = [
    { status: 'NEW', title: t('جديد', 'New') },
    { status: 'PREPARING', title: t('قيد التحضير', 'Preparing') },
    { status: 'READY', title: t('جاهز', 'Ready') },
  ];
  const action = (s: Ticket['status']) => (s === 'NEW' ? t('ابدأ التحضير', 'Start') : s === 'PREPARING' ? t('جاهز', 'Ready') : t('تم التسليم', 'Served'));

  return (
    <main className="flex min-h-dvh flex-col p-4" data-testid="kds">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">
            {t('شاشة المطبخ', 'Kitchen display')} · {device.branchName}
          </h1>
          <p className="text-xs text-muted">{device.name}</p>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={live ? 'success' : 'warning'}>{live ? t('تحديث فوري', 'Live') : t('تحديث كل ١٥ ثانية', 'Refreshing every 15s')}</Badge>
          <Prefs compact />
        </div>
      </header>
      {error && (
        <div className="mb-3">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <Alert tone="danger">{q.error instanceof ApiError ? q.error.text(locale) : t('تعذر التحميل', 'Failed to load')}</Alert>
      ) : (
        <div className="grid flex-1 gap-4 md:grid-cols-3">
          {cols.map((c) => {
            const list = q.data.filter((x) => x.status === c.status);
            return (
              <section key={c.status} className="flex min-w-0 flex-col rounded-2xl bg-surface-2 p-3">
                <h2 className="mb-3 flex items-center justify-between font-bold">
                  {c.title} <Badge>{list.length}</Badge>
                </h2>
                <div className="space-y-3">
                  {list.map((tk) => {
                    const mins = Math.max(0, Math.floor((now - Date.parse(tk.createdAt)) / 60_000));
                    return (
                      <article key={tk.id} className={cx('rounded-xl border bg-surface p-3', mins >= 15 && tk.status !== 'READY' ? 'border-danger' : 'border-border')} data-testid="kds-ticket" data-order-id={tk.orderId}>
                        <div className="flex items-start justify-between gap-2">
                          <p className="num text-3xl font-bold">#{tk.dailySeq}</p>
                          <div className="text-end text-xs">
                            <p className={cx('font-semibold', mins >= 15 && tk.status !== 'READY' && 'text-danger')}>
                              {mins} {t('د', 'min')}
                            </p>
                            <p className="text-muted">
                              {label('channel', tk.channel)} · {label('fulfillment', tk.fulfillment)}
                            </p>
                          </div>
                        </div>
                        {tk.customerName && <p className="mt-1 text-sm">{tk.customerName}</p>}
                        {tk.carInfo && (tk.carInfo.plate || tk.carInfo.model) && (
                          <p className="mt-1 text-sm">
                            🚗 {[tk.carInfo.model, tk.carInfo.color, tk.carInfo.plate].filter(Boolean).join(' · ')}
                            {tk.arrivedAt && <Badge tone="info" className="ms-2">{t('وصل', 'Arrived')}</Badge>}
                          </p>
                        )}
                        <ul className="mt-2 space-y-1.5 border-t border-border pt-2">
                          {tk.items.map((it, i) => (
                            <li key={i}>
                              <p className="font-semibold">
                                <span className="num">{it.quantity}×</span> {it.nameAr}
                                {it.variantAr && <span className="text-muted"> — {it.variantAr}</span>}
                              </p>
                              {it.modifiers.length > 0 && <p className="text-xs text-muted">{it.modifiers.join('، ')}</p>}
                              {it.notes && <p className="text-xs font-semibold text-warning">{it.notes}</p>}
                            </li>
                          ))}
                        </ul>
                        {tk.notes && <p className="mt-2 rounded-lg bg-warning-bg p-2 text-xs text-warning">{tk.notes}</p>}
                        <Button className="mt-3 w-full" size="lg" variant={tk.status === 'READY' ? 'secondary' : 'primary'} loading={busyId === tk.id} onClick={() => advance(tk)} data-testid="kds-advance">
                          {action(tk.status)}
                        </Button>
                      </article>
                    );
                  })}
                  {list.length === 0 && <p className="py-6 text-center text-sm text-muted">{t('لا شيء', 'Nothing')}</p>}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </main>
  );
}
