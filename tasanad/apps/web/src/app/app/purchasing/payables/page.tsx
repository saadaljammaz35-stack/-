'use client';

import Link from 'next/link';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n, useLabel } from '@/i18n';
import { api } from '@/lib/api';
import { usePurchasingAccess, type InvoiceRow, type PayablesSummary, type PaymentRow } from '@/lib/purchasing';
import { Forbidden } from '@/components/shell';
import { Pager } from '@/components/filters';
import { AgingRow, InvoiceModal, PaymentModal, PurchasingTabs } from '@/components/purchasing';
import { Alert, Badge, Button, Card, EndHead, Empty, ErrorState, Loading, Money, Num, PageHeader, Select, Stat, Table, Td } from '@/components/ui';

const PAGE_SIZE = 25;

export default function PayablesPage() {
  const { t, sar, number } = useI18n();
  const access = usePurchasingAccess();
  const qc = useQueryClient();
  const summary = useQuery<PayablesSummary>({ queryKey: ['payables', 'summary'], queryFn: () => api('/payables/summary'), enabled: access.view });
  const [dialog, setDialog] = useState<null | 'invoice' | { pay: string | undefined }>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!access.view) return <Forbidden />;

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['payables'] });
    void qc.invalidateQueries({ queryKey: ['suppliers'] });
    void qc.invalidateQueries({ queryKey: ['supplier'] });
  };

  return (
    <>
      <PageHeader
        title={t('مستحقات الموردين', 'Supplier payables')}
        subtitle={t(
          'كم عليك لكل مورد ومتى يستحق، وفواتيرهم ودفعاتك لهم — ومطابقة كل هذا مع الدفاتر.',
          'What you owe each supplier and when, their invoices and your payments — reconciled with the books.',
        )}
        actions={
          access.pay && (
            <>
              <Button variant="secondary" onClick={() => setDialog('invoice')} data-testid="inv-new">
                {t('سجّل فاتورة مورد', 'Record supplier invoice')}
              </Button>
              <Button onClick={() => setDialog({ pay: undefined })} data-testid="pay-new">
                {t('سجّل دفعة', 'Record payment')}
              </Button>
            </>
          )
        }
      />
      <PurchasingTabs />
      {notice && (
        <div className="mb-4">
          <Alert tone="success">{notice}</Alert>
        </div>
      )}

      {summary.isPending ? (
        <Loading />
      ) : summary.isError ? (
        <ErrorState error={summary.error} onRetry={() => summary.refetch()} />
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              label={t('إجمالي المستحق للموردين', 'Total owed to suppliers')}
              value={
                <span data-testid="payables-total">
                  <Money value={summary.data.totals.balance} />
                </span>
              }
              hint={t(`عند ${number(summary.data.totals.suppliersWithBalance)} مورد`, `Across ${number(summary.data.totals.suppliersWithBalance)} supplier(s)`)}
            />
            <Stat label={t('متأخر السداد', 'Overdue')} value={<Money value={summary.data.totals.overdue} className={summary.data.totals.overdue > 0 ? 'text-danger' : undefined} />} />
            <Stat label={t('يستحق خلال ٧ أيام', 'Due within 7 days')} value={<Money value={summary.data.totals.dueThisWeek} />} />
            <Stat
              label={t('استلامات بدون فاتورة', 'Receipts without invoice')}
              value={<Num>{number(summary.data.uninvoiced.count)}</Num>}
              hint={summary.data.uninvoiced.count > 0 ? `${t('بقيمة', 'Worth')} ${sar(summary.data.uninvoiced.total)}` : undefined}
            />
          </div>
          {summary.data.totals.supplierCredit > 0 && (
            <Alert tone="info">
              {t('عندك رصيد لدى موردين (مرتجعات أو دفعات زائدة) بقيمة ', 'You have credit with suppliers (returns or overpayments) worth ')}
              <Money value={summary.data.totals.supplierCredit} className="font-bold" />
              {t('، ينخصم من مستحقاتهم القادمة.', ', deducted from what you owe them next.')}
            </Alert>
          )}

          <Card title={t('أعمار المستحقات', 'Payables aging')}>
            <AgingRow aging={summary.data.aging} />
          </Card>

          <Card title={t('المطابقة مع الدفاتر', 'Reconciliation with the books')}>
            <div className="grid gap-3 text-sm sm:grid-cols-3">
              <div>
                <p className="text-muted">{t('رصيد حساب الموردين (2000)', 'Payables account (2000)')}</p>
                <Money value={summary.data.reconciliation.ledgerBalance} className="text-lg font-bold" />
              </div>
              <div>
                <p className="text-muted">{t('مجموع أرصدة الموردين', 'Sum of supplier balances')}</p>
                <Money value={summary.data.reconciliation.suppliersBalance} className="text-lg font-bold" />
              </div>
              <div>
                <p className="text-muted">{t('مشتريات يدوية من المخزون (بدون مورد)', 'Manual stock purchases (no supplier)')}</p>
                <Money value={summary.data.reconciliation.manualStockPurchases} className="text-lg font-bold" />
              </div>
            </div>
            <div className="mt-3">
              {summary.data.reconciliation.difference === 0 ? (
                <Alert tone="success">
                  <span data-testid="payables-reconciled">
                    {t('الدفاتر مطابقة: حساب الموردين = أرصدة الموردين + المشتريات اليدوية.', 'The books reconcile: payables = supplier balances + manual purchases.')}
                  </span>
                </Alert>
              ) : (
                <Alert tone="warning" title={t('فيه فرق مع الدفاتر', 'There’s a difference with the books')}>
                  {t('الفرق: ', 'Difference: ')}
                  <Money value={summary.data.reconciliation.difference} className="font-bold" />
                  {t('. غالبًا قيد يدوي على حساب 2000؛ راجعه من صفحة المحاسبة.', '. Usually a manual entry on account 2000; review it in Accounting.')}
                </Alert>
              )}
              {summary.data.reconciliation.manualStockPurchases > 0 && (
                <p className="mt-2 text-xs text-muted">
                  {t(
                    'المشتريات اليدوية سُجلت من صفحة المخزون كحركة «شراء» بدون مورد، فما تظهر في أرصدة الموردين.',
                    'Manual purchases were recorded from Inventory as “purchase” movements without a supplier, so they don’t appear in supplier balances.',
                  )}
                </p>
              )}
            </div>
          </Card>

          <Card title={t('المستحق لكل مورد', 'Owed per supplier')}>
            {summary.data.suppliers.length === 0 ? (
              <Empty title={t('ما عليك شي للموردين', 'You owe suppliers nothing')} />
            ) : (
              <Table
                head={[
                  t('المورد', 'Supplier'),
                  t('أقدم استحقاق', 'Oldest due'),
                  t('مستندات مفتوحة', 'Open documents'),
                  <EndHead key="o">{t('متأخر', 'Overdue')}</EndHead>,
                  <EndHead key="b">{t('المستحق', 'Owed')}</EndHead>,
                  '',
                ]}
              >
                {summary.data.suppliers.map((s) => (
                  <SupplierBalanceRow key={s.supplierId} row={s} canPay={access.pay} onPay={() => setDialog({ pay: s.supplierId })} />
                ))}
              </Table>
            )}
          </Card>

          <InvoicesCard />
          <PaymentsCard />
        </div>
      )}

      {dialog === 'invoice' && (
        <InvoiceModal
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
            setNotice(t('سُجلت الفاتورة وربطت بالاستلامات.', 'Invoice recorded and linked to its receipts.'));
          }}
        />
      )}
      {typeof dialog === 'object' && dialog && 'pay' in dialog && (
        <PaymentModal
          supplierId={dialog.pay}
          onClose={() => setDialog(null)}
          onSaved={(r) => {
            setDialog(null);
            refresh();
            setNotice(`${t('سُجلت الدفعة', 'Payment recorded')} #${r.paymentNo}. ${t('المتبقي للمورد', 'Remaining owed')}: ${sar(r.balanceAfter)}`);
          }}
        />
      )}
    </>
  );
}

