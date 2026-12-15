'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { Alert, Card, ErrorState, Loading, Money, Num, PageHeader, Stat } from '@/components/ui';

interface Overview {
  tenants: { status: string; n: number }[];
  onboarding: { stage: string; n: number }[];
  lateOnboarding: number;
  revenue: { total: number; test: number; live: number; refunded: number };
  commissions: { accrued: number; orders: number };
  partnerCommissions: { net: number; openPayouts: number; openAmount: number };
  renewalsNext30Days: number;
  costsLast12Months: number;
  paymentsMode: string;
}

export default function OsOverview() {
  const { t } = useI18n();
  const label = useLabel();
  const q = useQuery({ queryKey: ['os-overview'], queryFn: () => api<Overview>('/os/overview') });
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const activeTenants = d.tenants.find((x) => x.status === 'ACTIVE')?.n ?? 0;
  return (
    <div className="space-y-6">
      <PageHeader title={t('نظرة عامة', 'Overview')} subtitle={t('الأرقام من قاعدة البيانات مباشرة. المنشآت التجريبية مستبعدة.', 'Live database figures. Demo businesses are excluded.')} />
      {d.paymentsMode === 'TEST' && (
        <Alert tone="warning" title={t('المدفوعات في الوضع التجريبي', 'Payments are in test mode')}>
          {t('كل الإيرادات المعروضة من مدفوعات تجريبية حتى ربط بوابة دفع حقيقية.', 'All revenue shown comes from test payments until a real gateway is connected.')}
        </Alert>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t('تجار نشطون', 'Active merchants')} value={<Num>{activeTenants}</Num>} />
        <Stat
          label={t('تجهيز متأخر', 'Late onboarding')}
          value={
            <Link href="/os/onboarding" className={d.lateOnboarding > 0 ? 'text-danger underline' : ''}>
              <Num>{d.lateOnboarding}</Num>
            </Link>
          }
        />
        <Stat label={t('تجديدات خلال ٣٠ يوم', 'Renewals in 30 days')} value={<Num>{d.renewalsNext30Days}</Num>} />
        <Stat label={t('عمولات مستحقة', 'Accrued commissions')} value={<Money value={d.commissions.accrued} />} hint={<><Num>{d.commissions.orders}</Num> {t('طلب', 'orders')}</>} />
        <Stat label={t('إيراد الاشتراكات (حقيقي)', 'Subscription revenue (live)')} value={<Money value={d.revenue.live} />} hint={t('صافي بعد الاسترداد', 'Net of refunds')} />
        <Stat label={t('إيراد تجريبي', 'Test revenue')} value={<Money value={d.revenue.test} />} hint={t('صافي بعد الاسترداد', 'Net of refunds')} />
        <Stat label={t('المسترد من الاشتراكات', 'Subscription refunds')} value={<Money value={d.revenue.refunded} />} />
        <Stat label={t('التكاليف آخر ١٢ شهر', 'Costs, last 12 months')} value={<Money value={d.costsLast12Months} />} />
        <Stat
          label={t('عمولات الشركاء', 'Partner commissions')}
          value={
            <Link href="/os/partners" className="underline">
              <Money value={d.partnerCommissions.net} />
            </Link>
          }
          hint={t('صافي بعد عكس الاسترداد', 'Net of refund reversals')}
        />
        <Stat
          label={t('طلبات سحب الشركاء', 'Partner payout requests')}
          value={
            <Link href="/os/partners/payouts" className={d.partnerCommissions.openPayouts > 0 ? 'text-warning underline' : 'underline'}>
              <Num>{d.partnerCommissions.openPayouts}</Num>
            </Link>
          }
          hint={<Money value={d.partnerCommissions.openAmount} />}
        />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t('التجار حسب الحالة', 'Merchants by status')}>
          {d.tenants.length === 0 ? (
            <p className="text-sm text-muted">{t('ما فيه تجار حقيقيين للحين.', 'No real merchants yet.')}</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {d.tenants.map((x) => (
                <li key={x.status} className="flex justify-between">
                  <span>{label('tenantStatus', x.status)}</span>
                  <Num className="font-bold">{x.n}</Num>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={t('التجهيز حسب المرحلة', 'Onboarding by stage')}>
          {d.onboarding.length === 0 ? (
            <p className="text-sm text-muted">{t('ما فيه طلبات تجهيز.', 'No onboarding requests.')}</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {d.onboarding.map((x) => (
                <li key={x.stage} className="flex justify-between">
                  <span>{label('onboardingStage', x.stage)}</span>
                  <Num className="font-bold">{x.n}</Num>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
