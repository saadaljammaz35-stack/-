'use client';

import { useI18n } from '@/i18n';
import { usePartnerMe, type JoinedPartner } from '@/lib/partners';
import { LedgerTable, NotJoined, PartnerBalancesRow } from '@/components/partners';
import { ErrorState, Loading, PageHeader } from '@/components/ui';

export default function PartnerActivity() {
  const { t } = useI18n();
  const q = usePartnerMe();
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data.partner) return <NotJoined />;
  const d = q.data as JoinedPartner;
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('سجل العمليات', 'Activity log')}
        subtitle={t('كل عمولة وكل عكس عمولة (استرداد) وكل طلب سحب، بالترتيب من الأحدث.', 'Every commission, every reversal (refund) and every payout request, newest first.')}
      />
      <PartnerBalancesRow balances={d.balances} holdDays={d.program.holdDays} />
      <LedgerTable ledger={d.ledger} />
    </div>
  );
}
