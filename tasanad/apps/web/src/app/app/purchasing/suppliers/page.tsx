'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { usePurchasingAccess, type SupplierRow } from '@/lib/purchasing';
import { Forbidden } from '@/components/shell';
import { Pager } from '@/components/filters';
import { PurchasingTabs, SupplierFormModal } from '@/components/purchasing';
import { Badge, Button, EndHead, Empty, ErrorState, Input, Loading, Money, Num, PageHeader, Select, Table, Td } from '@/components/ui';

const PAGE_SIZE = 50;

export default function SuppliersPage() {
  const { t, date, number } = useI18n();
  const access = usePurchasingAccess();
  const router = useRouter();
  const qc = useQueryClient();
  const [status, setStatus] = useState<'' | 'ACTIVE' | 'INACTIVE'>('ACTIVE');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);

  const qs = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (status) qs.set('status', status);
  if (search.trim()) qs.set('search', search.trim());
  const q = useQuery<{ total: number; items: SupplierRow[] }>({
    queryKey: ['suppliers', qs.toString()],
    queryFn: () => api(`/suppliers?${qs.toString()}`),
    placeholderData: keepPreviousData,
    enabled: access.view,
  });

  if (!access.view) return <Forbidden />;

  return (
    <>
      <PageHeader
        title={t('المشتريات', 'Purchasing')}
        subtitle={t('الموردون وأسعارهم، ومستحقات كل مورد وتقييمه من الاستلامات الفعلية.', 'Suppliers and their prices, balances, and ratings from actual deliveries.')}
        actions={
          access.manage && (
            <Button onClick={() => setAdding(true)} data-testid="sup-new">
              {t('مورد جديد', 'New supplier')}
            </Button>
          )
        }
      />
      <PurchasingTabs />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select
          aria-label={t('الحالة', 'Status')}
          className="h-10 w-40"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as typeof status);
            setPage(1);
          }}
        >
          <option value="ACTIVE">{t('النشطون', 'Active')}</option>
          <option value="INACTIVE">{t('الموقوفون', 'Inactive')}</option>
          <option value="">{t('الكل', 'All')}</option>
        </Select>
        <Input
          className="h-10 w-64"
          placeholder={t('اسم المورد أو المسؤول أو الجوال', 'Name, contact or mobile')}
          aria-label={t('بحث', 'Search')}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </div>

      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <Empty title={search || status !== 'ACTIVE' ? t('ما فيه موردين بهذي الفلاتر', 'No suppliers match these filters') : t('ما أضفت موردين للحين', 'No suppliers yet')}>
          {access.manage && t('أضف موردك الأول وسجّل أسعار الأصناف اللي يوردها.', 'Add your first supplier and record the prices of what they supply.')}
        </Empty>
      ) : (
        <>
          <Table
            head={[
              t('المورد', 'Supplier'),
              t('التواصل', 'Contact'),
              t('الأصناف', 'Items'),
              t('مدة السداد', 'Terms'),
              t('آخر استلام', 'Last delivery'),
              <EndHead key="b">{t('المستحق له', 'Owed')}</EndHead>,
            ]}
          >
            {q.data.items.map((s) => (
              <tr key={s.id} className="hover:bg-surface-2/60" data-testid="sup-row">
                <Td>
                  <Link href={`/app/purchasing/suppliers/${s.id}`} className="font-semibold underline-offset-4 hover:underline">
                    {s.nameAr}
                  </Link>
                  {s.status === 'INACTIVE' && (
                    <Badge tone="neutral" className="ms-2">
                      {t('موقوف', 'Inactive')}
                    </Badge>
                  )}
                  {s.vatRegistered && (
                    <Badge tone="info" className="ms-2">
                      {t('مسجل في الضريبة', 'VAT registered')}
                    </Badge>
                  )}
                  {s.city && <span className="block text-xs text-muted">{s.city}</span>}
                </Td>
                <Td className="text-sm">
                  {s.contactName ?? ''}
                  {s.phone && <bdi className="num block text-xs text-muted">{s.phone}</bdi>}
                  {!s.contactName && !s.phone && <span className="text-muted">—</span>}
                </Td>
                <Td>
                  <Num>{number(s.itemCount)}</Num>
                </Td>
                <Td className="text-sm">{s.paymentTermsDays ? t(`${s.paymentTermsDays} يوم`, `${s.paymentTermsDays} days`) : t('نقدًا', 'Cash')}</Td>
                <Td className="text-muted">{s.lastReceiptOn ? date(s.lastReceiptOn) : '—'}</Td>
                <Td className="text-end">
                  <Money value={s.balance} className="font-semibold" />
                  {s.overdue > 0 && (
                    <span className="block text-xs font-semibold text-danger">
                      {t('متأخر', 'Overdue')}: <Money value={s.overdue} />
                    </span>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
          <Pager page={page} pageSize={PAGE_SIZE} total={q.data.total} onPage={setPage} />
        </>
      )}

      {adding && (
        <SupplierFormModal
          onClose={() => setAdding(false)}
          onSaved={(s) => {
            setAdding(false);
            void qc.invalidateQueries({ queryKey: ['suppliers'] });
            router.push(`/app/purchasing/suppliers/${s.id}`);
          }}
        />
      )}
    </>
  );
}
