'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api, ApiError } from '@/lib/api';
import { BranchFilter } from '@/components/filters';
import { Alert, Badge, Button, cx, Empty, ErrorState, Loading, Modal, Money, Num, PageHeader, Select, Table, Td } from '@/components/ui';

interface ShiftRow {
  id: string;
  shiftNo: number;
  branchId: string;
  branchName: string;
  status: 'OPEN' | 'CLOSED' | 'APPROVED';
  openedAt: string;
  closedAt: string | null;
  openingFloat: number;
  expectedCash: number | null;
  countedCash: number | null;
  variance: number | null;
  openedBy: string | null;
}
interface ShiftSummary extends Omit<ShiftRow, 'branchName' | 'openedBy'> {
  totals: { orders: number; total: number; refunds: number; discount: number };
  byMethod: { method: string; amount: number; count: number }[];
  movements: { id: string; kind: string; amount: number; reason: string; createdAt: string }[];
  /** بطاقات الهدايا المباعة في الوردية: تدخل الدرج إن كانت نقدًا لكنها ليست مبيعات */
  giftCardSales: { method: string; amount: number; count: number }[];
  giftCardCashRefunds: number;
}

export default function ShiftsPage() {
  const { t, date } = useI18n();
  const [branchId, setBranchId] = useState('');
  const [status, setStatus] = useState<'' | 'OPEN' | 'CLOSED' | 'APPROVED'>('CLOSED');
  const [open, setOpen] = useState<ShiftRow | null>(null);
  const qs = new URLSearchParams();
  if (branchId) qs.set('branchId', branchId);
  if (status) qs.set('status', status);
  const q = useQuery<ShiftRow[]>({ queryKey: ['shifts', qs.toString()], queryFn: () => api(`/pos/shifts?${qs.toString()}`) });

  const statusLabel = (s: string) => (s === 'OPEN' ? t('مفتوحة', 'Open') : s === 'CLOSED' ? t('مقفلة — بانتظار الاعتماد', 'Closed — awaiting approval') : t('معتمدة', 'Approved'));

  return (
    <>
      <PageHeader title={t('الورديات', 'Shifts')} subtitle={t('راجع عدّ الصندوق والفروقات واعتمد الورديات المقفلة.', 'Review drawer counts and variances, and approve closed shifts.')} />
      <div className="mb-4 flex flex-wrap gap-2">
        <BranchFilter value={branchId} onChange={setBranchId} />
        <Select aria-label={t('الحالة', 'Status')} className="h-10 w-56" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="CLOSED">{statusLabel('CLOSED')}</option>
          <option value="OPEN">{statusLabel('OPEN')}</option>
          <option value="APPROVED">{statusLabel('APPROVED')}</option>
          <option value="">{t('الكل', 'All')}</option>
        </Select>
      </div>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.length === 0 ? (
        <Empty title={t('ما فيه ورديات بهذي الحالة', 'No shifts with this status')} />
      ) : (
        <Table head={[t('الوردية', 'Shift'), t('الفرع', 'Branch'), t('الكاشير', 'Cashier'), t('الفتح', 'Opened'), t('الحالة', 'Status'), t('الفرق', 'Variance'), '']}>
          {q.data.map((s) => (
            <tr key={s.id} className="border-t border-border" data-testid="shift-row">
              <Td>
                <Num className="font-semibold">#{s.shiftNo}</Num>
              </Td>
              <Td>{s.branchName}</Td>
              <Td>{s.openedBy ?? '—'}</Td>
              <Td className="text-muted">{date(s.openedAt, true)}</Td>
              <Td>
                <Badge tone={s.status === 'OPEN' ? 'info' : s.status === 'CLOSED' ? 'warning' : 'success'}>{statusLabel(s.status)}</Badge>
              </Td>
              <Td className={cx(s.variance != null && s.variance < 0 && 'text-danger', s.variance != null && s.variance > 0 && 'text-warning')}>{s.variance == null ? '—' : <Money value={s.variance} />}</Td>
              <Td className="text-end">
                <Button size="sm" variant="secondary" onClick={() => setOpen(s)}>
                  {t('التفاصيل', 'Details')}
                </Button>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {open && <ShiftModal row={open} statusLabel={statusLabel} onClose={() => setOpen(null)} />}
    </>
  );
}

function ShiftModal({ row, statusLabel, onClose }: { row: ShiftRow; statusLabel: (s: string) => string; onClose: () => void }) {
  const { t, locale, date, number } = useI18n();
  const label = useLabel();
  const qc = useQueryClient();
  const q = useQuery<ShiftSummary>({ queryKey: ['shift', row.id], queryFn: () => api(`/pos/shifts/${row.id}`) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function approve() {
    setBusy(true);
    setError(null);
    try {
      await api(`/pos/shifts/${row.id}/approve`, { method: 'POST' });
      await qc.invalidateQueries({ queryKey: ['shifts'] });
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.text(locale) : t('صار خطأ', 'Error'));
      setBusy(false);
    }
  }

  const kind = (k: string) => (k === 'PAY_IN' ? t('إيداع', 'Pay in') : k === 'PAY_OUT' ? t('سحب', 'Pay out') : t('مصروف', 'Expense'));

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title={`${t('وردية', 'Shift')} #${row.shiftNo} · ${row.branchName}`}>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <div className="space-y-4 text-sm">
          <p>
            <Badge tone={q.data.status === 'OPEN' ? 'info' : q.data.status === 'CLOSED' ? 'warning' : 'success'}>{statusLabel(q.data.status)}</Badge>{' '}
            <span className="text-muted">
              {date(q.data.openedAt, true)}
              {q.data.closedAt && ` → ${date(q.data.closedAt, true)}`}
            </span>
          </p>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
            <dt className="text-muted">{t('الطلبات', 'Orders')}</dt>
            <dd className="text-end">
              <Num>{number(q.data.totals.orders)}</Num>
            </dd>
            <dt className="text-muted">{t('المبيعات', 'Sales')}</dt>
            <dd className="text-end">
              <Money value={q.data.totals.total} />
            </dd>
            <dt className="text-muted">{t('المرتجعات', 'Refunds')}</dt>
            <dd className="text-end">
              <Money value={q.data.totals.refunds} />
            </dd>
            <dt className="text-muted">{t('النقد الافتتاحي', 'Opening float')}</dt>
            <dd className="text-end">
              <Money value={q.data.openingFloat} />
            </dd>
            <dt className="text-muted">{t('النقد المتوقع', 'Expected cash')}</dt>
            <dd className="text-end">
              <Money value={q.data.expectedCash} />
            </dd>
            <dt className="text-muted">{t('النقد المعدود', 'Counted cash')}</dt>
            <dd className="text-end">
              <Money value={q.data.countedCash} />
            </dd>
            <dt className="font-bold">{t('الفرق', 'Variance')}</dt>
            <dd className={cx('text-end font-bold', q.data.variance != null && q.data.variance < 0 && 'text-danger')}>
              <Money value={q.data.variance} />
            </dd>
          </dl>
          {q.data.byMethod.length > 0 && (
            <div>
              <h3 className="mb-1 font-bold">{t('حسب طريقة الدفع', 'By payment method')}</h3>
              <ul className="space-y-1">
                {q.data.byMethod.map((m) => (
                  <li key={m.method} className="flex justify-between">
                    <span>
                      {label('paymentMethod', m.method)} <span className="text-xs text-muted">(<Num>{number(m.count)}</Num>)</span>
                    </span>
                    <Money value={m.amount} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {(q.data.giftCardSales.length > 0 || q.data.giftCardCashRefunds > 0) && (
            <div>
              <h3 className="mb-1 font-bold">{t('بطاقات الهدايا', 'Gift cards')}</h3>
              <ul className="space-y-1">
                {q.data.giftCardSales.map((g) => (
                  <li key={g.method} className="flex justify-between" data-testid="shift-gift-sales">
                    <span>
                      {t('مباعة', 'Sold')} — {label('giftCardFunding', g.method)} <span className="text-xs text-muted">(<Num>{number(g.count)}</Num>)</span>
                    </span>
                    <Money value={g.amount} />
                  </li>
                ))}
                {q.data.giftCardCashRefunds > 0 && (
                  <li className="flex justify-between">
                    <span>{t('رد نقدي لبطاقات ملغاة', 'Cash refunds for cancelled cards')}</span>
                    <span>
                      − <Money value={q.data.giftCardCashRefunds} />
                    </span>
                  </li>
                )}
              </ul>
              <p className="mt-1 text-xs text-muted">{t('بيع البطاقة التزام وليس مبيعات؛ يتحول لإيراد عند استخدامها.', 'A card sale is a liability, not revenue; it becomes revenue when used.')}</p>
            </div>
          )}
          {q.data.movements.length > 0 && (
            <div>
              <h3 className="mb-1 font-bold">{t('حركات النقد', 'Cash movements')}</h3>
              <ul className="space-y-1">
                {q.data.movements.map((m) => (
                  <li key={m.id} className="flex justify-between gap-3">
                    <span>
                      {kind(m.kind)} — {m.reason}
                    </span>
                    <Money value={m.amount} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {error && <Alert tone="danger">{error}</Alert>}
          {q.data.status === 'CLOSED' && (
            <Button className="w-full" loading={busy} onClick={approve} data-testid="approve-shift">
              {t('اعتمد الوردية', 'Approve shift')}
            </Button>
          )}
        </div>
      )}
    </Modal>
  );
}
