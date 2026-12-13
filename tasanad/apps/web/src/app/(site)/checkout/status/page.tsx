'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { Alert, ButtonLink, Card, ErrorState, Loading, Money, TestBadge } from '@/components/ui';

interface CheckoutStatus {
  checkoutId: string;
  paymentStatus: string;
  amount: number;
  isTest: boolean;
  failureReason: string | null;
  invoiceNo: string;
  invoiceStatus: string;
  tenantId: string;
  tenantStatus: string;
  onboardingId: string | null;
  onboardingStage: string | null;
}

const FINAL_FAIL = ['FAILED', 'CANCELLED'];

/** حالة الدفع كما يراها الخادم بعد وصول إشعار المزود. لا نعرض نجاحًا قبل تأكيده. */
function Status() {
  const { t } = useI18n();
  const label = useLabel();
  const id = useSearchParams().get('id') ?? '';
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['checkout', id],
    queryFn: () => api<CheckoutStatus>(`/checkouts/${encodeURIComponent(id)}`),
    enabled: !!id,
    refetchInterval: (query) => {
      const s = query.state.data?.paymentStatus;
      return s === 'PAID' || (s && FINAL_FAIL.includes(s)) ? false : 1500;
    },
  });
  const paid = q.data?.paymentStatus === 'PAID';
  useEffect(() => {
    if (paid) void qc.invalidateQueries({ queryKey: ['me'] });
  }, [paid, qc]);

  return (
    <div className="mx-auto max-w-lg px-4 py-12">
      <Card>
        {!id ? (
          <Alert tone="danger">{t('رقم العملية ناقص', 'Missing checkout id')}</Alert>
        ) : q.isPending ? (
          <Loading />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : paid ? (
          <div className="space-y-4" data-testid="checkout-paid">
            <div className="flex items-center gap-2">
              <h1 className="text-2xl font-bold">{t('تم الدفع، أهلًا فيك!', 'Payment received — welcome!')}</h1>
              {q.data.isTest && <TestBadge />}
            </div>
            <p className="text-sm text-muted">
              {t('رقم الفاتورة', 'Invoice no.')}: <bdi className="num font-semibold text-text">{q.data.invoiceNo}</bdi> · <Money value={q.data.amount} />
            </p>
            <Alert tone="info">
              {t(
                'الخطوة الجاية: أرسل بيانات نشاطك وملف منتجاتك. سنتك ما تبدأ إلا يوم نسلمك النظام جاهز.',
                'Next: send your business details and products file. Your year only starts when we deliver.',
              )}
            </Alert>
            <ButtonLink href="/app/onboarding" size="lg" className="w-full">
              {t('ابدأ إرسال البيانات', 'Start sending your details')}
            </ButtonLink>
          </div>
        ) : FINAL_FAIL.includes(q.data.paymentStatus) ? (
          <div className="space-y-4" data-testid="checkout-failed">
            <h1 className="text-2xl font-bold">{t('ما تم الدفع', 'Payment not completed')}</h1>
            <p className="text-sm text-muted">{t('ما انخصم منك شي. تقدر تحاول مرة ثانية.', 'You were not charged. You can try again.')}</p>
            <ButtonLink href="/pricing" className="w-full">
              {t('ارجع للأسعار', 'Back to pricing')}
            </ButtonLink>
          </div>
        ) : (
          <div className="space-y-3" data-testid="checkout-pending">
            <Loading label={t('ننتظر تأكيد الدفع من المزود…', 'Waiting for the provider to confirm…')} />
            <p className="text-xs text-muted">
              {t('الحالة الحالية', 'Current status')}: {q.data.paymentStatus} · {label('tenantStatus', q.data.tenantStatus)}
            </p>
          </div>
        )}
      </Card>
    </div>
  );
}

export default function CheckoutStatusPage() {
  return (
    <Suspense>
      <Status />
    </Suspense>
  );
}
