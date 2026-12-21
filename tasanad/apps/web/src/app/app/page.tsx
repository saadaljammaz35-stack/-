'use client';

import Link from 'next/link';
import { useI18n } from '@/i18n';
import { useDashboard } from '@/lib/merchant';
import { useCan } from '@/lib/session';
import { Badge, ButtonLink, Card, ErrorState, Loading, Money, Num, PageHeader, Stat } from '@/components/ui';

export default function MerchantHome() {
  const { t, date } = useI18n();
  const can = useCan();
  const q = useDashboard();
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  return (
    <div>
      <PageHeader
        title={t(`هلا والله، ${d.tenant.nameAr}`, `Welcome, ${d.tenant.nameAr}`)}
        subtitle={d.today ? t('ملخص اليوم من النظام مباشرة.', "Today's summary, straight from the system.") : undefined}
        actions={can('pos.sell') && <ButtonLink href="/app/pos">{t('افتح نقطة البيع', 'Open POS')}</ButtonLink>}
      />
      {d.today && (
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="today-stats">
          <Stat label={t('طلبات اليوم', "Today's orders")} value={<Num>{d.today.orders}</Num>} />
          <Stat label={t('مبيعات اليوم', "Today's sales")} value={<Money value={d.today.sales} />} />
          <Stat label={t('المرتجعات', 'Refunds')} value={<Money value={d.today.refunds} />} />
          <Stat label={t('طلبات مفتوحة', 'Open orders')} value={<Num>{d.today.open}</Num>} />
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t('الفروع', 'Branches')}>
          <ul className="divide-y divide-border text-sm">
            {d.branches.map((b) => (
              <li key={b.id} className="flex items-center justify-between py-2.5">
                <span className="font-semibold">{b.nameAr}</span>
                <span className="flex items-center gap-2">
                  <Num className="text-xs text-muted">{b.code}</Num>
                  {b.isMain && <Badge tone="brand">{t('الرئيسي', 'Main')}</Badge>}
                </span>
              </li>
            ))}
          </ul>
        </Card>
        <Card title={t('الاشتراك والتنبيهات', 'Subscription & alerts')}>
          <dl className="space-y-3 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">{t('ينتهي الاشتراك', 'Subscription ends')}</dt>
              <dd className="font-semibold">{date(d.tenant.subscriptionEndsAt)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">{t('نهاية مهلة السماح', 'Grace period ends')}</dt>
              <dd className="font-semibold">{date(d.tenant.graceEndsAt)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">{t('مواد تحت الحد الأدنى', 'Items below minimum')}</dt>
              <dd className="font-semibold">
                {d.lowStockCount > 0 && can('inventory.view') ? (
                  <Link href="/app/inventory" className="text-danger underline">
                    <Num>{d.lowStockCount}</Num>
                  </Link>
                ) : (
                  <Num>{d.lowStockCount}</Num>
                )}
              </dd>
            </div>
          </dl>
        </Card>
      </div>
    </div>
  );
}
