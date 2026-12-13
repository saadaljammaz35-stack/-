'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { Prefs } from '@/components/prefs';
import { Alert, Badge, Button, cx, ErrorState, Loading, Money, Num } from '@/components/ui';

interface Tracking {
  dailySeq: number;
  orderNo: string;
  status: string;
  paymentStatus: string;
  fulfillment: string;
  total: number;
  vat: number;
  createdAt: string;
  readyAt: string | null;
  completedAt: string | null;
  arrivedAt: string | null;
  scheduledFor: string | null;
  branchName: string;
  branchAddress: string | null;
  storeName: string;
  slug: string | null;
  showPoweredBy: boolean;
  items: { nameAr: string; variantNameAr: string | null; quantity: number; total: number }[];
}

const STEPS = ['CONFIRMED', 'PREPARING', 'READY', 'COMPLETED'] as const;

/** صفحة تتبع الطلب للعميل (عامة برمز غير قابل للتخمين). تتحدث كل ١٠ ثوانٍ. */
export default function TrackPage() {
  const { token } = useParams<{ token: string }>();
  const { t, locale, date } = useI18n();
  const label = useLabel();
  const qc = useQueryClient();
  const q = useQuery<Tracking>({
    queryKey: ['track', token],
    queryFn: () => api(`/track/${encodeURIComponent(token)}`),
    refetchInterval: (query) => (['COMPLETED', 'CANCELLED'].includes(query.state.data?.status ?? '') ? false : 10_000),
    retry: false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function arrived() {
    setBusy(true);
    setError(null);
    try {
      await api(`/track/${encodeURIComponent(token)}/arrived`, { body: {} });
      await qc.invalidateQueries({ queryKey: ['track', token] });
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
    } finally {
      setBusy(false);
    }
  }

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} />;
  const o = q.data;
  const stepIdx = STEPS.indexOf(o.status as (typeof STEPS)[number]);
  const stepLabel: Record<string, string> = {
    CONFIRMED: t('استلمنا طلبك', 'Order received'),
    PREPARING: t('نحضّره', 'Preparing'),
    READY: t('جاهز للاستلام', 'Ready for pickup'),
    COMPLETED: t('تم الاستلام', 'Picked up'),
  };

  return (
    <main className="mx-auto min-h-dvh max-w-lg space-y-4 p-4" data-testid="track">
      <header className="flex items-center justify-between">
        <h1 className="text-lg font-bold">{o.storeName}</h1>
        <Prefs compact />
      </header>

      <section className="rounded-2xl border border-border bg-surface p-5 text-center">
        <p className="text-sm text-muted">{t('رقم طلبك', 'Your order number')}</p>
        <p className="num text-6xl font-bold" data-testid="track-seq">
          {o.dailySeq}
        </p>
        <p className="mt-1 text-xs text-muted">
          {o.branchName} · {date(o.createdAt, true)}
        </p>
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          {o.status === 'CANCELLED' ? <Badge tone="danger">{label('orderStatus', 'CANCELLED')}</Badge> : null}
          <Badge tone={o.paymentStatus === 'PAID' ? 'success' : 'warning'}>
            <span data-testid="track-payment">{o.paymentStatus === 'UNPAID' ? (o.status === 'PENDING' ? t('بانتظار الدفع', 'Awaiting payment') : t('الدفع عند الاستلام', 'Pay at pickup')) : label('paymentStatus', o.paymentStatus)}</span>
          </Badge>
          <Badge>{label('fulfillment', o.fulfillment)}</Badge>
        </div>
      </section>

      {o.status === 'PENDING' ? (
        <Alert tone="warning">{t('الطلب ينتظر إتمام الدفع. إذا ما اكتمل الدفع ما يوصل للفرع.', 'The order is waiting for payment. It reaches the branch only after payment.')}</Alert>
      ) : o.status !== 'CANCELLED' ? (
        <ol className="grid grid-cols-4 gap-2" data-testid="track-steps">
          {STEPS.map((s, i) => (
            <li key={s} className="text-center">
              <div className={cx('mx-auto h-2 rounded-full', i <= stepIdx ? 'bg-primary' : 'bg-surface-2')} />
              <p className={cx('mt-2 text-xs', i === stepIdx ? 'font-bold' : 'text-muted')} aria-current={i === stepIdx ? 'step' : undefined}>
                {stepLabel[s]}
              </p>
            </li>
          ))}
        </ol>
      ) : null}

      {o.fulfillment === 'CAR_PICKUP' && ['CONFIRMED', 'PREPARING', 'READY'].includes(o.status) && (
        <section className="rounded-2xl border border-border bg-surface p-4 text-center">
          {o.arrivedAt ? (
            <p className="font-semibold text-success">{t('بلّغنا الفرع بوصولك 👍', 'The branch knows you have arrived 👍')}</p>
          ) : (
            <>
              <p className="mb-3 text-sm">{t('إذا وصلت عند الفرع اضغط الزر عشان يطلعون لك الطلب.', 'When you arrive at the branch, tap the button so they bring your order out.')}</p>
              <Button size="lg" className="w-full" loading={busy} onClick={arrived} data-testid="arrived">
                {t('وصلت', "I've arrived")}
              </Button>
            </>
          )}
          {error && (
            <div className="mt-3">
              <Alert tone="danger">{error}</Alert>
            </div>
          )}
        </section>
      )}

      <section className="rounded-2xl border border-border bg-surface p-4">
        <ul className="divide-y divide-border text-sm">
          {o.items.map((i, k) => (
            <li key={k} className="flex justify-between gap-3 py-2">
              <span>
                <Num>{i.quantity}×</Num> {i.nameAr}
                {i.variantNameAr && <span className="text-muted"> — {i.variantNameAr}</span>}
              </span>
              <Money value={i.total} />
            </li>
          ))}
        </ul>
        <p className="mt-2 flex justify-between border-t border-border pt-2 font-bold">
          <span>{t('الإجمالي', 'Total')}</span>
          <Money value={o.total} />
        </p>
      </section>

      {o.slug && (
        <Link href={`/store/${o.slug}`} className="block text-center text-sm font-semibold underline">
          {t('اطلب مرة ثانية', 'Order again')}
        </Link>
      )}
      {o.showPoweredBy && <p className="text-center text-xs text-muted">{t('مقدم من تسنّد', 'Powered by TASANAD')}</p>}
    </main>
  );
}