function SupplierBalanceRow({ row, canPay, onPay }: { row: PayablesSummary['suppliers'][number]; canPay: boolean; onPay: () => void }) {
  const { t, date, number } = useI18n();
  return (
    <tr data-testid="payable-supplier">
      <Td>
        <Link href={`/app/purchasing/suppliers/${row.supplierId}`} className="font-semibold underline-offset-4 hover:underline">
          {row.nameAr}
        </Link>
      </Td>
      <Td className="text-muted">{row.oldestDueDate ? date(row.oldestDueDate) : '—'}</Td>
      <Td>
        <Num>{number(row.openDocuments)}</Num>
      </Td>
      <Td className="text-end">{row.overdue > 0 ? <Money value={row.overdue} className="font-semibold text-danger" /> : '—'}</Td>
      <Td className="text-end">
        <Money value={row.balance} className="font-bold" />
      </Td>
      <Td className="text-end">
        {canPay && row.balance > 0 && (
          <Button size="sm" variant="secondary" onClick={onPay}>
            {t('ادفع', 'Pay')}
          </Button>
        )}
      </Td>
    </tr>
  );
}

function InvoicesCard() {
  const { t, date } = useI18n();
  const label = useLabel();
  const [status, setStatus] = useState<'' | 'OPEN' | 'OVERDUE' | 'PAID'>('');
  const [page, setPage] = useState(1);
  const qs = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (status) qs.set('status', status);
  const q = useQuery<{ total: number; items: InvoiceRow[] }>({
    queryKey: ['payables', 'invoices', qs.toString()],
    queryFn: () => api(`/payables/invoices?${qs.toString()}`),
    placeholderData: keepPreviousData,
  });
  return (
    <Card
      title={t('فواتير الموردين', 'Supplier invoices')}
      actions={
        <Select
          aria-label={t('حالة الفاتورة', 'Invoice status')}
          className="h-9 w-36"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as typeof status);
            setPage(1);
          }}
        >
          <option value="">{t('كل الفواتير', 'All invoices')}</option>
          {(['OPEN', 'OVERDUE', 'PAID'] as const).map((s) => (
            <option key={s} value={s}>
              {label('invoiceState', s)}
            </option>
          ))}
        </Select>
      }
    >
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <Empty title={t('ما فيه فواتير', 'No invoices')} />
      ) : (
        <>
          <Table
            head={[
              t('الفاتورة', 'Invoice'),
              t('المورد', 'Supplier'),
              t('الاستحقاق', 'Due'),
              t('الحالة', 'Status'),
              <EndHead key="t">{t('الإجمالي', 'Total')}</EndHead>,
              <EndHead key="v">{t('الفرق', 'Variance')}</EndHead>,
              <EndHead key="o">{t('المتبقي', 'Outstanding')}</EndHead>,
            ]}
          >
            {q.data.items.map((i) => (
              <tr key={i.id} data-testid="invoice-row">
                <Td>
                  <bdi className="num font-semibold">{i.invoiceNo}</bdi>
                  <span className="ms-2 text-xs text-muted">{date(i.invoiceDate)}</span>
                  {i.hasFile && (
                    <a href={`/api/payables/invoices/${i.id}/file`} target="_blank" rel="noopener noreferrer" className="ms-2 text-xs font-semibold underline">
                      {t('الصورة', 'Image')}
                    </a>
                  )}
                </Td>
                <Td>
                  <Link href={`/app/purchasing/suppliers/${i.supplierId}`} className="underline-offset-4 hover:underline">
                    {i.supplierName}
                  </Link>
                </Td>
                <Td className="text-muted">{date(i.dueDate)}</Td>
                <Td>
                  <Badge tone={i.status === 'PAID' ? 'success' : i.status === 'OVERDUE' ? 'danger' : 'warning'}>{label('invoiceState', i.status)}</Badge>
                </Td>
                <Td className="text-end">
                  <Money value={i.supplierTotal} />
                </Td>
                <Td className="text-end">{i.variance !== 0 ? <Money value={i.variance} className="font-semibold text-warning" /> : '—'}</Td>
                <Td className="text-end">
                  <Money value={i.outstanding} className="font-semibold" />
                </Td>
              </tr>
            ))}
          </Table>
          <Pager page={page} pageSize={PAGE_SIZE} total={q.data.total} onPage={setPage} />
        </>
      )}
    </Card>
  );
}

