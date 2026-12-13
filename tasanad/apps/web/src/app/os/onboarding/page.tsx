'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ONBOARDING_STAGES } from '@tasanad/domain';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { Badge, Empty, ErrorState, Loading, Money, Num, PageHeader, Select, Table, Td } from '@/components/ui';

interface Row {
  id: string;
  stage: string;
  createdAt: string;
  submittedAt: string | null;
  etaTo: string | null;
  deliveredAt: string | null;
  tenantId: string;
  tenantName: string;
  businessType: string;
  planCode: string;
  paidAmount: number | null;
  progress: number;
  late: boolean;
}

export default function OsOnboardingList() {
  const { t, date } = useI18n();
  const label = useLabel();
  const [stage, setStage] = useState('');
  const q = useQuery({ queryKey: ['os-onboarding', stage], queryFn: () => api<Row[]>(`/os/onboarding${stage ? `?stage=${stage}` : ''}`), refetchInterval: 30_000 });
  return (
    <div>
      <PageHeader
        title={t('طلبات التجهيز', 'Onboarding requests')}
        actions={
          <Select aria-label={t('المرحلة', 'Stage')} value={stage} onChange={(e) => setStage(e.target.value)} className="w-56">
            <option value="">{t('كل المراحل', 'All stages')}</option>
            {ONBOARDING_STAGES.map((s) => (
              <option key={s} value={s}>
                {label('onboardingStage', s)}
              </option>
            ))}
          </Select>
        }
      />
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.length === 0 ? (
        <Empty title={t('ما فيه طلبات', 'No requests')} />
      ) : (
        <Table head={[t('المنشأة', 'Business'), t('الباقة', 'Plan'), t('المرحلة', 'Stage'), t('الإنجاز', 'Progress'), t('المدفوع', 'Paid'), t('التسليم المتوقع', 'ETA'), '']}>
          {q.data.map((r) => (
            <tr key={r.id} data-testid="os-onboarding-row">
              <Td>
                <span className="font-semibold">{r.tenantName}</span>
                <span className="block text-xs text-muted">{r.businessType}</span>
              </Td>
              <Td>{r.planCode}</Td>
              <Td>
                <Badge tone={r.stage === 'DELIVERED' ? 'success' : r.stage === 'MISSING_INFORMATION' ? 'warning' : 'info'}>{label('onboardingStage', r.stage)}</Badge>
                {r.late && <Badge tone="danger" className="ms-1">{t('متأخر', 'Late')}</Badge>}
              </Td>
              <Td><Num>{r.progress}%</Num></Td>
              <Td><Money value={r.paidAmount} /></Td>
              <Td>{date(r.etaTo)}</Td>
              <Td>
                <Link href={`/os/onboarding/${r.id}`} className="font-semibold underline">
                  {t('افتح', 'Open')}
                </Link>
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}
