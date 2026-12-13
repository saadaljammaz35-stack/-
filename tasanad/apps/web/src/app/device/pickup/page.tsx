'use client';

import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useI18n } from '@/i18n';
import { ApiError } from '@/lib/api';
import { deviceApi, loadDevice, useRealtime, type DeviceIdentity } from '@/lib/device';
import { Alert, Loading } from '@/components/ui';

interface Board {
  preparing: { dailySeq: number; status: string; fulfillment: string; arrived: boolean }[];
  ready: { dailySeq: number; status: string; fulfillment: string; arrived: boolean; readyAt: string | null }[];
}

/** شاشة الاستلام للعملاء: أرقام الطلبات فقط، بدون أسماء أو جوالات. */
export default function PickupPage() {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [device, setDevice] = useState<DeviceIdentity | null | undefined>(undefined);
  useEffect(() => setDevice(loadDevice()), []);
  const q = useQuery<Board>({ queryKey: ['pickup'], queryFn: () => deviceApi('/pickup/board'), enabled: !!device, refetchInterval: 10_000, retry: false });
  useRealtime(() => void qc.invalidateQueries({ queryKey: ['pickup'] }));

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

  return (
    <main className="grid min-h-dvh grid-rows-[auto_1fr] gap-4 p-6" data-testid="pickup">
      <h1 className="text-center text-2xl font-bold">{device.branchName}</h1>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <Alert tone="danger">{q.error instanceof ApiError ? q.error.text(locale) : t('تعذر التحميل', 'Failed to load')}</Alert>
      ) : (
        <div className="grid gap-6 md:grid-cols-2">
          <section className="rounded-3xl bg-surface-2 p-6">
            <h2 className="mb-6 text-center text-2xl font-bold text-muted">{t('قيد التحضير', 'Preparing')}</h2>
            <ul className="flex flex-wrap justify-center gap-4">
              {q.data.preparing.map((o) => (
                <li key={o.dailySeq} className="num rounded-2xl bg-surface px-6 py-4 text-5xl font-bold text-muted">
                  {o.dailySeq}
                </li>
              ))}
            </ul>
          </section>
          <section className="rounded-3xl bg-success-bg p-6">
            <h2 className="mb-6 text-center text-2xl font-bold text-success">{t('جاهز للاستلام', 'Ready for pickup')}</h2>
            <ul className="flex flex-wrap justify-center gap-4" data-testid="pickup-ready">
              {q.data.ready.map((o) => (
                <li key={o.dailySeq} className="num rounded-2xl bg-surface px-6 py-4 text-6xl font-bold text-success">
                  {o.dailySeq}
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </main>
  );
}
