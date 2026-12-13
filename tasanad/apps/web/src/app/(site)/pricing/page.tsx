'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useI18n } from '@/i18n';
import { usePlans, useQuote, type PlanCode } from '@/lib/billing';
import { QuoteSummary } from '@/components/quote-summary';
import { Badge, Button, Card, cx, ErrorState, Field, Loading, Money, Stepper } from '@/components/ui';

export default function PricingPage() {
  const { t } = useI18n();
  const router = useRouter();
  const plans = usePlans();
  const [planCode, setPlanCode] = useState<PlanCode>('GROWTH');
  const [branches, setBranches] = useState(1);
  const [cameras, setCameras] = useState(0);
  const [withApp, setWithApp] = useState(false);
  const quote = useQuote({ planCode, branchCount: branches, cameraCount: cameras, withApplication: withApp });

  if (plans.isPending) return <div className="mx-auto max-w-6xl px-4 py-12"><Loading /></div>;
  if (plans.isError) return <div className="mx-auto max-w-6xl px-4 py-12"><ErrorState error={plans.error} onRetry={() => plans.refetch()} /></div>;

  const vat = plans.data.vat;
  const vatNote =
    vat.mode === 'EXCLUSIVE'
      ? t(`الأسعار قبل ضريبة القيمة المضافة (${vat.rateBp / 100}٪)`, `Prices exclude VAT (${vat.rateBp / 100}%)`)
      : vat.mode === 'INCLUSIVE'
        ? t('الأسعار شاملة ضريبة القيمة المضافة', 'Prices include VAT')
        : t('لا تُضاف ضريبة على الأسعار حاليًا', 'No VAT is currently added');
  const selected = plans.data.plans.find((p) => p.code === planCode);

  return (
    <div className="mx-auto max-w-6xl px-4 py-12">
      <h1 className="text-3xl font-bold">{t('الأسعار', 'Pricing')}</h1>
      <p className="mt-2 text-muted">
        {t('اشتراك سنوي فقط. ', 'Annual billing only. ')}
        {vatNote}
      </p>

      <div className="mt-8 grid gap-4 md:grid-cols-3" role="radiogroup" aria-label={t('الباقات', 'Plans')}>
        {plans.data.plans.map((p) => {
          const active = p.code === planCode;
          return (
            <button
              key={p.code}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setPlanCode(p.code)}
              data-testid={`plan-${p.code}`}
              className={cx(
                'rounded-2xl border-2 bg-surface p-6 text-start transition',
                active ? 'border-primary shadow-lg' : 'border-border hover:border-primary/50',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xl font-bold">{t(p.nameAr, p.nameEn)}</h2>
                {p.isHighlighted && <Badge tone="brand">{t('الأكثر طلبًا', 'Most popular')}</Badge>}
              </div>
              <p className="mt-4">
                <Money value={p.annualPrice} compact className="text-3xl font-bold" />
                <span className="ms-1 text-sm text-muted">{t('/ سنويًا', '/ year')}</span>
              </p>
              <ul className="mt-5 space-y-2 text-sm">
                <li>
                  {t('كل فرع إضافي: ', 'Each extra branch: ')}
                  <Money value={p.additionalBranchPrice} compact /> {t('سنويًا', 'yearly')}
                </li>
                <li>
                  {t('كل كاميرا: ', 'Each camera: ')}
                  <Money value={p.cameraAnnualPrice} compact /> {t('سنويًا', 'yearly')}
                </li>
                <li>
                  {t('تطبيق باسمك: ', 'Your branded app: ')}
                  {p.applicationFee > 0 ? (
                    <>
                      <Money value={p.applicationFee} compact /> {t('مرة وحدة', 'one-time')}
                    </>
                  ) : (
                    <span className="font-semibold text-success">{t('مجانًا', 'free')}</span>
                  )}
                </li>
              </ul>
            </button>
          );
        })}
      </div>

      <div className="mt-10 grid gap-6 lg:grid-cols-[1fr_380px]">
        <Card title={t('احسب اشتراكك', 'Calculate your subscription')}>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label={t('عدد الفروع (يشمل الرئيسي)', 'Branches (incl. main)')} htmlFor="branches">
              <Stepper id="branches" testId="branches" value={branches} onChange={setBranches} min={1} max={500} />
            </Field>
            <Field label={t('عدد الكاميرات', 'Cameras')} htmlFor="cameras" hint={t('الكاميرات بدون تسجيل فيديو ولا تعرف على الوجوه', 'No video storage, no face recognition')}>
              <Stepper id="cameras" testId="cameras" value={cameras} onChange={setCameras} min={0} max={2000} />
            </Field>
          </div>
          <label className="mt-5 flex items-center gap-3 text-sm">
            <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={withApp} onChange={(e) => setWithApp(e.target.checked)} />
            <span>
              {t('أبي تطبيق باسمي', 'I want a branded app')}
              {selected && selected.applicationFee > 0 && (
                <span className="text-muted">
                  {' '}
                  (+<Money value={selected.applicationFee} compact /> {t('مرة وحدة', 'one-time')})
                </span>
              )}
            </span>
          </label>
        </Card>

        <Card title={t('ملخص السعر', 'Price summary')}>
          {quote.isError ? (
            <ErrorState error={quote.error} onRetry={() => quote.refetch()} />
          ) : quote.data ? (
            <>
              <QuoteSummary quote={quote.data} stale={quote.isPlaceholderData || quote.isFetching} />
              <Button
                className="mt-5 w-full"
                size="lg"
                disabled={quote.isFetching}
                onClick={() => router.push(`/checkout?plan=${planCode}&branches=${branches}&cameras=${cameras}&app=${withApp ? 1 : 0}`)}
                data-testid="subscribe"
              >
                {t('اشترك بهذي الباقة', 'Subscribe to this plan')}
              </Button>
              <p className="mt-3 text-center text-xs text-muted">{t('سنتك تبدأ من يوم تسليم النظام لك.', 'Your year starts on delivery day.')}</p>
            </>
          ) : (
            <Loading />
          )}
        </Card>
      </div>
    </div>
  );
}