function PaymentsCard() {
  const { t, date, number } = useI18n();
  const label = useLabel();
  const [page, setPage] = useState(1);
  const q = useQuery<{ total: number; items: PaymentRow[] }>({
    queryKey: ['payables', 'payments', page],
    queryFn: () => api(`/payables/payments?page=${page}&pageSize=${PAGE_SIZE}`),
    placeholderData: keepPreviousData,
  });
  return (
    <Card title={t('الدفعات للموردين', 'Supplier payments')}>
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <Empty title={t('ما سجلت دفعات للحين', 'No payments recorded yet')} />
      ) : (
        <>
          <Table head={[t('السند', 'Voucher'), t('المورد', 'Supplier'), t('الطريقة', 'Method'), t('الفرع', 'Branch'), t('المرجع', 'Reference'), <EndHead key="a">{t('المبلغ', 'Amount')}</EndHead>]}>
            {q.data.items.map((p) => (
              <tr key={p.id} data-testid="payment-row">
                <Td>
                  <Num className="font-semibold">#{p.paymentNo}</Num>
                  <span className="ms-2 text-xs text-muted">{date(p.paidOn)}</span>
                </Td>
                <Td>{p.supplierName}</Td>
                <Td className="text-sm">
                  {label('supplierPayMethod', p.method)}
                  {p.shiftNo != null && <span className="text-muted"> · {t(`درج الوردية #${number(p.shiftNo)}`, `Shift drawer #${number(p.shiftNo)}`)}</span>}
                </Td>
                <Td className="text-sm">{p.branchName}</Td>
                <Td className="text-sm text-muted">{p.reference ?? '—'}</Td>
                <Td className="text-end">
                  <Money value={p.amount} className="font-semibold" />
                </Td>
              </tr>
            ))}
          </Table>
          <Pager page={page} pageSize={PAGE_SIZE} total={q.data.total} onPage={setPage} />
        </>
      )}
    </Card>
  );
}
