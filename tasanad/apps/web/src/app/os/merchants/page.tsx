'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { Badge, Empty, ErrorState, Input, Loading, Num, PageHeader, Table, Td, TestBadge } from '@/components/ui';

interface Merchant {
  id: string;
  slug: string;
  nameAr: string;
  status: string;
  businessType: string;
  isDemo: boolean;
  createdAt: string;
  ownerName: string;
  ownerPhone: string;
  planCode: string | null;
  subscriptionStatus: string | null;
  endsAt: string | null;
  branchCount: number | null;
  cameraCount: number | null;
  orders30d: number;
}

export default function OsMerchants() {
  const { t, date } = useI18n();
  const label = useLabel();
  const [search, setSearch] = useState('');
  const q = useQuery({ queryKey: ['os-merchants', search], queryFn: () => api<Merchant[]>(`/os/merchants${search.trim() ? `?search=${encodeURIComponent(search.trim())}` : ''}`) });
  return (
    <div>
      <PageHeader title={t('التجار', 'Merchants')} actions={<Input placeholder={t('ابحث بالاسم أو الجوال', 'Search name or phone')} value={search} onChange={(e) => setSearch(e.target.value)} className="w-64" aria-label={t('بحث', 'Search')} />} />
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.length === 0 ? (
        <Empty title={t('ما فيه نتائج', 'No results')} />
      ) : (
        <Table head={[t('المنشأة', 'Business'), t('المالك', 'Owner'), t('الحالة', 'Status'), t('الباقة', 'Plan'), t('الفروع', 'Branches'), t('طلبات ٣٠ يوم', 'Orders 30d'), t('ينتهي', 'Ends'), '']}>
          {q.data.map((m) => (
            <tr key={m.id}>
              <Td>
                <span className="font-semibold">{m.nameAr}</span> {m.isDemo && <TestBadge>{t('تجريبي', 'Demo')}</TestBadge>}
                <span className="num block text-xs text-muted">{m.slug}</span>
              </Td>
              <Td>
                {m.ownerName}
                <span className="num block text-xs text-muted">{m.ownerPhone}</span>
              </Td>
              <Td><Badge tone={m.status === 'ACTIVE' ? 'success' : m.status === 'SUSPENDED' ? 'danger' : 'warning'}>{label('tenantStatus', m.status)}</Badge></Td>
              <Td>{m.planCode ?? '—'}</Td>
              <Td><Num>{m.branchCount ?? 0}</Num></Td>
              <Td><Num>{m.orders30d}</Num></Td>
              <Td>{date(m.endsAt)}</Td>
              <Td>
                <Link className="font-semibold underline" href={`/os/merchants/${m.id}`}>
                  {t('التفاصيل', 'Details')}
                </Link>
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}
