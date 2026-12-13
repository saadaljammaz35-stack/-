'use client';

import Link from 'next/link';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { addDays, riyadhDate } from '@/lib/merchant';
import { BranchFilter, DateRange, Pager } from '@/components/filters';
import { Badge, Empty, ErrorState, Input, Loading, Money, PageHeader, Select, EndHead, Table, Td } from '@/components/ui';

interface OrderRow {
  id: string;
  orderNo: string;
  dailySeq: number;
  businessDate: string;
  channel: string;
  fulfillment: string;
  status: string;
  paymentStatus: string;
  total: number;
  refundedTotal: number;
  createdAt: string;
  createdOffline: boolean;
  branchName: string;
  customerName: string | null;
}

const STATUSES = ['PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'COMPLETED', 'CANCELLED'] as const;

export default function OrdersPage() {
  const { t, date } = useI18n();
  const label = useLabel();
  const today = riyadhDate();
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const [branchId, setBranchId] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const qs = new URLSearchParams({ page: String(page), pageSize: '50', from, to });
  if (branchId) qs.set('branchId', branchId);
  if (status) qs.set('status', status);
  if (search.trim()) qs.set('search', search.trim());

  const q = useQuery<{ items: OrderRow[]; total: number; page: number; pageSize: number }>({
    queryKey: ['orders', qs.toString()],
    queryFn: () => api(`/orders?${qs.toString()}`),
    placeholderData: keepPreviousData,
  });

  const reset = () => setPage(1);

  return (
    <>
      <PageHeader title={t('الطلبات', 'Orders')} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <DateRange
          from={from}
          to={to}
          onChange={(f, tt) => {
            setFrom(f);
            setTo(tt);
            reset();
          }}
        />
        <BranchFilter
          value={branchId}
          onChange={(v) => {
            setBranchId(v);
            reset();
          }}
        />
        <Select
          aria-label={t('الحالة', 'Status')}
          className="h-10 w-40"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            reset();
          }}
        >
          <option value="">{t('كل الحالات', 'All statuses')}</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {label('orderStatus', s)}
            </option>
          ))}
        </Select>
        <Input
          className="h-10 w-56"
          placeholder={t('رقم الطلب أو جوال العميل', 'Order no. or customer phone')}
          aria-label={t('بحث', 'Search')}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            reset();
          }}
        />
      </div>

      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <Empty title={t('ما فيه طلبات بهذي الفلاتر', 'No orders match these filters')} />
      ) : (
        <>
          <Table
            head={[t('الطلب', 'Order'), t('الوقت', 'Time'), t('الفرع', 'Branch'), t('القناة', 'Channel'), t('الحالة', 'Status'), t('الدفع', 'Payment'), <EndHead key="t">{t('الإجمالي', 'Total')}</EndHead>]}
          >
            {q.data.items.map((o) => (
              <tr key={o.id} className="border-t border-border hover:bg-surface-2/60" data-testid="order-row">
                <Td>
                  <Link href={`/app/orders/${o.id}`} className="font-semibold underline-offset-4 hover:underline">
                    <bdi className="num">#{o.dailySeq}</bdi>
                  </Link>
                  <span className="num ms-2 text-xs text-muted">{o.orderNo}</span>
                  {o.createdOffline && (
                    <Badge tone="info" className="ms-2">
                      {t('سُجّل بدون اتصال', 'Recorded offline')}
                    </Badge>
                  )}
                </Td>
                <Td className="text-muted">{date(o.createdAt, true)}</Td>
                <Td>{o.branchName}</Td>
                <Td>
                  {label('channel', o.channel)} · {label('fulfillment', o.fulfillment)}
                </Td>
                <Td>
                  <Badge tone={o.status === 'CANCELLED' ? 'danger' : o.status === 'COMPLETED' ? 'success' : 'info'}>{label('orderStatus', o.status)}</Badge>
                </Td>
                <Td>
                  <Badge tone={o.paymentStatus === 'PAID' ? 'success' : o.paymentStatus.includes('REFUNDED') ? 'warning' : 'neutral'}>{label('paymentStatus', o.paymentStatus)}</Badge>
                </Td>
                <Td className="text-end">
                  <Money value={o.total} className="font-semibold" />
                  {o.refundedTotal > 0 && (
                    <span className="block text-xs text-danger">
                      − <Money value={o.refundedTotal} />
                    </span>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
          <Pager page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
        </>
      )}
    </>
  );
}
