'use client';

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { serviceName, staffName, useBookingFormat, type Booking, type BookingStatus } from '@/lib/bookings';
import { BranchFilter, DateRange, Pager } from '@/components/filters';
import { BookingModal, BookingsTabs, BookingStatusBadge, TimeText } from '@/components/bookings';
import { Empty, ErrorState, Input, Loading, PageHeader, Select, Table, Td } from '@/components/ui';

interface ListResult {
  items: Booking[];
  total: number;
  page: number;
  pageSize: number;
}

const STATUSES: BookingStatus[] = ['CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED', 'NO_SHOW'];

export default function BookingsListPage() {
  const { t, locale, date } = useI18n();
  const label = useLabel();
  const f = useBookingFormat();
  const qc = useQueryClient();
  const [branchId, setBranchId] = useState('');
  const [status, setStatus] = useState<'' | BookingStatus>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);

  const qs = new URLSearchParams({ page: String(page), pageSize: '50' });
  if (branchId) qs.set('branchId', branchId);
  if (status) qs.set('status', status);
  if (from) qs.set('from', from);
  if (to) qs.set('to', to);
  if (search.trim()) qs.set('search', search.trim());
  const q = useQuery<ListResult>({ queryKey: ['bookings-list', qs.toString()], queryFn: () => api(`/bookings?${qs.toString()}`), placeholderData: keepPreviousData });

  function reset<T>(set: (v: T) => void) {
    return (v: T) => {
      set(v);
      setPage(1);
    };
  }

  return (
    <>
      <PageHeader title={t('الحجوزات', 'Bookings')} subtitle={t('كل الحجوزات مع البحث بالاسم أو الجوال أو رقم الحجز.', 'All bookings, searchable by name, mobile or booking number.')} />
      <BookingsTabs />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <BranchFilter value={branchId} onChange={reset(setBranchId)} />
        <Select aria-label={t('الحالة', 'Status')} className="h-10 w-40" value={status} onChange={(e) => reset(setStatus)(e.target.value as '' | BookingStatus)}>
          <option value="">{t('كل الحالات', 'All statuses')}</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {label('bookingStatus', s)}
            </option>
          ))}
        </Select>
        <DateRange
          from={from}
          to={to}
          onChange={(a, b) => {
            setFrom(a);
            setTo(b);
            setPage(1);
          }}
        />
        <Input type="search" aria-label={t('بحث', 'Search')} placeholder={t('اسم، جوال، أو رقم حجز', 'Name, mobile or booking no.')} className="h-10 w-56" value={search} onChange={(e) => reset(setSearch)(e.target.value)} data-testid="bookings-search" />
      </div>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <Empty title={t('ما فيه حجوزات', 'No bookings')}>{t('غيّر الفلاتر أو أضف حجزًا من جدول اليوم.', 'Change the filters or add a booking from the day view.')}</Empty>
      ) : (
        <>
          <Table head={[t('الرقم', 'No.'), t('الموعد', 'When'), t('العميل', 'Customer'), t('الخدمة', 'Service'), t('الموظف', 'Staff'), t('الفرع', 'Branch'), t('المصدر', 'Source'), t('الحالة', 'Status')]}>
            {q.data.items.map((b) => (
              <tr key={b.id}>
                <Td>
                  <button type="button" className="num font-semibold underline" onClick={() => setOpenId(b.id)} data-testid="bookings-row">
                    {b.bookingNo}
                  </button>
                </Td>
                <Td>
                  <span className="block">{date(b.startsAt)}</span>
                  <TimeText className="text-xs text-muted">{f.range(b.startsAt, b.endsAt)}</TimeText>
                </Td>
                <Td>
                  <span className="block font-semibold">{b.customerName}</span>
                  {b.customerPhone && (
                    <bdi dir="ltr" className="num text-xs text-muted">
                      {b.customerPhone}
                    </bdi>
                  )}
                </Td>
                <Td>{serviceName(locale, b)}</Td>
                <Td>{staffName(locale, b)}</Td>
                <Td>{b.branchName}</Td>
                <Td className="text-xs">{label('bookingSource', b.source)}</Td>
                <Td>
                  <BookingStatusBadge status={b.status} />
                </Td>
              </tr>
            ))}
          </Table>
          <Pager page={page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
        </>
      )}
      {openId && (
        <BookingModal
          bookingId={openId}
          onClose={() => setOpenId(null)}
          onChanged={() => {
            void qc.invalidateQueries({ queryKey: ['bookings-list'] });
            void qc.invalidateQueries({ queryKey: ['bookings-day'] });
          }}
        />
      )}
    </>
  );
}
