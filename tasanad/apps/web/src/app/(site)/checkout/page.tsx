'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { uuidv7 } from '@tasanad/domain';
import { useI18n } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { useQuote, type PlanCode } from '@/lib/billing';
import { useMe, usePublicConfig } from '@/lib/session';
import { QuoteSummary } from '@/components/quote-summary';
import { Alert, Button, Card, ErrorState, Field, Input, Loading, Select, TestBadge } from '@/components/ui';

const PLAN_CODES: PlanCode[] = ['LAUNCH', 'GROWTH', 'PIONEER'];

function int(v: string | null, min: number, max: number, dflt: number) {
  const n = parseInt(v ?? '', 10);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : dflt;
}

interface CheckoutResult {
  checkoutId: string;
  tenantId: string;
  invoiceNo: string;
  amount: number;
  redirectUrl: string;
  isTest: boolean;
}

function Checkout() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const me = useMe();
  const cfg = usePublicConfig();
  const planParam = params.get('plan') as PlanCode | null;
  const input = useMemo(
    () => ({
      planCode: planParam && PLAN_CODES.includes(planParam) ? planParam : ('GROWTH' as PlanCode),
      branchCount: int(params.get('branches'), 1, 500, 1),
      cameraCount: int(params.get('cameras'), 0, 2000, 0),
      withApplication: params.get('app') === '1',
    }),
    [params, planParam],
  );
  const quote = useQuote(input);
  const [businessNameAr, setName] = useState('');
  const [businessTypeCode, setType] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // مفتاح منع التكرار ثابت لهذه المحاولة: الضغط مرتين أو إعادة الإرسال لا ينشئ دفعتين.
  const [idemKey] = useState(() => uuidv7());

  useEffect(() => {
    if (me.data === null) router.replace(`/signup?next=${encodeURIComponent(`/checkout?${params.toString()}`)}`);
  }, [me.data, params, router]);

  if (me.isPending || me.data === null) return <div className="mx-auto max-w-5xl px-4 py-12"><Loading /></div>;
  if (me.isError) return <div className="mx-auto max-w-5xl px-4 py-12"><ErrorState error={me.error} /></div>;

  async function pay(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (businessNameAr.trim().length < 2) return setError(t('اكتب اسم نشاطك', 'Enter your business name'));
    if (!businessTypeCode) return setError(t('اختر نوع نشاطك', 'Choose your business type'));
    if (!quote.data) return;
    setBusy(true);
    try {
      const r = await api<CheckoutResult>('/checkouts', {
        body: { quoteId: quote.data.quoteId, businessNameAr: businessNameAr.trim(), businessTypeCode },
        idempotencyKey: idemKey,
      });
      const url = new URL(r.redirectUrl, window.location.origin);
      // المحاكي على نفس الموقع: نضيف مسار العودة لصفحة حالة الدفع.
      if (url.origin === window.location.origin) url.searchParams.set('return', `/checkout/status?id=${r.checkoutId}`);
      window.location.assign(url.toString());
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && err.code === 'QUOTE_EXPIRED') {
        await quote.refetch();
        setError(t('انتهت صلاحية التسعيرة وحدثناها، راجع المبلغ واضغط ادفع مرة ثانية', 'The quote expired and was refreshed. Review and pay again.'));
        return;
      }
      setError(err instanceof ApiError ? err.text(locale) : t('صار خطأ', 'Error'));
    }
  }

  const groups = [
    ['FOOD', t('أطعمة ومشروبات', 'Food & beverage')],
    ['RETAIL', t('متاجر', 'Retail')],
    ['SERVICES', t('خدمات', 'Services')],
  ] as const;

  return (
    <div className="mx-auto max-w-5xl px-4 py-12">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{t('إتمام الاشتراك', 'Complete your subscription')}</h1>
        {cfg.data?.payments.testMode && <TestBadge>{t('الدفع تجريبي — ما ينخصم أي مبلغ', 'Test payments — no money is charged')}</TestBadge>}
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_380px]">
        <Card title={t('بيانات النشاط', 'Business details')}>
          <form onSubmit={pay} className="space-y-4" noValidate id="checkout-form">
            {error && <Alert tone="danger">{error}</Alert>}
            <Field label={t('اسم النشاط بالعربي', 'Business name (Arabic)')} htmlFor="bname">
              <Input id="bname" value={businessNameAr} onChange={(e) => setName(e.target.value)} data-testid="business-name" />
            </Field>
            <Field label={t('نوع النشاط', 'Business type')} htmlFor="btype" hint={t('يحدد الميزات اللي نجهزها لك', 'Determines which features we set up')}>
              <Select id="btype" value={businessTypeCode} onChange={(e) => setType(e.target.value)} data-testid="business-type">
                <option value="">{t('اختر…', 'Choose…')}</option>
                {groups.map(([g, label]) => (
                  <optgroup key={g} label={label}>
                    {cfg.data?.businessTypes
                      .filter((b) => b.group === g)
                      .map((b) => (
                        <option key={b.code} value={b.code}>
                          {t(b.nameAr, b.nameEn)}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </Select>
            </Field>
            <p className="text-xs text-muted">
              {t('الدفع يتم عند مزود الدفع، وما نخزن بيانات بطاقتك.', 'Payment happens at the payment provider; we never store your card details.')}
            </p>
          </form>
        </Card>
        <Card
          title={t('ملخص الطلب', 'Order summary')}
          actions={
            <Link href="/pricing" className="text-sm font-semibold underline">
              {t('عدّل', 'Edit')}
            </Link>
          }
        >
          {quote.isError ? (
            <ErrorState error={quote.error} onRetry={() => quote.refetch()} />
          ) : quote.data ? (
            <>
              <p className="mb-3 font-bold">{t(`باقة ${quote.data.planNameAr}`, `${quote.data.planNameEn} plan`)}</p>
              <QuoteSummary quote={quote.data} stale={quote.isFetching} />
              <Button type="submit" form="checkout-form" className="mt-5 w-full" size="lg" loading={busy} disabled={quote.isFetching} data-testid="pay">
                {t('ادفع', 'Pay')}
              </Button>
            </>
          ) : (
            <Loading />
          )}
        </Card>
      </div>
    </div>
  );
}

export default function CheckoutPage() {
  return (
    <Suspense>
      <Checkout />
    </Suspense>
  );
}
