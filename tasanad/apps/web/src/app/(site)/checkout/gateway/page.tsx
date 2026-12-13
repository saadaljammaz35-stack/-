'use client';

import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useI18n } from '@/i18n';
import { api, ApiError, safeReturnPath } from '@/lib/api';
import { Alert, Button, Card, ErrorState, Loading, Money } from '@/components/ui';

/**
 * محاكي بوابة الدفع — للتطوير والاختبار فقط (الخادم يرفضه في الإنتاج).
 * لا يطلب بيانات بطاقة إطلاقًا: يرسل حدث دفع موقّعًا لنفس مسار معالجة إشعارات المزود الحقيقي.
 */
function Gateway() {
  const { t, locale } = useI18n();
  const params = useSearchParams();
  const ref = params.get('ref') ?? '';
  const back = safeReturnPath(params.get('return'), '/');
  const info = useQuery({
    queryKey: ['mock-payment', ref],
    queryFn: () => api<{ ref: string; amount: number; currency: string; kind: string; isTest: true }>(`/payments/mock/${encodeURIComponent(ref)}`),
    enabled: !!ref,
  });
  const [busy, setBusy] = useState<'PAID' | 'FAILED' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function simulate(outcome: 'PAID' | 'FAILED') {
    setBusy(outcome);
    setError(null);
    try {
      await api(`/payments/mock/${encodeURIComponent(ref)}/simulate`, { body: { outcome } });
      window.location.assign(back);
    } catch (e) {
      setBusy(null);
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
    }
  }

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <div className="rounded-2xl border-2 border-dashed border-warning bg-warning-bg p-4 text-warning">
        <p className="font-bold">⚠ {t('بوابة دفع تجريبية', 'Test payment gateway')}</p>
        <p className="mt-1 text-sm">
          {t('هذه محاكاة للتطوير. ما فيه بطاقة ولا خصم حقيقي، والنتيجة تختارها أنت.', 'Development simulation. No card and no real charge — you choose the outcome.')}
        </p>
      </div>
      <Card className="mt-6">
        {!ref ? (
          <Alert tone="danger">{t('رابط الدفع ناقص', 'Payment link is incomplete')}</Alert>
        ) : info.isPending ? (
          <Loading />
        ) : info.isError ? (
          <ErrorState error={info.error} />
        ) : (
          <div className="space-y-5">
            <div className="text-center">
              <p className="text-sm text-muted">{t('المبلغ', 'Amount')}</p>
              <p className="mt-1 text-3xl font-bold">
                <Money value={info.data.amount} />
              </p>
              <p className="num mt-2 text-xs text-muted">{info.data.ref}</p>
            </div>
            {error && <Alert tone="danger">{error}</Alert>}
            <Button className="w-full" size="lg" onClick={() => simulate('PAID')} loading={busy === 'PAID'} disabled={!!busy} data-testid="simulate-paid">
              {t('محاكاة دفع ناجح', 'Simulate successful payment')}
            </Button>
            <Button className="w-full" variant="secondary" onClick={() => simulate('FAILED')} loading={busy === 'FAILED'} disabled={!!busy} data-testid="simulate-failed">
              {t('محاكاة فشل الدفع', 'Simulate failed payment')}
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}

export default function GatewayPage() {
  return (
    <Suspense>
      <Gateway />
    </Suspense>
  );
}
