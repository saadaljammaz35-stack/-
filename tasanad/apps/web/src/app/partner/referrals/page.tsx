'use client';

import { useI18n } from '@/i18n';
import { usePartnerMe, type JoinedPartner } from '@/lib/partners';
import { NotJoined, PartnerReferralsTable, PartnerStatsRow } from '@/components/partners';
import { ErrorState, Loading, PageHeader } from '@/components/ui';

export default function PartnerReferrals() {
  const { t } = useI18n();
  const q = usePartnerMe();
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data.partner) return <NotJoined />;
  const d = q.data as JoinedPartner;
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('الإحالات', 'Referrals')}
        subtitle={t(
          'تظهر الإحالة بعد ما يوثّق التاجر جواله. ما نعرض اسم التاجر أو بياناته حفاظًا على خصوصيته؛ كل إحالة لها رقم تسلسلي.',
          'A referral shows once the merchant verifies their phone. We do not show the merchant’s name or details to protect their privacy; each referral has a sequence number.',
        )}
      />
      <PartnerStatsRow stats={d.stats} />
      <PartnerReferralsTable referrals={d.referrals} />
    </div>
  );
}
