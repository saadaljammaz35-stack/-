'use client';

import Link from 'next/link';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { usePurchasingAccess, type PoRow, type PurchaseOrderStatus } from '@/lib/purchasing';
import { Forbidden } from '@/components/shell';
import { BranchFilter, Pager } from '@/components/filters';
import { PoStatusBadge, PurchasingTabs } from '@/components/purchasing';
import { Alert, ButtonLink, EndHead, Empty, ErrorState, Input, Loading, Money, Num, PageHeader, Progress, Select, Table, Td } from '@/components/ui';

const PAGE_SIZE = 50;
const STATUSES: PurchaseOrderStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED'];

export default function PurchaseOrdersPage() {
  const { t, date, number } = useI18n();
  const label = useLabel();
  const access = usePurchasingAccess();
  const [status, setStatus] = useState<'' | 'OPEN' | PurchaseOrderStatus>('OPEN');
  const [branchId, setBranchId] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const qs = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (status) qs.set('status', status);
  if (branchId) qs.set('branchId', branchId);
  if (search.trim()) qs.set('search', search.trim());
  const q = useQuery<{ total: number; items: PoRow[] }>({
    queryKey: ['purchase-orders', qs.toString()],
    queryFn: () => api(`/purchase-orders?${qs.toString()}`),
    placeholderData: keepPreviousData,
    enabled: access.view,
  });
  const pending = useQuery<{ total: number }>({ queryKey: ['purchase-orders', 'pending-count'], queryFn: () => api('/purchase-orders?status=PENDING_APPROVAL&pageSize=1'), enabled: access.approve });

  if (!access.view) return <Forbidden />;

  return (
    <>
      <PageHeader
        title={t('المشتريات', 'Purchasing')}
        subtitle={t(
          'أوامر الشراء من الطلب للاعتماد ثم الاستلام. الاستلام يحدّث المخزون والمستحقات والقيود مع بعض.',
          'Purchase orders from request to approval to receipt. Receiving updates stock, payables and the books together.',
        )}
        actions={
          access.manage && (
            <ButtonLink href="/app/purchasing/new" data-testid="po-new">
              {t('أمر شراء جديد', 'New purchase order')}
            </ButtonLink>
          )
        }
      />
      <PurchasingTabs />

      {access.approve && (pending.data?.total ?? 0) > 0 && status !== 'PENDING_APPROVAL' && (
        <div className="mb-4">
          <Alert tone="warning" title={t(`${number(pending.data!.total)} أمر بانتظار الاعتماد`, `${number(pending.data!.total)} order(s) awaiting approval`)}>
            <button
              type="button"
              className="font-bold underline"
              onClick={() => {
                setStatus('PENDING_APPROVAL');
                setPage(1);
              }}
            >
              {t('اعرضها', 'Show them')}
            </button>
          </Alert>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select
          aria-label={t('الحالة', 'Status')}
          className="h-10 w-48"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as typeof status);
            setPage(1);
          }}
          data-testid="po-status-filter"
        >
          <option value="OPEN">{t('المفتوحة (لم تكتمل)', 'Open (not finished)')}</option>
          <option value="">{t('كل الأوامر', 'All orders')}</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {label('poStatus', s)}
            </option>
          ))}
        </Select>
        <BranchFilter
          value={branchId}
          onChange={(v) => {
            setBranchId(v);
            setPage(1);
          }}
        />
        <Input
          className="h-10 w-64"
          placeholder={t('رقم الأمر أو اسم المورد', 'PO number or supplier')}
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
        <Empty title={status || branchId || search ? t('ما فيه أوامر بهذي الفلاتر', 'No orders match these filters') : t('ما فيه أوامر شراء للحين', 'No purchase orders yet')}>
          {access.manage && t('ابدأ بإضافة الموردين وأسعارهم، ثم أنشئ أمر شراء.', 'Start by adding suppliers and their prices, then create an order.')}
        </Empty>
      ) : (
        <>
          <Table
            head={[
              t('الأمر', 'Order'),
              t('المورد', 'Supplier'),
              t('الفرع', 'Branch'),
              t('الحالة', 'Status'),
              t('التسليم المتوقع', 'Expected'),
              t('المستلم', 'Received'),
              <EndHead key="t">{t('الإجمالي', 'Total')}</EndHead>,
            ]}
          >
            {q.data.items.map((po) => (
              <tr key={po.id} className="hover:bg-surface-2/60" data-testid="po-row">
                <Td>
                  <Link href={`/app/purchasing/orders/${po.id}`} className="font-semibold underline-offset-4 hover:underline">
                    <Num>#{po.poNo}</Num>
                  </Link>
                  <span className="ms-2 text-xs text-muted">{date(po.createdAt)}</span>
                </Td>
                <Td>{po.supplierName}</Td>
                <Td>{po.branchName}</Td>
                <Td>
                  <PoStatusBadge status={po.status} />
                </Td>
                <Td className="text-muted">{po.expectedDate ? date(po.expectedDate) : '—'}</Td>
                <Td className="w-32">
                  {['PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'].includes(po.status) ? (
                    <div className="flex items-center gap-2">
                      <div className="w-16">
                        <Progress value={po.receivedBp / 100} label={t('نسبة المستلم', 'Received share')} />
                      </div>
                      <Num className="text-xs">{Math.round(po.receivedBp / 100)}%</Num>
                    </div>
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </Td>
                <Td className="text-end">
                  <Money value={po.total} className="font-semibold" />
                </Td>
              </tr>
            ))}
          </Table>
          <Pager page={page} pageSize={PAGE_SIZE} total={q.data.total} onPage={setPage} />
        </>
      )}
    </>
  );
}
